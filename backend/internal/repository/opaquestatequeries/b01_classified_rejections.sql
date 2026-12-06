-- B1: classified opaque-state rejections by platform, kind, form, family and
-- how they were located. Numerator: rejections[] entries (kind other than
-- none), each recorded on the dispatch that received it, with the platform
-- of that dispatch's account. Denominator: the dispatches of the same
-- platform whose outbound body carried the family's categories
-- (dispatch[].out); a family without categories uses every dispatch of the
-- platform. A dispatch's platform is its own account's (dispatch[].account_id
-- joined to accounts.platform, folded into the record's platform vocabulary),
-- never the request's ingress platform: a request entering on one platform
-- is dispatched to accounts of others. Dispatches whose account is not found
-- count under platform 'unknown'; dispatches whose outbound count is unknown
-- are reported separately and never counted as carrying nothing
-- (sends_out_unknown), and so are dispatches counted only partially that did
-- not show the family's categories (sends_undetermined: the category may be
-- in the part that was not read, so they are neither carrying nor not).
-- Every JSON access is type-guarded: any legal record (missing fields,
-- nulls, empty or scalar values) is read, never an error.
WITH rows AS (
	SELECT 'usage'::text AS source, COALESCE(gateway_request_id::text, 'usage:' || id::text) AS gw, created_at,
		CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END AS doc
	FROM usage_logs WHERE created_at >= $1 AND created_at < $2 AND opaque_state IS NOT NULL
	UNION ALL
	SELECT 'unbilled', request_id::text, created_at,
		CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END
	FROM gateway_unbilled_requests WHERE created_at >= $1 AND created_at < $2 AND opaque_state IS NOT NULL
), requests AS (
	-- One row per gateway request; a usage row wins over an unbilled one.
	SELECT DISTINCT ON (gw) gw, doc FROM rows WHERE doc IS NOT NULL ORDER BY gw, source = 'usage' DESC, created_at
), rejections AS (
	SELECT r.gw,
		COALESCE(CASE WHEN jsonb_typeof(x.rej->'platform') = 'string' THEN x.rej->>'platform' END, 'unknown') AS platform,
		CASE WHEN jsonb_typeof(x.rej->'kind') = 'string' THEN x.rej->>'kind' END AS kind,
		COALESCE(CASE WHEN jsonb_typeof(x.rej->'form') = 'string' THEN x.rej->>'form' END, 'unknown') AS form,
		COALESCE(CASE WHEN jsonb_typeof(x.rej->'family') = 'string' THEN x.rej->>'family' END, 'unknown') AS family,
		COALESCE(CASE WHEN jsonb_typeof(x.rej->'locator'->'source') = 'string' THEN x.rej->'locator'->>'source' END, 'none') AS located
	FROM requests r
	CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.doc->'rejections') = 'array' THEN r.doc->'rejections' ELSE '[]'::jsonb END) AS x(rej)
	WHERE jsonb_typeof(x.rej) = 'object' AND jsonb_typeof(x.rej->'kind') = 'string' AND x.rej->>'kind' <> 'none'
), dispatches AS (
	SELECT r.gw,
		CASE WHEN jsonb_typeof(x.d->'account_id') = 'number' AND (x.d->>'account_id') ~ '^[0-9]{1,18}$'
			THEN (x.d->>'account_id')::bigint END AS account_id,
		CASE WHEN jsonb_typeof(x.d->'out') = 'object' THEN x.d->'out' END AS out,
		COALESCE(CASE WHEN jsonb_typeof(x.d->'out_state') = 'string' THEN x.d->>'out_state' END, '') AS out_state
	FROM requests r
	CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.doc->'dispatch') = 'array' THEN r.doc->'dispatch' ELSE '[]'::jsonb END) AS x(d)
	WHERE jsonb_typeof(x.d) = 'object'
), sends AS (
	SELECT d.gw, d.out, d.out_state,
		CASE WHEN a.platform IS NULL THEN 'unknown'
			WHEN a.platform IN ('openai', 'anthropic', 'gemini', 'antigravity', 'grok') THEN a.platform
			ELSE 'other' END AS platform
	FROM dispatches d
	LEFT JOIN accounts a ON a.id = d.account_id
), families(family, categories) AS (VALUES
	('reasoning', ARRAY['reasoning', 'grok_reasoning']), ('grok_reasoning', ARRAY['grok_reasoning']),
	('compaction', ARRAY['compaction', 'context_compaction']), ('agent_message', ARRAY['agent_message']),
	('function_output', ARRAY['function_output']), ('collab_call', ARRAY['collab_call']),
	('other_encrypted', ARRAY['other_encrypted']), ('claude_thinking', ARRAY['claude_thinking', 'claude_redacted']),
	('claude_search', ARRAY['claude_search']), ('gemini_signature', ARRAY['gemini_signature'])
), denominators AS (
	SELECT k.platform, k.family,
		COUNT(s.gw) FILTER (WHERE s.out IS NOT NULL AND s.out_state <> 'unknown' AND (f.categories IS NULL OR s.out ?| f.categories)) AS sends,
		COUNT(DISTINCT s.gw) FILTER (WHERE s.out IS NOT NULL AND s.out_state <> 'unknown' AND (f.categories IS NULL OR s.out ?| f.categories)) AS requests,
		COUNT(s.gw) FILTER (WHERE s.out IS NULL OR s.out_state = 'unknown') AS sends_out_unknown,
		COUNT(s.gw) FILTER (WHERE s.out IS NOT NULL AND s.out_state = 'partial' AND f.categories IS NOT NULL AND NOT (s.out ?| f.categories))
			AS sends_undetermined
	FROM (SELECT DISTINCT platform, family FROM rejections) k
	LEFT JOIN families f ON f.family = k.family
	LEFT JOIN sends s ON s.platform = k.platform
	GROUP BY k.platform, k.family
)
SELECT rj.platform, rj.kind, rj.form, rj.family, rj.located,
	COUNT(*) AS rejections,
	COUNT(DISTINCT rj.gw) AS rejected_requests,
	COALESCE(d.sends, 0) AS sends_with_category,
	COALESCE(d.requests, 0) AS requests_with_category,
	COALESCE(d.sends_out_unknown, 0) AS sends_out_unknown,
	COALESCE(d.sends_undetermined, 0) AS sends_undetermined,
	ROUND(COUNT(*)::numeric / NULLIF(d.sends, 0), 6) AS rejections_per_send
FROM rejections rj
LEFT JOIN denominators d ON d.platform = rj.platform AND d.family = rj.family
GROUP BY rj.platform, rj.kind, rj.form, rj.family, rj.located, d.sends, d.requests, d.sends_out_unknown, d.sends_undetermined
ORDER BY rejections DESC, rj.platform, rj.kind, rj.form, rj.family, rj.located;

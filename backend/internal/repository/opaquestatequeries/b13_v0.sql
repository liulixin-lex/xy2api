-- B13: V0 gateway terminal failures and the group comparison caliber, per
-- group, ingress platform, client family and the classified rejection kind;
-- one row per gateway request (a usage row wins over an unbilled row of the
-- same request). Unbilled rows carry no client family (unknown).
-- v0: the shared V0 rule below (also used by b14_logical_turns, so the two
-- series agree): a failed terminal with a rejection of a confirmed kind, from
-- an explicit list. Unconfirmed rejections (the gateway acted on a broad or
-- operator pattern; not a diagnosis) never count as V0: a failure with only
-- those is unconfirmed_failures, in its own row (kind unconfirmed).
-- Redacted-only and canceled requests are separate columns.
-- group_caliber_terminals: every relevant failed terminal of the group:
-- confirmed and unconfirmed rejections (redacted too), protective gateway
-- terminals, requests that ended before any dispatch, in-stream failures;
-- each request once.
-- The per-10k rate of a row divides its V0 count by the exposure of the
-- whole comparison group (group, platform, client family): every request of
-- the group whose census found opaque items, whatever its rejection kind
-- (group_requests_with_opaque). Splitting by kind only splits the
-- numerator. Compare with the entry_count events for coverage
-- (requests_without_record are rows the record did not reach).
WITH rows AS (
	SELECT 'usage'::text AS source, COALESCE(gateway_request_id::text, 'usage:' || id::text) AS gw, created_at, group_id,
		client_family, CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END AS doc
	FROM usage_logs WHERE created_at >= $1 AND created_at < $2
	UNION ALL
	SELECT 'unbilled', request_id::text, created_at, group_id, NULL::text,
		CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END
	FROM gateway_unbilled_requests WHERE created_at >= $1 AND created_at < $2
), requests AS (
	SELECT DISTINCT ON (gw) * FROM rows ORDER BY gw, source = 'usage' DESC, created_at
), facts AS (
	SELECT group_id, COALESCE(client_family, 'unknown') AS client_family, doc,
		COALESCE(CASE WHEN jsonb_typeof(doc->'platform') = 'string' THEN doc->>'platform' END, 'unknown') AS platform,
		COALESCE(CASE WHEN jsonb_typeof(doc->'final'->'outcome') = 'string' THEN doc->'final'->>'outcome' END, 'unknown') AS outcome,
		COALESCE(CASE WHEN jsonb_typeof(doc->'final'->'action') = 'string' THEN doc->'final'->>'action' END, '') IN (
			'compaction_notice', 'compaction_refused', 'current_task_refused', 'opaque_refused', 'gemini_corrupted_refused',
			'gemini_missing_signature_native', 'gemini_missing_signature_bridge', 'grok_compact_as_upstream') AS protective,
		EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(doc->'in') = 'object' THEN doc->'in' ELSE '{}'::jsonb END) e(k, v)
			WHERE e.k <> 'protected' AND COALESCE(CASE WHEN jsonb_typeof(e.v) = 'number' THEN (e.v)::numeric END, 0) > 0) AS with_opaque,
		-- the row's kind: the first confirmed kind; a request with only unconfirmed rejections is its own row (unconfirmed).
		COALESCE((SELECT x.rej->>'kind' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'rejections') = 'array' THEN doc->'rejections' ELSE '[]'::jsonb END) WITH ORDINALITY x(rej, n)
			WHERE jsonb_typeof(x.rej->'kind') = 'string' AND x.rej->>'kind' IN ('ciphertext_unverifiable', 'signature_invalid', 'prefix_mismatch', 'blocks_modified', 'thinking_missing', 'field_misplaced', 'field_unsupported', 'continuation_missing', 'item_missing', 'resource_mismatch', 'structure_dependency', 'relay_owner_busy', 'relay_owner_other', 'reasoning_passback_missing') ORDER BY x.n LIMIT 1),
			(SELECT 'unconfirmed' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'rejections') = 'array' THEN doc->'rejections' ELSE '[]'::jsonb END) x(rej)
			WHERE jsonb_typeof(x.rej->'kind') = 'string' AND x.rej->>'kind' = 'unconfirmed' LIMIT 1)) AS kind,
		-- v0 rule (shared by b13_v0 and b14_logical_turns): a failed terminal with a confirmed rejection, i.e. a kind in the
		-- explicit list of confirmed classifications below (not none, not a relay's redacted wording, not unconfirmed: a
		-- broad or operator pattern the gateway acted on is not a diagnosis; a kind added later stays out until listed).
		COALESCE(CASE WHEN jsonb_typeof(doc->'final'->'outcome') = 'string' THEN doc->'final'->>'outcome' END, 'unknown') IN ('failed', 'failed_after_output')
			AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'rejections') = 'array' THEN doc->'rejections' ELSE '[]'::jsonb END) x(rej)
				WHERE jsonb_typeof(x.rej->'kind') = 'string' AND x.rej->>'kind' IN ('ciphertext_unverifiable', 'signature_invalid', 'prefix_mismatch', 'blocks_modified', 'thinking_missing', 'field_misplaced', 'field_unsupported', 'continuation_missing', 'item_missing', 'resource_mismatch', 'structure_dependency', 'relay_owner_busy', 'relay_owner_other', 'reasoning_passback_missing')) AS v0,
		-- unconfirmed failures: a failed terminal whose rejections are only unconfirmed (reported apart, never V0).
		COALESCE(CASE WHEN jsonb_typeof(doc->'final'->'outcome') = 'string' THEN doc->'final'->>'outcome' END, 'unknown') IN ('failed', 'failed_after_output')
			AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'rejections') = 'array' THEN doc->'rejections' ELSE '[]'::jsonb END) x(rej)
				WHERE jsonb_typeof(x.rej->'kind') = 'string' AND x.rej->>'kind' = 'unconfirmed')
			AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'rejections') = 'array' THEN doc->'rejections' ELSE '[]'::jsonb END) x(rej)
				WHERE jsonb_typeof(x.rej->'kind') = 'string' AND x.rej->>'kind' IN ('ciphertext_unverifiable', 'signature_invalid', 'prefix_mismatch', 'blocks_modified', 'thinking_missing', 'field_misplaced', 'field_unsupported', 'continuation_missing', 'item_missing', 'resource_mismatch', 'structure_dependency', 'relay_owner_busy', 'relay_owner_other', 'reasoning_passback_missing')) AS unconfirmed_failure,
		EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'rejections') = 'array' THEN doc->'rejections' ELSE '[]'::jsonb END) x(rej)
			WHERE jsonb_typeof(x.rej->'kind') = 'string' AND x.rej->>'kind' IN ('ciphertext_unverifiable', 'signature_invalid', 'prefix_mismatch', 'blocks_modified', 'thinking_missing', 'field_misplaced', 'field_unsupported', 'continuation_missing', 'item_missing', 'resource_mismatch', 'structure_dependency', 'relay_owner_busy', 'relay_owner_other', 'reasoning_passback_missing')) AS rejected,
		EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'rejections') = 'array' THEN doc->'rejections' ELSE '[]'::jsonb END) x(rej)
			WHERE jsonb_typeof(x.rej->'kind') = 'string' AND x.rej->>'kind' = 'unconfirmed') AS unconfirmed,
		EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'rejections') = 'array' THEN doc->'rejections' ELSE '[]'::jsonb END) x(rej)
			WHERE jsonb_typeof(x.rej->'kind') = 'string' AND x.rej->>'kind' = 'relay_redacted') AS redacted,
		COALESCE(CASE WHEN jsonb_typeof(doc->'dispatch') = 'array' THEN jsonb_array_length(doc->'dispatch') END, 0) = 0
			AND COALESCE(CASE WHEN jsonb_typeof(doc->'not_sent') = 'number' THEN (doc->'not_sent')::numeric END, 0) > 0 AS local_undispatched,
		EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'dispatch') = 'array' THEN doc->'dispatch' ELSE '[]'::jsonb END) x(d)
			WHERE jsonb_typeof(x.d->'stream_status') = 'string' AND x.d->>'stream_status' IN ('failed', 'error', 'incomplete')) AS stream_failure
	FROM requests
), classified AS (
	SELECT *, outcome IN ('failed', 'failed_after_output') AS failed FROM facts
)
SELECT group_id, platform, client_family, COALESCE(kind, '') AS kind,
	COUNT(*) AS requests,
	COUNT(*) FILTER (WHERE doc IS NULL) AS requests_without_record,
	COUNT(*) FILTER (WHERE with_opaque) AS requests_with_opaque,
	SUM(COUNT(*) FILTER (WHERE with_opaque)) OVER (PARTITION BY group_id, platform, client_family) AS group_requests_with_opaque,
	COUNT(*) FILTER (WHERE v0) AS v0,
	COUNT(*) FILTER (WHERE failed AND redacted AND NOT rejected) AS v0_redacted_only,
	COUNT(*) FILTER (WHERE unconfirmed_failure) AS unconfirmed_failures,
	COUNT(*) FILTER (WHERE outcome = 'canceled' AND (rejected OR redacted OR unconfirmed)) AS canceled_after_rejection,
	COUNT(*) FILTER (WHERE failed AND (rejected OR redacted OR unconfirmed OR protective OR local_undispatched OR stream_failure)) AS group_caliber_terminals,
	COUNT(*) FILTER (WHERE failed AND protective) AS protective_terminals,
	COUNT(*) FILTER (WHERE doc IS NOT NULL AND outcome = 'unknown') AS outcome_unknown,
	ROUND(10000.0 * COUNT(*) FILTER (WHERE v0)
		/ NULLIF(SUM(COUNT(*) FILTER (WHERE with_opaque)) OVER (PARTITION BY group_id, platform, client_family), 0), 2) AS v0_per_10k
FROM classified
GROUP BY group_id, platform, client_family, COALESCE(kind, '')
ORDER BY v0 DESC, group_id NULLS LAST, platform, client_family, kind;

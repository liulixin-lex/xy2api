-- B13 attribution: every failed terminal of the group caliber, attributed
-- exactly once (one row per gateway request), with the rules that also
-- matched. Order of the attribution: a protective behavior the gateway chose
-- wins over a rejection (a vendor rejection, redacted included, or an
-- unconfirmed one: the gateway acted on a broad or operator pattern, which
-- is attributed as unconfirmed_rejection, never as a vendor diagnosis),
-- which wins over a request that ended before any dispatch, which wins over
-- an in-stream failure. The also_* columns say which lower rules matched too
-- (overlap), so a narrower or wider attribution can be recomputed from this
-- output.
WITH rows AS (
	SELECT 'usage'::text AS source, COALESCE(gateway_request_id::text, 'usage:' || id::text) AS gw, created_at, group_id,
		CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END AS doc
	FROM usage_logs WHERE created_at >= $1 AND created_at < $2 AND opaque_state IS NOT NULL
	UNION ALL
	SELECT 'unbilled', request_id::text, created_at, group_id,
		CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END
	FROM gateway_unbilled_requests WHERE created_at >= $1 AND created_at < $2 AND opaque_state IS NOT NULL
), requests AS (
	SELECT DISTINCT ON (gw) * FROM rows WHERE doc IS NOT NULL ORDER BY gw, source = 'usage' DESC, created_at
), facts AS (
	SELECT group_id,
		CASE WHEN jsonb_typeof(doc->'final') = 'object' THEN doc->'final' ELSE '{}'::jsonb END AS f,
		(SELECT x.rej->>'kind' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'rejections') = 'array' THEN doc->'rejections' ELSE '[]'::jsonb END) WITH ORDINALITY x(rej, n)
			WHERE jsonb_typeof(x.rej->'kind') = 'string' AND x.rej->>'kind' <> 'none' ORDER BY x.n DESC LIMIT 1) AS last_kind,
		COALESCE(CASE WHEN jsonb_typeof(doc->'dispatch') = 'array' THEN jsonb_array_length(doc->'dispatch') END, 0) = 0
			AND COALESCE(CASE WHEN jsonb_typeof(doc->'not_sent') = 'number' THEN (doc->'not_sent')::numeric END, 0) > 0 AS local_undispatched,
		EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'dispatch') = 'array' THEN doc->'dispatch' ELSE '[]'::jsonb END) x(d)
			WHERE jsonb_typeof(x.d->'stream_status') = 'string' AND x.d->>'stream_status' IN ('failed', 'error', 'incomplete')) AS stream_failure
	FROM requests
), terminals AS (
	SELECT *,
		CASE WHEN jsonb_typeof(f->'outcome') = 'string' THEN f->>'outcome' END AS outcome,
		CASE WHEN jsonb_typeof(f->'behavior') = 'string' THEN f->>'behavior' END AS behavior,
		COALESCE(CASE WHEN jsonb_typeof(f->'action') = 'string' THEN f->>'action' END, '') AS action,
		COALESCE(CASE WHEN jsonb_typeof(f->'rule_version') = 'number' THEN (f->'rule_version')::numeric END, 0) AS rule_version
	FROM facts
), attributed AS (
	SELECT group_id, outcome, action, rule_version,
		CASE
			WHEN behavior IS NOT NULL AND action <> '' THEN 'behavior:' || behavior
			WHEN last_kind = 'unconfirmed' THEN 'unconfirmed_rejection'
			WHEN last_kind IS NOT NULL THEN 'vendor_rejection:' || last_kind
			WHEN local_undispatched THEN 'local_undispatched'
			WHEN stream_failure THEN 'stream_failure'
		END AS attributed_to,
		behavior IS NOT NULL AND action <> '' AND last_kind IS NOT NULL AS also_vendor_rejection,
		(behavior IS NOT NULL AND action <> '' OR last_kind IS NOT NULL) AND local_undispatched AS also_local_undispatched,
		(behavior IS NOT NULL AND action <> '' OR last_kind IS NOT NULL OR local_undispatched) AND stream_failure AS also_stream_failure
	FROM terminals WHERE outcome IN ('failed', 'failed_after_output')
)
SELECT group_id, attributed_to, action, rule_version, outcome,
	also_vendor_rejection, also_local_undispatched, also_stream_failure, COUNT(*) AS terminals
FROM attributed WHERE attributed_to IS NOT NULL
GROUP BY group_id, attributed_to, action, rule_version, outcome, also_vendor_rejection, also_local_undispatched, also_stream_failure
ORDER BY terminals DESC, group_id NULLS LAST, attributed_to, action, rule_version, outcome;

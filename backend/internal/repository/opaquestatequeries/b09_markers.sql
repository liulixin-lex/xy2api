-- B9: known-marker detection. Hits are only meaningful over requests whose
-- output was scannable; requests that were not scanned and requests without
-- scannable output are reported separately, never as zero hits. Rows
-- without a record are counted as such.
WITH rows AS (
	SELECT 'usage'::text AS source, COALESCE(gateway_request_id::text, 'usage:' || id::text) AS gw, created_at,
		CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END AS doc
	FROM usage_logs WHERE created_at >= $1 AND created_at < $2
	UNION ALL
	SELECT 'unbilled', request_id::text, created_at,
		CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END
	FROM gateway_unbilled_requests WHERE created_at >= $1 AND created_at < $2
), requests AS (
	SELECT DISTINCT ON (gw) gw, doc FROM rows ORDER BY gw, source = 'usage' DESC, created_at
), markers AS (
	SELECT doc,
		CASE WHEN jsonb_typeof(doc->'markers') = 'object' THEN doc->'markers' END AS m
	FROM requests
), flags AS (
	SELECT doc, m,
		COALESCE(CASE WHEN jsonb_typeof(m->'output_scannable') = 'boolean' THEN (m->'output_scannable')::boolean END, false) AS scannable,
		CASE WHEN jsonb_typeof(m->'first_output') = 'number' THEN (m->'first_output')::numeric END AS first_output,
		CASE WHEN jsonb_typeof(m->'in_history') = 'number' THEN (m->'in_history')::numeric END AS in_history,
		CASE WHEN jsonb_typeof(m->'user_quoted') = 'number' THEN (m->'user_quoted')::numeric END AS user_quoted
	FROM markers
)
SELECT
	COUNT(*) FILTER (WHERE doc IS NULL) AS requests_without_record,
	COUNT(*) FILTER (WHERE doc IS NOT NULL AND m IS NULL) AS requests_not_scanned,
	COUNT(*) FILTER (WHERE m IS NOT NULL AND NOT scannable) AS requests_without_scannable_output,
	COUNT(*) FILTER (WHERE scannable) AS requests_scannable,
	COALESCE(SUM(first_output) FILTER (WHERE scannable), 0) AS first_output_hits,
	COALESCE(SUM(in_history) FILTER (WHERE scannable), 0) AS in_history_hits,
	COALESCE(SUM(user_quoted) FILTER (WHERE scannable), 0) AS user_quoted_hits,
	COUNT(*) FILTER (WHERE scannable AND first_output > 0) AS requests_with_first_output_hit
FROM flags;

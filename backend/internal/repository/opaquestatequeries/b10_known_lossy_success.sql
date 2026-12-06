-- B10: known lossy success. A completed request counts as lossy only by the
-- dispatch that delivered it: the dispatch recorded with delivery=completed
-- (its reader established it). Its lossy pre-send steps, the lossy actions
-- applied to its body, its own lossy conversions and the drops its vendor
-- reported. A completed request without such a dispatch is "winner
-- unknown": it is never attributed to its last dispatch. A delivering
-- dispatch whose vendor reported nothing is "vendor consumption unknown",
-- not lossless. The per-dispatch distribution includes undelivered ones.
-- Requests whose inbound census is unknown or partial are counted
-- separately (a record without "in", with "in": null or with in_state
-- unknown is census_unknown); rows without a record too.
-- Lossy pre-send steps: keep in sync with opaquestate.PreStep.Lossy (a unit
-- test compares the lists).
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
), facts AS (
	SELECT gw, doc,
		-- A missing "in" is SQL NULL under jsonb_typeof: it is "not taken".
		COALESCE(jsonb_typeof(doc->'in') = 'object', false) AS census_taken,
		COALESCE(CASE WHEN jsonb_typeof(doc->'in_state') = 'string' THEN doc->>'in_state' END, '') AS census_state,
		EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(doc->'in') = 'object' THEN doc->'in' ELSE '{}'::jsonb END) e(k, v)
			WHERE e.k <> 'protected' AND COALESCE(CASE WHEN jsonb_typeof(e.v) = 'number' THEN (e.v)::numeric END, 0) > 0) AS with_opaque,
		CASE WHEN jsonb_typeof(doc->'final'->'outcome') = 'string' THEN doc->'final'->>'outcome' END AS final_outcome
	FROM requests WHERE doc IS NOT NULL
), entries AS (
	SELECT * FROM facts WHERE with_opaque
), sends AS (
	SELECT e.gw, e.final_outcome,
		jsonb_typeof(x.d->'delivery') = 'string' AND x.d->>'delivery' = 'completed' AS delivering,
		EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(x.d->'pre') = 'object' THEN x.d->'pre' ELSE '{}'::jsonb END) p(k, v)
			WHERE p.k IN ('negative_hit', 'm3_derive', 'gemini_sentinel_bridge', 'gemini_sentinel_native_unknown',
				'gemini_unknown_block_omit', 'claude_firstsend_filter', 'websearch_filter')
			AND COALESCE(CASE WHEN jsonb_typeof(p.v) = 'number' THEN (p.v)::numeric END, 0) > 0) AS lossy_pre,
		EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(x.d->'applied') = 'array' THEN x.d->'applied' ELSE '[]'::jsonb END) a(id)
			JOIN jsonb_array_elements(CASE WHEN jsonb_typeof(e.doc->'actions') = 'array' THEN e.doc->'actions' ELSE '[]'::jsonb END) act(v)
				ON jsonb_typeof(act.v) = 'object' AND act.v->'id' = a.id
			WHERE COALESCE(CASE WHEN jsonb_typeof(act.v->'lossy') = 'boolean' THEN (act.v->'lossy')::boolean END, false)) AS lossy_applied,
		COALESCE(CASE WHEN jsonb_typeof(x.d->'conv') = 'array' THEN jsonb_array_length(x.d->'conv') END, 0) > 0 AS lossy_conv,
		jsonb_typeof(x.d->'vendor_dropped') = 'object' AND x.d->'vendor_dropped' <> '{}'::jsonb AS vendor_dropped,
		jsonb_typeof(x.d->'vendor_dropped') IS DISTINCT FROM 'object' AS vendor_unreported
	FROM entries e
	CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(e.doc->'dispatch') = 'array' THEN e.doc->'dispatch' ELSE '[]'::jsonb END) AS x(d)
	WHERE jsonb_typeof(x.d) = 'object'
), winners AS (
	-- The delivering dispatch of a completed request; when several say so,
	-- the request is lossy if any of them was.
	SELECT gw, bool_or(lossy_pre) AS lossy_pre, bool_or(lossy_applied) AS lossy_applied, bool_or(lossy_conv) AS lossy_conv,
		bool_or(vendor_dropped) AS vendor_dropped, bool_and(vendor_unreported) AS vendor_unreported
	FROM sends WHERE delivering AND final_outcome = 'completed'
	GROUP BY gw
), judged AS (
	SELECT *, lossy_pre OR lossy_applied OR lossy_conv OR vendor_dropped AS lossy FROM winners
)
SELECT
	(SELECT COUNT(*) FROM requests WHERE doc IS NULL) AS requests_without_record,
	(SELECT COUNT(*) FROM facts WHERE NOT census_taken OR census_state = 'unknown') AS census_unknown,
	(SELECT COUNT(*) FROM facts WHERE census_state = 'partial') AS census_partial,
	(SELECT COUNT(*) FROM entries) AS requests_with_opaque_content,
	(SELECT COUNT(*) FROM entries WHERE final_outcome = 'completed') AS completed_requests,
	COUNT(*) AS completed_with_known_winner,
	(SELECT COUNT(*) FROM entries WHERE final_outcome = 'completed') - COUNT(*) AS completed_winner_unknown,
	COUNT(*) FILTER (WHERE lossy) AS known_lossy_completed,
	COUNT(*) FILTER (WHERE lossy_pre) AS by_pre_send_step,
	COUNT(*) FILTER (WHERE lossy_applied) AS by_applied_action,
	COUNT(*) FILTER (WHERE lossy_conv) AS by_conversion,
	COUNT(*) FILTER (WHERE vendor_dropped) AS by_vendor_drop,
	COUNT(*) FILTER (WHERE NOT lossy AND vendor_unreported) AS vendor_consumption_unknown,
	(SELECT COUNT(*) FROM sends) AS sends,
	(SELECT COUNT(*) FROM sends WHERE lossy_pre OR lossy_applied OR lossy_conv OR vendor_dropped) AS lossy_sends
FROM judged;

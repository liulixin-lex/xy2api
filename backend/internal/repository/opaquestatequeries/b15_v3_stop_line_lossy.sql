-- B15: sub-agent dedicated terminations (V3), protective-behavior terminals
-- per group (the stop line counts them per behavior, group and window),
-- shadow exposure upper bounds, budget locks, lossy-grant use and the lossy
-- budget (executed lossy actions per group and action). One row per
-- (metric, group, label); value is a request count (actions: action count).
-- behavior_terminal counts only failed terminals the gateway itself chose
-- (a terminal action with its behavior), not every final that names a
-- behavior. V3: the record carries no parent/child linkage yet, so V3 is
-- counted as unknown. Without confirmation of the root outcome the known
-- completed and interrupted series are unavailable (NULL).
WITH rows AS (
	SELECT 'usage'::text AS source, COALESCE(gateway_request_id::text, 'usage:' || id::text) AS gw, created_at, group_id,
		CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END AS doc
	FROM usage_logs WHERE created_at >= $1 AND created_at < $2 AND opaque_state IS NOT NULL
	UNION ALL
	SELECT 'unbilled', request_id::text, created_at, group_id,
		CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END
	FROM gateway_unbilled_requests WHERE created_at >= $1 AND created_at < $2 AND opaque_state IS NOT NULL
), requests AS (
	SELECT DISTINCT ON (gw) gw, group_id, doc FROM rows WHERE doc IS NOT NULL ORDER BY gw, source = 'usage' DESC, created_at
), finals AS (
	SELECT gw, group_id,
		CASE WHEN jsonb_typeof(doc->'final'->'outcome') = 'string' THEN doc->'final'->>'outcome' END AS outcome,
		CASE WHEN jsonb_typeof(doc->'final'->'behavior') = 'string' THEN doc->'final'->>'behavior' END AS behavior,
		CASE WHEN jsonb_typeof(doc->'final'->'action') = 'string' THEN doc->'final'->>'action' END AS action
	FROM requests
), actions AS (
	SELECT r.gw, r.group_id,
		CASE WHEN jsonb_typeof(x.a->'action') = 'string' THEN x.a->>'action' END AS action,
		COALESCE(CASE WHEN jsonb_typeof(x.a->'reason') = 'string' THEN x.a->>'reason' END, '') AS reason,
		COALESCE(CASE WHEN jsonb_typeof(x.a->'grant_phase') = 'string' THEN x.a->>'grant_phase' END, '') AS grant_phase,
		COALESCE(CASE WHEN jsonb_typeof(x.a->'grant_version') = 'number' THEN (x.a->'grant_version')::numeric END, 0) AS grant_version,
		COALESCE(CASE WHEN jsonb_typeof(x.a->'lossy') = 'boolean' THEN (x.a->'lossy')::boolean END, false) AS lossy
	FROM requests r
	CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.doc->'actions') = 'array' THEN r.doc->'actions' ELSE '[]'::jsonb END) AS x(a)
	WHERE jsonb_typeof(x.a) = 'object'
), shadows AS (
	SELECT r.gw, r.group_id, CASE WHEN jsonb_typeof(x.s->'would') = 'string' THEN x.s->>'would' END AS would
	FROM requests r
	CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.doc->'shadow') = 'array' THEN r.doc->'shadow' ELSE '[]'::jsonb END) AS x(s)
	WHERE jsonb_typeof(x.s) = 'object'
), child_terminals AS (
	SELECT gw, group_id FROM finals WHERE action = 'current_task_refused'
	UNION
	SELECT gw, group_id FROM actions WHERE action = 'current_task_refused'
), child_counts AS (
	SELECT group_id, COUNT(*) AS n FROM child_terminals GROUP BY group_id
)
SELECT v.metric, group_id, '' AS label, v.value
FROM child_counts CROSS JOIN LATERAL (VALUES
	('v3_total', n), ('v3_unknown', n), ('v3_parent_completed', NULL::bigint),
	('v3_interrupted', NULL::bigint)
) v(metric, value)
UNION ALL
SELECT 'behavior_terminal', group_id, behavior, COUNT(*)
FROM finals WHERE behavior IS NOT NULL AND action IS NOT NULL AND outcome IN ('failed', 'failed_after_output')
GROUP BY group_id, behavior
UNION ALL
SELECT 'shadow_exposure', group_id, 'would_' || would, COUNT(DISTINCT gw)
FROM shadows WHERE would IS NOT NULL GROUP BY group_id, would
UNION ALL
SELECT 'budget_locked', group_id, reason, COUNT(*)
FROM actions WHERE action = 'budget_locked' GROUP BY group_id, reason
UNION ALL
SELECT 'lossy_grant_used', group_id, grant_phase || ':v' || grant_version::text, COUNT(*)
FROM actions WHERE action = 'lossy_grant_used' GROUP BY group_id, grant_phase, grant_version
UNION ALL
SELECT 'lossy_action', group_id, action, COUNT(*)
FROM actions WHERE lossy AND action IS NOT NULL GROUP BY group_id, action
ORDER BY metric, group_id NULLS LAST, label;

-- B14: logical-turn proxy chains (V1 and VR). A chain is the requests of one
-- tenant (API key) with the same trusted session digest and the same inbound
-- body digest, in a stable order (start time, then gateway request ID),
-- consecutive requests at most $3 seconds apart. Requests without session
-- evidence (content seed, fallback key, no session) or without a record are
-- never merged: they are unknown, and they stay in the correlatable-share
-- denominator.
-- Every chain is classified exactly once, by its tail (its last request):
--   vr       a failure earlier in the chain and a tail that completed with
--            the response delivered (final.delivery = completed);
--   v1       a tail that failed;
--   tail_canceled / tail_unknown
--            a chain with a failure whose tail was canceled, or whose tail
--            outcome is unknown (neither a recovery nor an interruption);
--   ok       no failure in the chain and a completed tail.
-- A chain that recovers and then fails again is v1, never also vr. Chains
-- after a longer gap on the same key and chains within $3 seconds of the
-- window edges are reported separately (they may continue outside it).
-- v0_requests uses the shared V0 rule of b13_v0 (confirmed kinds only);
-- unconfirmed_failure_requests are the failures with only unconfirmed
-- rejections, never V0.
WITH rows AS (
	SELECT 'usage'::text AS source, COALESCE(gateway_request_id::text, 'usage:' || id::text) AS gw, api_key_id, created_at,
		CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END AS doc
	FROM usage_logs WHERE created_at >= $1 AND created_at < $2
	UNION ALL
	SELECT 'unbilled', request_id::text, api_key_id, created_at,
		CASE WHEN jsonb_typeof(opaque_state) = 'object' THEN opaque_state END
	FROM gateway_unbilled_requests WHERE created_at >= $1 AND created_at < $2
), requests AS (
	SELECT DISTINCT ON (gw) * FROM rows ORDER BY gw, source = 'usage' DESC, created_at
), turns AS (
	SELECT gw, api_key_id, created_at, doc IS NOT NULL AS recorded,
		CASE WHEN jsonb_typeof(doc->'chain'->'session') = 'string' THEN doc->'chain'->>'session' END AS session,
		CASE WHEN jsonb_typeof(doc->'chain'->'body') = 'string' THEN doc->'chain'->>'body' END AS body,
		COALESCE(CASE WHEN jsonb_typeof(doc->'chain'->'trusted') = 'boolean' THEN (doc->'chain'->'trusted')::boolean END, false) AS trusted,
		COALESCE(CASE WHEN jsonb_typeof(doc->'final'->'outcome') = 'string' THEN doc->'final'->>'outcome' END, 'unknown') AS outcome,
		COALESCE(CASE WHEN jsonb_typeof(doc->'final'->'delivery') = 'string' THEN doc->'final'->>'delivery' END, '') AS delivery,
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
		created_at AS at
	FROM requests
), linkable AS (
	SELECT * FROM turns WHERE trusted AND session IS NOT NULL AND body IS NOT NULL
), linked AS (
	SELECT *, LAG(at) OVER w IS NULL OR at - LAG(at) OVER w > make_interval(secs => $3) AS starts,
		LAG(at) OVER w IS NOT NULL AND at - LAG(at) OVER w > make_interval(secs => $3) AS after_gap
	FROM linkable
	WINDOW w AS (PARTITION BY api_key_id, session, body ORDER BY at, gw)
), numbered AS (
	SELECT *, SUM(CASE WHEN starts THEN 1 ELSE 0 END) OVER (PARTITION BY api_key_id, session, body ORDER BY at, gw) AS chain_no
	FROM linked
), chains AS (
	SELECT api_key_id, session, body, chain_no,
		(array_agg(outcome ORDER BY at DESC, gw DESC))[1] AS tail_outcome,
		(array_agg(delivery ORDER BY at DESC, gw DESC))[1] AS tail_delivery,
		bool_or(outcome IN ('failed', 'failed_after_output')) AS any_failure,
		bool_or(after_gap) AS after_gap,
		MIN(at) AS first_at, MAX(at) AS last_at, COUNT(*) AS size
	FROM numbered GROUP BY api_key_id, session, body, chain_no
), classified AS (
	SELECT *,
		CASE
			WHEN tail_outcome IN ('failed', 'failed_after_output') THEN 'v1'
			WHEN any_failure AND tail_outcome = 'completed' AND tail_delivery = 'completed' THEN 'vr'
			WHEN any_failure AND tail_outcome = 'canceled' THEN 'tail_canceled'
			WHEN any_failure THEN 'tail_unknown'
			WHEN tail_outcome = 'completed' THEN 'ok'
			ELSE 'no_failure_unknown_tail'
		END AS class
	FROM chains
)
SELECT
	(SELECT COUNT(*) FROM turns) AS requests,
	(SELECT COUNT(*) FROM turns WHERE NOT recorded) AS requests_without_record,
	(SELECT COUNT(*) FROM turns WHERE recorded AND NOT (trusted AND session IS NOT NULL AND body IS NOT NULL)) AS unknown_requests,
	ROUND((SELECT COUNT(*) FROM linkable)::numeric / NULLIF((SELECT COUNT(*) FROM turns), 0), 4) AS correlatable_share,
	COUNT(*) AS logical_turns,
	COUNT(*) FILTER (WHERE class = 'v1') AS v1,
	COUNT(*) FILTER (WHERE class = 'vr') AS vr,
	COUNT(*) FILTER (WHERE class = 'tail_canceled') AS tail_canceled,
	COUNT(*) FILTER (WHERE class = 'tail_unknown') AS tail_unknown,
	COUNT(*) FILTER (WHERE class = 'ok') AS ok,
	COUNT(*) FILTER (WHERE class = 'no_failure_unknown_tail') AS no_failure_unknown_tail,
	ROUND(10000.0 * COUNT(*) FILTER (WHERE class = 'v1') / NULLIF(COUNT(*), 0), 2) AS v1_per_10k_turns,
	COUNT(*) FILTER (WHERE after_gap) AS chains_after_gap,
	COUNT(*) FILTER (WHERE first_at < $1::timestamptz + make_interval(secs => $3) OR last_at >= $2::timestamptz - make_interval(secs => $3)) AS edge_cut_chains,
	(SELECT COUNT(*) FROM turns WHERE v0) AS v0_requests,
	(SELECT COUNT(*) FROM turns WHERE unconfirmed_failure) AS unconfirmed_failure_requests
FROM classified;

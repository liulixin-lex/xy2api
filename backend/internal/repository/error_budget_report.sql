-- $1 and $2 bound the current window, $3 is the group, $4 optionally
-- identifies the operator's measured reference week for lossy actions.
WITH windows AS (
    SELECT false AS reference, $1::timestamptz AS lo, $2::timestamptz AS hi
    UNION ALL
    SELECT true, $4::timestamptz, $4::timestamptz + interval '168 hours' WHERE $4::timestamptz IS NOT NULL
), rows AS (
    SELECT w.reference, COALESCE(u.gateway_request_id,'usage:' || u.id::text) gw,
           u.api_key_id,u.model, u.client_family, u.created_at, u.opaque_state doc, true billed
    FROM windows w JOIN usage_logs u ON u.created_at>=w.lo AND u.created_at<w.hi AND COALESCE(u.origin_group_id,u.group_id)=$3
    UNION ALL
    SELECT w.reference,u.request_id,u.api_key_id,u.model,NULL,u.created_at,u.opaque_state,false
    FROM windows w JOIN gateway_unbilled_requests u ON u.created_at>=w.lo AND u.created_at<w.hi AND u.group_id=$3
), req AS (
    SELECT DISTINCT ON(reference,gw) * FROM rows ORDER BY reference,gw,billed DESC,created_at
), linked AS (
    SELECT gw,api_key_id,created_at,doc#>>'{chain,session}' sess,doc#>>'{chain,body}' body
    FROM req WHERE NOT reference AND doc#>'{chain,trusted}'='true'::jsonb
      AND jsonb_typeof(doc#>'{chain,session}')='string' AND jsonb_typeof(doc#>'{chain,body}')='string'
), gaps AS (
    SELECT *,lag(created_at) OVER(PARTITION BY api_key_id,sess,body ORDER BY created_at,gw) prior FROM linked
), chains AS (
    SELECT *,sum(CASE WHEN prior IS NULL OR created_at-prior>interval '300 seconds' THEN 1 ELSE 0 END)
    OVER(PARTITION BY api_key_id,sess,body ORDER BY created_at,gw) chain_no FROM gaps
), assignments AS (
    SELECT gw,created_at,model,coalesce(client_family,'unknown') AS client_family,
           a->>'experiment' experiment, a->>'rule_version' rule_version,
           CASE a->>'bucket' WHEN 'trial' THEN 'trial' ELSE 'control' END arm,
           doc->'final'->>'outcome' outcome,
           doc->'final'->>'action'='current_task_refused' OR
             EXISTS (SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'actions')='array' THEN doc->'actions' END) act WHERE act->>'action'='current_task_refused') child
    FROM req CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'assignments')='array' THEN doc->'assignments' END) a
    WHERE NOT reference AND a->>'bucket' IN ('trial','control','holdout')
), chain_width AS (
    SELECT api_key_id,sess,body,chain_no,count(*) width FROM chains GROUP BY api_key_id,sess,body,chain_no
), assigned_chains AS (
    SELECT c.api_key_id,c.sess,c.body,c.chain_no,a.experiment,min(a.model) model,min(a.client_family) client_family,min(a.arm) arm,min(a.rule_version) rule_version,
           (array_agg(a.outcome ORDER BY a.created_at DESC,a.gw DESC))[1] tail,bool_or(a.child) child
    FROM chains c JOIN chain_width w USING(api_key_id,sess,body,chain_no) JOIN assignments a USING(gw)
    GROUP BY c.api_key_id,c.sess,c.body,c.chain_no,a.experiment,w.width
    HAVING count(*)=w.width AND count(DISTINCT a.arm)=1 AND count(DISTINCT a.model)=1
       AND count(DISTINCT a.client_family)=1 AND count(DISTINCT a.rule_version)=1
       AND min(a.created_at)>=$1+interval '300 seconds' AND max(a.created_at)<$2-interval '300 seconds'
), arm_counts AS (
    SELECT 'requests' AS unit,model,client_family,experiment,rule_version,arm,count(*) n,
           count(*) FILTER (WHERE outcome IN ('failed','failed_after_output') AND NOT coalesce(child,false)) failures,
           count(*) FILTER (WHERE child) child_terminals,
           count(*) FILTER (WHERE outcome='canceled') canceled,
           count(*) FILTER (WHERE outcome='unknown' OR outcome IS NULL) unknown
    FROM assignments GROUP BY model,client_family,experiment,rule_version,arm
    UNION ALL
    SELECT 'comparable_logical_turns',model,client_family,experiment,rule_version,arm,count(*),
           count(*) FILTER(WHERE tail IN ('failed','failed_after_output') AND NOT coalesce(child,false)),
           count(*) FILTER(WHERE child),count(*) FILTER(WHERE tail='canceled'),count(*) FILTER(WHERE tail IS NULL OR tail='unknown')
    FROM assigned_chains GROUP BY model,client_family,experiment,rule_version,arm
), rates AS (
    SELECT *, failures::numeric/n AS rate FROM arm_counts
), intervals AS (
    SELECT *, (rate+1.96^2/(2*n))/(1+1.96^2/n) AS center,
           1.96*sqrt(rate*(1-rate)/n+1.96^2/(4*n::numeric*n))/(1+1.96^2/n) AS radius
    FROM rates
), comparisons AS (
    SELECT unit,model,client_family,experiment,rule_version,jsonb_object_agg(arm,
           jsonb_build_object('exposures',n,'failures',failures,'canceled',canceled,'unknown',unknown,'v3',child_terminals)) arms,
           10000*(max(rate) FILTER(WHERE arm='trial')-max(rate) FILTER(WHERE arm='control')) AS delta_per_10k,
           10000*(max(center-radius) FILTER(WHERE arm='trial')-max(center+radius) FILTER(WHERE arm='control')) AS delta_low,
           10000*(max(center+radius) FILTER(WHERE arm='trial')-max(center-radius) FILTER(WHERE arm='control')) AS delta_high
    FROM intervals GROUP BY unit,model,client_family,experiment,rule_version
), actual AS (
    SELECT reference,gw,a->>'action' code,
           CASE WHEN jsonb_typeof(a->'count')='number' THEN (a->>'count')::numeric ELSE 1 END n
    FROM req CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'actions')='array' THEN doc->'actions' END) a
    WHERE a->'lossy'='true'::jsonb
), grant_edits AS (
    SELECT a->>'action' category,a->>'grant_version' version,
        CASE WHEN dispatch->>'delivery'='completed' THEN 'delivered'
             WHEN dispatch->>'delivery' IN ('none','headers_committed','semantic_output') THEN 'attempt_undelivered'
             WHEN dispatch IS NULL AND doc->>'record'='complete' THEN 'pre_delete'
             ELSE 'unknown' END phase
    FROM req CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'actions')='array' THEN doc->'actions' END) a
    LEFT JOIN LATERAL (
        SELECT d AS dispatch FROM jsonb_array_elements(CASE WHEN jsonb_typeof(doc->'dispatch')='array' THEN doc->'dispatch' END) d
        WHERE jsonb_typeof(d->'applied')='array' AND d->'applied' ? (a->>'id')
        ORDER BY (d->>'delivery'='completed') DESC NULLS LAST LIMIT 1
    ) carried ON true
    WHERE NOT reference AND a->>'action' IN ('compaction_omit','m3_marker_current_task')
        AND CASE WHEN jsonb_typeof(a->'grant_version')='number' THEN (a->>'grant_version')::numeric>0 END
), grant_counts AS (
    SELECT category,version,phase,count(*) uses FROM grant_edits GROUP BY category,version,phase
), families AS (
    SELECT * FROM (VALUES ('reasoning_omit',ARRAY['reasoning','grok_reasoning']),
        ('compaction_omit',ARRAY['compaction','context_compaction']),('compaction_omit_informed',ARRAY['compaction','context_compaction']),
        ('m3_marker',ARRAY['agent_message','function_output']),('m3_marker_current_task',ARRAY['agent_message','function_output']),
        ('claude_retry_text',ARRAY['claude_thinking','claude_redacted']),('claude_late_retry_text',ARRAY['claude_thinking','claude_redacted']),
        ('claude_drop_suffix',ARRAY['claude_thinking','claude_redacted']),('claude_drop_block',ARRAY['claude_thinking','claude_redacted']),
        ('claude_to_text',ARRAY['claude_thinking','claude_redacted']),('claude_tool_text',ARRAY['claude_thinking','claude_redacted']),
        ('grok_compact_truncated',ARRAY['grok_reasoning']),('grok_compact_nonterminal',ARRAY['grok_reasoning'])
    ) AS f(code,categories)
), denominators AS (
    SELECT f.code,count(*) exposure FROM families f JOIN req r ON NOT reference AND EXISTS (
        SELECT FROM unnest(f.categories) c WHERE CASE WHEN jsonb_typeof(doc->'in'->c)='number' THEN (doc->'in'->>c)::numeric>0 END
    ) GROUP BY f.code
), loss_counts AS (
    SELECT code,coalesce(sum(n) FILTER(WHERE NOT reference),0) actions,
           count(DISTINCT gw) FILTER(WHERE NOT reference) affected_requests,
           coalesce(sum(n) FILTER(WHERE reference),0) reference_actions FROM actual GROUP BY code
), losses AS (
    SELECT code,actions,affected_requests,exposure,
           affected_requests::numeric/nullif(exposure,0) AS affected_share,
           CASE WHEN $4 IS NOT NULL AND EXISTS(SELECT FROM req WHERE reference AND doc IS NOT NULL) THEN reference_actions END baseline_actions,
           CASE WHEN $4 IS NULL OR NOT EXISTS(SELECT FROM req WHERE reference AND doc IS NOT NULL) THEN NULL
                WHEN reference_actions=0 THEN actions>=20 ELSE actions>1.5*reference_actions END alert
    FROM loss_counts LEFT JOIN denominators USING(code)
)
SELECT jsonb_build_object(
  'comparison',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY model,client_family,experiment,rule_version) FROM comparisons c),'[]'),
  'grant_usage',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY category,version,phase) FROM grant_counts g),'[]'),
  'lossy',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY code) FROM losses l),'[]'),
  'linkable_requests',(SELECT count(*) FROM linked),
  'persisted_requests',(SELECT count(*) FROM req WHERE NOT reference),
  'requests_with_record',(SELECT count(*) FROM req WHERE NOT reference AND jsonb_typeof(doc)='object')
)

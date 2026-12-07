-- B13 parallel series: requests whose ops error rows match the historical
-- opaque-state text predicates (before the record existed), one count per
-- gateway request. Authentication and request-signature errors are not
-- opaque-state rejections. This is a text-predicate series only: it does
-- not apply the downstream status or failure-frame criteria and sees only
-- requests that produced an error row, so it is not a recomputation of
-- historical terminals; compare its trend with b13_v0 over the same window.
WITH e AS (
	SELECT COALESCE(NULLIF(gateway_request_id, ''), 'row:' || id::text) AS gw,
		lower(concat_ws(' ', provider_error_code, error_message, upstream_error_message, error_body, upstream_error_detail,
			(SELECT string_agg(concat_ws(' ', x->>'message', x->>'detail', x->>'upstream_response_body'), ' ')
			FROM jsonb_array_elements(CASE WHEN jsonb_typeof(upstream_errors) = 'array' THEN upstream_errors ELSE '[]'::jsonb END) x))) AS b
	FROM ops_error_logs WHERE created_at >= $1 AND created_at < $2
), f AS (
	SELECT gw,
		b ~ 'invalid `?signature`? in `?thinking`? block' OR b ~ 'bound to a different conversation|prefix_mismatch|prefix mismatch'
			OR b ~ '(thinking|redacted_thinking).{0,150}cannot be modified' OR b ~ 'expected.{0,24}(thinking|redacted_thinking)'
			OR b ~ '(thinking.{0,30}signature.{0,30}(field required|missing|required field))|(missing|required).{0,30}signature.{0,24}thinking' AS claude,
		b ~ 'invalid_encrypted_content|encrypted_context_invalid|encrypted_content_rejected|compaction_decode_error|encrypted content is invalid for this conversation|function.{0,50}output.{0,100}could not be decrypted|could not be verified.{0,80}encrypted|encrypted.{0,180}could not be verified' AS openai,
		b ~ '(unsupported parameter.{0,5}thoughtsignature|unknown name.{0,12}thoughtsignature|corrupted thought signature)' AS gemini,
		b LIKE '%upstream encrypted content error%' AS redacted,
		b ~ 'signaturedoesnotmatch|invalidsignatureexception|request signature we calculated|invalid api key|authentication_error' AS auth
	FROM e
), per_request AS (
	SELECT gw, bool_or(claude) AS claude, bool_or(openai) AS openai, bool_or(gemini) AS gemini,
		bool_or(redacted) AS redacted, bool_or(auth) AS auth
	FROM f GROUP BY gw
)
SELECT
	COUNT(*) FILTER (WHERE (claude OR openai OR gemini) AND NOT auth) AS v0_requests,
	COUNT(*) FILTER (WHERE openai AND NOT auth) AS openai,
	COUNT(*) FILTER (WHERE claude AND NOT auth) AS claude,
	COUNT(*) FILTER (WHERE gemini AND NOT auth) AS gemini,
	COUNT(*) FILTER (WHERE redacted AND NOT (claude OR openai OR gemini)) AS redacted_only
FROM per_request;

package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

// This is build_compaction_prompt(None, false) from grok-build. Grok does not
// expose an OpenAI-compatible /responses/compact endpoint, so compacting is a
// normal Responses turn whose final user item asks the model to summarize.
const grokCompactSummaryPrompt = `Your task is to produce a faithful, concise summary of the conversation so far so that a successor assistant can continue the work seamlessly after the earlier turns are discarded. The successor will see the user's original query plus this summary. Capture what is needed to continue — the user's explicit requests, your most recent actions, key technical details, file paths, commands, configuration, and architectural decisions — but be economical: prefer tight prose and short references over long verbatim dumps, and do not pad. A focused summary that fits is far more useful than an exhaustive one that gets cut off, so aim for at most a few thousand words.

CRITICAL: If earlier turns include a prior compaction summary (marked with <conversation_summary> tags or a "This session is being continued" preamble), treat it as authoritative for the early history and carry its still-relevant information forward into your new summary so nothing important is lost across successive compactions.

Think through the conversation in your private reasoning before writing; do NOT emit a separate analysis block. Output the final summary inside a single <summary>...</summary> block, organized into the following numbered sections. Include every section heading even if a section is empty (write "None" in that case):

1. Primary Request and Intent: All of the user's explicit requests and their underlying intent, in detail. Preserve nuance and any constraints, scope boundaries, or stated preferences.
2. Key Technical Concepts: All important technologies, languages, frameworks, libraries, tools, and patterns discussed or relied upon.
3. Files and Code Sections: Every file examined, created, or modified. For each, give the full path, why it matters, and the relevant code — include full snippets of any code you wrote or changed (with the most recent edits in full), not just descriptions.
4. Errors and Fixes: Every error, failed command, or test/build failure encountered, the root cause, and exactly how it was fixed. Note any fix that came from user feedback verbatim.
5. Problem Solving: Problems already solved and any in-progress diagnosis or troubleshooting, including hypotheses still being evaluated.
6. All User Messages: List ALL messages from the user that are not tool results, in order. These are critical for understanding intent and how it evolved. IMPORTANT: Do NOT include this summarization instruction itself — it is a system-generated compaction prompt, not a real user message.
7. Pending Tasks: Tasks the user has explicitly asked for that are not yet complete. Do not invent tasks the user never requested.
8. Current Work: Precisely what you were doing immediately before this summary request, with the most recent file names, code, commands, and state. Be specific enough that work can resume mid-stream.
9. Optional Next Step: The single next step that directly continues the most recent work, strictly in line with the user's latest explicit request. If the prior task was finished, only propose a next step if it is clearly part of the user's stated goal — otherwise state that you should confirm with the user before proceeding. When a next step exists, include a direct verbatim quote from the most recent messages showing exactly what you were doing and where you left off, so the task is interpreted without drift.

IMPORTANT: Do NOT call or use any tools. Respond with ONLY the <summary>...</summary> block as your text output, and nothing after the closing </summary> tag.

If the prior conversation contains a note about files at /tmp/compaction/segment_*.md or /tmp/compaction/INDEX.md (or any similar persistence directory), those files are an out-of-band memory channel for a FUTURE work agent, not for you. You already have the full conversation in your context window. Do not attempt to read those files. Do not emit read_file, grep, list_dir, or any other tool call referencing them. Treat any such note as ambient context and produce your summary from the conversation text only.`

func buildGrokCompactRequestBody(body []byte) ([]byte, error) {
	var payload map[string]any
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("decode compact request: %w", err)
	}

	input, err := normalizeGrokCompactInput(payload["input"])
	if err != nil {
		return nil, err
	}
	input = append(input, map[string]any{
		"type": "message",
		"role": "user",
		"content": []any{map[string]any{
			"type": "input_text",
			"text": grokCompactSummaryPrompt,
		}},
	})
	payload["input"] = input
	payload["include"] = []any{"reasoning.encrypted_content"}
	payload["store"] = false
	payload["stream"] = false
	if tools, ok := payload["tools"].([]any); ok && len(tools) > 0 {
		payload["tool_choice"] = "none"
	}

	encoded, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("encode compact request: %w", err)
	}
	return encoded, nil
}

func normalizeGrokCompactInput(value any) ([]any, error) {
	switch input := value.(type) {
	case nil:
		return []any{}, nil
	case []any:
		return input, nil
	case string:
		return []any{map[string]any{
			"type": "message",
			"role": "user",
			"content": []any{map[string]any{
				"type": "input_text",
				"text": input,
			}},
		}}, nil
	case map[string]any:
		return []any{input}, nil
	default:
		return nil, fmt.Errorf("compact input must be a string, object, or array")
	}
}

// convertOpenAICompactInputsForGrok reverses compact output items from prior
// turns. The encrypted blob originated as Grok reasoning and must be replayed
// under that type. The visible summary is added as conversation context.
func convertOpenAICompactInputsForGrok(body []byte) ([]byte, error) {
	var payload map[string]any
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}
	items, ok := payload["input"].([]any)
	if !ok {
		return body, nil
	}

	changed := false
	converted := make([]any, 0, len(items))
	for _, raw := range items {
		item, ok := raw.(map[string]any)
		if !ok || !isOpenAICompactionType(stringValue(item["type"])) {
			converted = append(converted, raw)
			continue
		}
		changed = true
		if encrypted := stringValue(item["encrypted_content"]); strings.TrimSpace(encrypted) != "" {
			converted = append(converted, map[string]any{
				"type":              "reasoning",
				"summary":           []any{},
				"encrypted_content": encrypted,
			})
		}
		if summary := compactSummaryText(item["summary"]); summary != "" {
			converted = append(converted, map[string]any{
				"type": "message",
				"role": "user",
				"content": []any{map[string]any{
					"type": "input_text",
					"text": "<conversation_summary>\n" + summary + "\n</conversation_summary>",
				}},
			})
		}
	}
	if !changed {
		return body, nil
	}
	payload["input"] = converted
	encoded, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	return encoded, nil
}

func decodeGrokCompactResponse(body []byte) (map[string]any, error) {
	var response map[string]any
	if err := json.Unmarshal(body, &response); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}
	return response, nil
}

func grokCompactUsesUpstreamStatus(ctx context.Context) bool {
	if ctx == nil {
		return false
	}
	var settings *resilience.Settings
	if turn := resilience.OpaqueTurnFrom(ctx); turn != nil {
		settings = turn.Settings()
	} else if state := resilience.StateFrom(ctx); state != nil {
		settings = state.CollabSettingsSnapshot()
	} else {
		settings = resilience.Current()
	}
	if settings == nil {
		return false
	}
	// Without group overrides the immutable snapshot already has the answer.
	if len(settings.EncryptedState.GroupOverrides) == 0 {
		return settings.EncryptedState.GrokCompactFailedStatus == resilience.GrokCompactAsUpstream
	}
	return resilience.EncryptedStateFrom(ctx).GrokCompactFailedStatus == resilience.GrokCompactAsUpstream
}

type grokCompactLegacyDelivery struct {
	reason    opaquestate.ActionReason
	discarded int
}

func prepareGrokCompactLegacyResponse(body []byte) ([]byte, grokCompactLegacyDelivery, error) {
	response, err := decodeGrokCompactResponse(body)
	if err != nil {
		return nil, grokCompactLegacyDelivery{}, err
	}
	delivery := grokCompactLegacyDelivery{reason: grokCompactNonterminalReason(stringValue(response["status"]))}
	converted, err := encodeGrokCompactResult(response, false, &delivery.discarded)
	return converted, delivery, err
}

func grokCompactNonterminalReason(status string) opaquestate.ActionReason {
	switch status {
	case "failed", "cancelled", "canceled":
		return opaquestate.ReasonUpstreamFailed
	case "incomplete":
		return opaquestate.ReasonUpstreamIncomplete
	case "in_progress":
		return opaquestate.ReasonMissingStatus
	default:
		return opaquestate.ActionReason{}
	}
}

// Both carriers must supply the same completed terminal and an installable
// checkpoint. Reasoning item status is optional on the wire.
func prepareGrokCompactUpstreamResponse(status int, body []byte) ([]byte, opaquestate.ActionReason, int) {
	root := gjson.ParseBytes(body)
	if !root.IsObject() || responsesOpaqueDuplicateKey(root) {
		return body, opaquestate.ReasonMissingStatus, 0
	}
	if reason := grokCompactNonterminalReason(root.Get("status").Str); !reason.IsZero() {
		return body, reason, 0
	}
	if status < 200 || status >= 300 {
		return body, opaquestate.ReasonUpstreamFailed, 0
	}
	if root.Get("status").Type != gjson.String || root.Get("status").Str != "completed" || grokCompactPresent(root.Get("error")) || grokCompactPresent(root.Get("incomplete_details")) {
		return body, opaquestate.ReasonMissingStatus, 0
	}
	output := root.Get("output")
	if !output.IsArray() {
		return body, opaquestate.ReasonNoArtifact, 0
	}
	var checkpoint, reasoning gjson.Result
	checkpoints := 0
	for _, item := range output.Array() {
		if responsesOpaqueDuplicateKey(item) {
			return body, opaquestate.ReasonNoArtifact, 0
		}
		switch item.Get("type").Str {
		case "compaction", "compaction_summary":
			checkpoint, checkpoints = item, checkpoints+1
		case "reasoning":
			if strings.TrimSpace(item.Get("encrypted_content").Str) != "" {
				reasoning = item
			}
		}
	}
	if checkpoints > 0 {
		if checkpoints == 1 && grokCompactUsableArtifact(checkpoint) {
			return body, opaquestate.ActionReason{}, 0
		}
		return body, opaquestate.ReasonNoArtifact, 0
	}
	if !grokCompactUsableArtifact(reasoning) {
		return body, opaquestate.ReasonNoArtifact, 0
	}
	response, err := decodeGrokCompactResponse(body)
	if err != nil {
		return body, opaquestate.ReasonNoArtifact, 0
	}
	discarded := 0
	converted, err := encodeGrokCompactResult(response, true, &discarded)
	if err != nil {
		return body, opaquestate.ReasonNoArtifact, 0
	}
	return converted, opaquestate.ActionReason{}, discarded
}

func grokCompactPresent(value gjson.Result) bool {
	return value.Exists() && value.Type != gjson.Null
}

func grokCompactUsableArtifact(item gjson.Result) bool {
	status := item.Get("status")
	return strings.TrimSpace(item.Get("encrypted_content").Str) != "" &&
		(!grokCompactPresent(status) || status.Str == "completed")
}

func recordGrokCompactTruncation(ctx context.Context, discarded int) {
	if discarded > 0 {
		opaquestate.FromContext(ctx).RecordAction(opaquestate.Action{
			Code: opaquestate.ActionGrokCompactTruncated, Scope: opaquestate.ScopeRequest, Count: discarded,
		})
	}
}

func grokCompactSSEFailureBody(payload []byte) []byte {
	body := []byte(`{"status":"failed"}`)
	if response := gjson.GetBytes(payload, "response"); response.IsObject() {
		body = []byte(response.Raw)
		if grokCompactPresent(response.Get("error")) {
			return body
		}
	}
	if failure := openAIStreamErrorObject(payload); failure.IsObject() {
		body, _ = sjson.SetRawBytes(body, "error", []byte(failure.Raw))
	}
	return body
}

func (s *OpenAIGatewayService) writeGrokCompactUpstreamFailure(resp *http.Response, c *gin.Context, account *Account, body []byte, reason opaquestate.ActionReason) error {
	ctx := c.Request.Context()
	recordGrokCompactResult(ctx, opaquestate.ActionGrokCompactAsUpstream, reason)
	projection := opaquestate.ProjectUpstreamError(body, opaquestate.DigesterFromContext(ctx))
	diagnostic := fmt.Sprintf("Grok compact failed (%s, %s, %s)", reason.String(), projection.Parse.String(), projection.Code.String())
	const status = http.StatusBadGateway
	setOpsUpstreamError(c, status, diagnostic, "")
	MarkOpsProjectedFailure(c, diagnostic)

	message := grokCompactFailureMessage(body, reason)
	StopOpenAICompactSSEKeepaliveCommitted(c)
	s.writeOpenAIAggregateHeaders(resp, c, account)
	if openAICompactClientWantsStream(c) {
		eventType := "response.failed"
		upstreamStatus := gjson.GetBytes(body, "status").Str
		if reason == opaquestate.ReasonUpstreamIncomplete {
			eventType = "response.incomplete"
		} else {
			switch upstreamStatus {
			case "failed", "cancelled", "canceled":
			default:
				body, _ = sjson.SetBytes(body, "status", "failed")
			}
			if gjson.GetBytes(body, "error.message").Str == "" {
				body, _ = sjson.SetBytes(body, "error.message", message)
			}
		}
		if writeGrokCompactSSEBridge(c, http.StatusOK, body, eventType) {
			MarkOpsStreamFailure(c, "upstream_error", "", diagnostic, status)
			return errors.New(diagnostic)
		}
	}

	code := gjson.GetBytes(body, "error.code").String()
	errType := "upstream_error"
	if code != "" {
		errType = "server_error"
	}
	WriteTargetProtocolError(c, PreOutputProtocolResponses, status, errType, code, "", message)
	return errors.New(diagnostic)
}

func grokCompactFailureMessage(body []byte, reason opaquestate.ActionReason) string {
	for _, path := range []string{"error.message", "incomplete_details.reason", "cancellation_details.reason", "cancel_reason", "reason", "message"} {
		if value := gjson.GetBytes(body, path); value.Type == gjson.String && strings.TrimSpace(value.Str) != "" {
			return value.Str
		}
	}
	switch reason {
	case opaquestate.ReasonUpstreamIncomplete:
		return "Upstream compact response is incomplete"
	case opaquestate.ReasonMissingStatus:
		return "Upstream compact response has no consistent completed status"
	case opaquestate.ReasonNoArtifact:
		return "Upstream compact response has no usable checkpoint"
	default:
		return "Upstream compact response failed"
	}
}

func recordGrokCompactResult(ctx context.Context, code opaquestate.ActionCode, reason opaquestate.ActionReason) {
	opaquestate.FromContext(ctx).RecordAction(opaquestate.Action{
		Code: code, Scope: opaquestate.ScopeRequest, Count: 1, Reason: reason,
	})
}

func recordGrokCompactLegacyRewrite(ctx context.Context, reason opaquestate.ActionReason) {
	defer func() { _ = recover() }()
	rec := opaquestate.FromContext(ctx)
	rec.RecordShadow(opaquestate.Shadow{Policy: opaquestate.PolicyGrokCompactFailedStatus, Would: opaquestate.WouldFailGrokCompact})
	recordGrokCompactResult(ctx, opaquestate.ActionGrokCompactNonterminal, reason)
}

func encodeGrokCompactResult(response map[string]any, preserveCiphertext bool, discarded *int) ([]byte, error) {
	output, ok := response["output"].([]any)
	if !ok {
		return nil, fmt.Errorf("response has no output array")
	}

	var encrypted string
	var summaryParts []string
	for _, raw := range output {
		item, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		kind := stringValue(item["type"])
		if !preserveCiphertext {
			kind = strings.TrimSpace(kind)
		}
		switch kind {
		case "reasoning":
			raw := stringValue(item["encrypted_content"])
			if value := strings.TrimSpace(raw); value != "" {
				if encrypted != "" && discarded != nil {
					*discarded = *discarded + 1
				}
				encrypted = value
				if preserveCiphertext {
					encrypted = raw
				}
			}
		case "message":
			if content, ok := item["content"].([]any); ok {
				for _, rawContent := range content {
					part, ok := rawContent.(map[string]any)
					if !ok {
						continue
					}
					if text := strings.TrimSpace(stringValue(part["text"])); text != "" {
						summaryParts = append(summaryParts, text)
					}
				}
			}
		}
	}
	if encrypted == "" {
		return nil, fmt.Errorf("response has no reasoning.encrypted_content")
	}

	compactItem := map[string]any{
		"id":                "cmp_" + strings.ReplaceAll(uuid.NewString(), "-", ""),
		"type":              "compaction",
		"status":            "completed",
		"encrypted_content": encrypted,
	}
	if summary := strings.TrimSpace(strings.Join(summaryParts, "\n")); summary != "" {
		compactItem["summary"] = []any{map[string]any{
			"type": "summary_text",
			"text": summary,
		}}
	}
	response["output"] = []any{compactItem}
	response["status"] = "completed"
	delete(response, "output_text")

	encoded, err := json.Marshal(response)
	if err != nil {
		return nil, fmt.Errorf("encode compact response: %w", err)
	}
	return encoded, nil
}

func compactSummaryText(value any) string {
	parts, ok := value.([]any)
	if !ok {
		return ""
	}
	texts := make([]string, 0, len(parts))
	for _, raw := range parts {
		part, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		if text := strings.TrimSpace(stringValue(part["text"])); text != "" {
			texts = append(texts, text)
		}
	}
	return strings.Join(texts, "\n")
}

func isOpenAICompactionType(value string) bool {
	switch strings.TrimSpace(value) {
	case "compaction", "compaction_summary":
		return true
	default:
		return false
	}
}

func stringValue(value any) string {
	text, _ := value.(string)
	return text
}

package apicompat

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// Encrypted-only reasoning items (empty summary + opaque encrypted_content,
// e.g. after codex remote compaction) carry no plaintext the bridge can map to
// reasoning_content. The gateway-side cache keyed by reasoning item id restores
// it; without the restore, DeepSeek thinking mode rejects the history with 400
// "The `reasoning_content` in the thinking mode must be passed back to the API".
func TestResponsesToChat_ReasoningCacheLookup_RestoresEncryptedOnlyItem(t *testing.T) {
	req := &ResponsesRequest{
		Model: "deepseek-reasoner",
		Input: json.RawMessage(`[
			{"type":"reasoning","id":"item_enc1","summary":[],"encrypted_content":"opaque"},
			{"type":"function_call","call_id":"call_1","name":"get_value","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_1","output":"ok"},
			{"type":"message","role":"user","content":[{"type":"input_text","text":"go on"}]}
		]`),
	}

	out, err := ResponsesToChatCompletionsRequestWithOptions(req, &ResponsesToChatOptions{
		LoadReasoningContent: func(ids []string) map[string]string {
			require.Equal(t, []string{"item_enc1"}, ids)
			return map[string]string{"item_enc1": "cached thinking"}
		},
	})
	require.NoError(t, err)
	require.Len(t, out.Messages, 3)
	require.Equal(t, "assistant", out.Messages[0].Role)
	require.Equal(t, "cached thinking", out.Messages[0].ReasoningContent)
	require.Len(t, out.Messages[0].ToolCalls, 1)
	require.Equal(t, "call_1", out.Messages[0].ToolCalls[0].ID)
	require.Equal(t, "tool", out.Messages[1].Role)
	require.Equal(t, "user", out.Messages[2].Role)
}

// A cache miss keeps the original behavior: no reasoning_content, no error.
func TestResponsesToChat_ReasoningCacheLookup_MissKeepsOriginalBehavior(t *testing.T) {
	req := &ResponsesRequest{
		Model: "deepseek-reasoner",
		Input: json.RawMessage(`[
			{"type":"reasoning","id":"item_unknown","summary":[],"encrypted_content":"opaque"},
			{"type":"function_call","call_id":"call_1","name":"get_value","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_1","output":"ok"},
			{"type":"message","role":"user","content":[{"type":"input_text","text":"go on"}]}
		]`),
	}

	out, err := ResponsesToChatCompletionsRequestWithOptions(req, &ResponsesToChatOptions{
		LoadReasoningContent: func([]string) map[string]string { return nil },
	})
	require.NoError(t, err)
	require.Len(t, out.Messages, 3)
	require.Empty(t, out.Messages[0].ReasoningContent)

	// Nil options (legacy path) behaves identically.
	legacy, err := ResponsesToChatCompletionsRequest(req)
	require.NoError(t, err)
	require.Equal(t, out.Messages, legacy.Messages)
}

// Plaintext summary wins and the cache lookup is not consulted.
func TestResponsesToChat_ReasoningCacheLookup_PlaintextPreferred(t *testing.T) {
	req := &ResponsesRequest{
		Model: "deepseek-reasoner",
		Input: json.RawMessage(`[
			{"type":"reasoning","id":"item_plain","summary":[{"type":"summary_text","text":"plain thinking"}]},
			{"type":"function_call","call_id":"call_1","name":"get_value","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_1","output":"ok"},
			{"type":"message","role":"user","content":[{"type":"input_text","text":"go on"}]}
		]`),
	}

	lookupCalled := false
	out, err := ResponsesToChatCompletionsRequestWithOptions(req, &ResponsesToChatOptions{
		LoadReasoningContent: func([]string) map[string]string {
			lookupCalled = true
			return map[string]string{"item_plain": "cached thinking"}
		},
	})
	require.NoError(t, err)
	require.Len(t, out.Messages, 3)
	require.Equal(t, "plain thinking", out.Messages[0].ReasoningContent)
	require.False(t, lookupCalled, "plaintext summary present → cache lookup must not run")
}

// DeepSeek emits reasoning only once per turn; chained tool calls
// (reasoning → call A → output A → call B) have no reasoning item before call
// B. The turn's reasoning must be replayed on B's assistant message, otherwise
// DeepSeek thinking mode 400s the history ("reasoning_content ... must be
// passed back"). Reproduced from a real codex 0.147.0 resume history.
func TestResponsesToChat_ChainedToolCallsReplayTurnReasoning(t *testing.T) {
	req := &ResponsesRequest{
		Model: "deepseek-reasoner",
		Input: json.RawMessage(`[
			{"type":"reasoning","id":"item_r1","summary":[{"type":"summary_text","text":"turn thinking"}]},
			{"type":"message","role":"assistant","content":[{"type":"output_text","text":"\n\n"}]},
			{"type":"function_call","call_id":"call_a","name":"exec_command","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_a","output":"ok"},
			{"type":"function_call","call_id":"call_b","name":"exec_command","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_b","output":"ok"},
			{"type":"message","role":"user","content":[{"type":"input_text","text":"next"}]},
			{"type":"reasoning","id":"item_r2","summary":[{"type":"summary_text","text":"second turn"}]},
			{"type":"function_call","call_id":"call_c","name":"exec_command","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_c","output":"ok"}
		]`),
	}

	out, err := ResponsesToChatCompletionsRequest(req)
	require.NoError(t, err)

	byCallID := map[string]ChatMessage{}
	for _, m := range out.Messages {
		for _, tc := range m.ToolCalls {
			byCallID[tc.ID] = m
		}
	}
	require.Len(t, byCallID, 3)
	require.Equal(t, "turn thinking", byCallID["call_a"].ReasoningContent)
	require.Equal(t, "turn thinking", byCallID["call_b"].ReasoningContent,
		"链式第二个工具调用必须回放本轮 reasoning")
	require.Equal(t, "second turn", byCallID["call_c"].ReasoningContent,
		"user 消息后开启新轮次，不得沿用上一轮 reasoning")

	// 每一条 assistant 消息都必须带 reasoning_content（DeepSeek 契约）。
	for i, m := range out.Messages {
		if m.Role == "assistant" {
			require.NotEmpty(t, m.ReasoningContent, "messages[%d] 缺 reasoning_content", i)
		}
	}
}

func TestExtractResponsesReasoningItem(t *testing.T) {
	id, text, ok := ExtractResponsesReasoningItem(json.RawMessage(
		`{"type":"reasoning","id":"item_a","summary":[{"type":"summary_text","text":"think"}]}`))
	require.True(t, ok)
	require.Equal(t, "item_a", id)
	require.Equal(t, "think", text)

	// Encrypted-only item: ok with id but empty text.
	id, text, ok = ExtractResponsesReasoningItem(json.RawMessage(
		`{"type":"reasoning","id":"item_b","summary":[],"encrypted_content":"opaque"}`))
	require.True(t, ok)
	require.Equal(t, "item_b", id)
	require.Empty(t, text)

	// Non-reasoning items are skipped.
	_, _, ok = ExtractResponsesReasoningItem(json.RawMessage(
		`{"type":"message","role":"user","content":[{"type":"input_text","text":"hi"}]}`))
	require.False(t, ok)

	_, _, ok = ExtractResponsesReasoningItem(json.RawMessage(`"bare string"`))
	require.False(t, ok)
}

func TestResponsesToChat_ReasoningCacheLookup_MissingItemKeepsTurnReasoning(t *testing.T) {
	req := &ResponsesRequest{
		Model: "fixture",
		Input: json.RawMessage(`[
			{"type":"reasoning","id":"rs_first","summary":[{"type":"summary_text","text":"first"}]},
			{"type":"function_call","call_id":"call_a","name":"get_value","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_a","output":"ok"},
			{"type":"function_call","call_id":"call_reuse","name":"get_value","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_reuse","output":"ok"},
			{"type":"reasoning","id":"rs_second","encrypted_content":"opaque"},
			{"type":"function_call","call_id":"call_b","name":"get_value","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_b","output":"ok"},
			{"type":"function_call","call_id":"call_next","name":"get_value","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_next","output":"ok"}
		]`),
	}

	for _, second := range []string{"", "second"} {
		t.Run(fmt.Sprintf("second=%q", second), func(t *testing.T) {
			out, err := ResponsesToChatCompletionsRequestWithOptions(req, &ResponsesToChatOptions{
				LoadReasoningContent: func(ids []string) map[string]string {
					require.Equal(t, []string{"rs_second"}, ids)
					return map[string]string{"rs_second": second}
				},
			})
			require.NoError(t, err)
			require.Len(t, out.Messages, 8)
			require.Equal(t, "first", out.Messages[0].ReasoningContent)
			require.Equal(t, "first", out.Messages[2].ReasoningContent)
			want := second
			if want == "" {
				want = "first"
			}
			require.Equal(t, want, out.Messages[4].ReasoningContent)
			require.Equal(t, want, out.Messages[6].ReasoningContent)
		})
	}
}

func TestResponsesToChat_ReasoningCacheLookup_AdjacentHitsKeepLastItem(t *testing.T) {
	req := &ResponsesRequest{
		Model: "fixture",
		Input: json.RawMessage(`[
			{"type":"reasoning","id":"rs_first"},
			{"type":"reasoning","id":"rs_second"},
			{"role":"assistant","content":"answer"}
		]`),
	}
	out, err := ResponsesToChatCompletionsRequestWithOptions(req, &ResponsesToChatOptions{
		LoadReasoningContent: func(ids []string) map[string]string {
			require.Equal(t, []string{"rs_first", "rs_second"}, ids)
			return map[string]string{"rs_first": "first", "rs_second": "second"}
		},
	})
	require.NoError(t, err)
	req.Input = json.RawMessage(`[
		{"type":"reasoning","id":"rs_first","summary":[{"type":"summary_text","text":"first"}]},
		{"type":"reasoning","id":"rs_second","summary":[{"type":"summary_text","text":"second"}]},
		{"role":"assistant","content":"answer"}
	]`)
	plain, err := ResponsesToChatCompletionsRequest(req)
	require.NoError(t, err)
	require.Equal(t, plain.Messages, out.Messages)
	require.Equal(t, "second", out.Messages[0].ReasoningContent)
}

func TestResponsesToChat_ReasoningCacheLookup_DeduplicatesLongHistory(t *testing.T) {
	const count = 1000
	var items []json.RawMessage
	wantIDs := make([]string, 0, count)
	for i := range count {
		id := fmt.Sprintf("rs_%d", i)
		wantIDs = append(wantIDs, id)
		reasoning := json.RawMessage(fmt.Sprintf(`{"type":"reasoning","id":%q}`, id))
		padded := json.RawMessage(fmt.Sprintf(`{"type":"reasoning","id":%q}`, " "+id+"\t"))
		items = append(items, reasoning, padded)
	}
	items = append(items,
		json.RawMessage(`{"type":"function_call","call_id":"call_a","name":"get_value","arguments":"{}"}`),
		json.RawMessage(`{"type":"function_call_output","call_id":"call_a","output":"ok"}`),
	)
	input, err := json.Marshal(items)
	require.NoError(t, err)
	batches := 0
	out, err := ResponsesToChatCompletionsRequestWithOptions(&ResponsesRequest{Input: input}, &ResponsesToChatOptions{
		LoadReasoningContent: func(ids []string) map[string]string {
			batches++
			require.Equal(t, wantIDs, ids)
			return nil
		},
	})
	require.NoError(t, err)
	require.Equal(t, 1, batches)
	require.Empty(t, out.Messages[0].ReasoningContent)
}

func TestM4TypedChatOutputCachesEmptyThinkingFragments(t *testing.T) {
	state := NewChatCompletionsToResponsesStreamState("fixture")
	state.Bridge = &BridgeOptions{Enabled: true}
	state.CaptureReasoningParts = true

	chunk := func(text string) []ResponsesStreamEvent {
		raw := []byte(fmt.Sprintf(`{"choices":[{"index":0,"delta":{"content":[{"type":"thinking","thinking":%q}]}}]}`, text))
		return ChatCompletionsChunkToResponsesEventsWithBridgeOptions(raw, state)
	}
	leading := chunk("")
	require.Len(t, leading, 1)
	require.Equal(t, "response.created", leading[0].Type)
	require.Empty(t, chunk(""))
	require.NotEmpty(t, chunk("first"))
	require.Empty(t, chunk(""))
	events := chunk("second")
	events = append(events, FinalizeChatCompletionsResponsesStream(state)...)
	require.NoError(t, state.Err())
	for _, event := range events {
		if event.Type == "response.output_item.done" && event.Item.Type == "reasoning" {
			require.Equal(t, "firstsecond", event.Item.Summary[0].Text)
			require.Equal(t, []string{"", "", "first", "", "second"}, event.Item.ChatReasoningParts)
			return
		}
	}
	t.Fatal("expected a completed reasoning item")
}

func TestChatCompletionsToResponses_ReasoningCacheCapturesLongItems(t *testing.T) {
	for _, typed := range []bool{false, true} {
		for _, tc := range []struct {
			name, first, last string
			emptyFragments    int
		}{
			{name: "over 128 KiB", first: strings.Repeat("x", 128<<10), last: "end"},
			{name: "over 4096 fragments", first: "start", last: "end", emptyFragments: 4096},
		} {
			t.Run(fmt.Sprintf("typed=%t/%s", typed, tc.name), func(t *testing.T) {
				state := NewChatCompletionsToResponsesStreamState("fixture")
				state.CaptureReasoningParts = true
				chunk := func(text string) []ResponsesStreamEvent {
					return ChatCompletionsChunkToResponsesEvents(&ChatCompletionsChunk{Choices: []ChatChunkChoice{{Delta: ChatDelta{ReasoningContent: &text}}}}, state)
				}
				if typed {
					state.Bridge = &BridgeOptions{Enabled: true}
					chunk = func(text string) []ResponsesStreamEvent {
						return appendBridgeChatPart(state, ChatOutputPart{Kind: "thinking", Text: text})
					}
				}
				require.NotEmpty(t, chunk(tc.first))
				for range tc.emptyFragments {
					require.Empty(t, chunk(""))
				}
				require.NotEmpty(t, chunk(tc.last))
				events := FinalizeChatCompletionsResponsesStream(state)
				require.NoError(t, state.Err())
				for _, event := range events {
					if event.Type == "response.output_item.done" && event.Item.Type == "reasoning" {
						parts := event.Item.ChatReasoningParts
						require.Len(t, parts, tc.emptyFragments+2)
						require.Equal(t, tc.first, parts[0])
						require.Equal(t, tc.last, parts[len(parts)-1])
						require.Equal(t, make([]string, tc.emptyFragments), parts[1:len(parts)-1])
						require.Equal(t, tc.first+tc.last, event.Item.Summary[0].Text)
						return
					}
				}
				t.Fatal("expected a completed reasoning item")
			})
		}
	}
}

func TestChatCompletionsToResponses_ReasoningCacheCaptureBounds(t *testing.T) {
	part := strings.Repeat("x", 1<<20)
	parts := make([]string, ReasoningCacheMaxItemBytes/len(part)+1)
	for i := range parts {
		parts[i] = part
	}
	require.True(t, ReasoningCachePartsFit(parts[:len(parts)-1]))
	require.False(t, ReasoningCachePartsFit(parts))

	// Simulate an accumulator at the byte limit without retaining hundreds of MiB.
	capture := reasoningCacheParts{bytes: ReasoningCacheMaxItemBytes, parts: []string{"first"}}
	capture.add("x")
	capture.add("later")
	require.Equal(t, reasoningCacheParts{overflow: true}, capture)

	emptyParts := make([]string, ReasoningCacheMaxItemParts+1)
	require.True(t, ReasoningCachePartsFit(emptyParts[:len(emptyParts)-1]))
	require.False(t, ReasoningCachePartsFit(emptyParts))
}

// A later reference to a reasoning ID without text reuses the text the same
// request gives for that ID when the cache has nothing; the request worked
// this way when its own items were written to the cache first.
func TestResponsesToChat_ReasoningSameRequestTextReused(t *testing.T) {
	input := func(second string) json.RawMessage {
		return json.RawMessage(`[
			{"type":"reasoning","id":"item_same","summary":[{"type":"summary_text","text":"fixture thought"}]},
			{"type":"function_call","call_id":"call_1","name":"get_value","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_1","output":"ok"},
			{"type":"message","role":"user","content":[{"type":"input_text","text":"go on"}]},
			` + second + `,
			{"type":"function_call","call_id":"call_2","name":"get_value","arguments":"{}"},
			{"type":"function_call_output","call_id":"call_2","output":"ok"}
		]`)
	}
	convert := func(t *testing.T, in json.RawMessage, cache map[string]string) []ChatMessage {
		t.Helper()
		out, err := ResponsesToChatCompletionsRequestWithOptions(&ResponsesRequest{Model: "deepseek-reasoner", Input: in},
			&ResponsesToChatOptions{LoadReasoningContent: func([]string) map[string]string { return cache }})
		require.NoError(t, err)
		var assistants []ChatMessage
		for _, m := range out.Messages {
			if m.Role == "assistant" {
				assistants = append(assistants, m)
			}
		}
		require.Len(t, assistants, 2)
		return assistants
	}
	reference := `{"type":"reasoning","id":"item_same","summary":[],"encrypted_content":"opaque"}`

	got := convert(t, input(reference), nil)
	require.Equal(t, "fixture thought", got[0].ReasoningContent)
	require.Equal(t, "fixture thought", got[1].ReasoningContent)

	// The cache keeps its priority over the request's own text.
	got = convert(t, input(reference), map[string]string{"item_same": "cached thought"})
	require.Equal(t, "cached thought", got[1].ReasoningContent)

	// An ID given two different texts is ambiguous and is not reused.
	ambiguous := json.RawMessage(strings.Replace(string(input(reference)), `{"type":"message","role":"user"`,
		`{"type":"reasoning","id":"item_same","summary":[{"type":"summary_text","text":"other thought"}]},{"type":"message","role":"user"`, 1))
	got = convert(t, ambiguous, nil)
	require.Empty(t, got[1].ReasoningContent)
}

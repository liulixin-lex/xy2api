package apicompat

import (
	"encoding/json"
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestAnthropicToolDeclarations(t *testing.T) {
	var wire AnthropicRequest
	require.NoError(t, json.Unmarshal([]byte(`{"tools":[{"name":"lookup","input_schema":{"type":"object"}}]}`), &wire))
	declarations := NewAnthropicToolDeclarations(wire.Tools)
	opts := ConversionOptions{Bridge: &BridgeOptions{Enabled: true}, AnthropicToolDeclarations: declarations}
	// The in-flight contract is independent of subsequent changes to the request.
	wire.Tools[0].Name = "other"
	for _, name := range []string{"lookup", "other"} {
		t.Run("buffered/"+name, func(t *testing.T) {
			var upstream AnthropicResponse
			require.NoError(t, json.Unmarshal(fmt.Appendf(nil, `{
				"content":[{"type":"tool_use","id":"toolu_1","name":%q,"input":{"x":1}}],
				"stop_reason":"tool_use","usage":{"input_tokens":11,"output_tokens":7}}`, name), &upstream))
			out, err := AnthropicToResponsesResponseWithBridgeOptions(&upstream, opts)
			if name == "other" {
				requireUnknownAnthropicTool(t, err)
				require.Nil(t, out)
				// The service accounts from the upstream usage even on conversion failure.
				require.Equal(t, 11, upstream.Usage.InputTokens)
				require.Equal(t, 7, upstream.Usage.OutputTokens)
				return
			}
			require.NoError(t, err)
			requireAnthropicLookup(t, out)
		})
		t.Run("SSE/"+name, func(t *testing.T) {
			state := NewAnthropicEventToResponsesState()
			var events []ResponsesStreamEvent
			for _, frame := range []string{
				`{"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":11}}}`,
				fmt.Sprintf(`{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","name":%q,"id":"toolu_1","input":{}}}`, name),
				`{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"x\":1}"}}`,
				`{"type":"content_block_stop","index":0}`,
				`{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":7}}`,
				`{"type":"message_stop"}`,
			} {
				var event AnthropicStreamEvent
				require.NoError(t, json.Unmarshal([]byte(frame), &event))
				events = append(events, AnthropicEventToResponsesEventsWithBridgeOptions(&event, state, opts)...)
			}
			require.Empty(t, FinalizeAnthropicResponsesStreamWithBridgeOptions(state, opts))
			require.Equal(t, 11, state.InputTokens)
			require.Equal(t, 7, state.OutputTokens)
			if name == "other" {
				requireUnknownAnthropicTool(t, state.Err())
				require.Len(t, events, 1)
				require.Equal(t, "response.created", events[0].Type)
				require.Empty(t, state.Outputs)
				return
			}
			require.NoError(t, state.Err())
			var lifecycle []string
			for _, event := range events {
				lifecycle = append(lifecycle, event.Type)
			}
			require.Equal(t, []string{"response.created", "response.output_item.added", "response.function_call_arguments.delta", "response.function_call_arguments.done", "response.output_item.done", "response.completed"}, lifecycle)
			requireAnthropicLookup(t, events[len(events)-1].Response)
		})
	}
}

func requireUnknownAnthropicTool(t *testing.T, err error) {
	t.Helper()
	var conversion *UpstreamConversionError
	require.ErrorAs(t, err, &conversion)
	require.Equal(t, "anthropic", conversion.SourceProtocol)
	require.Equal(t, "unknown tool identity", conversion.Reason)
}

func requireAnthropicLookup(t *testing.T, out *ResponsesResponse) {
	t.Helper()
	require.NotNil(t, out)
	require.Equal(t, "completed", out.Status)
	require.Len(t, out.Output, 1)
	item := out.Output[0]
	require.Equal(t, "function_call", item.Type)
	require.Equal(t, "completed", item.Status)
	require.Equal(t, "lookup", item.Name)
	require.Equal(t, "toolu_1", item.CallID)
	require.JSONEq(t, `{"x":1}`, item.Arguments)
	require.NotNil(t, out.Usage)
	require.Equal(t, 11, out.Usage.InputTokens)
	require.Equal(t, 7, out.Usage.OutputTokens)
	require.Equal(t, 18, out.Usage.TotalTokens)
}

func TestAnthropicToolDeclarationKinds(t *testing.T) {
	declarations := NewAnthropicToolDeclarations([]AnthropicTool{{Type: "custom", Name: "lookup"}, {Type: "web_search_20250305", Name: "web_search"}})
	for _, tc := range []struct {
		declarations *AnthropicToolDeclarations
		block        AnthropicContentBlock
		allowed      bool
	}{
		{declarations, AnthropicContentBlock{Type: "tool_use", Name: "lookup"}, true},
		{declarations, AnthropicContentBlock{Type: "tool_use", Name: "LOOKUP"}, false},
		{declarations, AnthropicContentBlock{Type: "tool_use", Name: "web_search"}, false},
		{declarations, AnthropicContentBlock{Type: "server_tool_use", Name: "web_search"}, true},
		{NewAnthropicToolDeclarations(nil), AnthropicContentBlock{Type: "tool_use", Name: "lookup"}, false},
		{NewAnthropicToolDeclarations(nil), AnthropicContentBlock{Type: "text", Text: "hello"}, true},
		{nil, AnthropicContentBlock{Type: "tool_use", Name: "legacy"}, true},
	} {
		opts := ConversionOptions{AnthropicToolDeclarations: tc.declarations}
		out, err := AnthropicToResponsesResponseWithBridgeOptions(&AnthropicResponse{Content: []AnthropicContentBlock{tc.block}}, opts)
		if tc.allowed {
			require.NoError(t, err)
			if tc.block.Type == "text" {
				require.Equal(t, "hello", out.Output[0].Content[0].Text)
			}
		} else {
			requireUnknownAnthropicTool(t, err)
			require.Nil(t, out)
		}
	}
}

package apicompat

import (
	"testing"

	"github.com/stretchr/testify/require"
)

type chatStreamResult struct {
	reasoning, content, finish string
	tools                      map[int]string
	err                        error
}

func runChatStream(events ...ResponsesStreamEvent) chatStreamResult {
	state := NewResponsesEventToChatState()
	result := chatStreamResult{tools: map[int]string{}}
	for i := range events {
		for _, chunk := range ResponsesEventToChatChunks(&events[i], state) {
			for _, choice := range chunk.Choices {
				if choice.Delta.ReasoningContent != nil {
					result.reasoning += *choice.Delta.ReasoningContent
				}
				if choice.Delta.Content != nil {
					result.content += *choice.Delta.Content
				}
				if choice.FinishReason != nil {
					result.finish = *choice.FinishReason
				}
				for _, call := range choice.Delta.ToolCalls {
					result.tools[*call.Index] += call.Function.Arguments
				}
			}
		}
	}
	result.err = state.Err()
	return result
}

func summaryDelta(item string, output, summary int, text string) ResponsesStreamEvent {
	return ResponsesStreamEvent{Type: "response.reasoning_summary_text.delta", ItemID: item, OutputIndex: output, OutputIndexPresent: true, SummaryIndex: summary, Delta: text}
}

func reasoningItem(id string, summaries ...string) ResponsesOutput {
	item := ResponsesOutput{Type: "reasoning", ID: id}
	for _, text := range summaries {
		item.Summary = append(item.Summary, ResponsesSummary{Type: "summary_text", Text: text})
	}
	return item
}

// A customer lost a finished answer to "reasoning snapshot conflicts with
// delivered prefix": the stream was fine, a later copy of the reasoning was not.
func TestChatStreamKeepsAnswerWhenReasoningSnapshotDiffers(t *testing.T) {
	answer := ResponsesStreamEvent{Type: "response.output_text.delta", ItemID: "msg", OutputIndex: 5, OutputIndexPresent: true, Delta: "answer"}
	completed := func(output ...ResponsesOutput) ResponsesStreamEvent {
		message := ResponsesOutput{Type: "message", ID: "msg", Role: "assistant", Content: []ResponsesContentPart{{Type: "output_text", Text: "answer"}}}
		return ResponsesStreamEvent{Type: "response.completed", Response: &ResponsesResponse{Status: "completed", Output: append(output, message)}}
	}
	delta := func(summary int, text string) ResponsesStreamEvent { return summaryDelta("rs_0", 0, summary, text) }
	partDone := func(item string, output, summary int, text string) ResponsesStreamEvent {
		return ResponsesStreamEvent{Type: "response.reasoning_summary_text.done", ItemID: item, OutputIndex: output, OutputIndexPresent: true, SummaryIndex: summary, Text: text}
	}
	done := func(output int, item ResponsesOutput) ResponsesStreamEvent {
		return ResponsesStreamEvent{Type: "response.output_item.done", OutputIndex: output, OutputIndexPresent: true, Item: &item}
	}
	raw := func(kind, text string) ResponsesOutput {
		return ResponsesOutput{Type: "reasoning", ID: "rs_0", Content: []ResponsesContentPart{{Type: kind, Text: text}}}
	}
	rawDelta := ResponsesStreamEvent{Type: "response.reasoning_text.delta", ItemID: "rs_0", OutputIndexPresent: true, Delta: "raw"}
	type events = []ResponsesStreamEvent
	for _, tc := range []struct {
		name   string
		events events
		want   string
	}{
		// A later copy that differs neither repeats nor ends the stream.
		{"terminal merges the parts", events{delta(0, "**A**"), delta(1, "**B**"), answer, completed(reasoningItem("rs_0", "**A**\n\n**B**"))}, "**A****B**"},
		{"terminal splits the part", events{delta(0, "**A**\n\n**B**"), answer, completed(reasoningItem("rs_0", "**A**", "**B**"))}, "**A**\n\n**B**"},
		{"terminal merges the items", events{
			delta(0, "**A**"), done(0, reasoningItem("rs_0", "**A**")), summaryDelta("rs_1", 1, 0, "**B**"), done(1, reasoningItem("rs_1", "**B**")),
			answer, completed(reasoningItem("rs_x", "**A**\n\n**B**")),
		}, "**A****B**"},
		{"terminal merges items without a done event", events{
			delta(0, "**A**"), partDone("rs_0", 0, 0, "**A**"), summaryDelta("rs_1", 1, 0, "**B**"), partDone("rs_1", 1, 0, "**B**"),
			answer, completed(reasoningItem("rs_0", "**A**\n\n**B**")),
		}, "**A****B**"},
		{"terminal splits the item", events{delta(0, "A"), delta(1, "B"), done(0, reasoningItem("rs_0", "A", "B")), answer, completed(reasoningItem("x", "A"), reasoningItem("y", "B"))}, "AB"},
		{"terminal reorders the items", events{delta(0, "A"), done(0, reasoningItem("rs_0", "A")), answer, completed(reasoningItem("y", "B"), reasoningItem("x", "A"))}, "A"},
		{"terminal uses another part type", events{rawDelta, done(0, raw("reasoning_text", "raw")), answer, completed(raw("text", "raw"))}, "raw"},
		{"item done rewrites it", events{delta(0, "**A**"), delta(1, "**B**"), done(0, reasoningItem("rs_0", "A", "B")), answer, completed()}, "**A****B**"},
		{"item done merges the parts", events{delta(0, "A"), delta(1, "B"), done(0, reasoningItem("rs_0", "A\n\nB")), answer, completed()}, "AB"},
		{"item done uses the other carrier", events{rawDelta, delta(0, "A"), done(0, raw("reasoning_text", "other")), answer, completed()}, "A"},

		// Nor does it stop the reasoning that follows.
		{"parts after a trimmed part", events{
			delta(0, "A\n"), partDone("rs_0", 0, 0, "A"), delta(1, "B"), partDone("rs_0", 0, 1, "B"), delta(2, "C"), done(0, reasoningItem("rs_0", "A", "B", "C")),
			answer, completed(reasoningItem("rs_0", "A", "B", "C")),
		}, "A\nBC"},
		{"interleaved parts", events{delta(0, "A1"), delta(1, "B1"), delta(0, "A2"), delta(1, "B2"), answer, completed(reasoningItem("rs_0", "A1A2", "B1B2"))}, "A1B1A2B2"},

		// What the stream left out still comes from a later copy.
		{"only in the terminal", events{answer, completed(reasoningItem("rs_0", "A"))}, "A"},
		{"only in item done", events{done(0, reasoningItem("rs_0", "A", "B")), partDone("rs_0", 0, 1, "B"), answer, completed(reasoningItem("rs_0", "A", "B"))}, "AB"},
		{"items without IDs", events{done(0, reasoningItem("")), summaryDelta("", 1, 0, "B"), done(1, reasoningItem("", "B")), answer, completed(reasoningItem(""), reasoningItem("", "B"))}, "B"},
		{"rest of a merged item", events{delta(0, "A"), delta(1, "B"), answer, completed(reasoningItem("rs_0", "A\n\nB\n\nC"))}, "AB\n\nC"},
		{"rest after an empty item done", events{delta(0, "A"), done(0, reasoningItem("rs_0")), answer, completed(reasoningItem("rs_0", "A", "B"))}, "AB"},
		{"item done leaves a part empty", events{delta(0, "A"), done(0, reasoningItem("rs_0", "", "B")), answer, completed()}, "AB"},
		{"equal items only in the terminal", events{answer, completed(reasoningItem("rs_0", "**A**"), reasoningItem("rs_1", "**A**"))}, "**A****A**"},
		{"new item repeats delivered words", events{delta(0, "check the plan"), done(0, reasoningItem("rs_0", "check the plan")), answer, completed(reasoningItem("rs_0", "check the plan"), reasoningItem("rs_1", "check"))}, "check the plancheck"},
		{"raw parts merged by item done", events{
			rawDelta, {Type: "response.reasoning_text.delta", ItemID: "rs_0", OutputIndexPresent: true, ContentIndex: 1, Delta: "more"},
			done(0, raw("reasoning_text", "rawmore")), answer, completed(),
		}, "rawmore"},
		{"raw reasoning without a done event", events{rawDelta, answer, completed()}, "raw"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := runChatStream(tc.events...)
			require.NoError(t, got.err)
			require.Equal(t, tc.want, got.reasoning)
			require.Equal(t, "answer", got.content)
			require.Equal(t, "stop", got.finish)
		})
	}
}

func TestChatStreamToolArgumentSnapshots(t *testing.T) {
	const (
		args       = `{"path":"a<b","n":1}`
		serialised = `{"n": 1, "path": "a<b"}`
	)
	item := func(kind, value string) ResponsesOutput {
		call := ResponsesOutput{Type: kind, ID: "fc", CallID: "call", Name: "edit", Arguments: value}
		if kind == "custom_tool_call" {
			call.Arguments, call.Input = "", value
		}
		return call
	}
	added := func(kind string) ResponsesStreamEvent {
		call := item(kind, "")
		return ResponsesStreamEvent{Type: "response.output_item.added", OutputIndexPresent: true, Item: &call}
	}
	delta := func(value string) ResponsesStreamEvent {
		return ResponsesStreamEvent{Type: "response.function_call_arguments.delta", ItemID: "fc", OutputIndexPresent: true, Delta: value}
	}
	argsDone := func(value string) ResponsesStreamEvent {
		return ResponsesStreamEvent{Type: "response.function_call_arguments.done", ItemID: "fc", OutputIndexPresent: true, Arguments: value}
	}
	done := func(kind, value string) ResponsesStreamEvent {
		call := item(kind, value)
		return ResponsesStreamEvent{Type: "response.output_item.done", OutputIndexPresent: true, Item: &call}
	}
	completed := func(kind, value string) ResponsesStreamEvent {
		return ResponsesStreamEvent{Type: "response.completed", Response: &ResponsesResponse{Status: "completed", Output: []ResponsesOutput{item(kind, value)}}}
	}
	const function, custom = "function_call", "custom_tool_call"
	emptyDone := ResponsesStreamEvent{Type: "response.function_call_arguments.done", ItemID: "fc", OutputIndexPresent: true, ArgumentsPresent: true}
	unfinished := done(custom, args)
	unfinished.Item.Status = "incomplete"
	customDelta := ResponsesStreamEvent{Type: "response.custom_tool_call_input.delta", ItemID: "fc", OutputIndexPresent: true, Delta: args}
	for _, tc := range []struct {
		name   string
		events []ResponsesStreamEvent
		want   string // empty: the conflict must end the stream
	}{
		{"done re-serialises", []ResponsesStreamEvent{added(function), delta(args), argsDone(serialised), completed(function, args)}, args},
		{"empty done after the deltas", []ResponsesStreamEvent{added(function), delta(args), emptyDone, done(function, args), completed(function, args)}, args},
		{"item done re-serialises", []ResponsesStreamEvent{added(function), delta(args), argsDone(args), done(function, serialised), completed(function, args)}, args},
		{"terminal re-serialises", []ResponsesStreamEvent{added(function), delta(args), completed(function, serialised)}, args},
		{"terminal differs from confirmed", []ResponsesStreamEvent{added(function), delta(args), argsDone(args), done(function, args), completed(function, `{}`)}, args},
		{"terminal differs from confirmed input", []ResponsesStreamEvent{added(custom), customDelta, done(custom, args), completed(custom, serialised)}, args},
		{"terminal supplies missing arguments", []ResponsesStreamEvent{added(function), done(function, ""), completed(function, args)}, args},
		{"terminal completes partial arguments", []ResponsesStreamEvent{added(function), delta(args[:9]), done(function, ""), completed(function, args)}, args},
		{"terminal supplies missing input", []ResponsesStreamEvent{added(custom), done(custom, ""), completed(custom, args)}, args},

		{"done differs", []ResponsesStreamEvent{added(function), delta(args), argsDone(`{"path":"other","n":1}`)}, ""},
		{"two done events differ", []ResponsesStreamEvent{added(function), argsDone(args), done(function, `{"path":"other","n":1}`)}, ""},
		{"terminal differs from unconfirmed", []ResponsesStreamEvent{added(function), delta(args), completed(function, `{"path":"other","n":1}`)}, ""},
		{"terminal differs after a done event without arguments", []ResponsesStreamEvent{added(function), delta(args), done(function, ""), completed(function, `{"path":"other","n":1}`)}, ""},
		{"terminal differs after an empty done", []ResponsesStreamEvent{added(function), delta(args), emptyDone, completed(function, `{"path":"other","n":1}`)}, ""},
		{"terminal differs from an unfinished item done twice", []ResponsesStreamEvent{added(custom), unfinished, {Type: "response.custom_tool_call_input.done", ItemID: "fc", OutputIndexPresent: true, Input: args}, completed(custom, args+" more")}, ""},
		{"terminal differs from an unfinished item", []ResponsesStreamEvent{added(custom), unfinished, completed(custom, args+" more")}, ""},
		{"partial arguments differ", []ResponsesStreamEvent{added(function), delta(`{"path": "a`), argsDone(args)}, ""},
		{"large numbers differ", []ResponsesStreamEvent{added(function), delta(`{"id":9007199254740993}`), argsDone(`{"id":9007199254740992}`)}, ""},
		{"custom input is free text", []ResponsesStreamEvent{added(custom), customDelta, done(custom, serialised)}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := runChatStream(tc.events...)
			if tc.want == "" {
				require.Error(t, got.err)
				require.Empty(t, got.finish, "a client must not run an uncertain call")
				var conversion *UpstreamConversionError
				require.ErrorAs(t, got.err, &conversion)
				require.Equal(t, "conflicting_tool_arguments", conversion.Diagnostic().Reason)
				return
			}
			require.NoError(t, got.err)
			require.Equal(t, map[int]string{0: tc.want}, got.tools)
			require.Equal(t, "tool_calls", got.finish)
		})
	}
}

// The terminal output may lack the IDs that pair it with the streamed calls. A
// guess by position must never hand the arguments of one call to another.
func TestChatStreamToolArgumentsStayWithTheirCall(t *testing.T) {
	call := func(id, value string) *ResponsesOutput {
		return &ResponsesOutput{Type: "function_call", CallID: id, Name: "f", Arguments: value}
	}
	event := func(kind string, index int, item *ResponsesOutput) ResponsesStreamEvent {
		return ResponsesStreamEvent{Type: "response.output_item." + kind, OutputIndex: index, OutputIndexPresent: true, Item: item}
	}
	completed := func(output ...ResponsesOutput) ResponsesStreamEvent {
		return ResponsesStreamEvent{Type: "response.completed", Response: &ResponsesResponse{Status: "completed", Output: output}}
	}
	message := ResponsesOutput{Type: "message", ID: "msg", Role: "assistant"}
	a, b := `{"x":"a"}`, `{"x":"b"}`
	streamed := []ResponsesStreamEvent{event("added", 0, call("ca", "")), event("done", 0, call("ca", a)), event("added", 1, call("cb", "")), event("done", 1, call("cb", ""))}
	for name, terminal := range map[string]ResponsesStreamEvent{
		"shifted":   completed(message, *call("", `{"x": "a"}`), *call("", `{"x": "b"}`)),
		"reordered": completed(*call("", b), *call("", a)),
		"missing":   completed(message, *call("", `{"x": "a"}`)),
	} {
		t.Run(name, func(t *testing.T) {
			got := runChatStream(append(streamed[:4:4], terminal)...)
			require.Error(t, got.err)
			require.Empty(t, got.finish)
		})
	}
	got := runChatStream(append(streamed[:4:4], completed(message, *call("cb", b), *call("ca", a)))...)
	require.NoError(t, got.err)
	require.Equal(t, map[int]string{0: a, 1: b}, got.tools)

	// Nor does an output index name a call: relays may number events wrongly.
	argsDone := func(index int, value string) ResponsesStreamEvent {
		return ResponsesStreamEvent{Type: "response.function_call_arguments.done", OutputIndex: index, OutputIndexPresent: true, Arguments: value}
	}
	terminal := completed(*call("ca", a), *call("cb", b))
	for name, events := range map[string][]ResponsesStreamEvent{
		"swapped arguments events": {event("added", 0, call("ca", "")), event("added", 1, call("cb", "")), argsDone(0, b), argsDone(1, a), terminal},
		"swapped done items":       {event("added", 0, call("ca", "")), event("added", 1, call("cb", "")), event("done", 0, call("", b)), event("done", 1, call("", a)), terminal},
	} {
		t.Run(name, func(t *testing.T) {
			got := runChatStream(events...)
			require.Error(t, got.err)
			require.Empty(t, got.finish)
		})
	}

	// An arguments event that names no call confirms none.
	stray := []ResponsesStreamEvent{
		{Type: "response.output_item.added", Item: call("ca", "")}, {Type: "response.output_item.done", Item: call("ca", "")},
		{Type: "response.output_item.added", Item: call("cb", "")}, {Type: "response.function_call_arguments.done", Arguments: a},
		{Type: "response.output_item.done", Item: call("cb", "")}, completed(*call("ca", a), *call("cb", b)),
	}
	got = runChatStream(stray...)
	require.Error(t, got.err)
	require.Empty(t, got.finish)
}

// Non-streaming requests follow the same rule for a done event without arguments.
func TestBufferedToolArgumentsAfterEmptyDone(t *testing.T) {
	for _, kind := range []string{"function_call", "custom_tool_call"} {
		t.Run(kind, func(t *testing.T) {
			item := ResponsesOutput{Type: kind, ID: "fc", CallID: "call", Name: "f"}
			full := item
			full.Arguments = `{"x":1}`
			argsDone := ResponsesStreamEvent{Type: "response.function_call_arguments.done", ItemID: "fc", OutputIndexPresent: true, ArgumentsPresent: true}
			if kind == "custom_tool_call" {
				full.Arguments, full.Input = "", "text"
				argsDone = ResponsesStreamEvent{Type: "response.custom_tool_call_input.done", ItemID: "fc", OutputIndexPresent: true, InputPresent: true}
			}
			terminal := ResponsesStreamEvent{Type: "response.completed", Response: &ResponsesResponse{Status: "completed", Output: []ResponsesOutput{full}}}
			accumulator := NewBufferedResponseAccumulator()
			for _, event := range []ResponsesStreamEvent{{Type: "response.output_item.added", OutputIndexPresent: true, Item: &item}, argsDone, {Type: "response.output_item.done", OutputIndexPresent: true, Item: &item}, terminal} {
				accumulator.ProcessEvent(&event)
			}
			require.NoError(t, accumulator.Err())
			output := accumulator.BuildOutput()
			require.Len(t, output, 1)
			require.Equal(t, responsesToolArguments(full, false), responsesToolArguments(output[0], false))
		})
	}
}

// After an empty done event, only a copy that names the call may complete it.
func TestBufferedToolArgumentsStayWithTheirCall(t *testing.T) {
	call := func(id, input string) *ResponsesOutput {
		return &ResponsesOutput{Type: "custom_tool_call", CallID: id, Name: "f", Input: input}
	}
	accumulator := NewBufferedResponseAccumulator()
	for _, event := range []ResponsesStreamEvent{
		{Type: "response.output_item.added", OutputIndexPresent: true, Item: call("ca", "")},
		{Type: "response.output_item.added", OutputIndex: 1, Item: call("cb", "")},
		{Type: "response.output_item.done", OutputIndex: 1, Item: call("cb", "")},
		{Type: "response.custom_tool_call_input.done", Input: "text of ca"},
	} {
		accumulator.ProcessEvent(&event)
	}
	require.Error(t, accumulator.Err())
}

// Relays that only repeat the arguments as deltas send an empty done event.
func TestBufferedToolArgumentsKeepDeltasAfterEmptyDone(t *testing.T) {
	accumulator := NewBufferedResponseAccumulator()
	item := ResponsesOutput{Type: "function_call", ID: "fc", CallID: "call", Name: "f"}
	for _, event := range []ResponsesStreamEvent{
		{Type: "response.output_item.added", OutputIndexPresent: true, Item: &item},
		{Type: "response.function_call_arguments.delta", ItemID: "fc", OutputIndexPresent: true, Delta: `{"x":1}`},
		{Type: "response.function_call_arguments.done", ItemID: "fc", OutputIndexPresent: true, ArgumentsPresent: true},
	} {
		accumulator.ProcessEvent(&event)
	}
	require.NoError(t, accumulator.Err())
	require.Equal(t, `{"x":1}`, accumulator.BuildOutput()[0].Arguments)
}

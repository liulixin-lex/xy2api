//go:build unit

package service

import (
	"fmt"
	"math/rand/v2"
	"strings"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

func opaqueMergeItemEvent(event, item, fields string) string {
	return fmt.Sprintf("data: {\"type\":\"response.output_item.%s\",\"item\":%s%s}\n\n", event, item, fields)
}

func opaqueMergeTerminal(id, output string) string {
	return fmt.Sprintf("data: {\"type\":\"response.completed\",\"response\":{\"id\":%q,\"status\":\"completed\",\"output\":%s}}\n\n", id, output)
}

func TestBufferedOpaqueMergeWireEvidence(t *testing.T) {
	const (
		a         = `{"id":"A","type":"reasoning","encrypted_content":"cipher-a"}`
		b         = `{"id":"B","type":"reasoning","encrypted_content":"cipher-b"}`
		shellA    = `{"id":"A","type":"reasoning"}`
		shellB    = `{"id":"B","type":"reasoning"}`
		comp      = `{"id":"A","type":"compaction","encrypted_content":"cipher-a"}`
		msg       = `{"id":"M","type":"message"}`
		call      = `{"id":"F","type":"function_call","call_id":"C","name":"task","namespace":"tools","arguments":"{\"message\":\"cipher-m\"}","encrypted_function_args":["message"]}`
		callShell = `{"id":"F","type":"function_call","call_id":"C","name":"task","arguments":"{\"message\":\"cipher-m\"}"}`
		index     = `,"output_index":0`
	)
	array := func(items ...string) string { return "[" + strings.Join(items, ",") + "]" }
	done := func(item, fields string) string {
		if !strings.Contains(fields, `"response_id"`) {
			fields += `,"response_id":"R2"`
		}
		return opaqueMergeItemEvent("done", item, fields)
	}
	added := func(item, fields string) string {
		if !strings.Contains(fields, `"response_id"`) {
			fields += `,"response_id":"R2"`
		}
		return opaqueMergeItemEvent("added", item, fields)
	}
	anonymousDone := func(item, fields string) string { return opaqueMergeItemEvent("done", item, fields) }
	terminal := func(items ...string) string { return opaqueMergeTerminal("R2", array(items...)) }
	after := func(item, field string) string { return strings.TrimSuffix(item, "}") + field + "}" }
	for _, tc := range []struct {
		name, stream, field, want string
		slot                      int
		count                     int
		compact                   bool
	}{
		{"same id", done(a, index) + terminal(shellA), "encrypted_content", `"cipher-a"`, 0, 1, false},
		{"after terminal", terminal(shellA) + done(a, index), "encrypted_content", "", 0, 1, false},
		{"separate lifecycle", done(a, index) + opaqueMergeTerminal("R1", array(shellA)) + terminal(shellA), "encrypted_content", "", 0, 1, false},
		{"created missing id and anonymous done", `data: {"type":"response.created","response":{"id":""}}` + "\n\n" + anonymousDone(a, index) + terminal(shellA), "encrypted_content", "", 0, 1, false},
		{"anonymous done without created", anonymousDone(a, index) + terminal(shellA), "encrypted_content", "", 0, 1, false},
		{"explicit response mismatch", done(a, index+`,"response_id":"R1"`) + terminal(shellA), "encrypted_content", "", 0, 1, false},
		{"explicit response match", done(a, index+`,"response_id":"R2"`) + terminal(shellA), "encrypted_content", `"cipher-a"`, 0, 1, false},
		{"same id missing index", done(a, "") + terminal(shellA), "encrypted_content", `"cipher-a"`, 0, 1, false},
		{"same index missing id", done(strings.ReplaceAll(a, `"id":"A",`, ""), index) + terminal(`{"type":"reasoning","output_index":0}`), "encrypted_content", `"cipher-a"`, 0, 1, false},
		{"implied index missing id", done(strings.ReplaceAll(a, `"id":"A",`, ""), index) + terminal(`{"type":"reasoning"}`), "encrypted_content", "", 0, 1, false},
		{"different ids", done(b, index) + terminal(shellA), "encrypted_content", "", 0, 1, false},
		{"duplicate done", done(a, index) + done(a, index) + terminal(shellA), "encrypted_content", "", 0, 1, false},
		{"duplicate source index", done(a, index) + done(b, index) + terminal(shellA), "encrypted_content", "", 0, 1, false},
		{"duplicate terminal index returns baseline alias", terminal(after(a, index), after(shellB, index)), "encrypted_content", `"cipher-a"`, 0, 1, false},
		{"duplicate index returns complete baseline", done(comp, "") + terminal(after(b, index), after(shellB, index)), "encrypted_content", `"cipher-a"`, 1, 2, true},
		{"duplicate terminal id returns baseline merge", done(a, index) + terminal(shellA, shellA), "encrypted_content", "", 0, 1, false},
		{"terminal reordered", done(a, index) + done(b, `,"output_index":1`) + terminal(after(shellB, `,"output_index":1`), after(shellA, index)), "encrypted_content", "", 0, 2, false},
		{"inner index disagrees", done(after(a, `,"output_index":1`), index) + terminal(shellA), "encrypted_content", "", 0, 1, false},
		{"type changed", added(strings.ReplaceAll(a, "reasoning", "message"), index) + done(a, index) + terminal(shellA), "encrypted_content", "", 0, 1, false},
		{"explicit null", done(a, index) + terminal(after(shellA, `,"encrypted_content":null`)), "encrypted_content", `"cipher-a"`, 0, 1, false},
		{"explicit empty", done(a, index) + terminal(after(shellA, `,"encrypted_content":""`)), "encrypted_content", `""`, 0, 1, false},
		{"added only", added(a, index) + terminal(shellA), "encrypted_content", "", 0, 1, false},
		{"delta only", opaqueOutputFixture("delta", "reasoning"), "encrypted_content", "", 0, 1, false},
		{"argument mismatch", done(call, index) + terminal(strings.ReplaceAll(callShell, "cipher-m", "other")), "encrypted_function_args", "", 0, 1, false},
		{"call id mismatch", done(strings.ReplaceAll(call, `"C"`, `"C "`), index) + terminal(callShell), "encrypted_function_args", "", 0, 1, false},
		{"namespace supplement", done(call, index) + terminal(callShell), "namespace", `"tools"`, 0, 1, false},
		{"namespace mismatch", done(call, index) + terminal(after(callShell, `,"namespace":"other"`)), "encrypted_function_args", "", 0, 1, false},
		{"plaintext marker", done(strings.ReplaceAll(call, `["message"]`, `[]`), index) + terminal(callShell), "encrypted_function_args", `[]`, 0, 1, false},
		{"checkpoint without index", done(comp, "") + terminal(msg), "encrypted_content", `"cipher-a"`, 1, 2, true},
		{"inferred checkpoint type", done(comp, index) + terminal(`{"id":"M"}`), "type", `"compaction"`, 0, 1, true},
		{"truncated", done(a, index), "", "", 0, 0, false},
	} {
		for _, entry := range []string{"native", "passthrough"} {
			t.Run(entry+"/"+tc.name, func(t *testing.T) {
				route := entry
				if tc.compact {
					route = "compact"
					if entry == "passthrough" {
						route += "-passthrough"
					}
				}
				code, body, _, err := opaqueOutputRequest(t, route, resilience.GrokCompactLegacyCompleted, tc.stream, false)
				if tc.count == 0 {
					require.Error(t, err)
					require.Equal(t, 502, code)
					return
				}
				require.NoError(t, err)
				require.Equal(t, 200, code)
				items := gjson.Get(body, "output").Array()
				require.Len(t, items, tc.count)
				require.Equal(t, tc.want, items[tc.slot].Get(tc.field).Raw)
			})
		}
	}
}

func TestBufferedOpaquePatchPreservesBaselineFields(t *testing.T) {
	rng := rand.New(rand.NewPCG(17, 39))
	kinds := []string{"compaction", "message", "reasoning"}
	ids := []string{"", "A", "B"}
	for sample := 0; sample < 500; sample++ {
		var stream strings.Builder
		var terminalItems []string
		var provedCipher string
		switch sample % 5 {
		case 0:
			provedCipher = fmt.Sprintf("cipher-%d", rng.Uint64())
			item := fmt.Sprintf(`{"id":"A","type":"reasoning","encrypted_content":%q}`, provedCipher)
			_, _ = stream.WriteString(opaqueMergeItemEvent("done", item, `,"response_id":"R2","output_index":0`))
			terminalItems = append(terminalItems, `{"id":"A","type":"reasoning","output_index":0}`)
		case 1:
			_, _ = stream.WriteString("data: {\"type\":\"response.created\",\"response\":{}}\n\n")
		case 2:
			_, _ = stream.WriteString(opaqueMergeItemEvent("done", `{"id":"C","type":"compaction","encrypted_content":"checkpoint"}`, `,"output_index":0`))
			terminalItems = append(terminalItems, `{"id":"M","type":"message","output_index":0}`)
		case 3:
			terminalItems = append(terminalItems,
				`{"id":"A","type":"reasoning","output_index":0}`,
				`{"id":"B","type":"reasoning","output_index":0}`)
		}
		for n := 1 + rng.IntN(8); n > 0 && sample%5 != 0 && sample%5 != 2; n-- {
			id, kind := ids[rng.IntN(len(ids))], kinds[rng.IntN(len(kinds))]
			item := fmt.Sprintf(`{"id":%q,"type":%q`, id, kind)
			if rng.IntN(2) == 0 {
				terminalItems = append(terminalItems, item+"}")
			}
			index := ""
			if rng.IntN(2) == 0 {
				index = fmt.Sprintf(`,"output_index":%d`, rng.IntN(4))
			}
			_, _ = stream.WriteString(opaqueMergeItemEvent("done", item+`,"encrypted_content":"cipher"}`, index))
			if rng.IntN(5) == 0 {
				_, _ = stream.WriteString(opaqueMergeTerminal("R1", "[]"))
			}
		}
		_, _ = stream.WriteString(opaqueMergeTerminal("R2", "["+strings.Join(terminalItems, ",")+"]"))
		fixture := stream.String()
		terminal, _, frame, ordinal := selectOpenAISSETerminalEvent(fixture)
		response, ok := openAIResponsesTerminalResponse(terminal, frame)
		require.True(t, ok)
		c, _ := newCompactBridgeTestContext(t, false)
		c.Request.URL.Path = "/v1/responses/compact"
		baseline := mergeGrokCompactLegacyOutput(response, fixture)
		got := mergeBufferedResponsesOutput(c, response, fixture, ordinal)
		if provedCipher != "" {
			require.Equal(t, provedCipher, gjson.GetBytes(got, "output.0.encrypted_content").Str)
			withoutPatch, err := sjson.DeleteBytes(got, "output.0.encrypted_content")
			require.NoError(t, err)
			require.Equal(t, baseline, withoutPatch)
		} else {
			require.Equal(t, baseline, got)
		}
	}
}

func TestOpaqueMergeTerminalConflictsPreserveCompleteBaselineResult(t *testing.T) {
	created := `data: {"type":"response.created","response":{"id":"R2"}}` + "\n\n"
	for _, tc := range []struct {
		name, route, stream string
		wantIDs             []string
		checkMessage        bool
	}{
		{
			name:  "message survives duplicate index",
			route: "native",
			stream: created +
				`data: {"type":"response.output_item.done","output_index":0,"item":{"id":"A","type":"reasoning","encrypted_content":"cipher-a"}}` + "\n\n" +
				`data: {"type":"response.output_item.done","output_index":1,"item":{"id":"B","type":"reasoning","encrypted_content":"cipher-b"}}` + "\n\n" +
				`data: {"type":"response.output_item.done","output_index":2,"item":{"id":"M","type":"message","role":"assistant","content":[{"type":"output_text","text":"ordinary text"}]}}` + "\n\n" +
				opaqueMergeTerminal("R2", `[{"id":"A","type":"reasoning","output_index":0},{"id":"B","type":"reasoning","output_index":0},{"id":"M","type":"message","output_index":2}]`),
			wantIDs:      []string{"A", "B", "M"},
			checkMessage: true,
		},
		{
			name:  "checkpoint keeps baseline position",
			route: "compact",
			stream: created +
				`data: {"type":"response.output_item.done","output_index":0,"item":{"id":"C","type":"compaction","status":"completed","encrypted_content":"cipher-c"}}` + "\n\n" +
				`data: {"type":"response.output_item.done","output_index":1,"item":{"id":"A","type":"reasoning","encrypted_content":"cipher-a"}}` + "\n\n" +
				`data: {"type":"response.output_item.done","output_index":2,"item":{"id":"B","type":"reasoning","encrypted_content":"cipher-b"}}` + "\n\n" +
				opaqueMergeTerminal("R2", `[{"id":"A","type":"reasoning","output_index":1},{"id":"B","type":"reasoning","output_index":1}]`),
			wantIDs: []string{"C", "A", "B"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			routes := []string{tc.route, "passthrough"}
			if tc.route == "compact" {
				routes = []string{"compact", "compact-passthrough"}
			}
			for _, route := range routes {
				code, body, _, err := opaqueOutputRequest(t, route, resilience.GrokCompactLegacyCompleted, tc.stream, false)
				require.NoError(t, err)
				require.Equal(t, 200, code)
				items := gjson.Get(body, "output").Array()
				require.Len(t, items, len(tc.wantIDs))
				for index, id := range tc.wantIDs {
					require.Equal(t, id, items[index].Get("id").String())
				}
				if tc.checkMessage {
					require.Equal(t, "assistant", items[2].Get("role").String())
					require.Equal(t, "ordinary text", items[2].Get("content.0.text").String())
				}
			}
		})
	}
}

func TestOpaqueCompactProofFailureRetainsLegacyPostStepCheckpoint(t *testing.T) {
	const checkpoint = `{"id":"C","type":"compaction","status":"completed","encrypted_content":"cipher-c"}`
	const output = `[{"id":"M","type":"message","output_index":0,"role":"assistant","content":[{"type":"output_text","text":"ordinary text"}]}]`
	withID := opaqueMergeTerminal("R2", output)
	for _, tc := range []struct{ name, stream string }{
		{"unknown response", opaqueMergeItemEvent("done", checkpoint, `,"output_index":0`) + strings.Replace(withID, `"id":"R2",`, "", 1)},
		{"same response and contested index", opaqueMergeItemEvent("done", checkpoint, `,"output_index":0,"response_id":"R2"`) + withID},
	} {
		for _, route := range []string{"compact", "compact-passthrough"} {
			t.Run(route+"/"+tc.name, func(t *testing.T) {
				code, body, _, err := opaqueOutputRequest(t, route, resilience.GrokCompactLegacyCompleted, tc.stream, false)
				require.NoError(t, err)
				require.Equal(t, 200, code)
				items := gjson.Get(body, "output").Array()
				require.Len(t, items, 2)
				require.Equal(t, "M", items[0].Get("id").String())
				require.Equal(t, "ordinary text", items[0].Get("content.0.text").String())
				require.Equal(t, "C", items[1].Get("id").String())
				require.Equal(t, "cipher-c", items[1].Get("encrypted_content").String())
			})
		}
	}
}

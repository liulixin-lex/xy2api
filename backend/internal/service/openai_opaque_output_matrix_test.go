//go:build unit

package service

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func opaqueOutputFixture(scenario, kind string) string {
	item := func(id, field string) string {
		return fmt.Sprintf(`{"id":"%s","type":"%s"%s}`, id, kind, field)
	}
	cipher := `,"encrypted_content":"fixture-cipher"`
	done := func(index int, item string) string {
		return fmt.Sprintf("data: {\"type\":\"response.output_item.done\",\"output_index\":%d,\"item\":%s}\n\n", index, item)
	}
	first, second := item("item_a", ""), item("item_b", "")
	a, b := item("item_a", cipher), item("item_b", `,"encrypted_content":"other-cipher"`)
	var frames string
	switch scenario {
	case "delta":
		frames = fmt.Sprintf("data: {\"type\":\"response.reasoning_summary_text.delta\",\"item_id\":\"item_a\",\"output_index\":0,\"sequence_number\":1,\"delta\":\"\",\"item\":%s,\"encrypted_content\":\"fixture-cipher\"}\n\n", first)
	case "done":
		frames = done(0, a)
	case "terminal":
		first = a
	case "repeat-id":
		frames = done(0, a) + done(1, a)
	case "duplicate-done":
		frames = done(0, a) + done(0, a)
	case "index-conflict":
		frames = done(0, b)
	case "multiple":
		frames = done(0, a) + done(1, b)
		first += "," + second
	case "out-of-order":
		frames = done(1, b) + done(0, a)
		first += "," + second
	case "terminal-reordered":
		frames = done(0, a) + done(1, b)
		first = second + "," + first
	case "explicit-empty":
		frames = done(0, a)
		first = item("item_a", `,"encrypted_content":""`)
	case "explicit-null":
		frames = done(0, a)
		first = item("item_a", `,"encrypted_content":null`)
	case "added-only-missing", "added-only-empty", "done-missing", "two-missing":
		source := a
		if scenario == "added-only-empty" {
			source = first
		}
		frames = done(1, source)
		if strings.HasPrefix(scenario, "added-only") {
			frames = strings.Replace(frames, "_item.done", "_item.added", 1)
		}
		if scenario == "two-missing" {
			frames += done(2, b)
		}
		first = `{"id":"msg_fixture","type":"message","role":"assistant","content":[]}`
	}
	var terminalItems []map[string]json.RawMessage
	if err := json.Unmarshal([]byte("["+first+"]"), &terminalItems); err == nil {
		for index, item := range terminalItems {
			encodedIndex, _ := json.Marshal(index)
			item["output_index"] = encodedIndex
		}
	}
	terminalOutput, _ := json.Marshal(terminalItems)
	created := "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_fixture\"}}\n\n"
	return created + frames + "data: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_fixture\",\"status\":\"completed\",\"output\":" + string(terminalOutput) + ",\"usage\":{\"input_tokens\":2,\"output_tokens\":1,\"total_tokens\":3}}}\n\n"
}

func opaqueOutputRequest(t *testing.T, route string, mode resilience.GrokCompactFailedStatusMode, upstream string, bridge bool) (int, string, *opaquestate.Recorder, error) {
	t.Helper()
	c, rec := newCompactBridgeTestContext(t, bridge)
	if route == "native" || route == "passthrough" || route == "stream" {
		c.Request.URL.Path = "/v1/responses"
	}
	old := *resilience.Current()
	settings := resilience.Defaults()
	settings.EncryptedState.GroupOverrides = map[int64]resilience.EncryptedStateOverride{71: {GrokCompactFailedStatus: &mode}}
	resilience.Publish(settings)
	state := resilience.NewRequestState()
	resilience.Publish(old)
	state.SetGroup(71)
	ctx := resilience.WithRequestState(context.Background(), state)
	r := opaquestate.NewRecorder()
	turn, _ := state.BeginOpaqueTurn(r, opaquestate.TenantDigester{})
	state.SetSession(71, "", nil)
	ctx = resilience.WithOpaqueTurn(ctx, turn)
	c.Request = c.Request.WithContext(ctx)
	svc := newCompactBridgeTestService()
	account := &Account{ID: 1, Type: AccountTypeAPIKey, Platform: PlatformOpenAI}
	if strings.HasPrefix(route, "grok") {
		account.Platform = PlatformGrok
	}
	media := "application/json"
	if strings.HasPrefix(upstream, "data:") {
		media = "text/event-stream"
	}
	resp := &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{media}},
		Body:       io.NopCloser(strings.NewReader(upstream)),
	}
	var err error
	switch route {
	case "grok-json", "grok-json-bridge", "grok-sse", "grok-sse-bridge":
		const input = `{"model":"grok","input":[{"id":"cmp_previous","type":"compaction","encrypted_content":"fixture-previous"}]}`
		account.Credentials = map[string]any{"api_key": "fixture-key", "base_url": "https://upstream.example/v1"}
		wire := &httpUpstreamRecorder{resp: resp}
		svc.httpUpstream = wire
		_, err = svc.forwardGrokResponses(ctx, c, account, []byte(input), "grok", false, time.Now())
		require.Len(t, wire.bodies, 1)
		require.Equal(t, "reasoning", gjson.GetBytes(wire.bodies[0], "input.0.type").String())
		require.Equal(t, "fixture-previous", gjson.GetBytes(wire.bodies[0], "input.0.encrypted_content").String())
		t.Logf("DISPATCH %s account=%d body=%x", t.Name(), account.ID, sha256.Sum256(wire.bodies[0]))
	case "stream":
		_, err = svc.handleStreamingResponse(ctx, resp, c, account, time.Now(), "fixture-model", "fixture-model")
	case "passthrough", "compact-passthrough":
		_, err = svc.handleNonStreamingResponsePassthrough(ctx, resp, c, account, "fixture-model", "fixture-model")
	default:
		_, err = svc.handleNonStreamingResponse(ctx, resp, c, account, "fixture-model", "fixture-model")
	}
	status := 0
	if c.Writer.Written() {
		status = rec.Code
	}
	return status, rec.Body.String(), r, err
}

// Opt-in so the same assertions-free probe can run against a Git baseline.
func TestOpaqueOutputBaselineMatrix(t *testing.T) {
	if os.Getenv("OPAQUE_OUTPUT_MATRIX") == "" {
		t.Skip("set OPAQUE_OUTPUT_MATRIX=1 to emit the baseline comparison")
	}
	generatedID := regexp.MustCompile(`"cmp_[0-9a-f]{32}"`)
	run := func(route, scenario, upstream string, bridge bool) {
		for _, mode := range []resilience.GrokCompactFailedStatusMode{resilience.GrokCompactLegacyCompleted, resilience.GrokCompactAsUpstream} {
			t.Run(route+"/"+scenario+"/"+string(mode), func(t *testing.T) {
				status, body, rec, err := opaqueOutputRequest(t, route, mode, upstream, bridge)
				body = generatedID.ReplaceAllString(body, `"cmp_generated"`)
				result := gjson.Parse(body)
				if strings.HasPrefix(body, "event:") || strings.HasPrefix(body, "data:") {
					_, _, payload := extractOpenAISSETerminalEvent(body)
					result = gjson.GetBytes(payload, "response")
				}
				var contents []string
				for _, item := range result.Get("output").Array() {
					contents = append(contents, item.Get("id").String()+"="+item.Get("encrypted_content").Raw)
				}
				recorded, recordErr := rec.JSON()
				require.NoError(t, recordErr)
				fmt.Printf("MATRIX %s %d %s %v %x %v shadow=%s actions=%s merge=%s\n",
					t.Name(), status, result.Get("status").String(), contents, sha256.Sum256([]byte(body)), err,
					gjson.GetBytes(recorded, "shadow").Raw, gjson.GetBytes(recorded, "actions").Raw, gjson.GetBytes(recorded, "out").Raw)
			})
		}
	}
	for _, route := range []string{"native", "passthrough", "stream", "compact", "compact-passthrough", "grok-sse"} {
		kind := "reasoning"
		if strings.HasPrefix(route, "compact") {
			kind = "compaction"
		}
		for _, scenario := range []string{"delta", "done", "terminal", "missing", "repeat-id", "duplicate-done", "index-conflict", "multiple", "out-of-order", "terminal-reordered", "explicit-empty", "explicit-null", "added-only-missing", "added-only-empty", "done-missing", "two-missing"} {
			run(route, scenario, opaqueOutputFixture(scenario, kind), false)
		}
	}
	for _, status := range []string{"completed", "failed", "incomplete", "missing-status", "no-artifact"} {
		tail := `,"output":[{"id":"item_a","type":"reasoning","encrypted_content":"fixture-cipher"}]}`
		head := `{"id":"resp_fixture","object":"response"`
		if status != "missing-status" {
			value := status
			if status == "no-artifact" {
				value = "completed"
				tail = `,"output":[{"type":"message","content":[{"type":"output_text","text":"summary only"}]}]}`
			}
			head += fmt.Sprintf(`,"status":%q`, value)
		}
		if status == "failed" {
			head += `,"error":{"code":"fixture_error","message":"Fixture upstream failure"}`
		}
		if status == "incomplete" {
			head += `,"incomplete_details":{"reason":"max_output_tokens"}`
		}
		run("grok-json", status, head+tail, false)
		run("grok-json-bridge", status, head+tail, true)
		if status == "failed" || status == "incomplete" {
			sse := fmt.Sprintf("data: {\"type\":\"response.%s\",\"response\":%s}\n\n", status, head+tail)
			run("grok-sse", status, sse, false)
			run("grok-sse-bridge", status, sse, true)
		}
	}
}

func TestBufferedResponsesOpaqueMerge(t *testing.T) {
	for _, route := range []string{"native", "passthrough", "compact", "compact-passthrough"} {
		for _, tc := range []struct {
			scenario  string
			payloads  []string
			restored  int64
			conflicts int64
		}{
			{"done", []string{`"fixture-cipher"`}, 1, 0},
			{"delta", []string{""}, 0, 0},
			{"terminal", []string{`"fixture-cipher"`}, 0, 0},
			{"missing", []string{""}, 0, 0},
			{"repeat-id", []string{""}, 0, 1},
			{"duplicate-done", []string{""}, 0, 1},
			{"index-conflict", []string{""}, 0, 1},
			{"multiple", []string{`"fixture-cipher"`, `"other-cipher"`}, 2, 0},
			{"out-of-order", []string{`"fixture-cipher"`, `"other-cipher"`}, 2, 0},
			{"terminal-reordered", []string{"", ""}, 0, 2},
			{"explicit-empty", []string{`""`}, 0, 0},
			{"explicit-null", []string{`"fixture-cipher"`}, 1, 0},
		} {
			t.Run(route+"/"+tc.scenario, func(t *testing.T) {
				kind := "reasoning"
				if strings.HasPrefix(route, "compact") {
					kind = "compaction"
				}
				status, response, r, err := opaqueOutputRequest(t, route, resilience.GrokCompactLegacyCompleted, opaqueOutputFixture(tc.scenario, kind), false)
				require.NoError(t, err)
				require.Equal(t, http.StatusOK, status)
				items := gjson.Get(response, "output").Array()
				require.Len(t, items, len(tc.payloads))
				for i, item := range items {
					require.Equal(t, tc.payloads[i], item.Get("encrypted_content").Raw)
				}
				data, err := r.JSON()
				require.NoError(t, err)
				require.Equal(t, tc.restored, gjson.GetBytes(data, "out.merge_restored").Int())
				require.Equal(t, tc.conflicts, gjson.GetBytes(data, "out.merge_identity_conflict").Int())
			})
		}
	}
}

func TestCompactWholeItemRequiresUniqueEncryptedSource(t *testing.T) {
	for _, route := range []string{"compact", "compact-passthrough"} {
		for _, tc := range []struct {
			scenario, action string
			items            int
		}{
			{"added-only-missing", "", 2},
			{"added-only-empty", "", 2},
			{"done-missing", "", 2},
			{"two-missing", "", 3},
		} {
			t.Run(route+"/"+tc.scenario, func(t *testing.T) {
				_, response, r, err := opaqueOutputRequest(t, route, resilience.GrokCompactLegacyCompleted, opaqueOutputFixture(tc.scenario, "compaction"), false)
				require.NoError(t, err)
				items := gjson.Get(response, "output").Array()
				require.Len(t, items, tc.items)
				require.Equal(t, "msg_fixture", items[0].Get("id").String())
				if tc.scenario != "added-only-empty" {
					require.Equal(t, "fixture-cipher", items[1].Get("encrypted_content").String())
				}
				data, err := r.JSON()
				require.NoError(t, err)
				require.Equal(t, tc.action, gjson.GetBytes(data, "actions.0.action").String())
			})
		}
	}
}

func TestBufferedResponsesOpaqueArgumentsRequireMatchingCall(t *testing.T) {
	const frame = "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_fixture\"}}\n\n" + "data: " + `{"type":"response.output_item.done","output_index":0,"item":{"type":"function_call","id":"call_item","call_id":"call_test","name":"task","arguments":"{\"fixture\":\"value\"}","encrypted_function_args":["fixture"]}}` + "\n\n"
	for _, tc := range []struct {
		name, callID, field, want string
	}{
		{"missing", "call_test", "", `["fixture"]`},
		{"empty", "call_test", `,"encrypted_function_args":[]`, "[]"},
		{"wrong_call", "other_call", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := frame + fmt.Sprintf("data: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_fixture\",\"status\":\"completed\",\"output\":[{\"id\":\"call_item\",\"type\":\"function_call\",\"call_id\":%q,\"name\":\"task\",\"arguments\":\"{\\\"fixture\\\":\\\"value\\\"}\"%s}]}}\n\n", tc.callID, tc.field)
			_, response, _, err := opaqueOutputRequest(t, "native", resilience.GrokCompactLegacyCompleted, body, false)
			require.NoError(t, err)
			require.Equal(t, tc.want, gjson.Get(response, "output.0.encrypted_function_args").Raw)
			require.Equal(t, tc.callID, gjson.Get(response, "output.0.call_id").String())
		})
	}
}

func TestGrokCompactLegacyAllocations(t *testing.T) {
	if os.Getenv("OPAQUE_OUTPUT_MATRIX") == "" {
		t.Skip("set OPAQUE_OUTPUT_MATRIX=1 to compare allocations against the baseline")
	}
	svc := newCompactBridgeTestService()
	account := &Account{ID: 1, Type: AccountTypeAPIKey, Platform: PlatformGrok}
	for _, status := range []string{"completed", "incomplete"} {
		upstream := fmt.Sprintf(`{"id":"resp_fixture","status":%q,"output":[{"type":"reasoning","encrypted_content":"fixture"}],"usage":{"input_tokens":2,"output_tokens":1,"total_tokens":3}}`, status)
		allocs := testing.AllocsPerRun(64, func() {
			c, _ := newCompactBridgeTestContext(t, false)
			ctx := resilience.WithRequestState(context.Background(), resilience.NewRequestState())
			c.Request = c.Request.WithContext(ctx)
			resp := &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(strings.NewReader(upstream)),
			}
			_, err := svc.handleNonStreamingResponse(ctx, resp, c, account, "fixture-model", "fixture-model")
			require.NoError(t, err)
		})
		fmt.Printf("ALLOC %s %.0f\n", status, allocs)
	}
}

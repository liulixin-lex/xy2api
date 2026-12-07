//go:build unit

package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	coderws "github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	pkghttputil "github.com/liulixin-lex/xy2api/internal/pkg/httputil"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

const markerStreamFixture = "event: response.output_text.delta\r\n" +
	`data: {"type":"response.output_text.delta","item_id":"m","output_index":0,"content_index":0,"delta":"[encrypted "}` + "\r\n\r\n" +
	`data: {"type":"response.output_text.delta","item_id":"m","output_index":0,"content_index":0,"delta":"content omitted]"}` + "\n\n" +
	`data: {"type":"response.output_item.done","output_index":0,"item":{"type":"message","id":"m","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}}` + "\n\n" +
	`data: {"type":"response.completed","response":{"id":"resp_marker","status":"completed","output":[{"type":"message","id":"m","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}],"usage":{"input_tokens":2,"output_tokens":3}}}` + "\n\n"

const markerDelta = `{"type":"response.output_text.delta","delta":"[encrypted content omitted]"}`

func startOpaqueMarkerMatch(ctx context.Context, body []byte, alert func(opaquestate.MarkerFamily)) *opaqueMarkerMatch {
	return startOpaqueMarkerWSMatch(ctx, body, false, alert)
}

func TestOpaqueMarkerHTTPPreservesResponseBytes(t *testing.T) {
	before := resilience.Current().Clone()
	t.Cleanup(func() { resilience.Publish(before) })
	gin.SetMode(gin.TestMode)
	account := &Account{ID: 81, Type: AccountTypeAPIKey, Platform: PlatformOpenAI}
	service := &OpenAIGatewayService{cfg: &config.Config{}}
	for _, tc := range []struct {
		name      string
		mediaType string
		payload   string
	}{
		{"SSE", "text/event-stream", markerStreamFixture},
		{"JSON", "application/json", `{"id":"resp_marker","output":[{"type":"message","id":"m","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}],"usage":{"input_tokens":2,"output_tokens":3}}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var baseline string
			var baselineFlushes []string
			for _, enabled := range []bool{false, true} {
				settings := resilience.Defaults()
				settings.EncryptedState.MarkerDetection = enabled
				resilience.Publish(settings)
				writer := newOpenAIResponseFlushRecorder()
				c, _ := gin.CreateTestContext(writer)
				state := resilience.NewRequestState()
				rec := opaquestate.NewRecorder()
				turn, _ := state.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
				ctx := resilience.WithOpaqueTurn(resilience.WithRequestState(t.Context(), state), turn)
				c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
				InstallDeliveryTracking(c, time.Now())
				alerts := 0
				finish := startOpaqueMarkerHTTP(ctx, c, []byte(`{"input":[{"role":"user","content":"hello"}]}`), func(family opaquestate.MarkerFamily) {
					require.Equal(t, opaquestate.MarkerFamilyGatewayM3, family)
					alerts++
					rendered, _ := writer.snapshot()
					require.Contains(t, rendered, "content omitted]")
				})
				resp := &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{tc.mediaType}},
					Body:       io.NopCloser(strings.NewReader(tc.payload)),
				}
				if tc.name == "SSE" {
					_, err := service.handleStreamingResponsePassthrough(ctx, resp, c, account, time.Now(), "example", "example")
					require.NoError(t, err)
					require.Zero(t, alerts, "no alert during delivery")
				} else {
					_, err := service.handleNonStreamingResponsePassthrough(ctx, resp, c, account, "example", "example")
					require.NoError(t, err)
				}
				finish(nil)
				rendered, flushes := writer.snapshot()
				markers := rec.Snapshot().Markers
				require.NotNil(t, markers)
				if !enabled {
					baseline, baselineFlushes = rendered, flushes
					require.False(t, markers.OutputScannable)
					require.Zero(t, alerts)
					continue
				}
				require.Equal(t, baseline, rendered)
				require.Equal(t, baselineFlushes, flushes)
				require.Equal(t, opaquestate.Markers{OutputScannable: true, FirstOutput: 1}, *markers)
				require.Equal(t, 1, alerts)
			}
		})
	}
}

func TestOpaqueMarkerHistoryAndDeltaIdentity(t *testing.T) {
	const itemDone = `{"type":"response.output_item.done","item":{"type":"message","id":"m","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}}`
	const completed = `{"type":"response.completed","response":{"output":[{"type":"message","id":"m","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}]}}`
	for _, tc := range []struct {
		name    string
		history string
		want    opaquestate.Markers
	}{
		{"new", `{"input":"hello"}`, opaquestate.Markers{OutputScannable: true, FirstOutput: 1}},
		{"quoted", `{"input":[{"role":"user","content":[{"type":"input_text","text":"Quoting [encrypted content omitted] here"}]}]}`, opaquestate.Markers{OutputScannable: true, UserQuoted: 1}},
		{"replayed", `{"input":[{"role":"assistant","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}]}`, opaquestate.Markers{OutputScannable: true, InHistory: 1}},
		{"tool_payload", `{"input":[{"type":"function_call","arguments":"[encrypted content omitted]"}]}`, opaquestate.Markers{OutputScannable: true}},
		{"responses_function_call_output", `{"input":[{"type":"function_call_output","output":"[encrypted content omitted]"}]}`, opaquestate.Markers{OutputScannable: true}},
		{"responses_developer", `{"input":[{"role":"developer","content":"[encrypted content omitted]"}]}`, opaquestate.Markers{OutputScannable: true}},
		{"responses_system", `{"input":[{"role":"system","content":"[encrypted content omitted]"}]}`, opaquestate.Markers{OutputScannable: true}},
		{"responses_instructions", `{"input":"hello","instructions":"[encrypted content omitted]"}`, opaquestate.Markers{OutputScannable: true}},
		{"chat_tool_role", `{"messages":[{"role":"tool","content":"[encrypted content omitted]"}]}`, opaquestate.Markers{OutputScannable: true}},
		{"chat_system_role", `{"messages":[{"role":"system","content":"[encrypted content omitted]"}]}`, opaquestate.Markers{OutputScannable: true}},
		{"anthropic_tool_result", `{"messages":[{"role":"user","content":[{"type":"tool_result","content":[{"type":"text","text":"[encrypted content omitted]"}]}]}]}`, opaquestate.Markers{OutputScannable: true}},
		{"anthropic_system", `{"messages":[],"system":[{"type":"text","text":"[encrypted content omitted]"}]}`, opaquestate.Markers{OutputScannable: true}},
		{"continuation", `{"previous_response_id":"resp_prior","input":[{"type":"function_call_output","output":"other"}]}`, opaquestate.Markers{OutputScannable: true, Indeterminate: 1}},
		{"noncanonical_continuation", `{"Previous_Response_\u0049D":"resp_prior","input":"hello"}`, opaquestate.Markers{OutputScannable: true, Indeterminate: 1}},
		{"visible_continuation", `{"previous_response_id":"resp_prior","input":"[encrypted content omitted]"}`, opaquestate.Markers{OutputScannable: true, Indeterminate: 1, UserQuoted: 1}},
		{"nested_business_field", `{"metadata":{"previous_response_id":"business"},"input":"hello"}`, opaquestate.Markers{OutputScannable: true, FirstOutput: 1}},
		{"null_continuation", `{"previous_response_id":null,"input":"hello"}`, opaquestate.Markers{OutputScannable: true, FirstOutput: 1}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := opaquestate.NewRecorder()
			ctx := opaquestate.NewContext(context.Background(), rec)
			alerts := 0
			match := startOpaqueMarkerMatch(ctx, []byte(tc.history), func(opaquestate.MarkerFamily) { alerts++ })
			require.NotNil(t, match)
			match.observeWS([]byte(`{"type":"response.output_text.delta","item_id":"m","delta":"[encrypted "}`))
			match.observeWS([]byte(`{"type":"response.output_text.delta","item_id":"m","delta":"content omitted]"}`))
			match.observeWS([]byte(itemDone))
			match.observeWS([]byte(completed))
			match.finish(false)
			require.Equal(t, tc.want, *rec.Snapshot().Markers)
			require.Equal(t, tc.want.FirstOutput, alerts)
		})
	}

	rec := opaquestate.NewRecorder()
	match := startOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), []byte(`{"input":"hi"}`), nil)
	match.observeWS([]byte(`{"type":"response.output_text.delta","item_id":"a","delta":"[encrypted "}`))
	match.observeWS([]byte(`{"type":"response.output_text.delta","item_id":"b","delta":"content omitted]"}`))
	match.finish(false)
	require.Equal(t, opaquestate.Markers{OutputScannable: true, InboundRolesUnscannable: true}, *rec.Snapshot().Markers)
}

func TestOpaqueMarkerBoundsAndPanic(t *testing.T) {
	rec := opaquestate.NewRecorder()
	ctx := opaquestate.NewContext(t.Context(), rec)
	history := []byte(`{"input":"` + strings.Repeat("x", opaqueMarkerScanBytes) + `"}`)
	large := newOpaqueMarkerMatch(ctx, func() opaqueMarkerInbound {
		// Exercise the role size limit independently of wall-clock scheduling.
		return scanOpaqueMarkerInboundUntil(history, time.Time{})
	}, nil)
	require.NotNil(t, large)
	large.observeWS([]byte(markerDelta))
	large.finish(false)
	require.Equal(t, opaquestate.Markers{OutputScannable: true, InboundRolesUnscannable: true, FirstOutput: 1}, *rec.Snapshot().Markers)

	match := startOpaqueMarkerMatch(ctx, []byte(`{"input":"hello"}`), func(opaquestate.MarkerFamily) { panic("observer failure") })
	scan := &opaqueMarkerHTTP{match: match, left: opaqueMarkerScanBytes}
	appendOpaqueMarkerHTTP(scan, markerStreamFixture)
	require.NotPanics(t, func() { scan.drain("text/event-stream", true) })
	require.False(t, rec.Snapshot().Markers.OutputScannable)

	match = startOpaqueMarkerMatch(ctx, []byte(`{"input":"hello"}`), nil)
	scan = &opaqueMarkerHTTP{match: match, left: opaqueMarkerScanBytes}
	appendOpaqueMarkerHTTP(scan, strings.Repeat("x", opaqueMarkerScanBytes+1))
	appendOpaqueMarkerHTTP(scan, markerStreamFixture)
	require.Len(t, scan.pending, opaqueMarkerScanBytes)
	scan.drain("text/event-stream", true)
	require.False(t, rec.Snapshot().Markers.OutputScannable)
}

func TestOpaqueMarkerForwardUsesRequestRecorder(t *testing.T) {
	gin.SetMode(gin.TestMode)
	const payload = `{"id":"resp_marker","object":"response","model":"gpt-5.2","status":"completed","output":[{"type":"message","id":"m","role":"assistant","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}],"usage":{"input_tokens":2,"output_tokens":3}}`
	for _, tc := range []struct {
		name, body string
		complete   bool
	}{
		{"inline", `{"model":"gpt-5.2","stream":false,"input":[{"role":"user","content":"hello"}]}`, true},
		{"empty_pointer", `{"model":"gpt-5.2","input":"hello","previous_response_id":"  "}`, true},
		{"last_pointer_empty", `{"model":"gpt-5.2","input":"hello","previous_response_id":"resp_prior","previous_response_id":""}`, true},
		{"null_pointer", `{"model":"gpt-5.2","input":"hello","previous_response_id":null}`, true},
		{"case_and_escape_pointer", `{"model":"gpt-5.2","input":"hello","Previous_Response_\u0049D":"resp_prior"}`, false},
		{"previous_response", `{"model":"gpt-5.2","input":"hello","previous_response_id":"resp_prior"}`, false},
		{"conversation_string", `{"model":"gpt-5.2","input":"hello","conversation":"conv_1"}`, false},
		{"conversation_object", `{"model":"gpt-5.2","input":"hello","conversation":{"id":"conv_1"}}`, false},
		{"item_reference", `{"model":"gpt-5.2","input":[{"type":"item_reference","id":"msg_1"}]}`, false},
		{"escaped_item_reference", `{"model":"gpt-5.2","input":[{"type":"item_\u0072eference","id":"msg_1"}]}`, false},
		{"unknown_item", `{"model":"gpt-5.2","input":[{"type":"unrecognized","id":"msg_1"}]}`, false},
		{"absent_history", `{"model":"gpt-5.2","instructions":"hello"}`, false},
		{"nested_business_field", `{"model":"gpt-5.2","input":"hello","metadata":{"conversation":"opaque","previous_response_id":"opaque"}}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := []byte(tc.body)

			account := &Account{
				ID: 81, Platform: PlatformOpenAI, Type: AccountTypeAPIKey, Concurrency: 1,
				Status: StatusActive, Schedulable: true,
				Credentials: map[string]any{"api_key": "fixture", "base_url": "https://relay.example.test"},
				Extra:       map[string]any{"openai_passthrough": true},
			}
			upstream := &httpUpstreamRecorder{resp: &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": {"application/json"}},
				Body:       io.NopCloser(strings.NewReader(payload)),
			}}
			worker := newUpstreamFingerprintService(&config.Config{}, nil, nil, nil)
			svc := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: upstream, upstreamFingerprint: worker}
			writer := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(writer)
			state := resilience.NewRequestState()
			rec := opaquestate.NewRecorder()
			turn, _ := state.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
			ctx := resilience.WithOpaqueTurn(resilience.WithRequestState(t.Context(), state), turn)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
			InstallDeliveryTracking(c, time.Now())
			RememberOpaqueMarkerIngress(c, body)
			normalized, err := pkghttputil.NormalizeContinuationControl(body)
			require.NoError(t, err)
			_, err = svc.Forward(ctx, c, account, normalized)
			require.NoError(t, err)
			require.Equal(t, payload, writer.Body.String())
			want := opaquestate.Markers{OutputScannable: true}
			if tc.complete {
				want.FirstOutput = 1
				require.Len(t, worker.alerts, 1)
				require.Equal(t, upstreamMarkerAlert{host: "relay.example.test", key: upstreamMarkerKey{accountID: 81, family: opaquestate.MarkerFamilyGatewayM3}, requestID: state.GatewayRequestID()}, <-worker.alerts)
			} else {
				want.Indeterminate = 1
				require.Empty(t, worker.alerts)
			}
			require.Equal(t, want, *rec.Snapshot().Markers)
		})
	}
}

func TestOpaqueMarkerWebSocketPreservesDeliveredFrames(t *testing.T) {
	for _, tc := range []struct{ name, control, next string }{
		{"previous_response", "", `{"type":"response.create","model":"gpt-5.2","previous_response_id":"resp_ws_marker","input":"continue"}`},
		{"session_update", `{"type":"session.update","session":{"instructions":"[encrypted content omitted]"}}`, `{"type":"response.create","model":"gpt-5.2","input":"continue"}`},
		{"conversation_item_create", `{"type":"conversation.item.create","item":{"type":"message","role":"user","content":[{"type":"input_text","text":"[encrypted content omitted]"}]}}`, `{"type":"response.create","model":"gpt-5.2","input":"continue"}`},
	} {
		t.Run(tc.name, func(t *testing.T) { testOpaqueMarkerWebSocketTurns(t, tc.control, tc.next) })
	}
}

func testOpaqueMarkerWebSocketTurns(t *testing.T, control, next string) {
	before := resilience.Current().Clone()
	t.Cleanup(func() { resilience.Publish(before) })
	frames := []string{
		`{"type":"response.output_text.delta","item_id":"m","output_index":0,"delta":"[encrypted "}`,
		`{"type":"response.output_text.delta","item_id":"m","output_index":0,"delta":"content omitted]"}`,
		`{"type":"response.output_item.done","output_index":0,"item":{"type":"message","id":"m","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}}`,
		`{"type":"response.completed","response":{"id":"resp_ws_marker","status":"completed","output":[{"type":"message","id":"m","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}],"usage":{"input_tokens":2,"output_tokens":3}}}`,
	}
	for _, enabled := range []bool{false, true} {
		settings := resilience.Defaults()
		settings.EncryptedState.MarkerDetection = enabled
		resilience.Publish(settings)
		upstream := newStagedPassthroughConn()
		svc := newPassthroughLifecycleService(passthroughLifecycleConfig(), upstream)
		recorders := [2]*opaquestate.Recorder{opaquestate.NewRecorder(), opaquestate.NewRecorder()}
		state := resilience.NewRequestState()
		ctx, cancel := context.WithTimeout(resilience.WithRequestState(t.Context(), state), 5*time.Second)
		turns := make(chan *opaquestate.Markers, 1)
		server, serverErr := startPassthroughLifecycleServerWithHooks(t, ctx, svc, passthroughLifecycleAccount(), func(*gin.Context) *OpenAIWSIngressHooks {
			return &OpenAIWSIngressHooks{
				PolicyContext: func(base context.Context, index int) context.Context {
					turn, _ := state.BeginOpaqueTurn(recorders[index-1], opaquestate.TenantDigester{})
					return resilience.WithOpaqueTurn(base, turn)
				},
				AfterTurn: func(index int, _ *OpenAIForwardResult, _ error) {
					turns <- recorders[index-1].Snapshot().Markers
				},
			}
		})
		t.Cleanup(server.Close)
		t.Cleanup(cancel)
		conn, _, err := coderws.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), nil)
		require.NoError(t, err)
		t.Cleanup(func() { _ = conn.CloseNow() })
		for i, request := range []string{
			`{"type":"response.create","model":"gpt-5.2","input":[{"role":"user","content":"hi"}]}`,
			next,
		} {
			if i == 1 && control != "" {
				require.NoError(t, conn.Write(ctx, coderws.MessageText, []byte(control)))
				require.JSONEq(t, control, string(requirePassthroughUpstreamWrite(t, upstream, 3*time.Second)))
			}
			require.NoError(t, conn.Write(ctx, coderws.MessageText, []byte(request)))
			require.NotEmpty(t, requirePassthroughUpstreamWrite(t, upstream, 3*time.Second))
			for _, frame := range frames {
				if i == 1 {
					frame = strings.ReplaceAll(frame, "resp_ws_marker", "resp_ws_marker_next")
				}
				upstream.Send(frame)
				messageType, delivered, err := conn.Read(ctx)
				require.NoError(t, err)
				require.Equal(t, coderws.MessageText, messageType)
				require.Equal(t, frame, string(delivered))
			}
			select {
			case marks := <-turns:
				want := opaquestate.Markers{OutputScannable: enabled}
				if enabled {
					if i == 0 {
						want.FirstOutput = 1
					} else {
						want.Indeterminate = 1
					}
				}
				require.Equal(t, &want, marks)
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
		}
		require.NoError(t, conn.Close(coderws.StatusNormalClosure, ""))
		select {
		case err := <-serverErr:
			require.NoError(t, err)
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
		cancel()
	}
}

func TestOpaqueMarkerLargeInboundSuppressesEscapedMatches(t *testing.T) {
	prefix := strings.Repeat("x", opaqueMarkerScanBytes+8192-8)
	for _, marker := range []string{opaqueMarkerText[0], `\u005Bencrypted\u0020content omitted\u005d`} {
		rec := opaquestate.NewRecorder()
		body := []byte(`{"input":"hello","instructions":"` + prefix + marker + `"}`)
		match := newOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), func() opaqueMarkerInbound {
			return scanOpaqueMarkerInboundUntil(body, time.Time{})
		}, func(opaquestate.MarkerFamily) { t.Error("alert for inbound text") })
		match.observeWS([]byte(markerDelta))
		match.finish(false)
		require.Equal(t, opaquestate.Markers{OutputScannable: true, InboundRolesUnscannable: true}, *rec.Snapshot().Markers)
		raw, err := rec.JSON()
		require.NoError(t, err)
		require.Contains(t, string(raw), `"in_history":null,"first_output":0,"user_quoted":null`)
	}
}

func TestOpaqueMarkerSinglePassEscapes(t *testing.T) {
	for _, offset := range []int{0, opaqueMarkerClockInterval - 7, 8191} {
		input := []byte(`{"input":"` + strings.Repeat("x", offset) + `\uD83D\uDE42\"[\u0065ncrypted\u0020content omitted]\n\t\r\b\f\/\\"}`)
		got := scanOpaqueMarkerInbound(input)
		require.False(t, got.partialHistory)
		require.EqualValues(t, 1, got.found)
		require.Equal(t, 1, got.counts.UserQuoted)
	}
	for _, input := range []string{
		`{"input":[{"role":"user","content":[{"type":"input_text","text":"\u005b"},{"type":"input_text","text":"encrypted content omitted]"}]}]}`,
		`{"input":"\\u005bencrypted content omitted]"}`,
		`{"input":"[encrypted\uD83D\uDE42 content omitted]"}`,
		`{"input":"[encrypted\u00a0content omitted]"}`,
	} {
		require.Zero(t, scanOpaqueMarkerInbound([]byte(input)).found)
	}
	for i, text := range opaqueMarkerText {
		input := fmt.Appendf(nil, `{"input":%q}`, text)
		require.EqualValues(t, 1<<i, scanOpaqueMarkerInbound(input).found)
	}
}

func TestOpaqueMarkerTruncationIsUnscannable(t *testing.T) {
	for _, kind := range []string{"sse", "ws", "json"} {
		t.Run(kind, func(t *testing.T) {
			rec := opaquestate.NewRecorder()
			match := startOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), []byte(`{"input":"hello"}`), nil)
			nonMatch := `{"type":"response.output_text.delta","delta":"normal"}`
			padded := strings.Repeat(" ", opaqueMarkerScanBytes-len(nonMatch)) + nonMatch
			switch kind {
			case "sse":
				scan := &opaqueMarkerHTTP{match: match, left: opaqueMarkerScanBytes}
				appendOpaqueMarkerHTTP(scan, "data: "+nonMatch+"\n\n")
				scan.drain("text/event-stream", false)
				require.True(t, match.result.OutputScannable)
				appendOpaqueMarkerHTTP(scan, padded)
				appendOpaqueMarkerHTTP(scan, "data: "+markerDelta+"\n\n")
				scan.drain("text/event-stream", true)
			case "ws":
				match.observeWS([]byte(padded))
				require.True(t, match.result.OutputScannable)
				match.observeWS([]byte(markerDelta))
				match.finish(false)
			case "json":
				scan := &opaqueMarkerHTTP{match: match, left: opaqueMarkerScanBytes}
				appendOpaqueMarkerHTTP(scan, padded)
				appendOpaqueMarkerHTTP(scan, " ")
				scan.drain("application/json", true)
			}
			raw, err := rec.JSON()
			require.NoError(t, err)
			require.Contains(t, string(raw), `"output_scannable":false,"in_history":null,"first_output":null,"user_quoted":null`)
		})
	}
}

func TestOpaqueMarkerSSEFlushResumesAtLastOffset(t *testing.T) {
	rec := opaquestate.NewRecorder()
	match := startOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), []byte(`{"input":"hello"}`), nil)
	scan := &opaqueMarkerHTTP{match: match, left: opaqueMarkerScanBytes}
	appendOpaqueMarkerHTTP(scan, `data: {"type":"response.output_text.delta","delta":"`)
	chunk := strings.Repeat("x", 256)
	for range 600 {
		appendOpaqueMarkerHTTP(scan, chunk)
		scan.drain("text/event-stream", false)
		require.Equal(t, len(scan.pending), scan.offset)
	}
	appendOpaqueMarkerHTTP(scan, "[encrypted content omitted]\"}\r")
	scan.drain("text/event-stream", false)
	require.Equal(t, len(scan.pending)-1, scan.offset)
	appendOpaqueMarkerHTTP(scan, "\n\r\n")
	scan.drain("text/event-stream", true)
	require.Equal(t, opaquestate.Markers{OutputScannable: true, FirstOutput: 1}, *rec.Snapshot().Markers)
}

func TestOpaqueMarkerAlertsDistinguishFamilies(t *testing.T) {
	rec := opaquestate.NewRecorder()
	var alerts []opaquestate.MarkerFamily
	match := startOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), []byte(`{"input":"hello"}`),
		func(family opaquestate.MarkerFamily) { alerts = append(alerts, family) })
	for i, marker := range opaqueMarkerText {
		match.observeWS(fmt.Appendf(nil, `{"type":"response.output_text.delta","output_index":%d,"delta":%q}`, i, marker))
	}
	match.finish(false)
	require.Equal(t, len(opaqueMarkerText), rec.Snapshot().Markers.FirstOutput)
	require.Equal(t, []opaquestate.MarkerFamily{
		opaquestate.MarkerFamilyGatewayM3, opaquestate.MarkerFamilyRanxi, opaquestate.MarkerFamilyRitelDevs, opaquestate.MarkerFamilyCPABPS,
	}, alerts)
}

func TestOpaqueMarkerOriginalHTTPInputSurvivesDerivedBody(t *testing.T) {
	for _, inbound := range []string{`{"input":"hello"}`, `{"input":"hello","instructions":"[encrypted content omitted]"}`} {
		t.Run(inbound, func(t *testing.T) {
			settingsState := resilience.NewRequestState()
			rec := opaquestate.NewRecorder()
			turn, _ := settingsState.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
			ctx := resilience.WithOpaqueTurn(resilience.WithRequestState(t.Context(), settingsState), turn)
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
			InstallDeliveryTracking(c, time.Now())
			RememberOpaqueMarkerIngress(c, []byte(inbound))
			derived := []byte(`{"input":"[encrypted content omitted]"}`)
			if strings.Contains(inbound, opaqueMarkerText[0]) {
				derived = []byte(`{"input":"removed"}`)
			}
			finish := startOpaqueMarkerHTTP(ctx, c, derived, nil)
			c.Header("Content-Type", "text/event-stream")
			_, err := c.Writer.WriteString("data: " + markerDelta + "\n\n")
			require.NoError(t, err)
			finish(nil)
			wantNew := 0
			if !strings.Contains(inbound, opaqueMarkerText[0]) {
				wantNew = 1
			}
			require.Equal(t, opaquestate.Markers{OutputScannable: true, FirstOutput: wantNew}, *rec.Snapshot().Markers)
		})
	}
}

const markerCompatStream = `data: {"type":"response.created","response":{"id":"resp_compare","model":"gpt-5.2","status":"in_progress","output":[]}}` + "\n\n" +
	`data: {"type":"response.output_item.added","output_index":0,"item":{"type":"message","id":"msg_compare","role":"assistant","content":[]}}` + "\n\n" +
	`data: {"type":"response.output_text.delta","output_index":0,"item_id":"msg_compare","content_index":0,"delta":"[encrypted "}` + "\n\n" +
	`data: {"type":"response.output_text.delta","output_index":0,"item_id":"msg_compare","content_index":0,"delta":"content omitted]"}` + "\n\n" +
	`data: {"type":"response.completed","response":{"id":"resp_compare","model":"gpt-5.2","status":"completed","output":[{"type":"message","role":"assistant","id":"msg_compare","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}],"usage":{"input_tokens":2,"output_tokens":3}}}` + "\n\n"

func TestOpaqueMarkerCompatExitsPreserveBytes(t *testing.T) {
	for _, tc := range []struct {
		name, path, model string
		forward           func(*OpenAIGatewayService, context.Context, *gin.Context, *Account, []byte, string, string) (*OpenAIForwardResult, error)
	}{
		{"chat", "/v1/chat/completions", "gpt-5.2", (*OpenAIGatewayService).ForwardAsChatCompletions},
		{"messages", "/v1/messages", "claude-sonnet-4-5", (*OpenAIGatewayService).ForwardAsAnthropic},
	} {
		for _, stream := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/stream=%t", tc.name, stream), func(t *testing.T) {
				withResilienceSettings(t, nil)
				run := func(enabled bool, tool string, hosted bool) (string, []string) {
					t.Helper()
					settings := resilience.Current().Clone()
					settings.EncryptedState.MarkerDetection = enabled
					resilience.Publish(settings)
					body := fmt.Appendf(nil, `{"model":%q,"stream":%t,"max_tokens":16,"messages":[{"role":"user","content":"hello"}]}`, tc.model, stream)
					state := resilience.NewRequestState()
					rec := opaquestate.NewRecorder()
					turn, _ := state.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
					ctx := resilience.WithOpaqueTurn(resilience.WithRequestState(t.Context(), state), turn)
					writer := newOpenAIResponseFlushRecorder()
					c, _ := gin.CreateTestContext(writer)
					c.Request = httptest.NewRequest(http.MethodPost, tc.path, nil).WithContext(ctx)
					InstallDeliveryTracking(c, time.Now())
					response := markerCompatResponse()
					if tool != "" {
						withHostedTool := strings.Replace(markerCompatStream, `"output":[{"type":"message"`,
							`"output":[`+tool+`,{"type":"message"`, 1)
						response.Body = io.NopCloser(strings.NewReader(withHostedTool))
					}
					upstream := &httpUpstreamRecorder{resp: response}
					svc := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: upstream}
					account := passthroughLifecycleAccount()
					_, err := tc.forward(svc, ctx, c, account, body, "", "gpt-5.2")
					require.NoError(t, err)
					want := opaquestate.Markers{}
					if enabled {
						want = opaquestate.Markers{OutputScannable: true, FirstOutput: 1}
						if hosted {
							want.FirstOutput, want.Indeterminate = 0, 1
						}
					}
					require.Equal(t, &want, rec.Snapshot().Markers)
					rendered, flushes := writer.snapshot()
					require.Contains(t, rendered, opaqueMarkerText[0][:11])
					return rendered, flushes
				}
				run(true, `{"type":"web_search_call","status":"completed","id":"fixture_search"}`, true)
				run(true, `{"type":"tool_search_call","execution":"server","status":"completed","id":"fixture_search"}`, true)
				run(true, `{"type":"tool_search_call","execution":"client","status":"completed","id":"fixture_search"}`, false)
				for range 4 {
					start := time.Now().Unix()
					off, offFlushes := run(false, "", false)
					on, onFlushes := run(true, "", false)
					// Chat stamps the wall-clock second on the actual wire. Retry a
					// pair straddling a second so we can compare unmodified bytes.
					if tc.name != "chat" || start == time.Now().Unix() {
						require.Equal(t, off, on)
						require.Equal(t, offFlushes, onFlushes)
						return
					}
				}
				t.Fatal("could not compare Chat output within the same wall-clock second")
			})
		}
	}
}

func markerCompatResponse() *http.Response {
	return &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": {"text/event-stream"}},
		Body:       io.NopCloser(strings.NewReader(markerCompatStream)),
	}
}

func TestOpaqueMarkerPooledAndBridgedWebSocketPreserveBytes(t *testing.T) {
	for _, tc := range []struct {
		mode        string
		interrupted bool
	}{
		{mode: OpenAIWSIngressModeCtxPool},
		{mode: OpenAIWSIngressModeCtxPool, interrupted: true},
		{mode: OpenAIWSIngressModeHTTPBridge},
		{mode: OpenAIWSIngressModeHTTPBridge, interrupted: true},
	} {
		t.Run(fmt.Sprintf("%s/interrupted=%t", tc.mode, tc.interrupted), func(t *testing.T) {
			withResilienceSettings(t, nil)
			var off []string
			stream := markerCompatStream
			if tc.interrupted {
				stream, _, _ = strings.Cut(stream, `data: {"type":"response.completed"`)
			}
			frames := make([][]byte, 0, 5)
			for _, frame := range strings.Split(strings.TrimSuffix(stream, "\n\n"), "\n\n") {
				frames = append(frames, []byte(strings.TrimPrefix(frame, "data: ")))
			}
			for _, enabled := range []bool{false, true} {
				settings := resilience.Current().Clone()
				settings.EncryptedState.MarkerDetection = enabled
				resilience.Publish(settings)
				cfg := passthroughLifecycleConfig()
				cfg.Gateway.OpenAIWS.ReadTimeoutSeconds = 3
				cfg.Gateway.OpenAIWS.MaxConnsPerAccount = 1
				cfg.Gateway.OpenAIWS.MaxIdlePerAccount = 1
				cfg.Gateway.OpenAIWS.QueueLimitPerConn = 8

				account := passthroughLifecycleAccount()
				account.Extra["openai_apikey_responses_websockets_v2_mode"] = tc.mode
				upstream := &httpUpstreamRecorder{resp: markerCompatResponse()}
				upstream.resp.Body = io.NopCloser(strings.NewReader(stream))
				svc := newPassthroughLifecycleService(cfg, nil)
				svc.httpUpstream = upstream
				pool := newOpenAIWSConnPool(cfg)
				t.Cleanup(pool.Close)
				capture := &openAIWSCaptureConn{events: frames}
				pool.setClientDialerForTest(&openAIWSCaptureDialer{conn: capture})
				svc.openaiWSPool = pool

				state := resilience.NewRequestState()
				ctx, cancel := context.WithTimeout(resilience.WithRequestState(t.Context(), state), 5*time.Second)
				t.Cleanup(cancel)
				rec := opaquestate.NewRecorder()
				turns := make(chan *opaquestate.Markers, 1)
				server, serverErr := startPassthroughLifecycleServerWithHooks(t, ctx, svc, account, func(*gin.Context) *OpenAIWSIngressHooks {
					return &OpenAIWSIngressHooks{
						PolicyContext: func(base context.Context, _ int) context.Context {
							turn, _ := state.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
							return resilience.WithOpaqueTurn(base, turn)
						},
						AfterTurn: func(_ int, _ *OpenAIForwardResult, _ error) {
							turns <- rec.Snapshot().Markers
						},
					}
				})
				t.Cleanup(server.Close)
				conn, _, err := coderws.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), nil)
				require.NoError(t, err)
				t.Cleanup(func() { _ = conn.CloseNow() })
				require.NoError(t, conn.Write(ctx, coderws.MessageText, []byte(`{"type":"response.create","model":"gpt-5.2","input":[{"role":"user","content":"hello"}]}`)))
				var delivered []string
				for range frames {
					typ, data, err := conn.Read(ctx)
					require.NoError(t, err)
					require.Equal(t, coderws.MessageText, typ)
					delivered = append(delivered, string(data))
				}
				select {
				case markers := <-turns:
					want := opaquestate.Markers{}
					if enabled {
						if tc.interrupted {
							want = opaquestate.Markers{OutputScannable: true, Indeterminate: 1, InboundRolesUnscannable: true}
						} else {
							want = opaquestate.Markers{OutputScannable: true, FirstOutput: 1}
						}
					}
					require.Equal(t, &want, markers)
				case <-ctx.Done():
					t.Fatal(ctx.Err())
				}
				if !tc.interrupted {
					require.NoError(t, conn.Close(coderws.StatusNormalClosure, ""))
				}
				select {
				case err := <-serverErr:
					require.Equal(t, tc.interrupted, err != nil, "%v", err)
				case <-ctx.Done():
					t.Fatal(ctx.Err())
				}
				if tc.mode == OpenAIWSIngressModeHTTPBridge {
					require.NotNil(t, upstream.lastReq)
				} else {
					require.Nil(t, upstream.lastReq)
				}
				if !enabled {
					off = delivered
				} else {
					require.Equal(t, off, delivered)
				}
			}
		})
	}
}

func TestOpaqueMarkerOutputRequiresText(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		scannable  bool
	}{
		{"empty_responses", `{"output":[]}`, false},
		{"responses_function_call", `{"type":"response.output_item.done","item":{"type":"function_call","arguments":"hello"}}`, false},
		{"chat_tool_call", `{"choices":[{"delta":{"tool_calls":[{"function":{"arguments":"hello"}}]}}]}`, false},
		{"messages_tool_use", `{"role":"assistant","content":[{"type":"tool_use","input":{"text":"hello"}}]}`, false},
		{"empty_delta", `{"type":"response.output_text.delta","delta":""}`, false},
		{"empty_text", `{"output":[{"type":"message","content":[{"type":"output_text","text":""}]}]}`, false},
		{"ordinary_responses", `{"output":[{"type":"message","content":[{"type":"output_text","text":"hello"}]}]}`, true},
		{"ordinary_chat", `{"choices":[{"message":{"content":"hello"}}]}`, true},
		{"ordinary_messages", `{"role":"assistant","content":[{"type":"text","text":"hello"}]}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := opaquestate.NewRecorder()
			match := startOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), []byte(`{"input":"hello"}`), nil)
			match.observeWS([]byte(tc.body))
			match.finish(false)
			require.Equal(t, opaquestate.Markers{OutputScannable: tc.scannable, InboundRolesUnscannable: tc.scannable}, *rec.Snapshot().Markers)
			raw, err := rec.JSON()
			require.NoError(t, err)
			if tc.scannable {
				require.Contains(t, string(raw), `"first_output":0`)
			} else {
				require.Contains(t, string(raw), `"first_output":null`)
			}
		})
	}
}

func TestOpaqueMarkerScansIngressAfterDelivery(t *testing.T) {
	rec := opaquestate.NewRecorder()
	ctx := opaquestate.NewContext(resilience.WithRequestState(t.Context(), resilience.NewRequestState()), rec)
	writer := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(writer)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
	InstallDeliveryTracking(c, time.Now())
	c.Header("Content-Type", "text/event-stream")
	scans := 0
	frame := "data: " + markerDelta + "\n\n"
	tail := ": response tail\n\n"
	deliveryWriterFrom(c).markerInbound = func() opaqueMarkerInbound {
		scans++
		require.Equal(t, frame+tail, writer.Body.String())
		require.True(t, writer.Flushed)
		return scanOpaqueMarkerInbound([]byte("{\"input\":\"hello\"}"))
	}
	finish := startOpaqueMarkerHTTP(ctx, c, nil, nil)
	require.Zero(t, scans)
	_, err := c.Writer.WriteString(frame)
	require.NoError(t, err)
	require.Zero(t, scans)
	c.Writer.Flush()
	require.Zero(t, scans)
	_, err = c.Writer.WriteString(tail)
	require.NoError(t, err)
	c.Writer.Flush()
	require.Zero(t, scans)
	finish(nil)
	require.Equal(t, 1, scans)
	require.Equal(t, 1, rec.Snapshot().Markers.FirstOutput)
}

func TestOpaqueMarkerInboundBudgetStopsBeforeTail(t *testing.T) {
	body := []byte(`{"input":"` + strings.Repeat("x", 1<<20) + opaqueMarkerText[0] + `"}`)
	rec := opaquestate.NewRecorder()
	alerts := 0
	match := newOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), func() opaqueMarkerInbound {
		return scanOpaqueMarkerInboundUntil(body, time.Now().Add(-time.Second))
	}, func(opaquestate.MarkerFamily) { alerts++ })
	match.observeWS([]byte(markerDelta))
	match.finish(false)
	require.Equal(t, opaquestate.Markers{OutputScannable: true, Indeterminate: 1, InboundRolesUnscannable: true}, *rec.Snapshot().Markers)
	require.Zero(t, alerts)
}

func TestOpaqueMarkerWebSocketInboundBudget(t *testing.T) {
	history := opaqueMarkerLongHistory(96<<20, "")
	rec := opaquestate.NewRecorder()
	match := startOpaqueMarkerWSMatch(opaquestate.NewContext(t.Context(), rec), history, false,
		func(opaquestate.MarkerFamily) { t.Error("alert for a timed-out inbound scan") })
	match.observeWS([]byte(markerDelta))
	start := time.Now()
	match.finish(false)
	elapsed := time.Since(start)
	t.Logf("WebSocket settlement finished in %s", elapsed)
	require.LessOrEqual(t, elapsed, 250*time.Millisecond)
	require.Equal(t, &opaquestate.Markers{
		OutputScannable: true, InboundRolesUnscannable: true, Indeterminate: 1,
	}, rec.Snapshot().Markers)
}

func TestOpaqueMarkerInboundAllocations(t *testing.T) {
	// AllocsPerRun reads a process-wide counter. Other service tests can leave
	// finishing goroutines running, so measure in a process with only this test.
	const child = "XY2API_MARKER_ALLOC_TEST_CHILD"
	if os.Getenv(child) != "1" {
		binary, err := os.Executable()
		require.NoError(t, err)
		cmd := exec.CommandContext(t.Context(), binary, "-test.run=^TestOpaqueMarkerInboundAllocations$", "-test.cpu=1")
		cmd.Env = append(os.Environ(), child+"=1")
		output, err := cmd.CombinedOutput()
		require.NoError(t, err, "%s", output)
		return
	}
	for _, size := range []int{1 << 19, 8 << 20} {
		body := opaqueMarkerBenchmarkBody(size, `\n\u005bencrypted content omitteX]`)
		require.Zero(t, testing.AllocsPerRun(5, func() {
			scanOpaqueMarkerInboundUntil(body, time.Time{})
		}))
	}
}

func BenchmarkOpaqueMarkerInbound(b *testing.B) {
	for _, size := range []int{1 << 19, 8 << 20, 64 << 20} {
		for _, sample := range []struct{ name, content string }{
			{"plain", "Plain ordinary text. "},
			{"escapes", `\n\t\u0020\/\uD83D\uDE42`},
			{"near_prefix", "[encrypted content omitteX]"},
		} {
			for _, budgeted := range []bool{false, true} {
				mode := "full"
				if budgeted {
					mode = "budgeted"
				}
				b.Run(fmt.Sprintf("%s/%dKiB/%s", mode, size>>10, sample.name), func(b *testing.B) {
					body := opaqueMarkerBenchmarkBody(size, sample.content)
					b.ReportAllocs()
					if !budgeted {
						b.SetBytes(int64(len(body)))
					}
					for b.Loop() {
						if budgeted {
							scanOpaqueMarkerInbound(body)
						} else {
							scanOpaqueMarkerInboundUntil(body, time.Time{})
						}
					}
				})
			}
		}
	}
}

func opaqueMarkerBenchmarkBody(size int, content string) []byte {
	const prefix, suffix = `{"input":"`, `"}`
	body := make([]byte, 0, size)
	body = append(body, prefix...)
	for len(body)+len(content)+len(suffix) <= size {
		body = append(body, content...)
	}
	for len(body)+len(suffix) < size {
		body = append(body, 'x')
	}
	return append(body, suffix...)
}

func TestOpaqueMarkerNoHitSkipsIngress(t *testing.T) {
	for _, size := range []int{1 << 10, 8 << 20} {
		body := opaqueMarkerBenchmarkBody(size, "[encrypted content omitted]")
		rec := opaquestate.NewRecorder()
		scans := 0
		match := newOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), func() opaqueMarkerInbound {
			scans++
			return scanOpaqueMarkerInbound(body)
		}, nil)
		match.observeWS([]byte(`{"type":"response.output_text.delta","delta":"ordinary text"}`))
		match.finish(false)
		require.Zero(t, scans)
		require.Equal(t, &opaquestate.Markers{OutputScannable: true, InboundRolesUnscannable: true}, rec.Snapshot().Markers)
	}
}

func TestOpaqueMarkerHTTPResponseEOF(t *testing.T) {
	const scanLimit = 150 * time.Millisecond
	require.Equal(t, scanLimit, opaqueMarkerInboundMaxBudget)
	// This valid history takes longer than the maximum budget to scan.
	history := opaqueMarkerLongHistory(96<<20, "")
	for _, tc := range []struct {
		name   string
		http2  bool
		stream bool
	}{
		{name: "http1_json"},
		{name: "http1_sse", stream: true},
		{name: "http2_json", http2: true},
	} {
		for _, hit := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/hit=%t", tc.name, hit), func(t *testing.T) {
				rec := opaquestate.NewRecorder()
				settlementStarted := make(chan time.Time, 1)
				inboundScanned := make(chan struct{}, 1)
				text := "ordinary text"
				if hit {
					text = opaqueMarkerText[0]
				}
				body := fmt.Sprintf(`{"output":[{"type":"message","content":[{"type":"output_text","text":%q}]}]}`, text)
				contentType := "application/json"
				if tc.stream {
					contentType = "text/event-stream"
					body = fmt.Sprintf("data: {\"type\":\"response.output_text.delta\",\"delta\":%q}\n\n", text)
				}
				server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					ctx := opaquestate.NewContext(resilience.WithRequestState(r.Context(), resilience.NewRequestState()), rec)
					c, _ := gin.CreateTestContext(w)
					c.Request = r.WithContext(ctx)
					InstallDeliveryTracking(c, time.Now())
					deliveryWriterFrom(c).markerInbound = func() opaqueMarkerInbound {
						inboundScanned <- struct{}{}
						return scanOpaqueMarkerInbound(history)
					}
					finish := startOpaqueMarkerHTTP(ctx, c, nil, nil)
					c.Header("Content-Type", contentType)
					if _, err := c.Writer.WriteString(body); err != nil {
						t.Error(err)
					}
					if tc.stream {
						c.Writer.Flush()
					}
					settlementStarted <- time.Now()
					finish(nil)
				}))
				server.EnableHTTP2 = tc.http2
				if tc.http2 {
					server.StartTLS()
				} else {
					server.Start()
				}
				t.Cleanup(server.Close)

				ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
				defer cancel()
				req, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL, nil)
				require.NoError(t, err)
				resp, err := server.Client().Do(req)
				require.NoError(t, err)
				defer func() { _ = resp.Body.Close() }()
				require.Equal(t, tc.http2, resp.ProtoMajor == 2)
				if tc.stream {
					require.Equal(t, []string{"chunked"}, resp.TransferEncoding)
				} else {
					require.Equal(t, int64(len(body)), resp.ContentLength)
					require.Empty(t, resp.TransferEncoding)
				}
				delivered, err := io.ReadAll(resp.Body)
				eof := time.Now()
				require.NoError(t, err)
				require.Equal(t, body, string(delivered))
				wait := eof.Sub(<-settlementStarted)
				t.Logf("client EOF %s after settlement started", wait)

				want := opaquestate.Markers{OutputScannable: true, InboundRolesUnscannable: true}
				if hit {
					require.Len(t, inboundScanned, 1)
					want.Indeterminate = 1
					// The scanner uses the exact limit. Allow loopback and
					// scheduler overhead in the client-side clock measurement.
					require.LessOrEqual(t, wait, scanLimit+100*time.Millisecond)
				} else {
					require.Empty(t, inboundScanned)
					require.Less(t, wait, scanLimit)
				}
				require.Equal(t, &want, rec.Snapshot().Markers)
			})
		}
	}
}

type opaqueMarkerPanicOnFlushWriter struct {
	*httptest.ResponseRecorder
	flushes int
}

func (w *opaqueMarkerPanicOnFlushWriter) Flush() {
	w.flushes++
	panic(http.ErrAbortHandler)
}

func TestOpaqueMarkerHTTPSettlementDoesNotFlush(t *testing.T) {
	rec := opaquestate.NewRecorder()
	ctx := opaquestate.NewContext(resilience.WithRequestState(t.Context(), resilience.NewRequestState()), rec)
	writer := &opaqueMarkerPanicOnFlushWriter{ResponseRecorder: httptest.NewRecorder()}
	c, _ := gin.CreateTestContext(writer)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
	InstallDeliveryTracking(c, time.Now())
	alerts := 0
	finish := startOpaqueMarkerHTTP(ctx, c, []byte(`{"input":"hello"}`), func(opaquestate.MarkerFamily) { alerts++ })
	c.Header("Content-Type", "application/json")
	_, err := c.Writer.WriteString(`{"output":[{"type":"message","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}]}`)
	require.NoError(t, err)
	finish(nil)
	require.Zero(t, writer.flushes)
	require.Equal(t, &opaquestate.Markers{OutputScannable: true, FirstOutput: 1}, rec.Snapshot().Markers)
	require.Equal(t, 1, alerts)
}

func TestOpaqueMarkerExternalInputIsIndeterminate(t *testing.T) {
	for _, tc := range []struct{ name, body string }{
		{"prompt_template", `{"input":"hello","pr\u006fmpt":{"id":"pmpt_fixture"}}`},
		{"input_file_id", `{"input":[{"role":"user","content":[{"type":"input_file","file_id":"file_fixture"}]}]}`},
		{"input_file_url", `{"input":[{"role":"user","content":[{"type":"input_file","file_url":"https://fixture.example.test/report.pdf"}]}]}`},
		{"input_image_id", `{"input":[{"role":"user","content":[{"type":"input_image","file_id":"file_fixture"}]}]}`},
		{"input_image_url", `{"input":[{"role":"user","content":[{"type":"input_image","image_url":"https://fixture.example.test/image.png"}]}]}`},
		{"chat_image_url", `{"messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"https://fixture.example.test/image.png"}}]}]}`},
		{"chat_file_id", `{"messages":[{"role":"user","content":[{"type":"file","file":{"file_id":"file_fixture"}}]}]}`},
		{"chat_assistant_audio_id", `{"messages":[{"role":"assistant","audio":{"id":"audio_fixture"}}]}`},
		{"server_tool_search_call", `{"input":[{"type":"tool_search_call","execution":"server"}]}`},
		{"tool_search_output", `{"input":[{"type":"tool_search_output","tools":[]}]}`},
		{"additional_tools", `{"input":[{"type":"additional_tools","tools":[]}]}`},
		{"anthropic_document_file", `{"messages":[{"role":"user","content":[{"type":"document","source":{"type":"file","file_id":"file_fixture"}}]}]}`},
		{"anthropic_image_url", `{"messages":[{"role":"user","content":[{"type":"image","source":{"type":"url","url":"https://fixture.example.test/image.png"}}]}]}`},
		{"anthropic_tool_result_file", `{"messages":[{"role":"user","content":[{"type":"tool_result","content":[{"type":"document","source":{"type":"file","file_id":"file_fixture"}}]}]}]}`},
		{"responses_tool_output_file", `{"input":[{"type":"function_call_output","output":[{"type":"input_file","file_id":"file_fixture"}]}]}`},
		{"unknown_part", `{"input":[{"role":"user","content":[{"type":"future_content","text":"hello"}]}]}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := opaquestate.NewRecorder()
			match := startOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), []byte(tc.body),
				func(opaquestate.MarkerFamily) { t.Error("alert for incomplete model input") })
			match.observeWS([]byte(markerDelta))
			match.finish(false)
			require.Equal(t, &opaquestate.Markers{OutputScannable: true, Indeterminate: 1}, rec.Snapshot().Markers)
		})
	}
	for _, body := range []string{
		`{"input":[{"role":"user","content":[{"type":"input_image","image_url":"data:image/png;base64,aGVsbG8="}]}]}`,
		`{"input":[{"role":"user","content":[{"type":"input_file","file_data":"data:application/pdf;base64,aGVsbG8="}]}]}`,
		`{"messages":[{"role":"user","content":[{"type":"image","source":{"type":"base64","data":"aGVsbG8="}}]}]}`,
		`{"messages":[{"role":"assistant","audio":null,"content":"hello"}]}`,
		`{"input":[{"type":"tool_search_call","execution":"client"}]}`,
	} {
		require.False(t, scanOpaqueMarkerInbound([]byte(body)).partialHistory, body)
	}
}

func TestOpaqueMarkerToolSearchExecution(t *testing.T) {
	for _, execution := range []string{"server", "client"} {
		t.Run(execution, func(t *testing.T) {
			rec := opaquestate.NewRecorder()
			match := startOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), []byte(`{"input":"hello"}`), nil)
			match.observeWS(fmt.Appendf(nil, `{"type":"response.output_item.added","output_index":0,"item":{"type":"tool_search_call","execution":%q}}`, execution))
			match.observeWS([]byte(`{"type":"response.output_text.delta","output_index":1,"delta":"[encrypted content omitted]"}`))
			match.finish(false)
			want := opaquestate.Markers{OutputScannable: true, Indeterminate: 1}
			if execution == "client" {
				want.FirstOutput, want.Indeterminate = 1, 0
			}
			require.Equal(t, &want, rec.Snapshot().Markers)
		})
	}
}

func TestOpaqueMarkerAnthropicHostedCodeExecution(t *testing.T) {
	for _, tool := range []string{"bash_code_execution_tool_result", "text_editor_code_execution_tool_result"} {
		t.Run(tool, func(t *testing.T) {
			const text = `{"type":"text","text":"[encrypted content omitted]"}`
			for _, frames := range [][]string{
				{fmt.Sprintf(`{"type":"message","role":"assistant","content":[{"type":%q},%s]}`, tool, text)},
				{fmt.Sprintf(`{"type":"content_block_start","index":0,"content_block":{"type":%q}}`, tool),
					fmt.Sprintf(`{"type":"content_block_start","index":1,"content_block":%s}`, text)},
			} {
				rec := opaquestate.NewRecorder()
				match := startOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), []byte(`{"input":"hello"}`),
					func(opaquestate.MarkerFamily) { t.Error("alert after hosted code execution") })
				for _, frame := range frames {
					match.observeWS([]byte(frame))
				}
				match.finish(false)
				require.Equal(t, &opaquestate.Markers{OutputScannable: true, Indeterminate: 1}, rec.Snapshot().Markers)
			}
		})
	}
}

func TestOpaqueMarkerHostedToolOutput(t *testing.T) {
	for _, tool := range []string{"web_search_call", "file_search_call", "mcp_call", "code_interpreter_call", "computer_call"} {
		t.Run(tool, func(t *testing.T) {
			const message = `{"type":"message","content":[{"type":"output_text","text":"[encrypted content omitted]"}]}`
			before := `{"type":"response.output_text.delta","output_index":0,"delta":"[encrypted content omitted]"}`
			after := `{"type":"response.output_text.delta","output_index":2,"delta":"[encrypted content omitted]"}`
			completed := fmt.Sprintf(`{"type":"response.completed","response":{"output":[%s,{"type":%q},%s]}}`, message, tool, message)
			for _, frames := range [][]string{
				{fmt.Sprintf(`{"output":[{"type":%q},%s]}`, tool, message)},
				{fmt.Sprintf(`{"type":"response.output_item.added","output_index":1,"item":{"type":%q}}`, tool), after},
				{fmt.Sprintf(`{"type":"response.%s.in_progress","output_index":1}`, tool), after},
				{before, after, completed},
			} {
				rec := opaquestate.NewRecorder()
				alerts := 0
				match := startOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec), []byte(`{"input":"hello"}`),
					func(opaquestate.MarkerFamily) { alerts++ })
				for _, frame := range frames {
					match.observeWS([]byte(frame))
				}
				match.finish(false)
				first := 0
				if frames[0] == before {
					first = 1
				}
				require.Equal(t, &opaquestate.Markers{OutputScannable: true, FirstOutput: first, Indeterminate: 1}, rec.Snapshot().Markers)
				require.Equal(t, first, alerts)
			}
		})
	}
}

func TestOpaqueMarkerPassthroughExitSettlesBeforeExport(t *testing.T) {
	for _, tc := range []struct {
		name string
		err  error
	}{
		{"zero_completed_turns", io.EOF},
		{"relay_error", errors.New("upstream fixture disconnected")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			withResilienceSettings(t, nil)
			state := resilience.NewRequestState()
			ctx, cancel := context.WithTimeout(resilience.WithRequestState(t.Context(), state), 6*time.Second)
			defer cancel()
			upstream := newStagedPassthroughConn()
			svc := newPassthroughLifecycleService(passthroughLifecycleConfig(), upstream)
			rec := opaquestate.NewRecorder()
			type exportResult struct {
				raw     []byte
				err     error
				turnErr error
			}
			exports := make(chan exportResult, 1)
			writesBefore := opaquestate.WritesAfterSeal()
			server, serverErr := startPassthroughLifecycleServerWithHooks(t, ctx, svc, passthroughLifecycleAccount(), func(*gin.Context) *OpenAIWSIngressHooks {
				return &OpenAIWSIngressHooks{
					PolicyContext: func(base context.Context, _ int) context.Context {
						turn, _ := state.BeginOpaqueTurn(rec, opaquestate.TenantDigester{})
						return resilience.WithOpaqueTurn(base, turn)
					},
					AfterTurn: func(_ int, _ *OpenAIForwardResult, err error) {
						raw, exportErr := state.OpaqueTurn().Export()
						exports <- exportResult{raw, exportErr, err}
					},
				}
			})
			defer server.Close()
			conn, _, err := coderws.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http"), nil)
			require.NoError(t, err)
			defer func() { _ = conn.CloseNow() }()
			require.NoError(t, conn.Write(ctx, coderws.MessageText, []byte(`{"type":"response.create","model":"gpt-5.2","input":"hi"}`)))
			require.NotEmpty(t, requirePassthroughUpstreamWrite(t, upstream, 3*time.Second))
			out := strings.Replace(markerDelta, `"delta"`, `"item_id":"fixture","output_index":0,"delta"`, 1)
			upstream.Send(out)
			_, delivered, err := conn.Read(ctx)
			require.NoError(t, err)
			require.Equal(t, out, string(delivered))
			if errors.Is(tc.err, io.EOF) {
				require.NoError(t, conn.Close(coderws.StatusNormalClosure, ""))
			} else {
				upstream.Fail(tc.err)
			}
			select {
			case result := <-exports:
				require.NoError(t, result.err)
				require.Equal(t, !errors.Is(tc.err, io.EOF), result.turnErr != nil)
				require.Contains(t, string(result.raw), `"first_output":0`)
				require.Contains(t, string(result.raw), `"indeterminate":1`)
				require.Equal(t, &opaquestate.Markers{
					OutputScannable: true, Indeterminate: 1, InboundRolesUnscannable: true,
				}, rec.Snapshot().Markers)
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			select {
			case err := <-serverErr:
				require.Equal(t, !errors.Is(tc.err, io.EOF), err != nil)
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			require.Equal(t, writesBefore, opaquestate.WritesAfterSeal())
		})
	}
}

func opaqueMarkerLongHistory(size int, marker string) []byte {
	const turn = `{"type":"reasoning","encrypted_content":"YXNkZmk3ZDhJWUcxVUZRdXc1SFJiUT09"},{"type":"function_call","call_id":"call_1","name":"read","arguments":"{\"file\":\"fixture.go\"}"},{"type":"function_call_output","call_id":"call_1","output":"line 1: \"debug\"\nline 2: \\path\\file\n"},{"role":"assistant","content":[{"type":"output_text","text":"I inspected the fixture."}]},`
	const prefix, last, suffix = `{"input":[`, `{"type":"function_call_output","output":"`, `"}]}`
	body := make([]byte, 0, size)
	body = append(body, prefix...)
	tail := len(last) + len(marker) + len(suffix)
	for len(body)+len(turn)+tail <= size {
		body = append(body, turn...)
	}
	body = append(body, last...)
	for len(body)+len(marker)+len(suffix) < size {
		body = append(body, 'x')
	}
	body = append(body, marker...)
	return append(body, suffix...)
}

func TestOpaqueMarkerLongHistorySettlement(t *testing.T) {
	for _, marker := range []string{"", `\u005bencrypted content omitted]`} {
		t.Run(fmt.Sprintf("present=%t", marker != ""), func(t *testing.T) {
			rec := opaquestate.NewRecorder()
			body := opaqueMarkerLongHistory(4<<20, marker)
			alerts := 0
			// Verify the late match independently of scheduler and race instrumentation.
			// The HTTP and WebSocket budget tests exercise the production deadline.
			match := newOpaqueMarkerMatch(opaquestate.NewContext(t.Context(), rec),
				func() opaqueMarkerInbound { return scanOpaqueMarkerInboundUntil(body, time.Time{}) },
				func(opaquestate.MarkerFamily) { alerts++ })
			match.observeWS([]byte(markerDelta))
			match.finish(false)
			first := 0
			if marker == "" {
				first = 1
			}
			require.Equal(t, &opaquestate.Markers{OutputScannable: true, InboundRolesUnscannable: true, FirstOutput: first}, rec.Snapshot().Markers)
			require.Equal(t, first, alerts)
		})
	}
}

func BenchmarkOpaqueMarkerLongHistory(b *testing.B) {
	for _, size := range []int{1, 4, 8, 32} {
		b.Run(fmt.Sprintf("%dMiB", size), func(b *testing.B) {
			body := opaqueMarkerLongHistory(size<<20, `\u005bencrypted content omitted]`)
			b.SetBytes(int64(len(body)))
			b.ReportAllocs()
			for b.Loop() {
				result := scanOpaqueMarkerInbound(body)
				if result.partialHistory || result.found != 1 {
					b.Fatal("the budgeted scan did not classify the entire input")
				}
			}
		})
	}
}

func TestOpaqueMarkerHTTPIncompleteResponseSkipsIngress(t *testing.T) {
	state := resilience.NewRequestState()
	rec := opaquestate.NewRecorder()
	ctx := opaquestate.NewContext(resilience.WithRequestState(t.Context(), state), rec)
	writer := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(writer)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
	InstallDeliveryTracking(c, time.Now())
	deliveryWriterFrom(c).markerInbound = func() opaqueMarkerInbound {
		t.Error("inbound scan ran before the handler could write the terminal frame")
		return opaqueMarkerInbound{}
	}
	finish := startOpaqueMarkerHTTP(ctx, c, nil, func(opaquestate.MarkerFamily) { t.Error("alert for an unfinished response") })
	c.Header("Content-Type", "text/event-stream")
	_, err := c.Writer.WriteString("data: " + markerDelta + "\n\n")
	require.NoError(t, err)
	c.Writer.Flush()

	forwardErr := errors.New("fixture stream lost its upstream")
	finish(&forwardErr)
	require.Equal(t, &opaquestate.Markers{
		OutputScannable: true, Indeterminate: 1, InboundRolesUnscannable: true,
	}, rec.Snapshot().Markers)
	require.True(t, WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadGateway, "upstream_error", "", "", "fixture terminal"))
	require.Contains(t, writer.Body.String(), "fixture terminal")
}

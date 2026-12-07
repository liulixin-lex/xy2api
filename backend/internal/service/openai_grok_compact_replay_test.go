//go:build unit

package service

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/pkg/tlsfingerprint"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

type grokReplayOwnerFixture struct {
	httpUpstreamRecorder
	required, rejected string
}

func (f *grokReplayOwnerFixture) Do(req *http.Request, proxyURL string, accountID int64, concurrency int) (*http.Response, error) {
	resp, err := f.httpUpstreamRecorder.Do(req, proxyURL, accountID, concurrency)
	if len(f.bodies) == 1 {
		return resp, err
	}
	cipher := gjson.GetBytes(f.lastBody, "input.0.encrypted_content").Str
	if cipher == f.rejected || f.required != "" && cipher != f.required {
		return grokReplayResponse(400, "application/json", `{"error":{"type":"invalid_request_error","message":"checkpoint belongs to a different response"}}`), nil
	}
	return grokReplayResponse(200, "application/json", `{"id":"resp_next","status":"completed","output":[],"usage":{"input_tokens":2,"output_tokens":1,"total_tokens":3}}`), nil
}

func (f *grokReplayOwnerFixture) DoWithTLS(req *http.Request, proxyURL string, accountID int64, concurrency int, _ *tlsfingerprint.Profile) (*http.Response, error) {
	return f.Do(req, proxyURL, accountID, concurrency)
}

func TestGrokCompactReplayAfterFailure(t *testing.T) {
	const incomplete = `{"id":"resp_failed","status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"output":[{"type":"reasoning","encrypted_content":"fixture-invalid"}]}`
	for _, carrier := range []string{"json", "sse"} {
		t.Run(carrier, func(t *testing.T) {
			media, body := "application/json", incomplete
			if carrier == "sse" {
				media, body = "text/event-stream", "data: {\"type\":\"response.incomplete\",\"response\":"+incomplete+"}\n\n"
			}
			upstream := &grokReplayOwnerFixture{
				httpUpstreamRecorder: httpUpstreamRecorder{resp: grokReplayResponse(200, media, body)},
				required:             "fixture-previous", rejected: "fixture-invalid",
			}
			svc, account := grokCompactDeliveryService(nil)
			svc.httpUpstream = upstream
			ctx, _ := grokCompactDeliveryState(resilience.GrokCompactAsUpstream, true)
			first, firstWire := newCompactBridgeTestContext(t, false)
			first.Request = first.Request.WithContext(ctx)
			_, err := svc.forwardGrokResponses(ctx, first, account, []byte(grokCompactFixtureRequest), "grok", false, time.Now())
			require.Error(t, err)
			require.Equal(t, 502, firstWire.Code)
			// The unary client replaces its history only after a successful decode.
			history := gjson.Get(grokCompactFixtureRequest, "input").Raw
			if firstWire.Code >= 200 && firstWire.Code < 300 {
				history = gjson.Get(firstWire.Body.String(), "output").Raw
			}
			nextBody := []byte(`{"model":"grok","input":` + history + "}")
			second, secondWire := newCompactBridgeTestContext(t, false)
			second.Request.URL.Path = "/v1/responses"
			_, err = svc.forwardGrokResponses(ctx, second, account, nextBody, "grok", false, time.Now())
			require.NoError(t, err)
			require.Equal(t, 200, secondWire.Code)
			require.Len(t, upstream.bodies, 2)
			require.Equal(t, "fixture-previous", gjson.GetBytes(upstream.bodies[1], "input.0.encrypted_content").Str)
		})
	}
}

func TestGrokResponsesReplayWithSeparateLifecycles(t *testing.T) {
	const stream = "data: {\"type\":\"response.created\",\"response\":{\"id\":\"R1\"}}\n\n" +
		"data: {\"type\":\"response.output_item.done\",\"output_index\":0,\"item\":{\"id\":\"A\",\"type\":\"reasoning\",\"encrypted_content\":\"belongs-to-r1\"}}\n\n" +
		"data: {\"type\":\"response.completed\",\"response\":{\"id\":\"R1\",\"status\":\"completed\",\"output\":[{\"id\":\"A\",\"type\":\"reasoning\"}]}}\n\n" +
		"data: {\"type\":\"response.created\",\"response\":{\"id\":\"R2\"}}\n\n" +
		"data: {\"type\":\"response.completed\",\"response\":{\"id\":\"R2\",\"status\":\"completed\",\"output\":[{\"id\":\"A\",\"type\":\"reasoning\"}]}}\n\n"
	upstream := &grokReplayOwnerFixture{
		httpUpstreamRecorder: httpUpstreamRecorder{resp: grokReplayResponse(200, "text/event-stream", stream)},
		rejected:             "belongs-to-r1",
	}
	svc, account := grokCompactDeliveryService(nil)
	svc.httpUpstream = upstream
	first, firstWire := newCompactBridgeTestContext(t, false)
	first.Request.URL.Path = "/v1/responses"
	ctx := context.Background()
	_, err := svc.forwardGrokResponses(ctx, first, account, []byte(`{"model":"grok","input":"first turn"}`), "grok", false, time.Now())
	require.NoError(t, err)
	require.Equal(t, 200, firstWire.Code)
	require.Equal(t, "R2", gjson.Get(firstWire.Body.String(), "id").Str)
	history := gjson.Get(firstWire.Body.String(), "output").Raw
	second, secondWire := newCompactBridgeTestContext(t, false)
	second.Request.URL.Path = "/v1/responses"
	_, err = svc.forwardGrokResponses(ctx, second, account, []byte(`{"model":"grok","input":`+history+"}"), "grok", false, time.Now())
	require.NoError(t, err)
	require.Equal(t, 200, secondWire.Code)
	require.Len(t, upstream.bodies, 2)
	require.False(t, gjson.GetBytes(upstream.bodies[1], "input.0.encrypted_content").Exists())
}

func TestGrokCompactLegacyShadowRequiresCompletedWrite(t *testing.T) {
	const failed = `{"id":"resp_fixture","status":"failed","output":[{"type":"reasoning","encrypted_content":"fixture-artifact"}],"error":{"type":"invalid_request_error","message":"fixture-failure"}}`
	const incomplete = `{"id":"resp_fixture","status":"incomplete","output":[{"type":"reasoning","encrypted_content":"fixture-artifact"}]}`
	const inProgress = `{"id":"resp_fixture","status":"in_progress","output":[{"type":"reasoning","encrypted_content":"fixture-artifact"}]}`
	const incompleteSSE = "data: {\"type\":\"response.incomplete\",\"response\":" + incomplete + "}\n\n"
	for _, tc := range []struct {
		name, carrier, body, event, shadow string
		stream, heartbeat, claimed         bool
	}{
		{"json converted", "application/json", incomplete, "", "fail_grok_compact", false, false, false},
		{"json bridged", "application/json", incomplete, "response.completed", "fail_grok_compact", true, false, false},
		{"json in progress converted", "application/json", inProgress, "", "fail_grok_compact", false, false, false},
		{"json in progress bridged", "application/json", inProgress, "response.completed", "fail_grok_compact", true, false, false},
		{"json failed after heartbeat", "application/json", failed, "response.failed", "", true, true, false},
		{"sse incomplete bridged", "text/event-stream", incompleteSSE, "response.completed", "fail_grok_compact", true, false, false},
		{"sse terminal already claimed", "text/event-stream", incompleteSSE, "", "", true, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, recorder := grokCompactDeliveryState(resilience.GrokCompactLegacyCompleted, true)
			c, wire := newCompactBridgeTestContext(t, tc.stream)
			c.Request = c.Request.WithContext(ctx)
			if tc.heartbeat {
				defer StartOpenAICompactSSEKeepalive(c, keepaliveTestInterval)()
				waitForKeepaliveBeats()
			}
			if tc.claimed {
				require.True(t, ClaimProtocolTerminal(c))
			}
			svc, account := grokCompactDeliveryService(grokReplayResponse(200, tc.carrier, tc.body))
			_, _ = svc.forwardGrokResponses(ctx, c, account, []byte(grokCompactFixtureRequest), "grok", false, time.Now())
			if tc.claimed {
				require.Empty(t, wire.Body.String())
			}
			if tc.event != "" {
				events := parseCompactBridgeSSE(t, stripKeepaliveComments(wire.Body.String()))
				require.Equal(t, tc.event, events[len(events)-1][0])
			}
			records, err := recorder.JSON()
			require.NoError(t, err)
			require.Equal(t, tc.shadow, gjson.GetBytes(records, "shadow.0.would").Str)
		})
	}
}

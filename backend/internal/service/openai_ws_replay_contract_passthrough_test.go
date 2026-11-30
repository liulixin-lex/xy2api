package service

import (
	"context"
	"errors"
	"testing"
	"time"

	coderws "github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestWSReplaySuccessfulPassthroughID(t *testing.T) {
	tests := []struct {
		name     string
		event    string
		resultID string
		partial  bool
		relayErr error
		wantID   string
	}{
		{
			name:     "completed permits legacy absent status",
			event:    `{"type":"response.completed","response":{"id":"resp_ok"}}`,
			resultID: "resp_ok",
			wantID:   "resp_ok",
		},
		{
			name:     "done requires completed status",
			event:    `{"type":"response.done","response":{"id":"resp_ok","status":"completed"}}`,
			resultID: "resp_ok",
			wantID:   "resp_ok",
		},
		{
			name:     "failed done cannot register parent",
			event:    `{"type":"response.done","response":{"id":"resp_bad","status":"failed"}}`,
			resultID: "resp_bad",
		},
		{
			name:     "incomplete done cannot register parent",
			event:    `{"type":"response.done","response":{"id":"resp_partial","status":"incomplete"}}`,
			resultID: "resp_partial",
		},
		{
			name:     "done without status cannot register parent",
			event:    `{"type":"response.done","response":{"id":"resp_missing_status"}}`,
			resultID: "resp_missing_status",
		},
		{
			name:     "incomplete cannot register parent",
			event:    `{"type":"response.incomplete","response":{"id":"resp_partial","status":"incomplete"}}`,
			resultID: "resp_partial",
		},
		{
			name:     "mismatched ID cannot register parent",
			event:    `{"type":"response.completed","response":{"id":"resp_other"}}`,
			resultID: "resp_expected",
		},
		{
			name:     "partial failure cannot register parent",
			event:    `{"type":"response.completed","response":{"id":"resp_ok"}}`,
			resultID: "resp_ok",
			partial:  true,
		},
		{
			name:     "relay error cannot register parent",
			event:    `{"type":"response.completed","response":{"id":"resp_ok"}}`,
			resultID: "resp_ok",
			relayErr: errors.New("relay failed"),
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := &OpenAIForwardResult{
				UpstreamTerminalEvent:   gjson.Get(tt.event, "type").String(),
				UpstreamTerminalPayload: []byte(tt.event),
				RequestID:               tt.resultID,
				PartialFailure:          tt.partial,
			}
			require.Equal(t, tt.wantID, wsReplaySuccessfulPassthroughID(result, tt.relayErr))
		})
	}
}

func TestWSReplayPassthroughRegistrationRequiresSuccessfulCompletion(t *testing.T) {
	tests := []struct {
		name           string
		terminal       string
		wantFollowupID string
	}{
		{
			name:     "failed response done does not admit parent followup",
			terminal: `{"type":"response.done","response":{"id":"resp_failed","status":"failed"}}`,
		},
		{
			name:           "completed response done admits parent followup",
			terminal:       `{"type":"response.done","response":{"id":"resp_completed","status":"completed"}}`,
			wantFollowupID: "resp_completed",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gin.SetMode(gin.TestMode)
			controlCtx, cancelControl := context.WithCancelCause(context.Background())
			defer cancelControl(context.Canceled)

			upstream := newStagedPassthroughConn()
			account := passthroughLifecycleAccount()
			service := newPassthroughLifecycleService(passthroughLifecycleConfig(), upstream)
			server, serverErr := startPassthroughLifecycleServer(t, controlCtx, service, account)
			defer server.Close()

			client := dialPassthroughLifecycleClient(t, server)
			defer func() { _ = client.CloseNow() }()
			firstRequest := requirePassthroughUpstreamWrite(t, upstream, 3*time.Second)
			require.Equal(t, "response.create", gjson.GetBytes(firstRequest, "type").String())

			upstream.Send(tt.terminal)
			terminalEvent, err := readPassthroughLifecycleFrame(t, client, 3*time.Second)
			require.NoError(t, err)
			require.Equal(t, "response.done", gjson.GetBytes(terminalEvent, "type").String())

			followup := `{"type":"response.create","model":"gpt-5.1","stream":false,"previous_response_id":"` + gjson.Get(tt.terminal, "response.id").String() + `","input":"next"}`
			writeCtx, cancelWrite := context.WithTimeout(controlCtx, 3*time.Second)
			err = client.Write(writeCtx, coderws.MessageText, []byte(followup))
			cancelWrite()
			require.NoError(t, err)

			if tt.wantFollowupID == "" {
				_, err := readPassthroughLifecycleFrame(t, client, 3*time.Second)
				var clientCloseErr coderws.CloseError
				require.ErrorAs(t, err, &clientCloseErr)
				require.Equal(t, coderws.StatusPolicyViolation, clientCloseErr.Code)
				select {
				case secondRequest := <-upstream.writes:
					t.Fatalf("failed response.done admitted a follow-up upstream write: %s", secondRequest)
				default:
				}
				select {
				case proxyErr := <-serverErr:
					var proxyCloseErr *OpenAIWSClientCloseError
					require.ErrorAs(t, proxyErr, &proxyCloseErr)
					require.Equal(t, coderws.StatusPolicyViolation, proxyCloseErr.StatusCode())
				case <-time.After(3 * time.Second):
					t.Fatal("failed parent follow-up did not terminate passthrough")
				}
				return
			}

			secondRequest := requirePassthroughUpstreamWrite(t, upstream, 3*time.Second)
			require.Equal(t, tt.wantFollowupID, gjson.GetBytes(secondRequest, "previous_response_id").String())
			upstream.Send(`{"type":"response.completed","response":{"id":"resp_followup","status":"completed"}}`)
			followupEvent, err := readPassthroughLifecycleFrame(t, client, 3*time.Second)
			require.NoError(t, err)
			require.Equal(t, "resp_followup", gjson.GetBytes(followupEvent, "response.id").String())
			require.NoError(t, client.Close(coderws.StatusNormalClosure, "done"))
			select {
			case <-serverErr:
			case <-time.After(3 * time.Second):
				t.Fatal("completed parent follow-up did not finish passthrough")
			}
		})
	}
}

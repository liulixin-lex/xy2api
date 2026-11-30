package service

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestM08WriterAndTerminal(t *testing.T) {
	const created = "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_m08\"}}\n\n"
	const failed = "data: {\"type\":\"response.failed\",\"response\":{\"id\":\"resp_m08\",\"status\":\"failed\",\"error\":{\"code\":\"server_is_overloaded\",\"message\":\"overloaded\"}}}\n\n"
	for _, stage := range []string{"buffered", "headers", "heartbeat", "created", "in_progress"} {
		t.Run(stage, func(t *testing.T) {
			_, w, _, err := runPassthroughFlushTest(t, io.NopCloser(strings.NewReader(created+failed)), -1, func(c *gin.Context) {
				c.Request = c.Request.WithContext(resilience.WithRequestState(c.Request.Context(), resilience.NewRequestState()))
				InstallDeliveryTracking(c, time.Now())
				c.Header("Content-Type", "text/event-stream")
				switch stage {
				case "headers":
					c.Writer.Flush()
				case "heartbeat":
					n, e := c.Writer.WriteString(": ping\n\n")
					require.NoError(t, e)
					recordOpenAIStreamKeepaliveBytes(c, n)
				case "created", "in_progress":
					_, e := c.Writer.WriteString(strings.ReplaceAll(created, "response.created", "response."+stage))
					require.NoError(t, e)
				}
			})
			var failover *UpstreamFailoverError
			retry := errors.As(err, &failover)
			t.Logf("writer=%q retry=%t err=%v", w.Body.String(), retry, err)
			require.Equal(t, stage != "created" && stage != "in_progress", retry)
		})
	}
	for _, tc := range []struct {
		name, wire string
		ok         bool
	}{
		{"done_only", "data: [DONE]\n\n", false}, {"partial_done", "data: {\"type\":\"response.output_text.delta\",\"delta\":\"你\"}\n\ndata: [DONE]\n\n", false},
		{"utf8_multiline", "data: {\"type\":\"response.output_text.delta\",\ndata: \"delta\":\"你好\"}\n\ndata: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_m08\",\"status\":\"completed\"}}\n\n", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			res, w, _, err := runPassthroughFlushTest(t, io.NopCloser(iotest.OneByteReader(strings.NewReader(tc.wire))), -1)
			t.Logf("writer=%q terminal=%t err=%v", w.Body.String(), res.TerminalValid, err)
			require.Equal(t, tc.ok, err == nil)
			if !tc.ok {
				var failover *UpstreamFailoverError
				require.False(t, errors.As(err, &failover))
				require.NotContains(t, w.Body.String(), "[DONE]")
			} else {
				require.Contains(t, w.Body.String(), "你好")
			}
		})
	}
}

func TestM08WrittenMultilineFields(t *testing.T) {
	event, p := sseBlockFields([]byte("event: response.created\rdata: {\"type\":\rdata: \"response.created\"}"))
	t.Logf("event=%q data=%q", event, p)
	require.Equal(t, "response.created", event)
	require.Equal(t, "{\"type\":\n\"response.created\"}", string(p))
	_, p = sseBlockFields([]byte("data: 1\ndata: 2"))
	require.Equal(t, "1\n2", string(p))
}

type m08LoopbackUpstream struct {
	HTTPUpstream
	client *http.Client
	url    *url.URL
	before func()
}

func (u *m08LoopbackUpstream) Do(req *http.Request, _ string, accountID int64, _ int) (*http.Response, error) {
	req = req.Clone(req.Context())
	req.URL.Scheme, req.URL.Host = u.url.Scheme, u.url.Host
	req.Host = u.url.Host
	RecordOpsUpstreamSendBoundary(req.Context(), accountID)
	resp, err := u.client.Do(req)
	if u.before != nil {
		u.before()
		u.before = nil
	}
	return resp, err
}
func TestM08FieldsAtReceiver(t *testing.T) {
	for _, stage := range []string{"plain", "heartbeat", "created", "in_progress", "budget_two"} {
		t.Run(stage, func(t *testing.T) {
			const request = `{"model":"gpt-5.5","input":"hi","top_p":0.8,"metadata":{"tag":"fixture"}}`
			c := newOpenAIRejectedFieldTestContext([]byte(request))
			st := resilience.NewRequestState()
			ctx := resilience.WithRequestState(c.Request.Context(), st)
			c.Request = c.Request.WithContext(ctx)
			if stage == "budget_two" {
				settings := resilience.Defaults()
				settings.Budget.MaxAttempts = 2
				st.SetBudget(resilience.NewBudget(ctx, &settings, resilience.KindText, time.Now()))
				st.SetPhysicalDispatchLimit(2)
			}
			InstallDeliveryTracking(c, time.Now())
			var bodies [][]byte
			receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				b, e := io.ReadAll(r.Body)
				if e != nil {
					t.Error(e)
				}
				bodies = append(bodies, b)
				w.Header().Set("Content-Type", "application/json")
				for _, name := range []string{"top_p", "metadata"} {
					if gjson.GetBytes(b, name).Exists() {
						w.WriteHeader(400)
						fmt.Fprintf(w, `{"error":{"code":"unsupported_parameter","param":%q,"message":"Unsupported parameter: %s"}}`, name, name)
						return
					}
				}
				_, _ = io.WriteString(w, `{"object":"response","id":"resp_m08","status":"completed","output":[],"usage":{"input_tokens":1}}`)
			}))
			defer receiver.Close()
			u, _ := url.Parse(receiver.URL)
			up := &m08LoopbackUpstream{client: &http.Client{Transport: resilience.ObserveDispatchTransport(receiver.Client().Transport, "m08")}, url: u}
			up.before = func() {
				if stage == "plain" || stage == "budget_two" {
					return
				}
				c.Header("Content-Type", "text/event-stream")
				if stage == "heartbeat" {
					n, _ := c.Writer.WriteString(": keepalive\n\n")
					recordOpenAIStreamKeepaliveBytes(c, n)
				} else {
					fmt.Fprintf(c.Writer, "data: {\"type\":\"response.%s\",\"response\":{\"id\":\"resp_m08\"}}\n\n", stage)
				}
			}
			svc := newOpenAIRejectedFieldTestService(nil)
			svc.httpUpstream = up
			acct := newOpenAIRejectedFieldTestAccount()
			acct.Extra["openai_passthrough"] = true
			body := []byte(request)
			_, err := svc.Forward(ctx, c, acct, body)
			t.Logf("receipts=%q dispatch=%d err=%v", bodies, *st.Timing().DispatchCount, err)
			require.True(t, bytes.Equal([]byte(request), body))
			require.EqualValues(t, len(bodies), *st.Timing().DispatchCount)
			switch stage {
			case "plain", "heartbeat":
				require.NoError(t, err)
				require.Len(t, bodies, 3)
				require.True(t, gjson.GetBytes(bodies[0], "top_p").Exists())
				require.False(t, gjson.GetBytes(bodies[1], "top_p").Exists())
				require.True(t, gjson.GetBytes(bodies[1], "metadata").Exists())
				require.False(t, gjson.GetBytes(bodies[2], "metadata").Exists())
			case "budget_two":
				require.Len(t, bodies, 2)
				require.Error(t, err)
			default:
				require.Len(t, bodies, 1)
				require.Error(t, err)
			}
		})
	}
}

//go:build unit

package service

import (
	"bufio"
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

func TestGeminiAttemptTier(t *testing.T) {
	cfg := resilience.Defaults()
	require.Equal(t, 60*time.Second, geminiAttemptTier(&cfg, true, "cf"), "streams keep the first-event cutoff")
	require.Equal(t, 150*time.Second, geminiAttemptTier(&cfg, false, ""))
	require.Equal(t, 150*time.Second, geminiAttemptTier(&cfg, false, "esa"))
	require.Equal(t, 90*time.Second, geminiAttemptTier(&cfg, false, "cf"), "Cloudflare gives up after 120 s")
	cfg.Budget.GeminiNonstreamTimeoutSeconds = 45
	require.Equal(t, 45*time.Second, geminiAttemptTier(&cfg, false, "cf"), "a shorter configured value wins")
}

// The upstream sends one event, stays silent for longer than the heartbeat
// interval and then finishes, like Gemini generating a large function call.
func TestGeminiStreamHeartbeatDuringUpstreamSilence(t *testing.T) {
	gin.SetMode(gin.TestMode)
	const first = `{"candidates":[{"content":{"parts":[{"text":"hello"}]}}]}`
	const last = `{"candidates":[{"content":{"parts":[{"text":" world"}]},"finishReason":"STOP"}]}`
	for _, tc := range []struct {
		name, entry, edge, ua, frame string
	}{
		{"native", "native", "cf", "", ":\n\n"},
		{"chat", "chat", "cf", "", ":\n\n"},
		{"messages", "messages", "cf", "", "event: ping\n"},
		{"native without CDN", "native", "", "", ""},
		{"native SDK that rejects comments", "native", "cf", "google-genai-sdk/1.71.0 gl-python/3.12", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			withResilienceSettings(t, func(s *resilience.Settings) { s.Keepalive.IntervalSeconds = 1 })
			ctx := geminiAttemptTestContext(context.Background(), 0)
			resilience.StateFrom(ctx).SetEdge(tc.edge)
			account := geminiPoolModeAPIKeyAccount()
			delete(account.Credentials, "pool_mode")
			reader, writer := io.Pipe()
			t.Cleanup(func() { _ = reader.Close(); _ = writer.Close() })
			go func() {
				_, _ = io.WriteString(writer, "data: "+first+"\n\n")
				time.Sleep(1500 * time.Millisecond)
				_, _ = io.WriteString(writer, "data: "+last+"\n\n")
				_ = writer.Close()
			}()
			stub := &geminiCompatHTTPUpstreamStub{response: &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: reader}}
			svc := &GeminiMessagesCompatService{httpUpstream: stub, cfg: &config.Config{}}
			body := []byte(`{"model":"gemini-2.5-flash","messages":[{"role":"user","content":"hi"}],"max_tokens":32,"stream":true}`)
			if tc.entry == "native" {
				body = []byte(geminiTransportTestNativeBody)
			}
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/", bytes.NewReader(body)).WithContext(ctx)
			if tc.ua != "" {
				c.Request.Header.Set("User-Agent", tc.ua)
			}
			var result *ForwardResult
			var err error
			switch tc.entry {
			case "native":
				result, err = svc.ForwardNative(ctx, c, account, "gemini-2.5-flash", "streamGenerateContent", true, body)
			case "chat":
				result, err = svc.ForwardAsChatCompletions(ctx, c, account, body)
			case "messages":
				result, err = svc.Forward(ctx, c, account, body)
			}
			require.NoError(t, err)
			require.NotNil(t, result)
			out := rec.Body.String()
			hello, world := strings.Index(out, "hello"), strings.Index(out, "world")
			require.Positive(t, hello)
			require.Greater(t, world, hello)
			between := out[hello:world]
			if tc.frame == "" {
				require.NotContains(t, between, "\n:")
				require.NotContains(t, between, "ping")
				return
			}
			require.Equal(t, 1, strings.Count(between, "\n\n"+tc.frame), "one heartbeat between two complete events: %q", between)
			// Dropping the heartbeats leaves the stream a client parses unchanged.
			for _, event := range strings.Split(strings.TrimSpace(out), "\n\n") {
				require.True(t, event == ":" || strings.HasPrefix(event, "data:") || strings.HasPrefix(event, "event:"), "broken event %q", event)
			}
		})
	}
}

func TestGeminiStreamHeartbeatStopsWithTheStall(t *testing.T) {
	withResilienceSettings(t, func(s *resilience.Settings) {
		s.Keepalive.IntervalSeconds = 1
		s.Stall.GeminiTextStallSeconds = 2
	})
	ctx := geminiAttemptTestContext(context.Background(), 0)
	resilience.StateFrom(ctx).SetEdge("cf")
	account := geminiPoolModeAPIKeyAccount()
	delete(account.Credentials, "pool_mode")
	reader, writer := io.Pipe()
	t.Cleanup(func() { _ = reader.Close(); _ = writer.Close() })
	go func() {
		_, _ = io.WriteString(writer, `data: {"candidates":[{"content":{"parts":[{"text":"hello"}]}}]}`+"\n\n")
	}()
	stub := &geminiCompatHTTPUpstreamStub{response: &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"text/event-stream"}}, Body: reader}}
	svc := &GeminiMessagesCompatService{httpUpstream: stub, cfg: &config.Config{}}
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	body := []byte(geminiTransportTestNativeBody)
	c.Request = httptest.NewRequest(http.MethodPost, "/", bytes.NewReader(body)).WithContext(ctx)
	started := time.Now()
	_, err := svc.ForwardNative(ctx, c, account, "gemini-2.5-flash", "streamGenerateContent", true, body)
	require.Error(t, err)
	require.Less(t, time.Since(started), 5*time.Second, "heartbeats must not extend the stall limit")
	require.Contains(t, rec.Body.String(), "stream_timeout")
}

func TestGeminiContentRefusal451IsNotRetryable(t *testing.T) {
	gin.SetMode(gin.TestMode)
	account := &Account{ID: 1, Platform: PlatformGemini}
	for _, body := range []string{`{"error":{"code":451,"message":"image blocked by safety filter"}}`, ``} {
		for name, write := range map[string]func(*GeminiMessagesCompatService, *gin.Context) error{
			"messages": func(s *GeminiMessagesCompatService, c *gin.Context) error {
				return s.writeGeminiMappedError(c, account, http.StatusUnavailableForLegalReasons, "req", []byte(body))
			},
			"chat": func(s *GeminiMessagesCompatService, c *gin.Context) error {
				return s.writeGeminiChatCompletionsMappedError(c, account, http.StatusUnavailableForLegalReasons, "req", []byte(body))
			},
		} {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/", nil)
			require.Error(t, write(&GeminiMessagesCompatService{}, c), name)
			require.Equal(t, http.StatusBadRequest, rec.Code, name)
			require.Contains(t, rec.Body.String(), "invalid_request_error", name)
			want := "content-safety reasons"
			if body != "" {
				want = "image blocked by safety filter"
			}
			require.Contains(t, rec.Body.String(), want, name)
		}
	}
}

type panickingReader struct{}

func (panickingReader) Read([]byte) (int, error) { panic("synthetic read panic") }

func TestGeminiStreamHeartbeatReadPanicEndsTheRead(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	h := &geminiStreamHeartbeat{c: c, frame: preOutputCommentFrame, interval: time.Minute}
	done := make(chan error, 1)
	go func() {
		_, err := h.readLine(bufio.NewReader(panickingReader{}), true)
		done <- err
	}()
	select {
	case err := <-done:
		require.ErrorIs(t, err, errGeminiStreamReadAborted)
	case <-time.After(5 * time.Second):
		t.Fatal("a panicking read left the request waiting")
	}
}

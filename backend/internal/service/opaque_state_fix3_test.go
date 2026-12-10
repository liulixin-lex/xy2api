//go:build unit

package service

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"runtime/debug"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/tlsfingerprint"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

// geminiObservedService is a Gemini service whose upstream answers every
// send with body through the production observation stack (the observed
// dispatch transport).
func geminiObservedService(contentType, body string) *GeminiMessagesCompatService {
	up := &observedUpstream{responses: []func() *http.Response{func() *http.Response {
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{contentType}},
			Body: io.NopCloser(strings.NewReader(body))}
	}}}
	return &GeminiMessagesCompatService{httpUpstream: up, cfg: &config.Config{},
		rateLimitService: NewRateLimitService(&errorPolicyRepoStub{}, nil, &config.Config{}, nil, nil)}
}

// forwardGeminiNative runs one native Gemini request of a turn through the
// production forwarder and returns what the client received and the turn.
func forwardGeminiNative(t *testing.T, ctx context.Context, svc *GeminiMessagesCompatService, stream bool, protocolError ...bool) string {
	t.Helper()
	c, rec := newGeminiNativeTestContext(t)
	c.Request = c.Request.WithContext(ctx)
	action := "generateContent"
	if stream {
		action = "streamGenerateContent"
	}
	_, err := svc.ForwardNative(ctx, c, geminiSignalTestAccount(), "gemini-3.7-flash", action, stream, geminiSignalTestRequest())
	if len(protocolError) > 0 && protocolError[0] {
		var failover *UpstreamFailoverError
		require.ErrorAs(t, err, &failover)
		require.Equal(t, http.StatusBadGateway, failover.StatusCode)
		require.Zero(t, rec.Body.Len())
	} else {
		require.NoError(t, err)
	}
	return rec.Body.String()
}

// A Gemini dispatch's delivery is what the protocol reader itself
// established, never a parse made for the record: a candidate that ended
// with a finish reason other than FINISH_REASON_UNSPECIFIED, with no error,
// blocked prompt or second candidate, is a completed delivery; content
// without such a finish is a partial delivery; anything the reader did not
// establish is unknown. These are the counterexamples of the review (an
// unspecified finish reason, an empty or truncated non-stream body, a
// usage-only stream) and the cases fixed before (a stream cut short, one
// candidate of two finished, a JSON answer to a stream request).
func TestOpaqueGeminiDeliveryComesFromTheReader(t *testing.T) {
	gin.SetMode(gin.TestMode)
	sse := func(frames ...string) string {
		var b strings.Builder
		for _, f := range frames {
			_, _ = b.WriteString("data: " + f + "\n\n")
		}
		return b.String()
	}
	for _, tc := range []struct {
		name        string
		stream      bool
		contentType string
		body        string
		outcome     opaquestate.DispatchOutcome
		delivery    opaquestate.Delivery
		status      opaquestate.StreamStatus
	}{
		{"stream stop", true, "text/event-stream", geminiSignalTestStopSSE,
			opaquestate.OutcomeOK, opaquestate.DeliveryCompleted, opaquestate.StreamCompleted},
		{"stream unspecified finish", true, "text/event-stream",
			sse(`{"candidates":[{"content":{"parts":[{"text":"a"}]},"finishReason":"FINISH_REASON_UNSPECIFIED"}]}`),
			opaquestate.OutcomeUnknown, opaquestate.DeliverySemanticOutput, opaquestate.StreamStatus{}},
		{"stream cut short", true, "text/event-stream", sse(`{"candidates":[{"content":{"parts":[{"text":"a"}]}}]}`),
			opaquestate.OutcomeUnknown, opaquestate.DeliverySemanticOutput, opaquestate.StreamStatus{}},
		{"stream one candidate of two finished", true, "text/event-stream",
			sse(`{"candidates":[{"index":0,"content":{"parts":[{"text":"a"}]},"finishReason":"STOP"},{"index":1,"content":{"parts":[{"text":"b"}]}}]}`),
			opaquestate.OutcomeUnknown, opaquestate.DeliverySemanticOutput, opaquestate.StreamStatus{}},
		{"stream usage only", true, "text/event-stream", sse(`{"usageMetadata":{"promptTokenCount":1,"totalTokenCount":1}}`),
			opaquestate.OutcomeUnknown, opaquestate.Delivery{}, opaquestate.StreamStatus{}},
		{"stream error frame", true, "text/event-stream",
			sse(`{"candidates":[{"content":{"parts":[{"text":"a"}]},"finishReason":"STOP"}]}`, `{"error":{"code":500,"message":"x"}}`),
			opaquestate.OutcomeUnknown, opaquestate.DeliverySemanticOutput, opaquestate.StreamStatus{}},
		{"stream answered with json", true, "application/json", `{"candidates":[{"content":{"parts":[{"text":"a"}]},"finishReason":"STOP"}]}`,
			opaquestate.OutcomeOK, opaquestate.DeliveryCompleted, opaquestate.StreamStatus{}},
		{"json stop", false, "application/json", `{"candidates":[{"content":{"parts":[{"text":"a"}]},"finishReason":"STOP"}]}`,
			opaquestate.OutcomeOK, opaquestate.DeliveryCompleted, opaquestate.StreamStatus{}},
		{"json unspecified finish", false, "application/json",
			`{"candidates":[{"content":{"parts":[{"text":"a"}]},"finishReason":"FINISH_REASON_UNSPECIFIED"}]}`,
			opaquestate.OutcomeUnknown, opaquestate.Delivery{}, opaquestate.StreamStatus{}},
		{"json empty object", false, "application/json", `{}`,
			opaquestate.OutcomeUnknown, opaquestate.Delivery{}, opaquestate.StreamStatus{}},
		{"json truncated", false, "application/json", `{"candidates":[`,
			opaquestate.OutcomeUnknown, opaquestate.Delivery{}, opaquestate.StreamStatus{}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _, turn := opaqueTestTurn(t, opaquestate.PlatformGemini)
			svc := geminiObservedService(tc.contentType, tc.body)
			got := forwardGeminiNative(t, ctx, svc, tc.stream, tc.name == "json empty object" || tc.name == "json truncated")
			if tc.name != "json empty object" && tc.name != "json truncated" {
				require.NotEmpty(t, got, "the client receives the response as before")
			}
			snap := turn.OpaqueRecorder().Snapshot()
			require.Len(t, snap.Dispatch, 1)
			d := snap.Dispatch[0]
			require.Equal(t, tc.outcome, d.Outcome)
			require.Equal(t, tc.delivery, d.Delivery)
			require.Equal(t, tc.status, d.StreamStatus)
		})
	}
}

func TestOpaqueGeminiCrossFrameCandidateIdentityIsUnknown(t *testing.T) {
	gin.SetMode(gin.TestMode)
	frames := "data: {\"candidates\":[{\"index\":0,\"content\":{\"parts\":[{\"text\":\"a\"}]},\"finishReason\":\"STOP\"}]}\n\n" +
		"data: {\"candidates\":[{\"index\":1,\"content\":{\"parts\":[{\"text\":\"b\"}]}}]}\n\n"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, frames)
	}))
	defer srv.Close()
	client := &http.Client{Transport: resilience.ObserveDispatchTransport(&http.Transport{}, "direct")}
	defer client.CloseIdleConnections()
	svc := &GeminiMessagesCompatService{httpUpstream: loopbackUpstream{client: client, target: srv.URL}, cfg: &config.Config{}}
	run := func(record bool) string {
		restore := resilience.SetOpaqueRecordingForTest(record)
		defer restore()
		ctx, _, turn := opaqueTestTurn(t, opaquestate.PlatformGemini)
		got := forwardGeminiNative(t, ctx, svc, true)
		rec := turn.OpaqueRecorder()
		require.Equal(t, record, rec != nil)
		if record {
			snap := rec.Snapshot()
			require.Len(t, snap.Dispatch, 1)
			require.Equal(t, opaquestate.OutcomeUnknown, snap.Dispatch[0].Outcome)
			require.Equal(t, opaquestate.DeliverySemanticOutput, snap.Dispatch[0].Delivery)
			rec.RecordFinal(opaquestate.Final{Outcome: opaquestate.FinalCompleted, Delivery: opaquestate.DeliveryCompleted})
			final, _, err := rec.Export()
			require.NoError(t, err)
			require.NotNil(t, final.Final)
			require.Equal(t, opaquestate.FinalUnknown, final.Final.Outcome)
		}
		return got
	}

	withoutRecorder := run(false)
	withRecorder := run(true)
	require.Equal(t, frames, withoutRecorder)
	require.Equal(t, withoutRecorder, withRecorder, "recording does not change downstream bytes")
}

// The reader's facts keep the evaluation the reader already made: an
// unspecified finish reason is no finish; an error or a blocked prompt and
// a payload with several candidates are kept apart; invalid JSON is not
// known at all.
func TestOpaqueGeminiReaderFacts(t *testing.T) {
	facts := func(payloads ...string) (finished bool) {
		g := &geminiAttempt{}
		for _, p := range payloads {
			g.observeFacts([]byte(p), "sse")
		}
		finished, _ = g.opaqueDelivery()
		return finished
	}
	require.True(t, facts(`{"candidates":[{"finishReason":"STOP"}]}`))
	require.True(t, facts(`{"response":{"candidates":[{"finishReason":"MAX_TOKENS"}]}}`))
	require.True(t, facts(`{"candidates":[{"index":0,"finishReason":"STOP"}]}`, `{"candidates":[{"index":0}]}`), "one indexed candidate may continue across frames")
	require.True(t, facts(`{"candidates":[{"finishReason":"STOP"}]}`, `{"candidates":[{}]}`), "one unindexed candidate may continue across frames")
	require.False(t, facts(`{"candidates":[{"finishReason":"FINISH_REASON_UNSPECIFIED"}]}`))
	require.False(t, facts(`{"candidates":[{"finishReason":"STOP"},{"finishReason":"STOP"}]}`), "several candidates")
	require.False(t, facts(`{"candidates":[{"index":0,"finishReason":"STOP"}]}`, `{"candidates":[{"index":1}]}`), "candidate identity changes across frames")
	require.False(t, facts(`{"candidates":[{"finishReason":"STOP"}]}`, `{"candidates":[{"index":0}]}`), "candidate index presence changes across frames")
	require.False(t, facts(`{"candidates":[{"index":1,"finishReason":"STOP"}]}`), "nonzero candidate index")
	require.False(t, facts(`{"candidates":[{"index":0,"index":1,"finishReason":"STOP"}]}`))
	require.False(t, facts(`{"candidates":[{"finishReason":"STOP"}]}`, `{"candidates":[null]}`))
	require.False(t, facts(`{"candidates":[{"finishReason":"STOP"}]}`, `{"candidates":`))
	require.False(t, facts(`{"candidates":[{"index":"0","finishReason":"STOP"}]}`), "malformed candidate index")
	require.False(t, facts(`{"candidates":[{"finishReason":"STOP"}],"promptFeedback":{"blockReason":"SAFETY"}}`))
	require.False(t, facts(`{"candidates":[`))
	require.False(t, facts(`{}`))
	var nilAttempt *geminiAttempt
	finished, content := nilAttempt.opaqueDelivery()
	require.False(t, finished)
	require.False(t, content)

	// The facts the reader reports for itself are unchanged.
	var f geminiObservedFacts
	f.observe([]byte(`{"candidates":[{"finishReason":"STOP"}],"usageMetadata":{"totalTokenCount":3}}`), "sse")
	require.True(t, f.terminalSeen)
	require.True(t, f.terminalValid)
	require.Equal(t, "upstream_sse_terminal", f.source)
}

func TestOpaqueGeminiCompatStreamRequiresSingleCandidateIdentity(t *testing.T) {
	attempt := &geminiAttempt{}
	attempt.observeFacts([]byte(`{"candidates":[{"index":0,"finishReason":"STOP"}]}`), "sse")
	attempt.observeFacts([]byte(`{"candidates":[{"index":1}]}`), "sse")
	resp := &http.Response{Body: &geminiAttemptBody{ReadCloser: io.NopCloser(strings.NewReader("")), attempt: attempt}}
	require.False(t, geminiCompatStreamTerminal(resp, true), "a converter finish reason cannot override a second upstream candidate")
	require.False(t, geminiCompatStreamTerminal(resp, false), "a missing converter finish reason stays unknown")
}

// The session source is the fixed value the selector returns for the
// branch it took; only an explicit header is session evidence. A Grok
// previous_response_id seeds the sticky key but names the parent response:
// it is recorded as such and is not trusted (the review's counterexample
// recorded it as a trusted body key).
func TestOpaqueSessionSourceComesFromTheSelector(t *testing.T) {
	gin.SetMode(gin.TestMode)
	quietSlog(t)
	svc := &GatewayService{}
	hash, src := svc.GenerateSessionHashWithSource(nil)
	require.Empty(t, hash)
	require.Equal(t, opaquestate.SessionNone, src)
	parse := func(body string) *ParsedRequest {
		parsed, err := ParseGatewayRequest(NewRequestBodyRef([]byte(body)), domain.PlatformAnthropic)
		require.NoError(t, err)
		return parsed
	}
	withUser := parse(`{"model":"m","metadata":{"user_id":"{\"device_id\":\"d1\",\"account_uuid\":\"\",\"session_id\":\"11111111-2222-3333-4444-555555555555\"}"},"messages":[{"role":"user","content":"hi"}]}`)
	hash, src = svc.GenerateSessionHashWithSource(withUser)
	require.Equal(t, "11111111-2222-3333-4444-555555555555", hash)
	require.Equal(t, opaquestate.SessionBodyKey, src)
	require.False(t, src.Trusted())
	require.Equal(t, hash, svc.GenerateSessionHash(withUser), "the hash is unchanged")
	anchored := parse(`{"model":"m","messages":[{"role":"user","content":"hi"}]}`)
	hash, src = svc.GenerateSessionHashWithSource(anchored)
	require.NotEmpty(t, hash)
	require.Equal(t, opaquestate.SessionContentSeed, src)

	openai := &OpenAIGatewayService{}
	note := func(grok bool, header string, body string) opaquestate.SessionSource {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		if header != "" {
			c.Request.Header.Set("session_id", header)
		}
		if grok {
			c.Set("api_key", &APIKey{Group: &Group{Platform: PlatformGrok}})
		}
		openai.GenerateSessionHash(c, []byte(body))
		src, ok := OpaqueSessionSourceFrom(c)
		require.True(t, ok)
		return src
	}
	require.Equal(t, opaquestate.SessionHeader, note(false, "s1", `{"model":"m","prompt_cache_key":"k"}`))
	require.True(t, opaquestate.SessionHeader.Trusted())
	require.Equal(t, opaquestate.SessionBodyKey, note(false, "", `{"model":"m","prompt_cache_key":"k"}`))
	require.Equal(t, opaquestate.SessionContentSeed, note(false, "", `{"model":"m","input":"hello"}`))
	parent := note(true, "", `{"model":"grok-4","previous_response_id":"resp_abc123","input":"hello"}`)
	require.Equal(t, opaquestate.SessionParentResponse, parent)
	require.False(t, parent.Trusted(), "a parent response does not prove a session")

	g, _ := gin.CreateTestContext(httptest.NewRecorder())
	g.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/m:generateContent", nil)
	NoteContentSessionSource(g)
	src, ok := OpaqueSessionSourceFrom(g)
	require.True(t, ok)
	require.Equal(t, opaquestate.SessionContentSeed, src)
	require.False(t, src.Trusted())
}

// quietSlog disables the default structured logger for the test (the
// session selector logs the parsed user ID, which here is megabytes long).
func quietSlog(t *testing.T) {
	t.Helper()
	previous := slog.Default()
	slog.SetDefault(slog.New(disabledSlogHandler{}))
	t.Cleanup(func() { slog.SetDefault(previous) })
}

type disabledSlogHandler struct{}

func (disabledSlogHandler) Enabled(context.Context, slog.Level) bool  { return false }
func (disabledSlogHandler) Handle(context.Context, slog.Record) error { return nil }
func (h disabledSlogHandler) WithAttrs([]slog.Attr) slog.Handler      { return h }
func (h disabledSlogHandler) WithGroup(string) slog.Handler           { return h }

// claudeBodyWithUserID is a Claude request whose metadata.user_id is a
// valid JSON user ID with a device ID of about size bytes (the shape the
// review measured: the user ID is most of the body).
func claudeBodyWithUserID(size int) []byte {
	device := strings.Repeat("d", size)
	uid := `{\"device_id\":\"` + device + `\",\"account_uuid\":\"\",\"session_id\":\"11111111-2222-3333-4444-555555555555\"}`
	return []byte(`{"model":"m","metadata":{"user_id":"` + uid + `"},"messages":[{"role":"user","content":"hi"}]}`)
}

// measure returns the fewest bytes allocated by one call of fn and the
// fastest call over runs.
func measure(runs int, fn func()) (bytes uint64, fastest time.Duration) {
	bytes, fastest = ^uint64(0), time.Hour
	var before, after runtime.MemStats
	for range runs {
		runtime.GC()
		runtime.ReadMemStats(&before)
		start := time.Now()
		fn()
		elapsed := time.Since(start)
		runtime.ReadMemStats(&after)
		bytes = min(bytes, after.TotalAlloc-before.TotalAlloc)
		fastest = min(fastest, elapsed)
	}
	return bytes, fastest
}

var opaqueCostSizes = []int{1 << 20, 8 << 20, 24 << 20}

// What the Claude session source adds to a request does not depend on the
// body: the handler's sequence (the selector that returns its branch, and
// noting that branch for the turn) allocates the same as the selector alone
// plus a constant, at 1, 8 and 24 MiB of user ID, with and without a
// recorder, and the noting takes constant time. (Before, a second parse of
// metadata.user_id added 2, 17 and 50 MB and 0.7, 5.5 and 17 ms.)
func TestOpaqueSessionSourceCostDoesNotGrowWithTheBody(t *testing.T) {
	gin.SetMode(gin.TestMode)
	quietSlog(t)
	svc := &GatewayService{}
	for _, record := range []bool{false, true} {
		t.Run(fmt.Sprintf("record=%v", record), func(t *testing.T) {
			restore := resilience.SetOpaqueRecordingForTest(record)
			defer restore()
			var added []int64
			for _, size := range opaqueCostSizes {
				parsed, err := ParseGatewayRequest(NewRequestBodyRef(claudeBodyWithUserID(size)), domain.PlatformAnthropic)
				require.NoError(t, err)
				ctx, _, turn := opaqueTestTurn(t, opaquestate.PlatformAnthropic)
				require.Equal(t, record, turn.OpaqueRecorder() != nil)
				c, _ := gin.CreateTestContext(httptest.NewRecorder())
				c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil).WithContext(ctx)

				business, _ := measure(3, func() { _ = svc.GenerateSessionHash(parsed) })
				handler, _ := measure(3, func() {
					_, src := svc.GenerateSessionHashWithSource(parsed)
					NoteSessionSource(c, src)
					RecordOpaqueSessionSource(c, turn.OpaqueRecorder())
				})
				_, src := svc.GenerateSessionHashWithSource(parsed)
				require.Equal(t, opaquestate.SessionBodyKey, src)
				noteBytes, noteTime := measure(5, func() {
					NoteSessionSource(c, src)
					RecordOpaqueSessionSource(c, turn.OpaqueRecorder())
				})
				t.Logf("%d MiB: selector %d B, handler sequence %d B, noting %d B in %v", size>>20, business, handler, noteBytes, noteTime)
				added = append(added, int64(handler)-int64(business))
				require.Less(t, noteBytes, uint64(64<<10), "noting the source allocates a constant")
				require.Less(t, noteTime, time.Millisecond, "noting the source takes constant time")
			}
			// Copying the body would add at least its size; the bounds leave
			// room for allocations by unrelated goroutines on a busy runner.
			for i := range added {
				require.Less(t, added[i], int64(1<<20), "%d MiB: the observation adds a constant", opaqueCostSizes[i]>>20)
			}
			require.Less(t, added[len(added)-1]-added[0], int64(1<<20), "the observation's cost does not grow with the body")
		})
	}
}

// What the observation adds to a native Gemini stream does not depend on
// the frame: one data frame of 1, 8 and 24 MiB relayed by the production
// forwarder allocates the same with and without a recorder up to a
// constant, and the delivery facts are read in constant time and space
// once the reader is done. (Before, a per-frame validation and parse for
// the record added 1, 8 and 25 MB and 1.1, 9.6 and 28 ms per frame without
// a recorder.)
func TestOpaqueGeminiFrameCostDoesNotGrowWithTheFrame(t *testing.T) {
	gin.SetMode(gin.TestMode)
	var added []int64
	for _, size := range opaqueCostSizes {
		frame := "data: " + `{"candidates":[{"content":{"parts":[{"text":"` + strings.Repeat("a", size) +
			`"}]},"finishReason":"STOP"}]}` + "\n\n"
		run := func(record bool) (uint64, time.Duration) {
			restore := resilience.SetOpaqueRecordingForTest(record)
			defer restore()
			return measure(3, func() {
				ctx, _, _ := opaqueTestTurn(t, opaquestate.PlatformGemini)
				forwardGeminiNative(t, ctx, geminiObservedService("text/event-stream", frame), true)
			})
		}
		offBytes, offTime := run(false)
		onBytes, onTime := run(true)
		t.Logf("%d MiB frame: without recorder %d B in %v, with recorder %d B in %v", size>>20, offBytes, offTime, onBytes, onTime)
		added = append(added, int64(onBytes)-int64(offBytes))

		// The facts the dispatch is finished with, read after a reader saw
		// the frame: constant whatever the frame.
		g := &geminiAttempt{ctx: context.Background()}
		require.NoError(t, observeGeminiStream(&http.Response{Body: &geminiAttemptBody{ReadCloser: io.NopCloser(strings.NewReader("")), attempt: g}},
			[]byte(strings.TrimSuffix(strings.TrimPrefix(frame, "data: "), "\n\n"))))
		factsBytes, factsTime := measure(5, func() {
			finished, content := g.opaqueDelivery()
			require.True(t, finished)
			require.True(t, content)
		})
		require.Zero(t, factsBytes, "reading the reader's facts allocates nothing")
		require.Less(t, factsTime, time.Millisecond)
	}
	// Copying the frame would add at least the frame size; the bounds leave
	// room for allocations by unrelated goroutines on a busy runner.
	for i := range added {
		require.Less(t, added[i], int64(1<<20), "%d MiB: the recorder adds a constant", opaqueCostSizes[i]>>20)
	}
	require.Less(t, added[len(added)-1]-added[0], int64(1<<20), "the recorder's cost does not grow with the frame")
}

// The review's deadline fixture: the request has 60 ms left after the
// business selection, and a real loopback upstream answers 204 after 50 ms.
// Noting the session source the selector returned, registering the body and
// observing the send leave the request its time, with and without a
// recorder, on a 24 MiB user ID (before, the second parse of the user ID
// made all three attempts time out).
func TestOpaqueSessionSourceKeepsTheRemainingDeadline(t *testing.T) {
	gin.SetMode(gin.TestMode)
	quietSlog(t)
	withResilienceSettings(t, nil)
	withOpaqueTestDigester(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		time.Sleep(50 * time.Millisecond)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()
	client := &http.Client{Transport: resilience.ObserveDispatchTransport(&http.Transport{}, "direct")}
	defer client.CloseIdleConnections()
	parsed, err := ParseGatewayRequest(NewRequestBodyRef(claudeBodyWithUserID(24<<20)), domain.PlatformAnthropic)
	require.NoError(t, err)
	svc := &GatewayService{}
	for _, record := range []bool{false, true} {
		for i := range 3 {
			t.Run(fmt.Sprintf("record=%v/%d", record, i), func(t *testing.T) {
				restore := resilience.SetOpaqueRecordingForTest(record)
				defer restore()
				ctx, _, turn := opaqueTestTurn(t, opaquestate.PlatformAnthropic)
				c, _ := gin.CreateTestContext(httptest.NewRecorder())
				c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil).WithContext(ctx)
				_, src := svc.GenerateSessionHashWithSource(parsed) // the business selection

				deadline, cancel := context.WithTimeout(ctx, 60*time.Millisecond)
				defer cancel()
				NoteSessionSource(c, src)
				RecordOpaqueSessionSource(c, turn.OpaqueRecorder())
				req, err := resilience.NewDispatchRequest(TraceUpstreamSends(deadline, 7), http.MethodPost, srv.URL,
					[]byte(`{"model":"m","messages":[{"role":"user","content":"hi"}]}`), opaquestate.DispatchRootRequest)
				require.NoError(t, err)
				resp, err := client.Do(req)
				require.NoError(t, err)
				_ = resp.Body.Close()
				require.Equal(t, http.StatusNoContent, resp.StatusCode)
				if record {
					require.Equal(t, opaquestate.SessionBodyKey, turn.OpaqueRecorder().SessionSource())
				}
			})
		}
	}
}

// loopbackUpstream sends every request to a loopback server through a real
// net/http client (which follows redirects) over the observed dispatch
// transport, as the shared upstream client does.
type loopbackUpstream struct {
	client *http.Client
	target string
}

func (u loopbackUpstream) Do(req *http.Request, _ string, accountID int64, _ int) (*http.Response, error) {
	target, err := url.Parse(u.target)
	if err != nil {
		return nil, err
	}
	req.URL, req.Host = target, ""
	return u.client.Do(req.WithContext(TraceUpstreamSends(req.Context(), accountID)))
}

func (u loopbackUpstream) DoWithTLS(req *http.Request, proxyURL string, accountID int64, concurrency int, _ *tlsfingerprint.Profile) (*http.Response, error) {
	return u.Do(req, proxyURL, accountID, concurrency)
}

// The review's redirect: the registered POST got 302, net/http followed
// with a GET that got a complete 200 stream, and the production Gemini
// settlement then recorded http_status=302 and a completed delivery on the
// POST. The POST's status and delivery now stay unknown, the settlement
// writes nothing on it, and the record says it could not attribute the
// response; the client receives the stream as before.
func TestOpaqueGeminiRedirectIsNotAttributedToThePost(t *testing.T) {
	gin.SetMode(gin.TestMode)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		if r.Method == http.MethodPost {
			w.Header().Set("Location", "/final")
			w.WriteHeader(http.StatusFound)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, geminiSignalTestStopSSE)
	}))
	defer srv.Close()
	client := &http.Client{Transport: resilience.ObserveDispatchTransport(&http.Transport{}, "direct")}
	defer client.CloseIdleConnections()
	svc := &GeminiMessagesCompatService{httpUpstream: loopbackUpstream{client: client, target: srv.URL + "/first"}, cfg: &config.Config{},
		rateLimitService: NewRateLimitService(&errorPolicyRepoStub{}, nil, &config.Config{}, nil, nil)}
	ctx, _, turn := opaqueTestTurn(t, opaquestate.PlatformGemini)
	got := forwardGeminiNative(t, ctx, svc, true)
	require.Equal(t, geminiSignalTestStopSSE, got, "the client receives the final hop's stream as before")
	snap := turn.OpaqueRecorder().Snapshot()
	require.Len(t, snap.Dispatch, 1, "the follow-up GET is not a model dispatch")
	d := snap.Dispatch[0]
	require.Zero(t, d.HTTPStatus, "the redirect is not recorded as the POST's status")
	require.True(t, d.Delivery.IsZero(), "the final hop's delivery is not the POST's")
	require.True(t, d.StreamStatus.IsZero())
	require.Equal(t, opaquestate.RecordUnknown, snap.Record)
}

// The error projection runs inside the dispatch's budget: once the budget
// is spent, the error is not read and the rejection keeps the kind its
// caller set (a broad match stays unconfirmed, never a guessed diagnosis).
// With budget left it is projected as before.
func TestOpaqueRejectionProjectionRunsInsideTheBudget(t *testing.T) {
	errBody := []byte(`{"error":{"code":"invalid_encrypted_content","message":"The encrypted content for item rs_1 could not be verified."}}`)
	var spent opaquestate.Rejection
	locateOpaqueRejection(context.Background(), opaquestate.DispatchBody{}, opaquestate.NewBudget(0), errBody, nil, &spent)
	require.True(t, spent.Kind.IsZero(), "nothing read without budget")
	require.True(t, spent.Code.IsZero())
	require.Equal(t, opaquestate.LocatorNone, spent.Locator.Source())
	var withBudget opaquestate.Rejection
	locateOpaqueRejection(context.Background(), opaquestate.DispatchBody{}, opaquestate.NewBudget(time.Second), errBody, nil, &withBudget)
	require.Equal(t, opaquestate.KindCiphertextUnverifiable, withBudget.Kind)
}

// The bulk encrypted repair keeps the cleared item kinds only for the
// record: without a recorder they are not collected, and the repaired body
// and its digests are the same either way.
func TestOpaqueBulkRepairKindsOnlyWithARecorder(t *testing.T) {
	body := []byte(`{"model":"m","input":[{"type":"reasoning","id":"rs_1","encrypted_content":"a","summary":[]},` +
		`{"type":"compaction","encrypted_content":"b"},{"role":"user","content":"q"}]}`)
	nextOff, digestsOff, kindCountsOff, errOff := stripHTTPTopLevelEncryptedItems(body, false)
	nextOn, digestsOn, kindCountsOn, errOn := stripHTTPTopLevelEncryptedItems(body, true)
	require.NoError(t, errOff)
	require.NoError(t, errOn)
	require.Equal(t, string(nextOn), string(nextOff))
	require.Equal(t, digestsOn, digestsOff)
	require.Equal(t, httpEncryptedItemKindCounts{}, kindCountsOff)
	require.Equal(t, httpEncryptedItemKindCounts{reasoning: 1, compaction: 1}, kindCountsOn)
}

func TestOpaqueBulkRepairObservationAllocationsStayConstant(t *testing.T) {
	// Measure in a fresh copy of this test binary: background gateway work in
	// the package suite also contributes to process-wide allocation counters.
	const isolated = "XY2API_TEST_BULK_ALLOCATIONS"
	if os.Getenv(isolated) != "1" {
		executable, err := os.Executable()
		require.NoError(t, err)
		cmd := exec.Command(executable, "-test.run=^TestOpaqueBulkRepairObservationAllocationsStayConstant$", "-test.v")
		cmd.Env = append(os.Environ(), isolated+"=1", "GOMAXPROCS=1")
		out, err := cmd.CombinedOutput()
		t.Logf("%s", out)
		require.NoError(t, err)
		return
	}
	// Avoid cache eviction by GC in the middle of a repair. Each sample
	// explicitly collects the preceding sample's temporary request bodies.
	defer debug.SetGCPercent(debug.SetGCPercent(-1))
	for _, count := range []int{128, 1024} {
		item := `{"type":"compaction","encrypted_content":"x"}`
		payload := []byte(`{"input":[` + strings.Repeat(item+",", count-1) + item + `]}`)
		sample := func(observe bool) uint64 {
			var counts httpEncryptedItemKindCounts
			var err error
			bytes, _ := measure(3, func() {
				_, _, counts, err = stripHTTPTopLevelEncryptedItems(payload, observe)
			})
			require.NoError(t, err)
			if observe {
				require.Equal(t, count, counts.compaction)
			}
			return bytes
		}
		sample(false) // warm the shared JSON and digest paths before comparing
		off, on := sample(false), sample(true)
		t.Logf("%d items: off %d B, on %d B, delta %d B", count, off, on, int64(on)-int64(off))
		require.InDelta(t, off, on, 1024, "observation adds at most a fixed 1 KiB")
	}
}

package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
)

// A planned attempt deadline is distinct from client cancellation, including
// when net/http reports context.Canceled while closing a response body.
type geminiAttemptDeadlineError struct{}

func (*geminiAttemptDeadlineError) Error() string { return "Gemini attempt deadline exceeded" }
func (*geminiAttemptDeadlineError) Unwrap() error { return context.DeadlineExceeded }

type geminiStreamStallError struct{}

func (*geminiStreamStallError) Error() string { return "Gemini stream stalled" }

type geminiAttemptKey struct{}

type geminiAttempt struct {
	facts     geminiObservedFacts
	mu        sync.Mutex
	ctx       context.Context
	sendSeq   atomic.Uint64
	identity  timeoutIdentity
	parent    context.Context
	cancel    context.CancelCauseFunc
	timer     *time.Timer
	timeout   time.Duration
	plan      resilience.TimeoutPlan
	stall     time.Duration
	output    bool
	terminal  bool
	content   bool // the stream carried content (observeGeminiStream's own finding)
	phase     string
	protocol  string
	unique    bool
	keepalive bool
}

func geminiTextRequest(model, action string, body []byte) bool {
	model = strings.ToLower(strings.TrimSpace(model))
	if model == "" || strings.Contains(model, "image") || action == "countTokens" ||
		!gjson.ValidBytes(body) || !GroupSystemPromptSupportsRequest(model, body) {
		return false
	}
	for _, path := range []string{"generationConfig.responseModalities", "generation_config.response_modalities", "request.generationConfig.responseModalities"} {
		for _, modality := range gjson.GetBytes(body, path).Array() {
			if !strings.EqualFold(modality.String(), "TEXT") {
				return false
			}
		}
	}
	return true
}

// geminiNonstreamCloudflareMax leaves a nonstream request behind Cloudflare time
// for one more account: Cloudflare answers 524 when no byte arrived for 120 s,
// and a plain JSON response cannot carry heartbeats.
const geminiNonstreamCloudflareMax = 90 * time.Second

// geminiAttemptTier is the cutoff of one attempt that is not the last candidate.
func geminiAttemptTier(cfg *resilience.Settings, stream bool, edge string) time.Duration {
	if stream {
		return time.Duration(cfg.Budget.GeminiFirstEventTimeoutSeconds) * time.Second
	}
	tier := time.Duration(cfg.Budget.GeminiNonstreamTimeoutSeconds) * time.Second
	if edge == "cf" && tier > geminiNonstreamCloudflareMax {
		return geminiNonstreamCloudflareMax
	}
	return tier
}

// One guard spans the header wait, all in-place retries and all six body
// collection paths. Only replay-safe nonstream bodies get an attempt cutoff.
func newGeminiAttempt(ctx context.Context, account *Account, model, action string, body []byte, stream bool, protocol string, started time.Time) *geminiAttempt {
	if started.IsZero() {
		started = time.Now()
	}
	if account != nil {
		resilience.StateFrom(ctx).SetAttemptProfile(resilience.AttemptProfile{
			AccountID: account.ID, Model: model, AttemptStart: started, Stream: stream, BodyBytes: len(body),
		})
	}
	guarded, cancel := context.WithCancelCause(ctx)
	g := &geminiAttempt{ctx: guarded, parent: ctx, cancel: cancel, protocol: protocol}
	g.ctx = context.WithValue(guarded, geminiAttemptKey{}, g)
	g.headerWait()
	if account == nil || account.Platform != PlatformGemini || !geminiTextRequest(model, action, body) {
		return g
	}
	if stream && resilience.Current().KeepaliveOn() {
		g.unique = Resilience().soleCandidate(ctx, resilience.StateFrom(ctx).GroupID(), account.ID)
	}
	if stream && resilience.Current().StallOn() {
		g.stall = time.Duration(resilience.Current().Stall.GeminiTextStallSeconds) * time.Second
	}
	if b := resilienceTextBudget(ctx); b != nil && (stream || (!requestReplayUnsafe(ctx) && requestBodyReplaySafe(body, true))) {
		last := resilienceLastCandidate(ctx, account.ID)
		if !last {
			tier := geminiAttemptTier(resilience.Current(), stream, resilience.StateFrom(ctx).Edge())
			g.plan = resilience.StateFrom(ctx).PlanAttemptTimeout(tier, last, started)
			g.timeout = g.plan.Effective()
			if g.timeout > 0 {
				g.mu.Lock()
				g.resetTimer(g.timeout-time.Since(started), &geminiAttemptDeadlineError{})
				g.mu.Unlock()
			}
		}
	}
	return g
}

// observeDispatch records whether the existing guard covers this send. In-place
// retries keep their own send starts; the shared timer and its plan are untouched.
func (g *geminiAttempt) hasTimer() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.timer != nil && g.timeout > 0 && !g.output
}

func geminiRetryHasTimer(ctx context.Context) bool {
	g, _ := ctx.Value(geminiAttemptKey{}).(*geminiAttempt)
	return g != nil && g.hasTimer()
}

func (g *geminiAttempt) observeDispatch(started time.Time) {
	st := resilience.StateFrom(g.parent)
	if g.hasTimer() {
		st.NoteAttemptTimer(started)
	}
	st.ObserveAttemptStart()
}

// Callers hold mu after construction. A stopped callback checks the current
// generation before canceling, so content racing a timer can safely disarm it.
func (g *geminiAttempt) resetTimer(d time.Duration, cause error) {
	previous := g.timer
	if previous != nil {
		previous.Stop()
	}
	var timer *time.Timer
	timer = time.AfterFunc(d, func() {
		g.mu.Lock()
		defer g.mu.Unlock()
		if g.timer == timer {
			if _, deadline := cause.(*geminiAttemptDeadlineError); deadline {
				g.identity = timeoutIdentityAt(g.ctx, logKnown(g.sendSeq.Load()))
			}
			if resilience.BudgetTraceEnabledForTest {
				if _, deadline := cause.(*geminiAttemptDeadlineError); deadline {
					g.plan.ObserveFiredForTest("gemini_attempt_" + g.phase)
				}
			}
			g.cancel(cause)
		}
	})
	g.timer = timer
}

func (g *geminiAttempt) headerWait() {
	g.mu.Lock()
	g.phase = resilience.StageHeaderWait
	g.mu.Unlock()
	resilience.StateFrom(g.parent).SetStage(resilience.StageHeaderWait)
}

func (g *geminiAttempt) wrap(resp *http.Response) {
	g.mu.Lock()
	g.phase = resilience.StagePreOutput
	g.mu.Unlock()
	resilience.StateFrom(g.parent).SetStage(resilience.StagePreOutput)
	body := &geminiAttemptBody{ReadCloser: resp.Body, attempt: g}
	body.stop = context.AfterFunc(g.ctx, body.closeBody)
	resp.Body = body
}

func (g *geminiAttempt) close() {
	g.mu.Lock()
	if g.timer != nil {
		g.timer.Stop()
		g.timer = nil
	}
	g.mu.Unlock()
	g.cancel(context.Canceled)
}

type geminiAttemptBody struct {
	io.ReadCloser
	attempt  *geminiAttempt
	stop     func() bool
	once     sync.Once
	closeErr error
}

func (b *geminiAttemptBody) closeBody() { b.once.Do(func() { b.closeErr = b.ReadCloser.Close() }) }
func (b *geminiAttemptBody) Close() error {
	b.stop()
	b.closeBody()
	return b.closeErr
}
func (b *geminiAttemptBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if cause := context.Cause(b.attempt.ctx); cause != nil {
		return 0, cause
	}
	return n, err
}

func geminiAttemptOf(resp *http.Response) *geminiAttempt {
	if resp != nil {
		if body, ok := resp.Body.(*geminiAttemptBody); ok {
			return body.attempt
		}
	}
	return nil
}

// completeGeminiResponse disarms only after the complete nonstream body (JSON
// or OAuth SSE) has been collected, before any downstream response is written.
func completeGeminiResponse(resp *http.Response, err error) error {
	if g := geminiAttemptOf(resp); g != nil {
		g.mu.Lock()
		defer g.mu.Unlock()
		if cause := context.Cause(g.ctx); cause != nil && !errors.Is(err, ErrUpstreamResponseBodyTooLarge) {
			return cause
		}
		if g.timer != nil {
			g.timer.Stop()
			g.timer = nil
		}
	}
	return err
}

// Pings, empty data and usage-only events do not release the deadline.
// Content (including function calls) starts the existing text stall window;
// a terminal disarms both timers.
func observeGeminiStream(resp *http.Response, payload []byte) error {
	return observeGeminiStreamWithShadow(nil, resp, nil, payload, false)
}

func observeGeminiJSONResponse(resp *http.Response, body []byte) error {
	if !gjson.ValidBytes(body) {
		return geminiProtocolMismatch()
	}
	root := gjson.ParseBytes(body)
	if !root.IsArray() {
		return observeGeminiStream(resp, body)
	}
	for _, item := range root.Array() {
		if err := observeGeminiStream(resp, []byte(item.Raw)); err != nil {
			return err
		}
	}
	return nil
}

func observeGeminiStreamWithShadow(shadow *resilience.OpaqueTurn, resp *http.Response, account *Account, payload []byte, output bool) error {
	payload = bytes.TrimSpace(payload)
	if len(payload) > 0 && string(payload) != "[DONE]" {
		if isGeminiEmptySSEPayload(payload) {
			return nil
		}
		if err := validateGeminiResponseProtocol(payload); err != nil {
			return err
		}
	}
	g := geminiAttemptOf(resp)
	if g == nil {
		return nil
	}
	if inner, err := unwrapGeminiResponse(payload); err == nil {
		payload = inner
	}
	g.observeFacts(payload, "sse")
	root := gjson.ParseBytes(payload)
	hasError := root.Get("error").Exists()
	blocked := root.Get("promptFeedback.blockReason").String() != ""
	terminal := string(payload) == "[DONE]" || hasError || blocked
	content := false
	for _, candidate := range root.Get("candidates").Array() {
		finishReason := candidate.Get("finishReason").String()
		terminal = terminal || finishReason != ""
		content = content || isGeminiContentFilterFinishReason(finishReason)
		for _, part := range candidate.Get("content.parts").Array() {
			content = content || part.Get("text").String() != "" || part.Get("functionCall").Exists() ||
				part.Get("inlineData").Exists() || part.Get("fileData").Exists() ||
				part.Get("executableCode").Exists() || part.Get("codeExecutionResult").Exists()
		}
	}
	g.mu.Lock()
	cause := context.Cause(g.ctx)
	if cause == nil {
		g.content = g.content || content
		if hasError || blocked || g.content {
			g.startOutput(terminal)
		}
	}
	g.mu.Unlock()
	if cause != nil {
		return cause
	}
	if shadow != nil && hasError {
		observeOpaqueRejection(shadow, account, opaquestate.DispatchRootRequest, opaquestate.CarrierSSEError, opaquestate.StreamError, 0, 0, output, PreOutputProtocolGemini, resp, nil, payload, geminiSignatureLegacyVersion, false)
	}
	return nil
}

// Callers hold mu. Committing a full prelude has the same replay boundary as
// content: stop the first-output deadline and watch the committed stream.
func (g *geminiAttempt) startOutput(terminal bool) {
	g.output = true
	g.terminal = g.terminal || terminal
	if g.timer != nil {
		g.timer.Stop()
		g.timer = nil
	}
	if !g.terminal && g.stall > 0 {
		g.resetTimer(g.stall, &geminiStreamStallError{})
	}
}

func (g *geminiAttempt) outputStarted() bool {
	if g == nil {
		return true
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.output
}

func (g *geminiAttempt) semanticOutputStarted() bool {
	if g == nil {
		return true
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.content || g.facts.requestScopedFailure
}

func (g *geminiAttempt) usageObserved() bool {
	if g == nil {
		return false
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.facts.usagePresent
}

func geminiStreamMayWrite(resp *http.Response) bool {
	g := geminiAttemptOf(resp)
	return g == nil || (g.outputStarted() && g.semanticOutputStarted())
}

// Native passthrough stages every prelude byte, including metadata and SSE
// field lines. Only the forwarding goroutine owns this bounded buffer.
type geminiNativeStreamWriter struct {
	c       *gin.Context
	resp    *http.Response
	pending bytes.Buffer
	// betweenEvents reports that the last line written to the client ended an
	// event, so a heartbeat may follow.
	betweenEvents bool
}

func (w *geminiNativeStreamWriter) write(line string) error {
	if !geminiStreamMayWrite(w.resp) {
		if w.pending.Len()+len(line) <= ssePendingLimit {
			_, _ = w.pending.WriteString(line)
			return nil
		}
		g := geminiAttemptOf(w.resp)
		g.mu.Lock()
		if cause := context.Cause(g.ctx); cause != nil {
			g.mu.Unlock()
			return cause
		}
		g.startOutput(false)
		g.mu.Unlock()
	}
	if err := w.flush(); err != nil {
		return err
	}
	if _, err := io.WriteString(w.c.Writer, line); err != nil {
		return err
	}
	w.betweenEvents = strings.TrimRight(line, "\r\n") == "" || strings.HasSuffix(line, "\n\n")
	w.c.Writer.Flush()
	return nil
}

func (w *geminiNativeStreamWriter) flush() error {
	if w.pending.Len() == 0 {
		return nil
	}
	if _, err := w.pending.WriteTo(w.c.Writer); err != nil {
		return err
	}
	w.c.Writer.Flush()
	return nil
}

// Gemini upstreams may ignore alt=sse. Feed JSON objects (or each array element)
// through the existing SSE consumers without losing content or usage fields.
func geminiJSONStreamReader(c *gin.Context, resp *http.Response, cfg *config.Config) (io.Reader, error) {
	if !strings.HasPrefix(strings.ToLower(resp.Header.Get("Content-Type")), "application/json") {
		return resp.Body, nil
	}
	body, err := ReadUpstreamResponseBody(resp.Body, cfg, c, openAITooLargeError)
	if err == nil {
		geminiAttemptOf(resp).observeFacts(body, "json")
	}
	if err = completeGeminiResponse(resp, err); err != nil {
		return nil, err
	}
	body = bytes.TrimSpace(body)
	if isGeminiEmptyJSONResponseBody(body) {
		return nil, &geminiEmptyUpstreamResponseError{}
	}
	var events []json.RawMessage
	if len(body) > 0 && body[0] == '[' {
		if err := json.Unmarshal(body, &events); err != nil {
			return nil, err
		}
	} else {
		events = []json.RawMessage{body}
	}
	var frames bytes.Buffer
	for _, event := range events {
		var compact bytes.Buffer
		if err := json.Compact(&compact, event); err != nil {
			return nil, err
		}
		_, _ = frames.WriteString("data: ")
		_, _ = frames.Write(compact.Bytes())
		_, _ = frames.WriteString("\n\n")
	}
	if err := validateGeminiResponseProtocol(body); err != nil {
		return nil, err
	}
	return bytes.NewReader(frames.Bytes()), nil
}

// Preserve native JSON bytes unless a heartbeat already committed SSE. The
// caller keeps an uncommitted heartbeat suspended throughout a JSON fallback.
func geminiNativeStreamReader(c *gin.Context, resp *http.Response, cfg *config.Config) (io.Reader, error) {
	if PreOutputKeepaliveCommitted(c) {
		return geminiJSONStreamReader(c, resp, cfg)
	}
	g := geminiAttemptOf(resp)
	if !strings.HasPrefix(strings.ToLower(resp.Header.Get("Content-Type")), "application/json") {
		return resp.Body, nil
	}
	body, err := ReadUpstreamResponseBody(resp.Body, cfg, c, openAITooLargeError)
	if err == nil {
		geminiAttemptOf(resp).observeFacts(body, "json")
	}
	if err = completeGeminiResponse(resp, err); err != nil {
		return nil, err
	}
	if isGeminiEmptyJSONResponseBody(body) {
		return nil, &geminiEmptyUpstreamResponseError{}
	}
	if err := validateGeminiResponseProtocol(body); err != nil {
		return nil, err
	}
	if err := observeGeminiJSONResponse(resp, body); err != nil {
		return nil, err
	}
	if signal, ok := detectGeminiResponseSignalInBody(body); ok && signal.Kind == geminiSignalError && geminiRetryableResponseSignalStatus(signal.Status) {
		return nil, &geminiUpstreamResponseSignalError{signal: signal}
	}
	if g != nil {
		g.mu.Lock()
		g.output, g.terminal = true, true
		g.mu.Unlock()
	}
	return bytes.NewReader(body), nil
}

func (g *geminiAttempt) finish(c *gin.Context, rl *RateLimitService, account *Account, err error, results ...*ForwardResult) error {
	g.finishFacts(c, account, results...)
	if err == nil || g.parent.Err() != nil {
		return err
	}
	var deadline *geminiAttemptDeadlineError
	var stall *geminiStreamStallError
	switch cause := context.Cause(g.ctx); {
	case errors.As(cause, &deadline) && !g.outputStarted() && OpenAICompactKeepaliveAdjustedWrittenSize(c) <= 0:
		fe := (&firstEventGuard{timeout: g.timeout, plan: g.plan, identity: g.identity}).failoverError(c, account, g.phase)
		fe.cause = cause
		rl.ApplyResilienceOutcome(g.parent, account, resilience.Result{Category: resilience.CategoryFirstOutputTimeout}, "Gemini attempt deadline")
		return fe
	case errors.As(cause, &stall):
		noteResilienceStall(g.parent, rl, account)
		MarkResponseCommitted(c)
		body := []byte(`{"error":{"type":"stream_timeout","message":"Upstream stream stalled"}}`)
		if g.protocol == "gemini" {
			_, _ = c.Writer.Write(append(append([]byte("data: "), body...), []byte("\n\n")...))
		} else {
			_, _ = c.Writer.Write(preOutputTerminalFrame(g.parent, g.protocol, http.StatusGatewayTimeout, body))
		}
		c.Writer.Flush()
	}
	return err
}

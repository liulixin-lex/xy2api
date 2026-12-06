package service

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	coderws "github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/domain/schedquality"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	openaiwsv2 "github.com/liulixin-lex/xy2api/internal/service/openai_ws_v2"
	"github.com/tidwall/gjson"
	"go.uber.org/zap"
)

// SchedAttemptDetailOutputIncomplete identifies delivered output that did not
// end normally; error attribution maps it to an interrupted output.
const SchedAttemptDetailOutputIncomplete = "OUTPUT_INCOMPLETE"

// SetSchedAttemptRecorder is called once during assembly, before serving requests.
func (s *OpenAIGatewayService) SetSchedAttemptRecorder(r SchedAttemptRecorder) {
	s.schedAttemptRecorder = r
}

// Each send owns this handle. A parent's cleanup never finishes a recursive send.
type schedAttemptCapture struct {
	firstOutputCancel                   context.CancelFunc // nonblocking cancellation of this guarded HTTP request
	sendSeq                             atomic.Uint64      // Latest confirmed upstream send on this handle.
	factsOnly                           bool
	requestedHTTPConn, repeatedHTTPSend bool
	mu                                  sync.Mutex
	state                               *resilience.RequestState
	ctx                                 context.Context
	opaque                              opaqueDispatchResult // this send's opaque-state dispatch (observation only)
	opaqueSettled                       bool                 // the dispatch was settled at the turn's export
	accountID                           int64
	allowModel401                       bool
	attempt                             SchedAttempt
	sendErr                             error
	networkErr                          error
	started                             time.Time
	upstreamFirstValidAt                time.Time
	httpSelection                       resilience.SchedSelection
	dispatch                            resilience.OwnerFirstOutputCutoff
	// Begin precedes dispatch. Only the conjunction on the final timeout row
	// proves the original owner received a full tier for this send.
	ownerHit, fullTierFirstOutputTimeout       bool
	first, done, client                        bool
	stream                                     bool
	expectTerminal, terminal, benignIncomplete bool
	terminalEvent                              string
	failure                                    *resilience.Outcome
	usage                                      *SchedAttemptUsage
	httpStatus                                 int
	outputStart                                int64
	bodyHash                                   [32]byte
	attemptID                                  string
	requestID                                  string
	repairStep                                 bool
	repairPrepared                             bool
	projectedStatus                            int
	terminalAt                                 time.Time
	errorSource                                string
	learnCapability                            func(int, []byte)
}

// HTTP sampling and handoff share the capture origin, before hashing the payload.
func (s *OpenAIGatewayService) beginSchedAttempt(ctx context.Context, account *Account, body []byte, bodyBytes int, stream bool, guards ...*openAIFirstOutputHeaderGuard) *schedAttemptCapture {
	var guard *openAIFirstOutputHeaderGuard
	if len(guards) > 0 {
		guard = guards[0]
	}
	return s.newSchedAttemptCapture(ctx, account, body, stream, time.Now(), guard)
}

func (s *OpenAIGatewayService) beginSchedAttemptAt(ctx context.Context, account *Account, body []byte, bodyBytes int, stream bool, started time.Time) *schedAttemptCapture {
	return s.newSchedAttemptCapture(ctx, account, body, stream, started, nil)
}

func (s *OpenAIGatewayService) newSchedAttemptCapture(ctx context.Context, account *Account, body []byte, stream bool, started time.Time, guard *openAIFirstOutputHeaderGuard) *schedAttemptCapture {
	if !resilience.CollabAttemptFrom(ctx).AccountEffectsAllowed() {
		return nil
	}
	if account == nil || account.Platform != PlatformOpenAI {
		return nil
	}
	st := resilience.StateFrom(ctx)
	selection, ok := st.SchedSelection()
	record := s.schedAttemptRecorder != nil && ok && selection.AccountID == account.ID
	change := pendingOpenAIStickyChange(ctx)
	factsOnly := !record && (change == nil || change.target != account.ID) && !st.GatewayRequestEnabled()
	if factsOnly && (guard == nil || !stream || !st.OwnerHTTPDispatchPending(account.ID) || resilienceTextBudget(ctx) == nil) {
		return nil
	}
	captureStart := started
	if captureStart.IsZero() {
		captureStart = time.Now()
	}
	a := &schedAttemptCapture{factsOnly: factsOnly, allowModel401: account.Type == AccountTypeAPIKey && account.IsOpenAICompatible(), state: st, ctx: ctx, accountID: account.ID, started: captureStart, stream: stream, attempt: schedAttemptNoop{}, outputStart: st.ClientOutputBytes(), requestID: st.GatewayRequestID()}
	if guard != nil {
		a.firstOutputCancel = guard.cancel
	}
	if !factsOnly {
		a.bodyHash = sha256.Sum256(body)
	}
	if stream && selection.HTTPStreamText && selection.AccountID == account.ID {
		a.httpSelection = selection
		group, session := st.SessionIdentity()
		a.dispatch = resilience.OwnerFirstOutputCutoff{AccountID: account.ID, GroupID: group, Session: session, Model: selection.Model}
		if change != nil && change.groupID == group && change.session == session && change.expected.AccountID == account.ID {
			change.mu.Lock()
			a.dispatch.BindingKey, a.dispatch.Generation, a.dispatch.CanTransfer = change.key, change.expected.Generation, change.canTransfer
			change.mu.Unlock()
		}
	}
	if change != nil && change.target == account.ID {
		change.mu.Lock()
		change.activeAttempt, change.attemptSucceeded, change.attemptCanceled = a, false, false
		change.targetUpstreamFirstValidDelay, change.targetUpstreamFirstValidKnown = 0, false
		change.mu.Unlock()
	}
	if !record {
		st.SetCurrentAttempt(a)
		return a
	}
	groupID, sessionKey := st.SessionIdentity()
	in := SchedAttemptStart{AccountID: account.ID, GroupID: groupID, Model: selection.Model,
		Stream: stream, SessionKey: sessionKey, RequestID: a.requestID}
	if recorder, ok := s.schedAttemptRecorder.(interface {
		beginAt(SchedAttemptStart, time.Time) SchedAttempt
	}); ok && !started.IsZero() {
		a.attempt = recorder.beginAt(in, started)
	} else {
		a.attempt = s.schedAttemptRecorder.Begin(in)
	}
	if handle, ok := a.attempt.(*schedAttemptHandle); ok {
		a.attemptID = handle.row.AttemptID
	}
	st.SetCurrentAttempt(a)
	return a
}

func (a *schedAttemptCapture) finishRecord(in SchedAttemptFinish) {
	if a.factsOnly {
		return
	}
	if a.repairStep {
		in.Class = schedquality.ClassRepairStep
	}
	if in.Outcome != schedquality.OutcomeOK && in.Class == schedquality.ClassNone && (!a.first && errors.Is(a.sendErr, bufio.ErrTooLong) || errors.Is(a.sendErr, coderws.ErrMessageTooBig)) {
		in.Class = schedquality.ClassGateway
	}
	in = classifySchedAttempt(in, a.failure, a.first, a.allowModel401)
	learnFinalCapabilityFailure(a.learnCapability, in, a.failure)
	if in.HTTPStatus == 0 {
		if a.httpStatus > 0 {
			in.HTTPStatus, in.StatusOrigin = a.httpStatus, schedquality.OriginUpstream
		} else if a.projectedStatus > 0 {
			in.HTTPStatus, in.StatusOrigin = a.projectedStatus, schedquality.OriginGateway
		}
	}
	written := a.state.ClientOutputBytes() - a.outputStart
	if written < 0 {
		written = 0
	}
	in.OutputBytes = int(written)
	in.Warm, in.FullTierFirstOutputTimeout = a.ownerHit, a.fullTierFirstOutputTimeout
	logFinish := logger.FromContext(a.ctx).Info
	if in.Outcome == schedquality.OutcomeOK {
		logFinish = logger.FromContext(a.ctx).Debug
	}
	logFinish("sched_quality.attempt_finished",
		zap.String("component", "sched_quality"), zap.String("request_id", a.requestID),
		zap.String("attempt_id", a.attemptID), zap.Int("outcome", int(in.Outcome)),
		zap.String("class", in.Class.String()), zap.Int("status_origin", int(in.StatusOrigin)), zap.Int("http_status", in.HTTPStatus),
		zap.Bool("client_disconnect", a.client || a.state.ClientCanceled()), zap.Bool("terminal_seen", a.terminal),
		zap.String("terminal_event", a.terminalEvent), zap.String("error_source", a.errorSource), zap.Bool("terminal_failed", a.failure != nil),
		zap.Int64p("terminal_ms", schedRelativeMillis(a.started, a.terminalAt)), zap.Bool("send_error", a.sendErr != nil),
		zap.Bool("context_done", a.ctx.Err() != nil), zap.Int64("finished_ms", time.Since(a.started).Milliseconds()),
		zap.Int64p("first_output_request_ms", a.state.EndToEndFirstOutputMs()), zap.Int("output_bytes", in.OutputBytes))
	var input, read, creation *int
	if in.Usage != nil {
		input, creation = &in.Usage.InputTokens, &in.Usage.CacheCreationTokens
		if in.Usage.CacheReadTokensPresent {
			read = &in.Usage.CacheReadTokens
		}
	}
	a.state.NoteGatewayAttemptForRequest(a.requestID, in.Outcome == schedquality.OutcomeOK, in.Detail, input, read, creation)
	a.attempt.Finish(in)
}
func currentSchedAttempt(ctx context.Context) *schedAttemptCapture {
	a, _ := resilience.StateFrom(ctx).CurrentAttempt().(*schedAttemptCapture)
	return a
}
func (a *schedAttemptCapture) MarkOutput(kind SchedOutputKind, at time.Time) {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.done || (kind == OutputValid && a.first) {
		return
	}
	if kind == OutputValid {
		a.first = true
		if !a.fullTierFirstOutputTimeout {
			a.upstreamFirstValidAt = at
		}
	}
	a.attempt.MarkOutput(kind, at)
}
func schedUsage(u *OpenAIUsage) *SchedAttemptUsage {
	if u == nil || u.InputTokens <= 0 {
		return nil
	}
	read, creation := max(u.CacheReadInputTokens, 0), max(u.CacheCreationInputTokens, 0)
	return &SchedAttemptUsage{
		PromptTokens:           u.InputTokens,
		InputTokens:            max(u.InputTokens-read-creation, 0),
		CacheReadTokens:        read,
		CacheReadTokensPresent: u.CacheReadInputTokensPresent || u.CacheReadInputTokens > 0,
		CacheCreationTokens:    creation,
	}
}

func (a *schedAttemptCapture) noteUsage(u *OpenAIUsage) {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if usage := schedUsage(u); !a.done && usage != nil {
		a.usage = usage
	}
}

// classifySchedTerminal adapts only capture evidence. Forwarding keeps its SSE
// envelope validation: bare JSON must not become an SSE terminal there.
func classifySchedTerminal(data []byte) OpenAIResponsesTerminal {
	terminal := ClassifyOpenAIResponsesTerminal("", data)
	if !gjson.ValidBytes(data) {
		return terminal
	}
	root := gjson.ParseBytes(data)
	typ := root.Get("type").String()
	if !root.IsObject() || root.Get("response").Exists() {
		return terminal
	}
	var envelope []byte
	if typ == "" || typ == "response" {
		switch status := root.Get("status").String(); status {
		case "completed", "incomplete", "failed", "cancelled", "canceled":
			envelope = []byte(`{"type":"response.` + status + `","response":` + string(data) + `}`)
		}
	} else if isOpenAIWSTerminalEvent(typ) {
		// WS readers accept terminal types without a response shell. HTTP
		// readers can still reject them: their returned error wins in finish.
		envelope = []byte(`{"type":"` + typ + `","response":{}}`)
		if typ == "response.done" {
			envelope = []byte(`{"type":"response.done","response":{"status":"completed"}}`)
		}
	}
	if envelope != nil {
		adapted := ClassifyOpenAIResponsesTerminal("", envelope)
		adapted.ErrorPresent = adapted.ErrorPresent || terminal.ErrorPresent
		return adapted
	}
	return terminal
}

func (a *schedAttemptCapture) observe(data []byte, eventType ...string) {
	if a == nil {
		return
	}
	typHint := ""
	if len(eventType) > 0 {
		typHint = eventType[0]
	}
	a.observeOutput(data, time.Now(), typHint)
	if a.factsOnly {
		event := typHint
		if event == "" {
			event = gjson.GetBytes(data, "type").String()
		}
		if isOpenAIWSTerminalEvent(event) || event == "error" || strings.TrimSpace(string(data)) == "[DONE]" {
			a.markTerminal()
		}
		return
	}
	if typHint != "" {
		data = []byte(openAICompatPayloadWithEventType(string(data), typHint))
	}
	if u, ok := extractOpenAIUsageFromJSONBytes(data); ok {
		a.noteUsage(&u)
	}
	root := gjson.ParseBytes(data)
	typ := root.Get("type").String()
	if isOpenAIWSTerminalEvent(typ) || typ == "error" || typ == "message_stop" || strings.TrimSpace(string(data)) == "[DONE]" {
		a.markTerminal()
	}
	switch typ {
	case "":
		var terminal openAIRawStreamTerminalState
		terminal.ObserveDataLine(strings.TrimSpace(string(data)))
		if terminal.Terminated() {
			a.markTerminal()
		}
	case "message_delta":
		// Native Anthropic readers also accept a valid stop_reason without
		// message_stop. Use their protocol evidence, not transport EOF.
		var terminal anthropicBufferedEvidence
		terminal.observe(typ, string(data))
		if terminal.stopped {
			a.markTerminal()
		}
	}
	terminalEvent := typ
	if terminalEvent == "" {
		terminalEvent = "response." + root.Get("status").String()
	}
	if isOpenAIWSTerminalEvent(terminalEvent) || terminalEvent == "error" {
		a.mu.Lock()
		a.terminalEvent = terminalEvent
		a.mu.Unlock()
	}
	terminal := classifySchedTerminal(data)
	if terminal.Seen {
		a.mu.Lock()
		a.terminal = a.terminal || terminal.Valid
		// Some Responses transports accept a typed provisional error followed
		// by a completed response. Keep their final decision: explicit failed
		// responses remain sticky, and a consumer error still fails finish.
		if terminal.Success && a.failure != nil && a.failure.Source == resilience.SourceStreamEvent && openAIResponsesTypedBareError(a.failure.Body) {
			a.failure = nil
		}
		a.mu.Unlock()
	}
	// Readers retain response.done as a successful envelope regardless of its
	// nested status. A forwarding error still takes precedence in finish.
	if typ == "response.done" {
		return
	}
	if terminal.BenignIncomplete() {
		a.mu.Lock()
		a.benignIncomplete = true
		a.mu.Unlock()
		return
	}
	if !terminal.QualityFailure() {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.done {
		return
	}
	// A later provisional error must not replace an authoritative failure;
	// otherwise a subsequent completed event could incorrectly erase it.
	if a.failure != nil && (a.failure.Source != resilience.SourceStreamEvent || !openAIResponsesTypedBareError(a.failure.Body)) {
		return
	}
	o := resilience.Outcome{Source: resilience.SourceStreamEvent, StatusCode: a.httpStatus, Body: append([]byte(nil), data...)}
	o.Code, o.Type, o.Message = openAIStreamErrorField(data, "code").String(), openAIStreamErrorField(data, "type").String(), schedErrorMessage(data)
	a.failure = &o
	a.errorSource = "upstream_event"
}
func (a *schedAttemptCapture) finishHTTP(resp *http.Response, body []byte) {
	if a == nil {
		return
	}
	if a.learnCapability != nil {
		a.learnCapability(resp.StatusCode, body)
	}
	a.mu.Lock()
	if !a.done {
		a.httpStatus = resp.StatusCode
		a.errorSource = "upstream_http"
		a.failure = &resilience.Outcome{Source: resilience.SourceHTTP, StatusCode: resp.StatusCode, Headers: resp.Header, Body: append([]byte(nil), body...)}
	}
	a.mu.Unlock()
	// Keep the refusal pending until forwarding returns or a repaired send starts.
}
func (a *schedAttemptCapture) cancel() {
	if a == nil {
		return
	}
	a.mu.Lock()
	a.client = true
	a.errorSource = "client_write"
	a.mu.Unlock()
	a.finish(nil, nil)
}
func (a *schedAttemptCapture) timeout(plan resilience.TimeoutPlan) {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.done {
		return
	}
	a.done = true
	a.errorSource = "gateway_deadline"
	noteOpenAIStickyAttemptOutcome(a, false)
	switch {
	case a.opaqueSettled:
	case a.state.ClientCanceled():
		finishOpaqueSchedDispatch(a.opaque, a.terminalEvent, false, true, opaquestate.DispatchOutcome{})
	case a.first:
		finishOpaqueSchedDispatch(a.opaque, a.terminalEvent, false, false, opaquestate.OutcomeStallTimeout)
	case !plan.Applied():
		finishOpaqueSchedDispatch(a.opaque, a.terminalEvent, false, false, opaquestate.OutcomeFirstOutputTimeout)
	}
	if a.state.ClientCanceled() {
		a.finishRecord(SchedAttemptFinish{Outcome: schedquality.Outcome(5), Class: schedquality.ClassClientCancel, Detail: string(resilience.CategoryClientCancel), Usage: a.usage})
	} else if plan.Applied() || a.first {
		detail := string(classifyUpstreamOutcome(resilience.Outcome{Source: resilience.SourceNetwork, Err: context.DeadlineExceeded}).Category)
		if a.first {
			detail = string(resilience.CategoryStall)
		}
		class := schedquality.ClassGateway
		if a.first && !plan.Applied() {
			class = schedquality.ClassInterrupted
		}
		a.finishRecord(SchedAttemptFinish{Outcome: schedquality.OutcomeAccountFault, Class: class, HTTPStatus: http.StatusGatewayTimeout, StatusOrigin: schedquality.OriginGateway, Detail: detail, Usage: a.usage})
	} else {
		// Only the wait up to the guard firing is evidence about upstream output.
		// Completing avoidance or closing the body can delay finalization.
		end := time.Now()
		if a.fullTierFirstOutputTimeout {
			end = a.dispatch.FiredAt
		}
		a.finishRecord(SchedAttemptFinish{Outcome: schedquality.OutcomeTimeout, Class: schedquality.ClassFirstOutputTimeout, HTTPStatus: http.StatusGatewayTimeout, StatusOrigin: schedquality.OriginGateway, Detail: string(resilience.CategoryFirstOutputTimeout), Waited: end.Sub(a.started), Usage: a.usage})
	}
	a.state.ClearCurrentAttemptIf(a)
}
func (a *schedAttemptCapture) finish(result *OpenAIForwardResult, err error) {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	var preempt *CollabLosslessPreempt
	if errors.As(err, &preempt) {
		a.done = true
		a.state.ClearCurrentAttemptIf(a)
		return
	}
	if a.factsOnly {
		a.done = true
		a.state.ClearCurrentAttemptIf(a)
		return
	}
	if result != nil {
		result.BenignIncomplete = result.BenignIncomplete || a.benignIncomplete
		if result.UpstreamTerminalEvent == "" {
			result.UpstreamTerminalEvent = a.terminalEvent
		}
	}
	if a.done {
		return
	}
	if err == nil {
		err = a.sendErr
	}
	var repairSignal *openAIRequestRepairSignal
	var searchSignal *openAIWebSearchReplaySignal
	if !a.repairStep && (errors.As(err, &repairSignal) && repairSignal != nil && len(repairSignal.next) > 0 || errors.As(err, &searchSignal) && searchSignal != nil) {
		// A prepared replay is not yet a resend. Keep this refusal pending
		// through the forwarding defers until transport starts the next send.
		return
	}
	if result != nil {
		if u := schedUsage(&result.Usage); u != nil {
			a.usage = u
		}
		a.client = a.client || result.ClientDisconnect
	}
	a.done = true
	defer a.state.ClearCurrentAttemptIf(a)
	var httpErr *UpstreamFailoverError
	if errors.As(err, &httpErr) && httpErr.StatusCode >= 400 {
		a.projectedStatus = httpErr.StatusCode
	}
	canceled := a.client || a.state.ClientCanceled()
	// The reader can prove a complete JSON document despite an SSE header.
	// Such responses do not require an SSE terminal (status may be omitted).
	jsonComplete := result != nil && result.ResponseFactsKnown && result.ResponseBodyKind == "json"
	success := !a.repairStep && !canceled && a.ctx.Err() == nil && err == nil && a.failure == nil &&
		(!a.expectTerminal || a.terminal || jsonComplete) &&
		(result == nil || result.CompletedForDelivery())
	if !a.opaqueSettled {
		finishOpaqueSchedDispatch(a.opaque, a.terminalEvent, success, canceled, opaquestate.DispatchOutcome{})
	}

	noteOpenAIStickyAttemptOutcome(a, success)
	// Client cancellation is an explicit delivery fact, never a generic deadline.
	if canceled {
		a.finishRecord(SchedAttemptFinish{Outcome: schedquality.Outcome(5), Class: schedquality.ClassClientCancel, Detail: string(resilience.CategoryClientCancel), Usage: a.usage})
		return
	}
	if httpErr != nil && httpErr.Reason == OpenAIConversionIdentityReason {
		a.finishRecord(SchedAttemptFinish{Outcome: schedquality.OutcomeAccountFault, Class: schedquality.ClassUnknown,
			HTTPStatus: a.httpStatus, StatusOrigin: schedquality.OriginUpstream, Detail: string(OpenAIConversionIdentityReason), Usage: a.usage})
		return
	}
	if httpErr != nil {
		if httpErr.BudgetCutPlan != nil || httpErr.PreDispatchSelectionInvalidated {
			a.finishRecord(SchedAttemptFinish{Outcome: schedquality.OutcomeAccountFault, Class: schedquality.ClassGateway, HTTPStatus: httpErr.StatusCode, StatusOrigin: schedquality.OriginGateway, Detail: string(resilience.CategoryTransient), Usage: a.usage})
			return
		}
	}
	failure := a.failure
	if a.networkErr == nil && a.httpStatus == 0 && !schedLocalReadLimit(a.sendErr) {
		a.networkErr = a.sendErr
	}
	if failure == nil && a.networkErr != nil {
		failure = &resilience.Outcome{Source: resilience.SourceNetwork, Err: a.networkErr}
	}
	if failure == nil && err != nil && httpErr != nil {
		// A projected status is not an upstream response head. Preserve any
		// structured refusal while keeping that projection out of attribution.
		failure = &resilience.Outcome{Source: resilience.SourceHTTP, StatusCode: a.httpStatus, Body: httpErr.ResponseBody, Headers: httpErr.ResponseHeaders}
		if a.httpStatus > 0 && a.httpStatus < 400 {
			failure.Source = resilience.SourceStreamEvent
		}
	}
	a.failure = failure
	if !success && a.errorSource == "" {
		a.errorSource = "forward_return"
	}
	if !success {
		detail := string(classifyUpstreamOutcome(resilience.Outcome{Source: resilience.SourceStreamEvent}).Category)
		if failure != nil {
			detail = string(classifyUpstreamOutcome(*failure).Category)
			if httpErr != nil && a.httpStatus == 0 && a.networkErr == nil {
				// Detail is the existing resilience diagnostic, independent of
				// quality attribution and the provenance of the projected status.
				detail = string(classifyUpstreamOutcome(resilience.Outcome{Source: resilience.SourceHTTP, StatusCode: httpErr.StatusCode, Body: httpErr.ResponseBody, Headers: httpErr.ResponseHeaders}).Category)
			}
			terminal := classifySchedTerminal(failure.Body)
			if failure.Source == resilience.SourceStreamEvent && terminal.Valid && terminal.Status == "incomplete" && !terminal.BenignIncomplete() {
				detail = SchedAttemptDetailOutputIncomplete
			}
		}
		a.finishRecord(SchedAttemptFinish{Outcome: schedquality.OutcomeAccountFault, Detail: detail, Usage: a.usage})
		return
	}
	a.finishRecord(SchedAttemptFinish{Outcome: schedquality.OutcomeOK, Usage: a.usage})
}

// bindOpaque attaches this send's opaque-state dispatch (observation only)
// and registers its settlement: if the capture is still open when the
// turn's row owner exports the record (it would otherwise be finished by a
// handler-exit callback, after the export), what it knows then is recorded
// before the export, and its later finish records nothing.
func (a *schedAttemptCapture) bindOpaque(d opaqueDispatchResult) {
	if a == nil || d == nil {
		return
	}
	a.mu.Lock()
	a.opaque = d
	a.mu.Unlock()
	d.OnSettle(a.settleOpaque)
}

// settleOpaque records what an open capture knows at the turn's settlement:
// a client that left, and the stream terminal it read; nothing once the
// capture finished (its finish recorded the dispatch).
func (a *schedAttemptCapture) settleOpaque() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.done || a.opaqueSettled {
		return
	}
	a.opaqueSettled = true
	canceled := a.client || a.state.ClientCanceled()
	finishOpaqueSchedDispatch(a.opaque, a.terminalEvent, false, canceled, opaquestate.DispatchOutcome{})
}

// FinishSchedAttemptAtHandlerExit only repairs outcomes invisible to the service.
func FinishSchedAttemptAtHandlerExit(ctx context.Context) {
	a := currentSchedAttempt(ctx)
	if a == nil {
		return
	}
	if a.factsOnly {
		a.finish(nil, nil)
		return
	}
	if resilience.StateFrom(ctx).ClientCanceled() {
		a.cancel()
		CompleteOpenAIStickyChange(ctx, a.accountID, false, true)
		return
	}
	a.finishUnfinished()
	CompleteOpenAIStickyChange(ctx, a.accountID, false, false)
}
func (a *schedAttemptCapture) finishUnfinished() {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.done {
		a.done = true
		if a.networkErr == nil && a.httpStatus == 0 && !schedLocalReadLimit(a.sendErr) {
			a.networkErr = a.sendErr
		}
		if a.failure == nil && a.networkErr != nil {
			a.failure = &resilience.Outcome{Source: resilience.SourceNetwork, Err: a.networkErr}
		}
		noteOpenAIStickyAttemptOutcome(a, false)
		a.finishRecord(SchedAttemptFinish{Outcome: schedquality.OutcomeAccountFault, Detail: string(resilience.CategoryTransient), Usage: a.usage})
		a.state.ClearCurrentAttemptIf(a)
	}
}
func observeSchedPayload(c *gin.Context, data []byte, eventType ...string) {
	observeOpenAIFCOCompletion(c, data, eventType...)
	if c == nil || c.Request == nil {
		return
	}
	a := currentSchedAttempt(c.Request.Context())
	if a == nil {
		return
	}
	a.observe(data, eventType...)
}
func markSchedWSOutput(a *schedAttemptCapture, payload []byte) {
	if a == nil {
		return
	}
	a.observeOutput(payload, time.Now())
}

// sendSchedHTTP is used only by the enumerated text forwarding paths.
func (s *OpenAIGatewayService) sendSchedHTTP(ctx context.Context, account *Account, req *http.Request, proxyURL string, body []byte, stream bool, owner **schedAttemptCapture) (*http.Response, error) {
	opaque := resilience.DispatchPlanFrom(req.Context())
	if s.collabDuplicateSend(ctx, account, body) {
		opaque.NotSent()
		return nil, &CollabDuplicateSendError{}
	}
	st := resilience.StateFrom(ctx)
	*owner = nil
	if st != nil {
		// Legacy service calls may carry state only for stream accounting and
		// deliberately detach their first send. Revalidate admitted requests
		// and handler retries without changing that existing behavior.
		if err := ctx.Err(); err != nil && (st.Budget() != nil || st.LastUpstreamFailure() != nil) {
			opaque.NotSent()
			if !errors.Is(err, context.Canceled) {
				return nil, schedHTTPPreDispatchFailure(ctx)
			}
			return nil, err
		}
		now := time.Now()
		if hint, ok := st.AccountRetryNotBefore(account.ID); ok && now.Before(hint.NotBefore) {
			opaque.NotSent()
			return nil, schedHTTPPreDispatchFailure(ctx)
		}
		// Handler retries are admitted after their wait. In-service repairs
		// have a separate grant, including encrypted repair on the last attempt;
		// do not revoke that grant by checking the handler attempt count again.
	}
	st.SetUpstreamRecoveryHint(nil)
	st.SetUpstreamAttemptTarget(nil)
	if target := schedHTTPAttemptTarget(account, req); target != nil {
		st.SetUpstreamAttemptTarget(target)
	}
	// A same-account 400 followed by a changed body is an actual repair
	// resend. Freeze its refusal before the next attempt replaces the handle.
	if previous := currentSchedAttempt(ctx); previous != nil {
		previous.mu.Lock()
		previous.repairStep = !previous.factsOnly && previous.accountID == account.ID && !previous.first && (previous.repairPrepared || previous.failure != nil && previous.failure.StatusCode == http.StatusBadRequest && previous.bodyHash != sha256.Sum256(body))
		previous.mu.Unlock()
		previous.finish(nil, nil)
	}
	guard, _ := req.Context().Value(openAIHeaderGuardKey{}).(*openAIFirstOutputHeaderGuard)
	*owner = s.beginSchedAttempt(ctx, account, body, len(body), stream, guard)
	(*owner).bindOpaque(opaque)
	if *owner != nil && !(*owner).factsOnly {
		if target := schedHTTPAttemptTarget(account, req); target != nil && !strings.HasSuffix(strings.TrimRight(req.URL.Path, "/"), "/responses/compact") {
			(*owner).learnCapability = s.capabilityFailureLearner(ctx, account, body, target.Protocol)
		}
	}
	if a := *owner; a != nil && a.httpSelection.HTTPStreamText {
		if model := gjson.GetBytes(body, "model").String(); model != "" {
			a.dispatch.Model = model
		}
		req = req.WithContext(a.withHTTPDispatchTrace(req.Context()))
	} else if a != nil {
		req = req.WithContext(context.WithValue(req.Context(), schedHTTPAttemptKey{}, a))
	}
	if guard != nil && *owner != nil {
		guard.capture.Store(*owner)
	}
	st.NoteUpstreamHTTPStatus(account.ID, 0)
	beginCollabObservedSend(ctx)
	beginCollabWiredSend(ctx, body)
	resp, err := s.doOpenAIUpstream(req, proxyURL, account)
	receiveCollabWiredResponse(ctx, resp, err)
	s.observeCollabHTTP(ctx, account, body, stream, resp)
	if resp != nil {
		st.NoteUpstreamHTTPStatus(account.ID, resp.StatusCode)
		if *owner != nil {
			(*owner).mu.Lock()
			(*owner).httpStatus = resp.StatusCode
			(*owner).expectTerminal = isEventStreamResponse(resp.Header)
			(*owner).mu.Unlock()
		}
	}
	if resp != nil && (resp.StatusCode == http.StatusBadRequest || resp.StatusCode == http.StatusUnprocessableEntity) && account.IsOpenAI() {
		tier := normalizedOpenAIServiceTierValue(gjson.GetBytes(body, "service_tier").String())
		if tier == OpenAIFastTierPriority || tier == OpenAIFastTierUltrafast || tier == "default" {
			model := gjson.GetBytes(body, "model").String()
			protocol := openAITierHTTPProtocol(req.URL.Path)
			if protocol == "" {
				return resp, err
			}
			refusal := s.readUpstreamErrorBody(resp)
			if resp.Body != nil {
				_ = resp.Body.Close()
			}
			resp.Body = io.NopCloser(bytes.NewReader(refusal))
			if s.learnOpenAITierRefusal(ctx, account, model, tier, protocol, resp.StatusCode, refusal) {
				(*owner).finishHTTP(resp, refusal)
				_ = resp.Body.Close()
				return nil, &UpstreamFailoverError{StatusCode: resp.StatusCode, Reason: openAITierUnavailable, ClientStatusCode: http.StatusServiceUnavailable, ClientMessage: openAITierUnavailable, NextAccountAction: NextAccountRetry, ResponseBody: refusal}
			}
		}
	}
	if err != nil {
		(*owner).noteNetworkError(err)
	}
	return resp, err
}

func schedHTTPPreDispatchFailure(ctx context.Context) *UpstreamFailoverError {
	previous := resilience.StateFrom(ctx).LastUpstreamFailure()
	var failure *UpstreamFailoverError
	if errors.As(previous, &failure) && failure != nil {
		copy := *failure
		copy.PreDispatchSelectionInvalidated = true
		copy.NextAccountAction = NextAccountStop
		copy.cause = previous
		return &copy
	}
	return &UpstreamFailoverError{
		StatusCode: http.StatusServiceUnavailable, ClientStatusCode: http.StatusServiceUnavailable,
		ClientMessage: "Service temporarily unavailable", NextAccountAction: NextAccountStop,
		PreDispatchSelectionInvalidated: true, cause: previous,
	}
}

// schedHTTPAttemptTarget describes the actual built endpoint, without request
// credentials or path/query data. Unknown endpoint shapes keep protocol unknown.
func schedHTTPAttemptTarget(account *Account, req *http.Request) *resilience.UpstreamAttemptTarget {
	if account == nil || account.ID <= 0 || req == nil || req.URL == nil {
		return nil
	}
	u := req.URL
	scheme, host := strings.ToLower(u.Scheme), strings.ToLower(u.Hostname())
	if (scheme != "http" && scheme != "https") || host == "" {
		return nil
	}
	port := u.Port()
	if port != "" {
		n, err := strconv.Atoi(port)
		if err != nil || n <= 0 || n > 65535 {
			return nil
		}
		port = strconv.Itoa(n)
	}
	if scheme == "http" && port == "80" || scheme == "https" && port == "443" {
		port = ""
	}
	if port != "" {
		host = net.JoinHostPort(host, port)
	} else if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	protocol := ""
	path := strings.TrimRight(u.Path, "/")
	switch {
	case strings.HasSuffix(path, "/responses"), strings.HasSuffix(path, "/responses/compact"):
		protocol = PreOutputProtocolResponses
	case strings.HasSuffix(path, "/chat/completions"):
		protocol = PreOutputProtocolChat
	case strings.HasSuffix(path, "/messages"):
		protocol = PreOutputProtocolAnthropic
	}
	return &resilience.UpstreamAttemptTarget{AccountID: account.ID, Protocol: protocol, Origin: scheme + "://" + host}
}

func (a *schedAttemptCapture) noteError(err error) {
	if a == nil || err == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.done {
		a.sendErr = err
		var networkError net.Error
		if a.networkErr == nil && (errors.As(err, &networkError) || errors.Is(err, io.ErrUnexpectedEOF)) {
			a.networkErr = err
		}
		if a.errorSource == "" {
			a.errorSource = "upstream_read_or_send"
		}
	}
}
func noteSchedError(c *gin.Context, err error) {
	if c != nil && c.Request != nil {
		currentSchedAttempt(c.Request.Context()).noteNetworkError(err)
	}
}
func noteSchedStall(c *gin.Context) {
	if c == nil || c.Request == nil {
		return
	}
	a := currentSchedAttempt(c.Request.Context())
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.done && a.failure == nil {
		a.failure = &resilience.Outcome{Source: resilience.SourceStall}
	}
}
func cancelSchedClient(c *gin.Context) {
	if c != nil && c.Request != nil {
		currentSchedAttempt(c.Request.Context()).cancel()
	}
}

// One holder per passthrough connection; an idle connection owns no attempt.
type schedWSTurnCapture struct {
	mu     sync.Mutex
	active *schedAttemptCapture
}

func (t *schedWSTurnCapture) begin(s *OpenAIGatewayService, ctx context.Context, account *Account, payload []byte, dial ...*schedWSDialObservation) *schedAttemptCapture {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.active.finishUnfinished()
	resilience.StateFrom(ctx).NoteGatewaySend(account.ID)
	if len(dial) > 0 && dial[0] != nil {
		t.active = dial[0].beginSend(payload, true)
	} else {
		t.active = s.beginSchedAttemptAt(ctx, account, payload, len(payload), true, time.Time{})
	}
	if t.active != nil {
		t.active.learnCapability = s.capabilityWSFailureLearner(ctx, account, payload)
	}
	return t.active
}

// The writer keeps the handle for this frame even if the relay changes turns.
func (a *schedAttemptCapture) confirmNativeWSWrite(ctx context.Context) {
	seq := resilience.StateFrom(ctx).ConfirmNativeWSSend()
	if a != nil {
		a.sendSeq.Store(seq)
	}
}

func (t *schedWSTurnCapture) observe(payload []byte) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.active != nil {
		typ := strings.TrimSpace(gjson.GetBytes(payload, "type").String())
		if openaiwsv2.IsTokenEvent(typ) {
			ms := int(time.Since(t.active.started).Milliseconds())
			markSchedFirstEvent(t.active, t.active.started, &ms)
		}
	}
	t.active.observe(payload)
	markSchedWSOutput(t.active, payload)
}
func (t *schedWSTurnCapture) finish(result *OpenAIForwardResult, err error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if result == nil && err == nil {
		err = errors.New("missing terminal event")
	}
	t.active.finish(result, err)
	if t.active != nil {
		FinishOpenAIStickyForward(t.active.ctx, t.active.accountID, result, err)
	}
	t.active = nil
}
func (t *schedWSTurnCapture) cancel() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.active.cancel()
	if t.active != nil {
		CompleteOpenAIStickyChange(t.active.ctx, t.active.accountID, false, true)
	}
}

func (a *schedAttemptCapture) markTerminal() {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	a.terminal = true
	if a.terminalAt.IsZero() {
		a.terminalAt = time.Now()
	}
}

// noteGatewayWSOutput runs after a successful client write, unlike the attempt
// clock which measures receipt from upstream.
func noteGatewayWSOutput(ctx context.Context, payload []byte) {
	resilience.StateFrom(ctx).NoteClientOutputBytes(len(payload))
	if resilience.ClassifyOutput("responses", "", payload).Valid {
		resilience.StateFrom(ctx).NoteSemanticOutput(time.Now())
	}
}

func schedRelativeMillis(start, at time.Time) *int64 {
	if at.IsZero() {
		return nil
	}
	ms := at.Sub(start).Milliseconds()
	return &ms
}

// Called at transport/consumer read boundaries, before a retry error replaces
// the original cause. Later wrapping and cleanup cannot erase this evidence.
func (a *schedAttemptCapture) noteNetworkError(err error) {
	if a == nil || err == nil {
		return
	}
	a.noteError(err)
	if schedLocalReadLimit(err) {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if !a.done && a.networkErr == nil {
		a.networkErr = err
	}
}

// WS consumers call this before wrapping transport failures. Read/write budget
// deadlines and the normal close after a terminal are not upstream evidence.
func (a *schedAttemptCapture) noteWSNetworkError(err error) {
	if a == nil || err == nil || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) ||
		errors.Is(err, errOpenAIWSPassthroughFirstOutputTimeout) || errors.Is(err, errOpenAIWSPassthroughActiveTurnTimeout) {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.done || a.terminal || a.client || a.ctx.Err() != nil || a.state.ClientCanceled() {
		return
	}
	a.sendErr = err
	if schedLocalReadLimit(err) {
		return
	}
	if a.networkErr == nil {
		a.networkErr = err
	}
	a.errorSource = "upstream_ws_read_or_write"
}

func (t *schedWSTurnCapture) noteNetworkError(err error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.active.noteWSNetworkError(err)
}

// A remote close with status 1009 is not this local reader-limit sentinel.
func schedLocalReadLimit(err error) bool {
	return errors.Is(err, bufio.ErrTooLong) || errors.Is(err, coderws.ErrMessageTooBig)
}

// recover must be called directly by the owning defer. Never swallow or replace
// the panic value: the handler retains its existing recovery and response policy.
func rethrowSchedAttemptPanic(owner interface{ finishPanic() }, recovered any) {
	if recovered != nil {
		owner.finishPanic()
		panic(recovered)
	}
}

func (a *schedAttemptCapture) finishPanic() {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.done {
		return
	}
	a.done = true
	a.errorSource = "gateway_panic"
	noteOpenAIStickyAttemptOutcome(a, false)
	a.finishRecord(SchedAttemptFinish{Outcome: schedquality.OutcomeAccountFault, Class: schedquality.ClassGateway, Detail: "GATEWAY_PANIC", Usage: a.usage})
	a.state.ClearCurrentAttemptIf(a)
}

func (t *schedWSTurnCapture) finishPanic() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.active.finishPanic()
}

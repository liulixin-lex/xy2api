package service

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
)

const claudeLateSignatureMinWindow = 2 * time.Second

// The existing rectifier also matches compatibility errors and account
// keywords. A late resend requires a structured rejection of a thinking
// signature, after the caller has applied the existing authentication filter.
func isClaudeLateSignatureRejection(body []byte) bool {
	if !gjson.ValidBytes(body) {
		return false
	}
	upstreamErr := gjson.GetBytes(body, "error")
	if !upstreamErr.IsObject() {
		return false
	}
	if kind := upstreamErr.Get("type").String(); kind != "" && kind != "invalid_request_error" {
		return false
	}
	msg := strings.ToLower(upstreamErr.Get("message").String())
	return strings.Contains(msg, "signature") && containsAny(msg, "thinking", "thought_signature") &&
		containsAny(msg, "invalid", "mismatch", "does not match", "field required", "missing", "different conversation")
}

// Several error policies can turn even a 400 into a successful account
// switch. Reserve their entire continuation by leaving those cases to the
// original error path immediately.
func (s *GatewayService) claudeSignature400MayFailover(account *Account, headers http.Header, body []byte) bool {
	if s.shouldRetryUpstreamError(account, http.StatusBadRequest) ||
		s.upstreamHTTPFailoverRoute(http.StatusBadRequest, headers, body) != upstreamHTTPNoFailover {
		return true
	}
	return s.rateLimitService != nil && (len(matchTempUnschedulableRules(account, http.StatusBadRequest, body)) != 0 ||
		isUpstreamModelNotFoundError(http.StatusBadRequest, body) ||
		accountBadRequestDisablePrefix(account, extractUpstreamErrorMessage(body)) != "")
}

type claudeLateSignatureRetry struct {
	response        *http.Response
	original        *http.Response
	wireBody        []byte
	buffered        *anthropicNonStreamingResponse
	rejection       []byte
	guard           *firstEventGuard
	wall            *firstEventGuard
	canceledPrelude []string // non-nil when the client left during the staged opening
}

func (s *GatewayService) tryClaudeLateSignature(
	ctx context.Context, c *gin.Context, account *Account, model string, stream bool, attempt int,
	original *http.Response, rejection, body, sentBody []byte, observation *claudeLateSignatureObservation,
	build func(context.Context, []byte) (*http.Request, []byte, error),
	send func(*http.Request) (*http.Response, error),
) (retry claudeLateSignatureRetry) {
	if !isClaudeLateSignatureRejection(rejection) {
		observation.skip(opaquestate.LateSkipNotReplayable)
		return
	}

	st := resilience.StateFrom(ctx)
	budget := st.Budget()
	switch {
	case ctx.Err() != nil:
		observation.skip(opaquestate.LateSkipCanceled)
		return
	case openAIStreamClientOutputStarted(c, false) || IsResponseCommitted(c) || ProtocolTerminalClaimed(c):
		observation.skip(opaquestate.LateSkipOutputDelivered)
		return
	case budget == nil || budget.Kind() != resilience.KindText:
		observation.skip(opaquestate.LateSkipNoBudget)
		return
	case attempt >= maxRetryAttempts || budget.Attempts()+1 >= budget.MaxAttempts() || !st.LocalDispatchBudgetAvailable():
		observation.skip(opaquestate.LateSkipNoBudget)
		return
	case s.claudeSignature400MayFailover(account, original.Header, rejection):
		observation.skip(opaquestate.LateSkipNotReplayable)
		return
	}

	start := time.Now()
	tier := time.Duration(st.CollabSettingsSnapshot().Budget.AnthropicFirstEventTimeoutSeconds) * time.Second
	remaining := budget.AdmissionRemaining(start, stream && tier > 0)
	if tier <= 0 {
		remaining = min(remaining, budget.Started().Add(240*time.Second).Sub(start))
		tier = remaining
	}
	if deadline, ok := ctx.Deadline(); ok {
		remaining = min(remaining, deadline.Sub(start))
	}
	if remaining < claudeLateSignatureMinWindow {
		observation.skip(opaquestate.LateSkipInsufficientTime)
		return
	}

	filtered := FilterThinkingBlocksForRetry(body, model)
	if bytes.Equal(body, filtered) {
		observation.skip(opaquestate.LateSkipBodyUnchanged)
		return
	}
	observation.advance(opaquestate.LateEligible)

	// Reuse the normal attempt context. Streaming requests must keep reading
	// after a client disconnect so the shared response path can finish usage.
	retryCtx, releaseRetryUpstreamCtx := detachStreamUpstreamContext(ctx, stream)
	defer releaseRetryUpstreamCtx()
	retryCtx = WithHTTPUpstreamSingleAttempt(WithHTTPUpstreamRedirectsDisabled(retryCtx))
	retryCtx, wall := newFirstEventGuard(retryCtx, timeoutUntilPlanDeadline(remaining, start, time.Now()))
	var guard *firstEventGuard
	if stream {
		retryCtx, guard = newFirstEventGuard(retryCtx, timeoutUntilPlanDeadline(min(tier, remaining), start, time.Now()))
	}
	defer func() {
		if retry.response == nil {
			guard.Release()
			wall.Release()
		}
	}()

	req, wire, err := build(retryCtx, filtered)
	switch {
	case ctx.Err() != nil || retryCtx.Err() != nil:
		observation.cancel()
		return
	case err != nil:
		observation.skip(opaquestate.LateSkipNotReplayable)
		return
	case bytes.Equal(wire, sentBody):
		observation.skip(opaquestate.LateSkipBodyUnchanged)
		return
	}
	observation.advance(opaquestate.LatePrepared)
	switch {
	case remaining-time.Since(start) < claudeLateSignatureMinWindow:
		observation.skip(opaquestate.LateSkipInsufficientTime)
		return
	case openAIStreamClientOutputStarted(c, false) || IsResponseCommitted(c) || ProtocolTerminalClaimed(c):
		observation.skip(opaquestate.LateSkipOutputDelivered)
		return
	case !st.LocalDispatchBudgetAvailable() || !budget.ClaimClaudeLateSignature():
		observation.skip(opaquestate.LateSkipNoBudget)
		return
	}

	// The late exception authorizes a single upload. Disable automatic
	// rewinding and redirects while keeping the original builder's wire body.
	req.GetBody = nil
	observation.advance(opaquestate.LateSent)
	observation.recordAction()
	resp, err := send(req)
	if resp != nil && resp.Body != nil {
		defer func() {
			if retry.response == nil {
				_ = resp.Body.Close()
			}
		}()
	}
	var buffered *anthropicNonStreamingResponse
	var canceledPrelude []string
	if err == nil && resp != nil && resp.Body != nil && resp.StatusCode >= 200 && resp.StatusCode < 300 {
		if stream {
			resilience.StateFrom(ctx).SetStage(resilience.StagePreOutput)
			canceledPrelude, err = s.prepareClaudeLateSignatureStream(ctx, resp, guard)
		} else {
			buffered, err = s.readClaudeLateSignatureResponse(resp)
		}
	}
	if guard.Fired() || wall.Fired() || (canceledPrelude == nil && (ctx.Err() != nil || retryCtx.Err() != nil)) {
		observation.cancel()
		return
	}
	if canceledPrelude != nil {
		observation.cancel()
	} else if err != nil || resp == nil || resp.Body == nil || resp.StatusCode < 200 || resp.StatusCode >= 300 {
		observation.advance(opaquestate.LateFailed)
		return
	}
	guard.Disarm()
	wall.Disarm()
	if resp.Request == nil || (guard != nil && firstEventGuardFrom(resp.Request.Context()) != guard) {
		resp.Request = req
	}
	return claudeLateSignatureRetry{
		response: resp, original: original, wireBody: wire, buffered: buffered,
		rejection: rejection, guard: guard, wall: wall, canceledPrelude: canceledPrelude,
	}
}

type anthropicNonStreamingResponse struct {
	body  []byte
	Usage ClaudeUsage `json:"usage"`
}

func (s *GatewayService) readClaudeLateSignatureResponse(resp *http.Response) (*anthropicNonStreamingResponse, error) {
	body, err := readUpstreamResponseBodyLimited(resp.Body, resolveUpstreamResponseReadLimit(s.cfg))
	if err != nil {
		return nil, err
	}
	var response anthropicNonStreamingResponse
	if err := json.Unmarshal(body, &response); err != nil {
		return nil, err
	}
	if gjson.GetBytes(body, "type").String() == "error" || gjson.GetBytes(body, "error").IsObject() || !gjson.ParseBytes(body).IsObject() {
		return nil, errClaudeLateSignatureOpening
	}
	response.body = body
	return &response, nil
}

// Buffer the response opening until it is safe to discard the original 400.
// Pass through the exact prefix, including scanner read-ahead, on success.
func (s *GatewayService) prepareClaudeLateSignatureStream(ctx context.Context, resp *http.Response, guard *firstEventGuard) (canceledPrelude []string, err error) {
	_, clientDone := anthropicPreludeStaging(ctx)
	prelude := []string{}
	if clientDone != nil {
		// Cancel the scan even when the delivery policy keeps the detached
		// request context alive. The stream handler owns the body close.
		stop := context.AfterFunc(ctx, func() {
			defer resilience.RecoverCollabWorker()
			guard.Release()
		})
		defer func() {
			stop()
			select {
			case <-clientDone:
				canceledPrelude, err = prelude, ctx.Err()
			default:
			}
		}()
	}
	var prefix bytes.Buffer
	scanner := bufio.NewScanner(io.TeeReader(io.LimitReader(resp.Body, openAIFirstOutputStageMaxBytes), &prefix))
	maxLine := defaultMaxLineSize
	if s.cfg != nil && s.cfg.Gateway.MaxLineSize > 0 {
		maxLine = s.cfg.Gateway.MaxLineSize
	}
	maxLine = min(maxLine, openAIFirstOutputStageMaxBytes)
	scanner.Buffer(make([]byte, min(4096, maxLine)), maxLine)
	var frame strings.Builder
	for scanner.Scan() {
		select {
		case <-clientDone:
			return prelude, ctx.Err()
		default:
		}
		line := scanner.Text()
		if strings.TrimSpace(line) != "" {
			_, _ = frame.WriteString(line)
			_ = frame.WriteByte('\n')
			continue
		}
		block := frame.String()
		event, data := anthropicSSEEvent(block)
		frame.Reset()
		if event == "" && data == "" {
			continue
		}
		guard.Disarm()
		switch anthropicEventClass(event, data).Kind {
		case resilience.Prelude:
			if clientDone != nil {
				prelude = append(prelude, block)
			}
		case resilience.Content, resilience.TerminalSuccess, resilience.Unknown:
			resp.Body = prefixedClaudeRetryBody{io.MultiReader(&prefix, resp.Body), resp.Body}
			return nil, nil
		default:
			return nil, errClaudeLateSignatureOpening
		}
	}
	return nil, errClaudeLateSignatureOpening
}

var errClaudeLateSignatureOpening = errors.New("late signature resend did not produce an accepted response opening")

type prefixedClaudeRetryBody struct {
	io.Reader
	io.Closer
}

type claudeLateSignatureObservation struct {
	rec   *opaquestate.Recorder
	entry opaquestate.LateSignature
}

func (o *claudeLateSignatureObservation) recordAction() {
	defer func() { _ = recover() }()
	o.rec.RecordAction(opaquestate.Action{
		Code: opaquestate.ActionClaudeLateRetryText, Scope: opaquestate.ScopeRequest, Count: 1, Late: true,
	})
}

func (o *claudeLateSignatureObservation) finish() {
	defer func() { _ = recover() }()
	if !o.entry.Stage.IsZero() {
		// The common send boundary owns dispatch numbers and action linkage.
		o.rec.MarkUnknown()
		o.rec.RecordLateSignature(o.entry)
	}
}

func (o *claudeLateSignatureObservation) skip(reason opaquestate.LateSkip) {
	o.entry.Skip = reason
	if o.entry.Stage.IsZero() {
		o.advance(opaquestate.LateIneligible)
	}
}

func (o *claudeLateSignatureObservation) cancel() {
	o.entry.Skip = opaquestate.LateSkipCanceled
	o.advance(opaquestate.LateCanceled)
}

func (o *claudeLateSignatureObservation) advance(stage opaquestate.LateStage) {
	o.entry.Stage = stage
}

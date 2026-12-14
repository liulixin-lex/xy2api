package handler

import (
	"context"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
)

type collabOriginalSelection struct {
	group          *int64
	session, model string
	capability     service.OpenAIEndpointCapability
	excluded       map[int64]struct{}
	allowed        bool
}

// The legacy path has finished with a saved error and no client output. All
// remaining headroom is the parent's. An unsuccessful attempt leaves the
// saved response in the writer and never re-enters the forwarding loop.
func (h *OpenAIGatewayHandler) rescueCollabOriginal(c *gin.Context, seam *collabSeam, saved *collabWithheld) {
	parent := c.Request
	st := resilience.StateFrom(parent.Context())
	budget := st.Budget()
	if st.RelayGroupBlock() != nil || !seam.originalSelection.allowed || saved == nil || saved.committed || budget == nil || seam.settle == nil || !seam.observer.Rescuable() ||
		st.ClientOutputBytes() > 0 || !st.LocalDispatchBudgetAvailable() ||
		budget.Attempts()+1 >= budget.MaxAttempts() {
		return
	}
	rejections := seam.observer.Rejections()
	// Incomplete send history cannot prove that the target is untried.
	timing := st.Timing()
	if len(rejections) == 0 || !timing.DispatchCountExact() || *timing.DispatchCount != int64(len(rejections)) ||
		uint64(len(rejections)) != seam.observer.SendCount() || len(rejections) >= budget.MaxAttempts() {
		return
	}
	subject, ok := middleware.GetAuthSubjectFromContext(c)
	if !ok {
		return
	}
	ctx, ok := service.BeginCollabSingleAttempt(parent.Context(), seam.body)
	if !ok {
		return
	}
	remaining := min(15*time.Second, time.Until(seam.idleDeadline), budget.Remaining(time.Now()))
	if deadline, ok := ctx.Deadline(); ok {
		remaining = min(remaining, time.Until(deadline))
	}
	if remaining < 2*time.Second {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, remaining)
	defer cancel()
	// Keep the user slot for this short attempt only if nobody is queued.
	users, err := h.concurrencyHelper.concurrencyService.GetUsersLoadBatch(ctx, []service.UserWithConcurrency{{ID: subject.UserID, MaxConcurrency: subject.Concurrency}})
	if err != nil || users[subject.UserID] != nil && users[subject.UserID].WaitingCount > 0 {
		return
	}
	excluded := make(map[int64]struct{}, len(rejections))
	for _, r := range rejections {
		excluded[r.AccountID] = struct{}{}
	}
	source := seam.originalSelection
	for id := range source.excluded {
		excluded[id] = struct{}{}
	}
	selection, _, err := h.gatewayService.SelectAccountWithSchedulerForCapability(service.WithOpenAISelectionNoWait(ctx), source.group, "", source.session, source.model, excluded,
		service.OpenAIUpstreamTransportHTTPSSE, source.capability, false, false, true, service.PlatformOpenAI)
	if err != nil || selection == nil {
		return
	}
	if selection.ReleaseFunc != nil {
		defer selection.ReleaseFunc()
	}
	a := selection.Account
	if a == nil || !a.IsOpenAIApiKey() || a.IsOpenAIPassthroughEnabled() {
		return
	}
	if _, tried := excluded[a.ID]; tried {
		return
	}
	ctx = service.ContextWithSelectionProfitGate(ctx, selection)
	loads, err := h.concurrencyHelper.concurrencyService.GetAccountsLoadBatchFresh(ctx, []service.AccountWithConcurrency{{ID: a.ID, MaxConcurrency: a.Concurrency}})
	load := loads[a.ID]
	if err != nil || load == nil || load.WaitingCount > 0 || a.Concurrency <= 0 {
		return
	}
	occupied := load.CurrentConcurrency
	held := h.gatewayService.CollabOriginalHoldsAccountSlot(selection)
	if held {
		occupied-- // The scheduler already holds this attempt's slot.
	}
	if occupied >= a.Concurrency {
		return
	}
	if !held {
		release, acquired, err := h.concurrencyHelper.TryAcquireAccountSlot(ctx, a.ID, a.Concurrency)
		if err != nil || !acquired {
			return
		}
		defer release()
	}
	account, veto, _ := h.gatewayService.SelectionAdmissionForResult(ctx, selection, false)
	if veto || account == nil || account.ID != a.ID || !account.IsOpenAIApiKey() ||
		account.IsOpenAIPassthroughEnabled() || ctx.Err() != nil {
		return
	}
	if !budget.AllowStateSwitch() {
		return
	}
	resilience.NoteOpaqueStateCounter(resilience.OpaqueCountCollabOriginalEntered)
	ctx = service.WithCollabAttemptIsolation(ctx)
	c.Request = parent.Clone(ctx)
	service.IsolateCollabAttempt(c)
	result, forwardErr := h.gatewayService.Forward(ctx, c, account, seam.body)
	if seam.writer.current() != collabSeamPassing {
		return
	}
	c.Request = parent.WithContext(resilience.WithCollabAttempt(parent.Context(), resilience.CollabAttempt{Optional: true, Delivered: true}))
	if forwardErr == nil && result != nil && result.CompletedForDelivery() {
		resilience.NoteOpaqueStateCounter(resilience.OpaqueCountCollabOriginalDelivered)
	}
	if persist := h.gatewayService.CommitCollabResponseIdentity(c, account, result, ""); persist != nil {
		defer persist()
	}
	seam.settle(account, result, forwardErr)
}

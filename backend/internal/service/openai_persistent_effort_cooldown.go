package service

import (
	"context"
	"log/slog"
	"sync/atomic"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

const (
	// persistentEffortMarkShape and persistentEffortMarkReason identify the
	// capability mark of an upstream that refused the Codex persistent level. The
	// mark speaks about that level only: every other request ignores it.
	persistentEffortMarkShape  = "effort:" + openai.ReasoningEffortPersistent
	persistentEffortMarkReason = "effort_unsupported"
	// persistentEffortCooldown is shorter than other marks last, because relays
	// were seen to take the level within hours of refusing it.
	persistentEffortCooldown = time.Hour
)

type openAIPersistentRequestKey struct{}

// openAIPersistentRequest marks a request at the persistent level that account
// selection may place freely.
type openAIPersistentRequest struct {
	// held marks a history that the session's account alone can read.
	held bool
	// standIn reports that the account in use was taken in place of one that
	// does not take the level.
	standIn atomic.Bool
}

// WithOpenAIPersistentEffortRequest has account selection avoid the upstreams
// that refused the persistent level lately. It leaves out requests that only
// one account can serve: a chain and state named by ID.
func WithOpenAIPersistentEffortRequest(ctx context.Context, body []byte) context.Context {
	if !sendsPersistentEffort(body) || openAIHTTPParentFromContext(ctx) != nil || openAINamesStoredState(body) {
		return ctx
	}
	held, _ := ctx.Value(openAISiteHeldStateKey{}).(bool)
	return context.WithValue(ctx, openAIPersistentRequestKey{}, &openAIPersistentRequest{held: held || openAINoStickyMigration(ctx)})
}

func openAIPersistentRequestFrom(ctx context.Context) *openAIPersistentRequest {
	request, _ := ctx.Value(openAIPersistentRequestKey{}).(*openAIPersistentRequest)
	return request
}

// openAILeftRefusingSite reports a request that is on its present account
// because another site does not take it: that site refused it just now, or the
// cooldown saved it the refusal. The account's own limits are then not the last
// word.
func openAILeftRefusingSite(ctx context.Context) bool {
	return pendingOpenAISiteRefusal(ctx) != nil || openAIPersistentStandIn(ctx)
}

func openAIPersistentStandIn(ctx context.Context) bool {
	request := openAIPersistentRequestFrom(ctx)
	return request != nil && request.standIn.Load()
}

// openAIStandInHoldsHistory reports a stand-in that may have issued the history
// of the request itself: a sub-agent that avoids its session's account works,
// and compacts, on another one.
func openAIStandInHoldsHistory(ctx context.Context, c *gin.Context) bool {
	state := resilience.StateFrom(ctx)
	owner := state.StickyOwner()
	return owner > 0 && state.Avoided(owner) && openAIRequestStaysWithSite(ctx, c)
}

type openAIPersistentSelectionKey struct{}

// openAIPersistentSelection lives for one selection. Checks of an account that
// is selected already, such as the one after a wait, do not see the cooldown:
// they would turn away a request that has nowhere else to go.
type openAIPersistentSelection struct {
	held   bool
	parent int64
	// skipped reports that the cooldown held an account back, skippedOwner that
	// this was the session's, lifted that the selection goes on without it.
	skipped, skippedOwner, lifted atomic.Bool
}

func (s *OpenAIGatewayService) withPersistentEffortCooldown(ctx context.Context, groupID *int64) (context.Context, *openAIPersistentSelection) {
	request := openAIPersistentRequestFrom(ctx)
	if request == nil || !resilience.Current().FailureOn() {
		return ctx, nil
	}
	selection := &openAIPersistentSelection{held: request.held}
	if request.held {
		selection.parent = s.resolveOpenAIGuardianParentAccountID(ctx, groupID)
	}
	return context.WithValue(ctx, openAIPersistentSelectionKey{}, selection), selection
}

func openAIPersistentSelectionFrom(ctx context.Context) *openAIPersistentSelection {
	selection, _ := ctx.Value(openAIPersistentSelectionKey{}).(*openAIPersistentSelection)
	return selection
}

// persistentEffortCooling reports an account to pass over because its upstream
// refused the persistent level within the cooldown. The account that issued the
// request's history stays eligible: another one would serve without it.
func persistentEffortCooling(ctx context.Context, account *Account, model string, now time.Time) bool {
	if ctx == nil || account == nil || account.Platform != PlatformOpenAI || account.routesByModel() {
		return false
	}
	selection := openAIPersistentSelectionFrom(ctx)
	if selection == nil || selection.lifted.Load() {
		return false
	}
	_, upstreamModel := resolveOpenAIForwardMappedModels(account, model, false)
	protocol := normalizeCapabilityProtocol(resolveUpstreamProtocol(account, APIProtocolResponses, upstreamModel, nil))
	mark := account.CapabilityMarked(upstreamModel, protocol, persistentEffortMarkShape, now)
	if mark == nil || mark.Reason != persistentEffortMarkReason {
		return false
	}
	owner := account.ID == resilience.StateFrom(ctx).StickyOwner()
	if selection.held && (owner || account.ID == selection.parent) {
		return false
	}
	selection.skipped.Store(true)
	if owner {
		selection.skippedOwner.Store(true)
		releasePersistentEffortOwner(ctx, account.ID)
	}
	return true
}

// lift ends the cooldown for a selection that found no account while it held
// some back: an upstream that refused the level a while ago beats none. An
// optional extra selection has no need of one.
func (selection *openAIPersistentSelection) lift(ctx context.Context, err error) bool {
	if selection == nil || !selection.skipped.Load() || !isNoAccountSelectionError(err) {
		return false
	}
	if openAIOptionalSelection(ctx) {
		return false
	}
	return selection.lifted.CompareAndSwap(false, true)
}

// openAIOptionalSelection reports a selection for an extra attempt beside the
// request's own.
func openAIOptionalSelection(ctx context.Context) bool {
	_, optional := ctx.Value(collabSelectionKey{}).(int64)
	return optional
}

// releasePersistentEffortOwner lets the session follow a request that its
// account is not asked to serve. Otherwise every turn would look for an account
// anew and miss the prompt cache.
func releasePersistentEffortOwner(ctx context.Context, accountID int64) {
	change := pendingOpenAIStickyChange(ctx)
	if change == nil || openAISubAgentSharesSession(ctx, change.session) {
		return
	}
	change.mu.Lock()
	if accountID == change.expected.AccountID && !change.ownerReleased {
		change.ownerReleased, change.ownerCooling = true, true
	}
	change.mu.Unlock()
}

// openAISubAgentSharesSession reports a sub-agent whose session may be its
// parent's, so it does not decide where the session goes.
func openAISubAgentSharesSession(ctx context.Context, session string) bool {
	if !openAIRejectionScope(ctx).preserveBinding {
		return false
	}
	own := openAICollabBindingFrom(ctx)
	return own == nil || own.session != session
}

// persistentEffortKeepsOwner reports a session that stays bound although the
// cooldown turned its account away, for a sub-agent. The account may have been
// turned away by a recheck that takes it for gone.
func persistentEffortKeepsOwner(ctx context.Context, session string) bool {
	selection := openAIPersistentSelectionFrom(ctx)
	return selection != nil && selection.skippedOwner.Load() && openAISubAgentSharesSession(ctx, session)
}

// notePersistentEffortSelection records that the cooldown decided a selection.
// A sub-agent placed elsewhere also stays away from the session's account, as
// after repeated refusals: the binding still names that account, and a
// checkpoint the sub-agent gets from now on is not one it can read.
func (s *OpenAIGatewayService) notePersistentEffortSelection(ctx context.Context, groupID *int64, session string, selection *openAIPersistentSelection, selected *Account) {
	if selection == nil || selected == nil || openAIOptionalSelection(ctx) {
		return
	}
	state := resilience.StateFrom(ctx)
	owner, scope := state.StickyOwner(), openAIRejectionScope(ctx).session
	request := openAIPersistentRequestFrom(ctx)
	if selection.lifted.Load() || selected.ID == owner || selected.ID == selection.parent {
		request.standIn.Store(false)
	} else if selection.skipped.Load() || owner > 0 && state.Avoided(owner) {
		// Later selections may not look at the cooling account any more: the
		// request excludes it, or the sub-agent avoids it.
		request.standIn.Store(true)
	}
	if !persistentEffortKeepsOwner(ctx, session) || selected.ID == owner || scope == "" || s.resilience == nil || s.resilience.store == nil {
		return
	}
	stateCtx, cancel := resilienceStateContext(ctx)
	defer cancel()
	if err := s.resilience.store.AddSessionAvoid(stateCtx, derefGroupID(groupID), scope, owner, persistentEffortCooldown, s.resilience.sessionAccountResetAt(owner)); err != nil {
		slog.Warn("resilience.persistent_effort_bypass_failed", "account_id", owner, "error", err)
	}
}

// learnPersistentEffortRefusal starts the cooldown for the model and protocol
// of sent, the mark of the refused request.
func (s *OpenAIGatewayService) learnPersistentEffortRefusal(ctx context.Context, account *Account, sent CapabilityMark) {
	sent.Shape, sent.Reason = persistentEffortMarkShape, persistentEffortMarkReason
	if err := s.LearnCapabilityMark(ctx, account, sent); err != nil {
		slog.Warn("resilience.capability_mark_failed", "account_id", account.ID, "error", err)
		return
	}
	slog.Info("resilience.persistent_effort_cooldown", "account_id", account.ID, "model", sent.Model, "cooldown_seconds", int(persistentEffortCooldown.Seconds()))
}

// isPersistentCooldownMark reads a stored mark, valid or expired.
func isPersistentCooldownMark(value any) bool {
	mark := capabilityMarkFromExtra(value)
	return mark != nil && mark.Reason == persistentEffortMarkReason
}

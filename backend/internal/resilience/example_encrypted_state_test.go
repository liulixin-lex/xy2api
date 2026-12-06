//go:build unit

package resilience_test

import (
	"context"
	"fmt"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// takeGrantUse stands for the shared-storage deduction of one grant use
// (the stop-line work package provides it); here it always fails.
func takeGrantUse(resilience.LossyGrant) bool { return false }

// A logical turn: begin and pin it, let the selection settle the view, hand
// the turn to billing and export it at the end. The interface notes quote
// this code.
func Example_opaqueTurn() {
	// Ingress of one HTTP request, after authentication (the middleware has
	// set the group).
	st := resilience.NewRequestState()
	st.SetGroup(11)
	ctx := resilience.WithRequestState(context.Background(), st)
	turn, previous := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.ForTenant(42))
	if previous != nil {
		_, _ = previous.OpaqueRecorder().JSON() // WebSocket: export the previous turn
	}
	ctx = resilience.WithOpaqueTurn(ctx, turn)

	// The scheduler's selection stores the session; that settles the turn's
	// view (and records its buckets). Resolve it and pass it along.
	st.SetSession(11, "session-hash", nil)
	view := resilience.EncryptedStateFrom(ctx)
	if view.ClaudeSignatureClock == resilience.ClaudeSignatureClockRequestBudget {
		_ = view.ClaudeSignatureClockBucket // record the bucket with the late-signature funnel
	}

	// Handing work to billing or a queue: a fresh context carries the turn
	// only, never the request state.
	billing := resilience.CarryOpaqueTurn(context.Background(), ctx)
	opaquestate.FromContext(billing).AddOutputItems(opaquestate.CategoryReasoning, 1)

	// End of the request or connection: the last turn is sealed and exported
	// (nil when it recorded nothing).
	if last := st.EndOpaqueTurn(); last != nil {
		raw, err := last.Export()
		if err != nil {
			panic(err)
		}
		_ = raw // usage_logs.opaque_state
	}
	fmt.Println(view.GroupID, resilience.EncryptedStateFrom(billing).GroupID)
	// Output: 11 11
}

// The last resort for a rejected only checkpoint: settle the grant first
// (take one use; without it the decision protects), then act on the final
// mode. lossy_grant_used is recorded only for a use actually taken.
func Example_lastResort() {
	s := resilience.Defaults()
	s.EncryptedState.GroupOverrides[9] = resilience.EncryptedStateOverride{
		CompactionOnReject: ptrTo(resilience.CompactionOmit),
	}
	now := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	s.EncryptedState.LossyGrants = []resilience.LossyGrant{{GroupID: 9, Category: resilience.LossyGrantCompactionOmit,
		MaxCount: 5, ExpiresAt: now.Add(time.Hour), Reviewer: "ops", EndCondition: "relay fixed", Version: 1}}
	view := s.EncryptedStateFor(9, "session-hash")
	rec := opaquestate.NewRecorder()

	decision := view.CompactionOnRejectAt(now)
	if decision.Mode == resilience.CompactionOmit {
		if takeGrantUse(decision.Grant) {
			rec.RecordAction(opaquestate.Action{Code: opaquestate.ActionLossyGrantUsed,
				GrantVersion: decision.Grant.Version, GrantPhase: opaquestate.GrantPreDelete})
		} else {
			decision = decision.WithoutGrant() // protection, never a legacy value
		}
	}
	switch decision.Mode {
	case resilience.CompactionOmit:
		// remove the checkpoint (the grant use was taken)
	case resilience.CompactionInformThenOmit:
		// return the one-time notice, or remove after it was sent
	case resilience.CompactionFail:
		// return the error
	case resilience.CompactionLegacyOmit:
		// the legacy path: the group has not moved, or the session is held out
		// of the protective trial (decision.Trial == opaquestate.BucketHoldout)
	}
	fmt.Println(decision.Configured, decision.Mode, len(rec.Snapshot().Actions))
	// Output: omit inform_then_omit 0
}

// A WebSocket connection: each turn begins a turn (sealing the previous
// one); a turn that keeps the connection's account reuses its session
// explicitly instead of inheriting it.
func Example_webSocketTurns() {
	st := resilience.NewRequestState()
	st.SetGroup(11)
	conn := resilience.WithRequestState(context.Background(), st)

	first, _ := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	firstCtx := resilience.WithOpaqueTurn(conn, first)
	st.SetSession(11, "connection-session", nil) // selection of the connection's account

	second, previous := st.BeginOpaqueTurn(opaquestate.NewRecorder(), opaquestate.TenantDigester{})
	st.ReuseSessionForTurn() // same account, no new selection
	secondCtx := resilience.WithOpaqueTurn(conn, second)

	fmt.Println(previous == first, resilience.EncryptedStateFrom(firstCtx).GroupID,
		resilience.EncryptedStateFrom(secondCtx).GroupID)
	// Output: true 11 11
}

func ptrTo[T any](v T) *T { return &v }

// Each protective behavior has its own concurrent holdout: here checkpoint
// protection is under trial while the current task is pinned to fail.
func Example_holdoutPerBehavior() {
	s := resilience.Defaults()
	s.EncryptedState.GroupOverrides[7] = resilience.EncryptedStateOverride{
		CompactionOnReject: ptrTo(resilience.CompactionInformThenOmit), CompactionHoldoutPercent: ptrTo(10),
		CurrentTaskOnReject: ptrTo(resilience.CurrentTaskFail), CurrentTaskHoldoutPercent: ptrTo(0)}
	if err := s.Validate(); err != nil {
		panic(err)
	}
	now := time.Now()
	held, pinned := 0, 0
	for i := 0; i < 200; i++ {
		view := s.EncryptedStateFor(7, fmt.Sprintf("session-%d", i))
		if view.CompactionOnRejectAt(now).Trial == opaquestate.BucketHoldout {
			held++
		}
		if view.CurrentTaskOnRejectAt(now).Trial.IsZero() {
			pinned++
		}
	}
	fmt.Println(held > 0, pinned)
	// Output: true 200
}

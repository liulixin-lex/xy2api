package service

import (
	"context"
	"errors"
	"sync/atomic"
	"time"
)

// openAIStickyCapacityRetryMax caps the backoff of the sticky short wait
// (openAIStickyCapacityRetryInitial doubling, for
// openAIStickyCapacityRetryDuration).
const openAIStickyCapacityRetryMax = 200 * time.Millisecond

// openAIWSStickyRenewInterval throttles the session binding renewal of one
// WebSocket connection.
const openAIWSStickyRenewInterval = 5 * time.Minute

var errWSStickyTurnUnobserved = errors.New("binding was not observed for this WebSocket turn")

// WaitOpenAIStickyCapacity takes a slot of a full sticky account with the
// short wait of the sticky saturation paths: it calls try now and, while try
// reports the account full, again after 50ms doubling to 200ms, for at most
// two seconds. It never queues and returns ctx's error once ctx ends.
func WaitOpenAIStickyCapacity(ctx context.Context, try func() (bool, error)) (bool, error) {
	if acquired, err := try(); acquired || err != nil {
		return acquired, err
	}
	deadline := time.Now().Add(openAIStickyCapacityRetryDuration)
	for delay := openAIStickyCapacityRetryInitial; ; delay = min(delay*2, openAIStickyCapacityRetryMax) {
		wait := min(delay, time.Until(deadline))
		if wait <= 0 {
			return false, nil
		}
		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return false, ctx.Err()
		case <-timer.C:
		}
		if acquired, err := try(); acquired || err != nil {
			return acquired, err
		}
	}
}

// OpenAIWSStickyRenewal keeps the session binding of one WebSocket connection
// alive while its turns succeed, so a session working past the binding TTL
// reconnects to the same account. It never creates a binding and only extends
// one that still names the connection's account. A nil renewal does nothing.
type OpenAIWSStickyRenewal struct {
	turn      atomic.Pointer[openAIWSStickyTurn]
	svc       *OpenAIGatewayService
	groupID   *int64
	session   string
	accountID int64
	renewedAt atomic.Int64
}

type openAIWSStickyTurn struct {
	number    int
	scope     *stickyBindingReads
	nextScope *stickyBindingReads // observed at completion, available to subsequent turns
}

// NewOpenAIWSStickyRenewal starts at the connection's admission binding.
// Connections without a session, or borrowing a full owner's capacity whose
// binding stays with the owner, get none.
func (s *OpenAIGatewayService) NewOpenAIWSStickyRenewal(ctx context.Context, groupID *int64, sessionHash string, accountID int64, spillover bool) *OpenAIWSStickyRenewal {
	if s == nil || s.cache == nil || s.openAISessionCacheKey(sessionHash) == "" || accountID <= 0 || spillover {
		return nil
	}
	r := &OpenAIWSStickyRenewal{svc: s, groupID: groupID, session: sessionHash, accountID: accountID}
	scope, _ := WithStickyBindingReads(ctx).Value(stickyBindingReadsKey{}).(*stickyBindingReads)
	r.turn.Store(&openAIWSStickyTurn{number: 1, scope: scope, nextScope: scope})
	r.renewedAt.Store(time.Now().UnixNano())
	return r
}

// BeginTurn pins the last observed generation for cleanup without reading Redis.
func (r *OpenAIWSStickyRenewal) BeginTurn(turn int) {
	if r != nil {
		scope := r.turn.Load().nextScope
		r.turn.Store(&openAIWSStickyTurn{number: turn, scope: scope, nextScope: scope})
	}
}

// Failure cleanup uses the same binding observation as the dispatched turn.
func (h *OpenAIWSIngressHooks) stickyTurnContext(ctx context.Context, turn int) context.Context {
	if h == nil || h.StickyRenewal == nil {
		return ctx
	}
	r := h.StickyRenewal
	key := r.svc.stickyKey(ctx, r.groupID, r.session)
	if observed := r.turn.Load(); observed.number == turn && observed.scope.cached(key) != nil {
		return context.WithValue(ctx, stickyBindingReadsKey{}, observed.scope)
	}
	// A late failure, or an admission that never read this key, has no
	// generation to delete. Do not lazily observe a new owner during cleanup.
	scope := &stickyBindingReads{reads: map[stickyBindingKey]*stickyBindingRead{
		key: {stickyBindingKey: key, err: errWSStickyTurnUnobserved, conflicted: true},
	}}
	return context.WithValue(ctx, stickyBindingReadsKey{}, scope)
}

// TurnSucceeded renews the binding at most once per interval, with the TTL
// BindStickySession gives the group (the share TTL in a share group).
func (r *OpenAIWSStickyRenewal) TurnSucceeded(ctx context.Context, turn int) error {
	if r == nil || r.svc.cache == nil {
		return nil
	}
	snapshot := r.turn.Load()
	if snapshot.number != turn {
		return nil
	}
	ttl := r.svc.openAIWSSessionStickyTTL()
	now, last := time.Now().UnixNano(), r.renewedAt.Load()
	if time.Duration(now-last) < min(openAIWSStickyRenewInterval, ttl/2) || !r.renewedAt.CompareAndSwap(last, now) {
		return nil
	}
	// Quality routing keeps its own bindings.
	if r.svc.qualityOwnsSticky(ctx, r.groupID, r.session) {
		return nil
	}
	// Read only when a successful turn is due to renew. Its pre-dispatch
	// generation fences this completion, even if the same account won again.
	fresh := WithFreshStickyBindingReads(ctx)
	read := r.svc.stickyRead(fresh, r.groupID, r.session)
	current, readErr := read.snapshot()
	if readErr != nil && !errors.Is(readErr, ErrStickySessionNotFound) {
		return readErr
	}
	prior := snapshot.scope.cached(read.stickyBindingKey)
	var dispatchedGeneration string
	if prior != nil && current.AccountID == r.accountID && current.Generation != "" {
		prior.mu.Lock()
		if !prior.conflicted && prior.err == nil && prior.expected.AccountID == r.accountID {
			dispatchedGeneration = prior.expected.Generation
		}
		prior.mu.Unlock()
	}
	var err error
	if dispatchedGeneration != "" && dispatchedGeneration == current.Generation {
		err = read.refresh(ctx, r.accountID, ttl)
	}
	// A different generation can first authorize the next turn. A late
	// completion cannot change the scope of a turn already dispatched.
	next := *snapshot
	next.nextScope, _ = fresh.Value(stickyBindingReadsKey{}).(*stickyBindingReads)
	if r.turn.CompareAndSwap(snapshot, &next) && dispatchedGeneration != "" && dispatchedGeneration != current.Generation {
		r.renewedAt.CompareAndSwap(now, last)
	}
	return err
}

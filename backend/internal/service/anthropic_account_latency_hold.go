package service

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
)

type anthropicAttemptWarmKey struct{}
type anthropicLatencyModelKey struct{}

const (
	anthropicStickyMigrationCooldown = 30 * time.Minute
	anthropicStickyMigrationMax      = 16_384
)

type anthropicStickyMigrationKey struct {
	groupID     int64
	sessionHash string
}

// WithAnthropicLatencyModel supplies the channel-mapped model for hold lookups.
func WithAnthropicLatencyModel(ctx context.Context, model string) context.Context {
	return context.WithValue(ctx, anthropicLatencyModelKey{}, model)
}

func anthropicLatencyModel(ctx context.Context, requestedModel string) string {
	if model, ok := ctx.Value(anthropicLatencyModelKey{}).(string); ok {
		return model
	}
	return requestedModel
}

// WithAnthropicAttemptWarm carries sticky-owner evidence into Forward.
func WithAnthropicAttemptWarm(ctx context.Context, selection *AccountSelectionResult, priorFailure bool) context.Context {
	warm := selection != nil && selection.stickySessionHit && !selection.StickyCapacitySpillover && !priorFailure
	return context.WithValue(ctx, anthropicAttemptWarmKey{}, warm)
}

func anthropicAttemptWarmFromContext(ctx context.Context) bool {
	warm, _ := ctx.Value(anthropicAttemptWarmKey{}).(bool)
	return warm
}

func (s *GatewayService) getAnthropicLatencyHoldStateLocked(generation uint64) *anthropicLatencyHoldState {
	state := s.anthropicLatencyHold.Load()
	if state == nil {
		state = newAnthropicLatencyHoldState(anthropicLatencyStateDefaultMax)
		s.anthropicLatencyHold.Store(state)
		s.anthropicLatencyHoldReset.Store(generation)
	}
	if generation != s.anthropicLatencyHoldReset.Load() {
		state.mu.Lock()
		state.entries = make(map[anthropicLatencyStateKey]anthropicLatencyHoldEntry)
		state.latestHoldUntilUnixNano.Store(0)
		state.mu.Unlock()
		s.anthropicStickyMigration = nil
		s.anthropicLatencyHoldReset.Store(generation)
	}
	return state
}

// anthropicLatencyStateForRead reads generation before settings and returns
// the generation used for final result validation by the caller.
func (s *GatewayService) anthropicLatencyStateForRead() (*anthropicLatencyHoldState, bool, uint64) {
	if s == nil {
		return nil, false, 0
	}
	generation := resilience.AnthropicLatencyHoldGeneration()
	settings := resilience.Current()
	if !settings.AnthropicLatencyHoldOn() || generation != resilience.AnthropicLatencyHoldGeneration() {
		return nil, false, generation
	}
	state, active := s.anthropicLatencyStateForGeneration(generation)
	return state, active, generation
}

func anthropicLatencyGenerationCurrent(generation uint64) bool {
	return resilience.Current().AnthropicLatencyHoldOn() && resilience.AnthropicLatencyHoldGeneration() == generation
}

func (s *GatewayService) anthropicLatencyStateForGeneration(generation uint64) (*anthropicLatencyHoldState, bool) {
	state := s.anthropicLatencyHold.Load()
	if state == nil {
		return nil, false
	}
	if s.anthropicLatencyHoldReset.Load() != generation {
		requestedGeneration := generation
		s.anthropicLatencyHoldMu.Lock()
		defer s.anthropicLatencyHoldMu.Unlock()
		// A reader can wait behind a reset and new samples. Only the current
		// generation may reset state after acquiring the lock.
		currentGeneration := resilience.AnthropicLatencyHoldGeneration()
		if !resilience.Current().AnthropicLatencyHoldOn() {
			return nil, false
		}
		state = s.getAnthropicLatencyHoldStateLocked(currentGeneration)
		if requestedGeneration != currentGeneration {
			return nil, false
		}
		generation = currentGeneration
	}
	if !anthropicLatencyGenerationCurrent(generation) {
		return nil, false
	}
	return state, true
}

func (s *GatewayService) recordAnthropicAccountLatencySample(account *Account, model string, sample time.Duration, now time.Time) {
	if s == nil || account == nil {
		return
	}
	s.anthropicLatencyHoldMu.Lock()
	defer s.anthropicLatencyHoldMu.Unlock()
	generation := resilience.AnthropicLatencyHoldGeneration()
	settings := resilience.Current()
	if !settings.AnthropicLatencyHoldOn() || resilience.AnthropicLatencyHoldGeneration() != generation {
		return
	}
	state := s.getAnthropicLatencyHoldStateLocked(generation)
	entry, started, count, fraction := state.record(account.ID, anthropicLatencyStateModel(model), sample, now)
	// If disable/re-enable raced with the write, discard all evidence from the
	// prior generation before it can be observed by a later request.
	latestGeneration := resilience.AnthropicLatencyHoldGeneration()
	if latestGeneration != generation || !resilience.Current().AnthropicLatencyHoldOn() {
		s.getAnthropicLatencyHoldStateLocked(latestGeneration)
		return
	}
	if started {
		slog.Warn("anthropic_account_latency_hold_started", "platform", account.Platform,
			"account_id", account.ID, "model", anthropicLatencyStateModel(model),
			"sample_count", count, "slow_fraction", fraction,
			"hold_seconds", int(anthropicLatencyHoldDuration/time.Second), "hold_until", entry.holdUntil)
	}
}

func (s *GatewayService) recordAnthropicAttemptSuccess(ctx context.Context, account *Account) {
	if s == nil || account == nil || account.Platform != PlatformAnthropic || !resilience.Current().AnthropicLatencyHoldOn() {
		return
	}
	st := resilience.StateFrom(ctx)
	if st == nil || st.AccountFailed(account.ID) {
		return
	}
	profile := st.AttemptProfile()
	if profile.AccountID != account.ID || !profile.Stream || !profile.Warm {
		return
	}
	outputAt := st.SemanticOutputAt()
	if outputAt.IsZero() || profile.AttemptStart.IsZero() || !outputAt.After(profile.AttemptStart) {
		return
	}
	s.recordAnthropicAccountLatencySample(account, profile.Model, outputAt.Sub(profile.AttemptStart), time.Now())
}

func (s *GatewayService) anthropicLatencyHoldSnapshot(account *Account, requestedModel string, now time.Time) anthropicLatencyHoldSnapshot {
	if s == nil || account == nil {
		return anthropicLatencyHoldSnapshot{}
	}
	model, _ := resolveAnthropicOutboundModel(account, requestedModel)
	return s.anthropicLatencyHoldSnapshotForOutboundModel(account, model, now)
}

func (s *GatewayService) anthropicLatencyHoldSnapshotForOutboundModel(account *Account, model string, now time.Time) anthropicLatencyHoldSnapshot {
	if account == nil {
		return anthropicLatencyHoldSnapshot{}
	}
	generation := resilience.AnthropicLatencyHoldGeneration()
	if !resilience.Current().AnthropicLatencyHoldOn() || generation != resilience.AnthropicLatencyHoldGeneration() {
		return anthropicLatencyHoldSnapshot{}
	}
	return s.anthropicLatencyHoldSnapshotForGeneration(account, model, now, generation)
}

func (s *GatewayService) anthropicLatencyHoldSnapshotForGeneration(account *Account, model string, now time.Time, generation uint64) anthropicLatencyHoldSnapshot {
	state, active := s.anthropicLatencyStateForGeneration(generation)
	if !active {
		return anthropicLatencyHoldSnapshot{}
	}
	snapshot := state.snapshot(account.ID, anthropicLatencyStateModel(model), now)
	if !anthropicLatencyGenerationCurrent(generation) {
		return anthropicLatencyHoldSnapshot{}
	}
	return snapshot
}

func (s *GatewayService) anthropicLatencyHoldActive() bool {
	state, active, generation := s.anthropicLatencyStateForRead()
	if !active {
		return false
	}
	active = state.latestHoldUntilUnixNano.Load() > time.Now().UnixNano()
	return active && anthropicLatencyGenerationCurrent(generation)
}

func (s *GatewayService) anthropicStickyMigrationCoolingDown(groupID int64, sessionHash string, now time.Time) bool {
	if sessionHash == "" {
		return false
	}
	state, active, generation := s.anthropicLatencyStateForRead()
	if !active || state == nil {
		return false
	}
	key := anthropicStickyMigrationKey{groupID: groupID, sessionHash: sessionHash}
	s.anthropicLatencyHoldMu.Lock()
	defer s.anthropicLatencyHoldMu.Unlock()
	currentGeneration := resilience.AnthropicLatencyHoldGeneration()
	if !resilience.Current().AnthropicLatencyHoldOn() {
		return false
	}
	if s.anthropicLatencyHoldReset.Load() != currentGeneration {
		s.getAnthropicLatencyHoldStateLocked(currentGeneration)
	}
	if generation != currentGeneration {
		return false
	}
	last, ok := s.anthropicStickyMigration[key]
	if !ok {
		return false
	}
	if now.Sub(last) >= anthropicStickyMigrationCooldown {
		delete(s.anthropicStickyMigration, key)
		return false
	}
	return anthropicLatencyGenerationCurrent(generation)
}

func (s *GatewayService) noteAnthropicStickyMigration(groupID int64, sessionHash string, at time.Time) {
	if s == nil || sessionHash == "" {
		return
	}
	s.anthropicLatencyHoldMu.Lock()
	defer s.anthropicLatencyHoldMu.Unlock()
	generation := resilience.AnthropicLatencyHoldGeneration()
	if !resilience.Current().AnthropicLatencyHoldOn() || s.anthropicLatencyHoldReset.Load() != generation {
		return
	}
	if s.anthropicStickyMigration == nil {
		s.anthropicStickyMigration = make(map[anthropicStickyMigrationKey]time.Time)
	}
	key := anthropicStickyMigrationKey{groupID: groupID, sessionHash: sessionHash}
	if _, exists := s.anthropicStickyMigration[key]; !exists && len(s.anthropicStickyMigration) >= anthropicStickyMigrationMax {
		var oldestKey anthropicStickyMigrationKey
		var oldest time.Time
		found := false
		for candidateKey, migratedAt := range s.anthropicStickyMigration {
			if !found || migratedAt.Before(oldest) {
				oldestKey, oldest, found = candidateKey, migratedAt, true
			}
		}
		if found {
			delete(s.anthropicStickyMigration, oldestKey)
		}
	}
	s.anthropicStickyMigration[key] = at
}

// partitionAnthropicLatencyHeldAccounts 在同优先级段内把延迟保持中的账号后移。
// groupID 必须与调用方排序时使用的分组一致，保证分段键与排序键相同。
func (s *GatewayService) partitionAnthropicLatencyHeldAccounts(accounts []*Account, requestedModel string, groupID int64) []*Account {
	if s == nil || !resilience.Current().AnthropicLatencyHoldOn() || len(accounts) < 2 {
		return accounts
	}
	state, active, generation := s.anthropicLatencyStateForRead()
	if !active || state == nil {
		return accounts
	}
	held := make(map[int64]anthropicLatencyHoldSnapshot, len(accounts))
	now := time.Now()
	if state.latestHoldUntilUnixNano.Load() <= now.UnixNano() {
		return accounts
	}
	for _, account := range accounts {
		model, _ := resolveAnthropicOutboundModel(account, requestedModel)
		if snap := state.snapshot(account.ID, anthropicLatencyStateModel(model), now); snap.Held {
			held[account.ID] = snap
		}
	}
	if !anthropicLatencyGenerationCurrent(generation) {
		return accounts
	}
	return partitionAnthropicLatencyHeldSegments(accounts, func(account *Account) *Account { return account }, held, func(account *Account) int {
		return account.PriorityIn(groupID)
	})
}

// partitionAnthropicLatencyHeldLoad 同 partitionAnthropicLatencyHeldAccounts，作用于带负载信息的候选。
func (s *GatewayService) partitionAnthropicLatencyHeldLoad(items []accountWithLoad, requestedModel string, groupID int64) []accountWithLoad {
	if s == nil || !resilience.Current().AnthropicLatencyHoldOn() || len(items) < 2 {
		return items
	}
	state, active, generation := s.anthropicLatencyStateForRead()
	if !active || state == nil {
		return items
	}
	held := make(map[int64]anthropicLatencyHoldSnapshot, len(items))
	now := time.Now()
	if state.latestHoldUntilUnixNano.Load() <= now.UnixNano() {
		return items
	}
	for _, item := range items {
		model, _ := resolveAnthropicOutboundModel(item.account, requestedModel)
		if snap := state.snapshot(item.account.ID, anthropicLatencyStateModel(model), now); snap.Held {
			held[item.account.ID] = snap
		}
	}
	if !anthropicLatencyGenerationCurrent(generation) {
		return items
	}
	return partitionAnthropicLatencyHeldSegments(items, func(item accountWithLoad) *Account { return item.account }, held, func(account *Account) int {
		return account.PriorityIn(groupID)
	})
}

func (s *GatewayService) migrateAnthropicLatencyHeldOwner(ctx context.Context, groupID *int64, sessionHash, requestedModel string, stickyID int64,
	accounts []*Account, routingIDs []int64, excluded map[int64]struct{}, eligible func(*Account, bool) bool, stickySnapshot anthropicLatencyHoldSnapshot) (int64, bool) {
	if stickyID <= 0 || sessionHash == "" || s == nil || !resilience.Current().AnthropicLatencyHoldOn() || !stickySnapshot.Held {
		return stickyID, false
	}
	var owner *Account
	for _, account := range accounts {
		if account.ID == stickyID {
			owner = account
			break
		}
	}
	if owner == nil {
		return stickyID, false
	}
	keep := func(reason string, alternativeID int64) (int64, bool) {
		model, _ := resolveAnthropicOutboundModel(owner, requestedModel)
		slog.Info("anthropic_account_latency_sticky_kept", "platform", PlatformAnthropic, "group_id", derefGroupID(groupID),
			"model", model, "from_account_id", owner.ID, "alternative_account_id", alternativeID,
			"reason", reason, "session", shortSessionHash(sessionHash))
		return stickyID, false
	}
	if !resilience.Current().SessionOn() {
		return keep("session_off", 0)
	}
	if _, blocked := excluded[stickyID]; blocked {
		return stickyID, false
	}
	if len(routingIDs) > 0 && !containsInt64(routingIDs, stickyID) {
		return stickyID, false
	}
	if s.anthropicStickyMigrationCoolingDown(derefGroupID(groupID), sessionHash, time.Now()) {
		return keep("cooldown", 0)
	}
	var targets []*Account
	ownerPriority := owner.PriorityIn(derefGroupID(groupID))
	for _, candidate := range accounts {
		if candidate.ID == stickyID || candidate.PriorityIn(derefGroupID(groupID)) != ownerPriority ||
			(len(routingIDs) > 0 && !containsInt64(routingIDs, candidate.ID)) || !eligible(candidate, false) ||
			s.anthropicLatencyHoldSnapshot(candidate, requestedModel, time.Now()).Held {
			continue
		}
		targets = append(targets, candidate)
	}
	if len(targets) == 0 {
		return keep("no_target", 0)
	}
	if s.concurrencyService == nil {
		return keep("no_free_slot", 0)
	}
	loadRequests := make([]AccountWithConcurrency, 0, len(targets))
	for _, candidate := range targets {
		loadRequests = append(loadRequests, AccountWithConcurrency{ID: candidate.ID, MaxConcurrency: candidate.Concurrency})
	}
	loads, err := s.concurrencyService.GetAccountsLoadBatchFresh(ctx, loadRequests)
	if err != nil {
		return keep("no_free_slot", 0)
	}
	var target *Account
	for _, candidate := range targets {
		load := loads[candidate.ID]
		if load != nil && (candidate.Concurrency <= 0 || load.CurrentConcurrency < candidate.Concurrency) {
			target = candidate
			break
		}
	}
	if target == nil {
		return keep("no_free_slot", 0)
	}
	// Leave the observed owner in Redis until the scheduler actually selects
	// a replacement. Its eventual CAS covers the whole transition, including
	// any slot wait, without exposing an empty key to other requests.
	read := gatewayStickyRead(ctx, s.cache, derefGroupID(groupID), sessionHash)
	if read == nil {
		return stickyID, false
	}
	read.mu.Lock()
	defer read.mu.Unlock()
	if read.conflicted || read.err != nil && !errors.Is(read.err, ErrStickySessionNotFound) {
		return stickyID, false
	}
	if read.expected.AccountID != stickyID {
		resilience.StateFrom(ctx).ClearKeptStickyIfOwner(stickyID)
		return read.expected.AccountID, false
	}
	model, _ := resolveAnthropicOutboundModel(owner, requestedModel)
	read.afterMigration = func(next int64, status BindingCommitStatus) {
		if status == BindingChanged {
			keep("binding_changed", next)
			return
		}
		s.noteAnthropicStickyMigration(derefGroupID(groupID), sessionHash, time.Now())
		slog.Warn("anthropic_account_latency_sticky_migrated", "platform", PlatformAnthropic, "group_id", derefGroupID(groupID),
			"model", model, "from_account_id", stickyID, "alternative_account_id", next, "reason", "latency_hold", "session", shortSessionHash(sessionHash))
	}
	resilience.StateFrom(ctx).ClearKeptStickyIfOwner(stickyID)
	return 0, true
}

// ReportAnthropicAttemptSuccess records a successful Claude attempt from its
// request context before billing detaches the request state.
func (s *GatewayService) ReportAnthropicAttemptSuccess(ctx context.Context, account *Account, result *ForwardResult) {
	if result == nil || result.ClientDisconnect {
		return
	}
	s.recordAnthropicAttemptSuccess(ctx, account)
}

func markAnthropicStickyHit(selection *AccountSelectionResult, platform string) {
	if selection != nil && platform == PlatformAnthropic {
		selection.stickySessionHit = true
	}
}

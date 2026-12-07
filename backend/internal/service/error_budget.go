package service

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"sync/atomic"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	infraerrors "github.com/liulixin-lex/xy2api/internal/pkg/errors"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"go.uber.org/zap"
)

// BudgetTerminal is a projected, durable gateway terminal. Each attributed behavior receives an
// event, while the group counts the gateway request once.
type BudgetTerminal struct {
	RequestID  string
	GroupID    int64
	At         time.Time
	Outcome    opaquestate.FinalOutcome
	Attributed []BudgetAttribution
}

type BudgetAttribution struct {
	Behavior opaquestate.Behavior
	Action   opaquestate.ActionCode
	Version  int
}

type BudgetLock struct {
	Version  int    `json:"rule_version"`
	At       int64  `json:"locked_at"`
	ReviewAt int64  `json:"earliest_review_at"`
	Reason   string `json:"reason"`
}

type BudgetBehaviorStatus struct {
	Version   int         `json:"rule_version"`
	Count     int64       `json:"count"`
	Remaining int64       `json:"remaining"`
	Lock      *BudgetLock `json:"lock,omitempty"`
}

type BudgetStatus struct {
	GroupID        int64                           `json:"group_id"`
	Baseline       int64                           `json:"baseline_v0"`
	Total          int64                           `json:"group_terminals"`
	Behaviors      map[string]BudgetBehaviorStatus `json:"behaviors"`
	GrantRemaining map[string]int64                `json:"grant_remaining"`
	GroupRemaining *int64                          `json:"group_remaining"`
	OverGroupShare bool                            `json:"over_group_share"`
	Pending        int64                           `json:"local_pending"`
	Mode           resilience.ErrorBudgetMode      `json:"mode"`
}

type BudgetCrossing struct {
	Behavior opaquestate.Behavior
	Version  int
	Reason   opaquestate.ActionReason
	Locked   bool
}

type BudgetSource interface {
	BudgetTerminals(context.Context, time.Time, time.Time, func(BudgetTerminal) error) error
	BudgetControlV0(context.Context, int64, time.Time, time.Time) (int64, error)
	BudgetRecent(context.Context, *[2]int64, func(BudgetTerminal) error) error
}

type budgetReportSource interface {
	BudgetReport(context.Context, int64, time.Time, time.Time, *time.Time) (map[string]json.RawMessage, error)
}

func (s *ResilienceService) ErrorBudgetReport(parent context.Context, group int64, baseline *time.Time) (map[string]json.RawMessage, error) {
	now := time.Now().UTC()
	start := budgetWindowStart(now)
	if baseline != nil && baseline.Add(168*time.Hour).After(start) {
		return nil, infraerrors.BadRequest("INVALID_BASELINE_WEEK", "Reference week must end before the current window")
	}
	if s.budgetWorker == nil {
		return nil, budgetUnavailable()
	}
	source, ok := s.budgetWorker.source.(budgetReportSource)
	if !ok {
		return nil, budgetUnavailable()
	}
	ctx, cancel := context.WithTimeout(parent, 30*time.Second)
	defer cancel()
	out, err := source.BudgetReport(ctx, group, start, now, baseline)
	if err != nil {
		return nil, budgetUnavailable()
	}
	return out, nil
}

type BudgetStore interface {
	CountBudgetTerminal(context.Context, BudgetTerminal, resilience.ErrorBudgetSettings, int64) ([]BudgetCrossing, error)
	ReadBudget(context.Context, int64, resilience.ErrorBudgetSettings, []resilience.LossyGrant) (BudgetStatus, error)
	UnlockBudget(context.Context, int64, opaquestate.Behavior, int, int64, int64) (bool, error)
	CheckBudgetChange(context.Context, []resilience.BudgetExpansion, BudgetApproval) (bool, error)
}

type budgetBaseline struct {
	count int64
	until time.Time
}

type budgetWorker struct {
	source        BudgetSource
	store         BudgetStore
	pending       atomic.Int64
	unhealthy     atomic.Bool
	baselineCache map[int64]budgetBaseline
	// Owned by the replay goroutine. A full buffer falls back to the SQL sweep.
	retry map[string]BudgetTerminal
}

func (s *ResilienceService) configureErrorBudget(repo ResilienceRepository) {
	source, _ := repo.(BudgetSource)
	store, _ := s.store.(BudgetStore)
	if source == nil || store == nil {
		return
	}
	s.budgetWorker = &budgetWorker{source: source, store: store}
	s.AddBackgroundLoop(s.budgetWorker.run)
}

func budgetUnavailable() error {
	return infraerrors.ServiceUnavailable("ERROR_BUDGET_UNAVAILABLE", "Error budget storage unavailable")
}

func (s *ResilienceService) ErrorBudgetStatus(ctx context.Context, group int64) (BudgetStatus, error) {
	store, ok := s.store.(BudgetStore)
	if !ok {
		return BudgetStatus{}, budgetUnavailable()
	}
	cfg := resilience.Current()
	limits := cfg.EncryptedStateFor(group, "").ErrorBudget
	st, err := store.ReadBudget(ctx, group, limits, cfg.EncryptedState.LossyGrants)
	if err != nil {
		return BudgetStatus{}, budgetUnavailable()
	}
	st.Mode = limits.Mode
	if s.budgetWorker != nil {
		st.Pending = s.budgetWorker.pending.Load()
		now := time.Now().UTC()
		st.Baseline, err = s.budgetWorker.source.BudgetControlV0(ctx, group, budgetWindowStart(now), now)
		if err != nil {
			return BudgetStatus{}, budgetUnavailable()
		}
		if st.Baseline > 0 {
			remaining := int64(math.Floor(float64(st.Baseline)*limits.MaxGroupShareOfBaseline)) - st.Total
			st.GroupRemaining = &remaining
			st.OverGroupShare = remaining < 0
		}
	}
	return st, nil
}

func (s *ResilienceService) UnlockErrorBudget(ctx context.Context, group int64, b opaquestate.Behavior, version int, actor, review int64) error {
	if actor <= 0 || review <= 0 || version < 1 || group < 1 || b.IsZero() {
		return infraerrors.BadRequest("INVALID_REVIEW", "A group, behavior, current rule version, reviewer and review record are required")
	}
	st, ok := s.store.(BudgetStore)
	if !ok {
		return budgetUnavailable()
	}
	done, err := st.UnlockBudget(ctx, group, b, version, actor, review)
	if err != nil {
		return budgetUnavailable()
	}
	if !done {
		return infraerrors.Conflict("ERROR_BUDGET_REVIEW", "Lock missing, version changed, or seven-day review period incomplete")
	}
	return nil
}

func budgetWindowStart(now time.Time) time.Time {
	return now.UTC().Truncate(time.Hour).Add(-(resilience.ErrorBudgetWindowHours - 1) * time.Hour)
}

// The SQL rows are the replay log. A failed scan leaves its interval pending.
// Rescan old slices continuously to pick up late commits or repaired writes.
// The hot scan runs independently of the historical position.
func (w *budgetWorker) run(ctx context.Context) {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	var cold time.Time
	var cursors [2]int64
	for {
		now := time.Now().UTC()
		start := budgetWindowStart(now)
		if cold.Before(start) || !cold.Before(now) {
			cold = start
		}
		end := minTime(cold.Add(time.Hour), now)
		hotErr := w.scan(ctx, now, func(ctx context.Context, visit func(BudgetTerminal) error) error {
			return w.source.BudgetRecent(ctx, &cursors, visit)
		})
		coldErr := w.scan(ctx, now, func(ctx context.Context, visit func(BudgetTerminal) error) error {
			return w.source.BudgetTerminals(ctx, cold, end, visit)
		})
		if coldErr == nil {
			cold = end
			if !cold.Before(now) {
				cold = time.Time{}
			}
		}
		w.unhealthy.Store(hotErr != nil || coldErr != nil || w.pending.Load() != 0)
		if w.unhealthy.Load() && ctx.Err() == nil {
			logger.L().Warn(opaquestate.EventBudget, zap.String("component", resilience.OpaqueStateLogComponent), zap.String("reason", "replay_pending"), zap.Int64("pending", w.pending.Load()))
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (w *budgetWorker) scan(parent context.Context, now time.Time, read func(context.Context, func(BudgetTerminal) error) error) error {
	ctx, cancel := context.WithTimeout(parent, 12*time.Second)
	defer cancel()
	if w.baselineCache == nil {
		w.baselineCache = map[int64]budgetBaseline{}
	}
	for g, b := range w.baselineCache {
		if !now.Before(b.until) {
			delete(w.baselineCache, g)
		}
	}
	var writeErr error
	if w.retry == nil {
		w.retry = make(map[string]BudgetTerminal)
	}
	visit := func(e BudgetTerminal) error {
		if e.At.Before(budgetWindowStart(now)) {
			delete(w.retry, e.RequestID)
			return nil
		}
		if writeErr == nil {
			cached, ok := w.baselineCache[e.GroupID]
			if !ok {
				cached.count, writeErr = w.source.BudgetControlV0(ctx, e.GroupID, budgetWindowStart(now), now)
				if writeErr == nil {
					cached.until = now.Add(20 * time.Second)
					w.baselineCache[e.GroupID] = cached
				}
			}
			baseline := cached.count
			if writeErr == nil {
				writeErr = w.count(ctx, e, baseline)
			}
		}
		if writeErr == nil {
			delete(w.retry, e.RequestID)
		} else {
			if _, known := w.retry[e.RequestID]; !known && len(w.retry) >= 4096 {
				return writeErr
			}
			w.retry[e.RequestID] = e
		}
		return nil
	}
	for _, e := range w.retry {
		_ = visit(e)
		if writeErr != nil {
			break
		}
	}
	err := read(ctx, visit)
	w.pending.Store(int64(len(w.retry)))
	return errors.Join(err, writeErr)
}

func (w *budgetWorker) count(ctx context.Context, e BudgetTerminal, baseline int64) error {
	limits := resilience.Current().EncryptedStateFor(e.GroupID, "").ErrorBudget
	crossings, err := w.store.CountBudgetTerminal(ctx, e, limits, baseline)
	if err != nil {
		return err
	}
	for _, c := range crossings {
		logger.L().Warn(opaquestate.EventBudget, zap.String("component", resilience.OpaqueStateLogComponent), zap.String("gateway_request_id", e.RequestID), zap.Int64("group_id", e.GroupID), zap.String("behavior", c.Behavior.String()), zap.String("reason", c.Reason.String()), zap.Int("rule_version", c.Version), zap.Bool("budget_locked", c.Locked))
	}
	return nil
}

// BudgetApproval references an administrator's deployment/review record.
// Emergency admits a locked expansion only. It cannot authorize a debit or
// bypass unavailable storage or the ordinary encrypted-state restrictions.
type BudgetApproval struct {
	Actor, Record         int64
	BothColors, Emergency bool
}

var ErrBudgetDeploymentPending = errors.New("shared enforcement publication missing or pending")

func (s *ResilienceService) checkErrorBudgetSave(ctx context.Context, prev, next resilience.Settings, a BudgetApproval) error {
	expanded := resilience.ErrorBudgetExpansions(prev.EncryptedState, next.EncryptedState)
	entering := prev.EncryptedState.ErrorBudget.Mode != resilience.ErrorBudgetEnforce
	if len(expanded) > 0 && (entering || next.EncryptedState.ErrorBudget.Mode != resilience.ErrorBudgetEnforce) {
		return infraerrors.Conflict("ERROR_BUDGET_DEPLOYMENT", "Publish and confirm enforcement on both deployments before expanding")
	}
	if next.EncryptedState.ErrorBudget.Mode != resilience.ErrorBudgetEnforce {
		return nil
	}
	if (entering && !a.BothColors) || ((a.BothColors || a.Emergency) && (a.Actor <= 0 || a.Record <= 0)) {
		return infraerrors.Conflict("ERROR_BUDGET_DEPLOYMENT", "Confirm both deployments support enforcement and provide a deployment record")
	}
	if !entering && !a.BothColors && len(expanded) == 0 {
		return nil
	}
	store, ok := s.store.(BudgetStore)
	var allow bool
	var err error
	if ok && (s.budgetWorker == nil || !s.budgetWorker.unhealthy.Load()) {
		allow, err = store.CheckBudgetChange(ctx, expanded, a)
	} else {
		err = budgetUnavailable()
	}
	if errors.Is(err, ErrBudgetDeploymentPending) {
		return infraerrors.Conflict("ERROR_BUDGET_DEPLOYMENT", "Shared enforcement publication is missing or pending")
	}
	if err != nil {
		if len(expanded) > 0 {
			return infraerrors.Conflict("ERROR_BUDGET_UNAVAILABLE", "Expansion requires available shared budget admission and replay")
		}
		return budgetUnavailable()
	}
	if !allow {
		if len(expanded) > 0 && (a.Actor <= 0 || a.Record <= 0) {
			return infraerrors.Conflict("ERROR_BUDGET_EVIDENCE", "A reviewed deployment or trial evidence record is required to expand")
		}
		logger.L().Warn(opaquestate.EventBudget, zap.String("component", resilience.OpaqueStateLogComponent), zap.String("reason", "expansion_paused"), zap.Int64("review_id", a.Record), zap.Int64("actor_id", a.Actor))
		return infraerrors.Conflict("ERROR_BUDGET_LOCKED", "Expansion paused by an error budget lock")
	}
	return nil
}

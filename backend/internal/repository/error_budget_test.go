//go:build unit

package repository

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"entgo.io/ent/dialect"
	entsql "entgo.io/ent/dialect/sql"
	"github.com/alicebob/miniredis/v2"
	"github.com/google/uuid"
	"github.com/liulixin-lex/xy2api/ent"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
)

func budgetTestClient(t *testing.T, options redis.Options) *redis.Client {
	t.Helper()
	options.MaxRetries = -1
	db := redis.NewClient(&options)
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func budgetTestState(t *testing.T) resilience.Settings {
	t.Helper()
	previous, d := resilience.Current(), opaquestate.DefaultDigester()
	t.Cleanup(func() { resilience.Publish(*previous); opaquestate.SetDefaultDigester(d) })
	digester, err := opaquestate.NewDigester([]byte("synthetic-budget-test-key"))
	require.NoError(t, err)
	opaquestate.SetDefaultDigester(digester)
	cfg := resilience.Defaults()
	resilience.Publish(cfg)
	return cfg
}

func activateBudget(t *testing.T, s *resilienceStore, cfg resilience.Settings) {
	t.Helper()
	token, err := s.BeginBudgetGrants(t.Context())
	require.NoError(t, err)
	ok, err := s.PublishBudgetGrants(t.Context(), token, cfg.EncryptedState.ErrorBudget.Mode, 1, 7)
	require.NoError(t, err)
	require.True(t, ok)
	resilience.Publish(cfg)
}

func terminalFixture(at time.Time, group int64, codes ...opaquestate.ActionCode) service.BudgetTerminal {
	e := service.BudgetTerminal{RequestID: uuid.NewString(), At: at, GroupID: group, Outcome: opaquestate.FinalFailed}
	for _, c := range codes {
		e.Attributed = append(e.Attributed, service.BudgetAttribution{Behavior: c.Behavior(), Action: c})
	}
	return e
}

func TestErrorBudgetObserveEnforceReviewAndReplay(t *testing.T) {
	cfg := budgetTestState(t)
	mr := miniredis.RunT(t)
	at := time.Now().UTC().Truncate(time.Minute)
	mr.SetTime(at)
	db := budgetTestClient(t, redis.Options{Addr: mr.Addr()})
	s, ok := NewResilienceStore(db).(*resilienceStore)
	require.True(t, ok)
	limits := cfg.EncryptedState.ErrorBudget
	const group = int64(9)
	b := opaquestate.BehaviorCheckpointProtection
	status := func() service.BudgetBehaviorStatus {
		st, err := s.ReadBudget(t.Context(), group, limits, nil)
		require.NoError(t, err)
		return st.Behaviors[b.String()]
	}
	count := func(e service.BudgetTerminal) []service.BudgetCrossing {
		out, err := s.CountBudgetTerminal(t.Context(), e, limits, 0)
		require.NoError(t, err)
		return out
	}
	evt := func() service.BudgetTerminal { return terminalFixture(at, group, opaquestate.ActionCompactionNotice) }
	for i := 0; i < 5; i++ {
		require.Empty(t, count(evt()))
	}
	require.EqualValues(t, 0, status().Remaining)
	require.Nil(t, status().Lock)
	alerts := count(evt())
	require.Len(t, alerts, 1)
	require.False(t, alerts[0].Locked)
	require.Nil(t, status().Lock)
	// An older deployment may already have stored enforce in SQL. Without a
	// confirmed shared manifest, it still cannot create a lock.
	limits.Mode = resilience.ErrorBudgetEnforce
	count(evt())
	require.Nil(t, status().Lock)
	cfg.EncryptedState.ErrorBudget = limits
	activateBudget(t, s, cfg)
	e := evt()
	alerts = count(e)
	require.Len(t, alerts, 1)
	require.True(t, alerts[0].Locked)
	duplicate, ok := NewResilienceStore(db).(*resilienceStore)
	require.True(t, ok)
	_, err := duplicate.CountBudgetTerminal(t.Context(), e, limits, 0)
	require.NoError(t, err)
	before := status()
	require.EqualValues(t, 8, before.Count)
	require.EqualValues(t, -3, before.Remaining)
	require.Equal(t, "behavior_limit", before.Lock.Reason)
	count(evt())
	require.EqualValues(t, 9, status().Count)
	change := []resilience.BudgetExpansion{{GroupID: 10, Behavior: b}}
	ok, err = s.CheckBudgetChange(t.Context(), change, service.BudgetApproval{Actor: 1})
	require.NoError(t, err)
	require.False(t, ok)
	ok, err = s.CheckBudgetChange(t.Context(), change, service.BudgetApproval{Emergency: true, Actor: 1, Record: 5})
	require.NoError(t, err)
	require.True(t, ok)
	require.Contains(t, fmt.Sprint(db.XRange(t.Context(), budgetPrefix+"audit", "-", "+").Val()), "emergency_override")
	ok, err = s.UnlockBudget(t.Context(), group, b, 1, 2, 5)
	require.NoError(t, err)
	require.False(t, ok)
	mr.FastForward(168 * time.Hour)
	mr.SetTime(at.Add(168 * time.Hour))
	st := status()
	require.Zero(t, st.Count)
	require.Equal(t, before.Lock, st.Lock)
	ok, err = s.UnlockBudget(t.Context(), group, b, 1, 2, 5)
	require.NoError(t, err)
	require.True(t, ok)
	ok, err = s.UnlockBudget(t.Context(), group, b, 1, 2, 5)
	require.NoError(t, err)
	require.False(t, ok)
	count(e)
	at = at.Add(168*time.Hour + time.Second)
	mr.SetTime(at)
	stale := evt()
	stale.Attributed[0].Version = 1
	count(stale)
	count(evt())
	st = status()
	require.Equal(t, 2, st.Version)
	require.EqualValues(t, 1, st.Count)
	require.Nil(t, st.Lock)
	require.Equal(t, cfg.EncryptedState, resilience.Current().EncryptedState)
}

func TestErrorBudgetGroupShareOverlapsAndWindow(t *testing.T) {
	cfg := budgetTestState(t)
	mr := miniredis.RunT(t)
	at := time.Now().UTC().Truncate(time.Hour).Add(10 * time.Minute)
	mr.SetTime(at)
	db := budgetTestClient(t, redis.Options{Addr: mr.Addr()})
	s, ok := NewResilienceStore(db).(*resilienceStore)
	require.True(t, ok)
	cfg.EncryptedState.ErrorBudget.Mode = resilience.ErrorBudgetEnforce
	activateBudget(t, s, cfg)
	lim := cfg.EncryptedState.ErrorBudget
	ctx := t.Context()
	count := func(e service.BudgetTerminal, base int64) {
		_, err := s.CountBudgetTerminal(ctx, e, lim, base)
		require.NoError(t, err)
	}
	status := func(g int64) service.BudgetStatus {
		st, err := s.ReadBudget(ctx, g, lim, nil)
		require.NoError(t, err)
		return st
	}
	const group = 11
	check, child := opaquestate.ActionCompactionRefused, opaquestate.ActionCurrentTaskRefused
	gb := opaquestate.BehaviorGrokCompactTerminal
	ok, err := s.CheckBudgetChange(ctx, []resilience.BudgetExpansion{{GroupID: group, Behavior: gb}}, service.BudgetApproval{Actor: 1, Record: 11})
	require.NoError(t, err)
	require.True(t, ok)
	count(terminalFixture(at.Add(-168*time.Hour), group, check), 10)
	count(terminalFixture(at.Add(-167*time.Hour), group, check, child), 10)
	st := status(group)
	require.EqualValues(t, 1, st.Total)
	require.Nil(t, st.Behaviors[child.Behavior().String()].Lock)
	count(terminalFixture(at, group, child), 10)
	st = status(group)
	require.EqualValues(t, 2, st.Total)
	require.EqualValues(t, 2, st.Behaviors[child.Behavior().String()].Count)
	for _, b := range []opaquestate.Behavior{gb, child.Behavior(), check.Behavior()} {
		require.Equal(t, "group_share", st.Behaviors[b.String()].Lock.Reason)
	}
	require.Zero(t, st.Behaviors[gb.String()].Count)
	lim.MaxChildTerminalPerGroup = 2
	for i := 0; i < 3; i++ {
		count(terminalFixture(at, 12, child), 0)
	}
	require.Equal(t, "child_terminal", status(12).Behaviors[child.Behavior().String()].Lock.Reason)
	lim.MaxNewVisiblePerGroup = 0
	count(terminalFixture(at, 13, opaquestate.ActionGeminiCorruptedRefused), 0)
	corrupt := status(13).Behaviors[opaquestate.BehaviorGeminiCorruptedSignature.String()]
	require.EqualValues(t, 1, corrupt.Count)
	require.Nil(t, corrupt.Lock)
}

func TestErrorBudgetRedisConcurrencyAndGrants(t *testing.T) {
	bin, err := exec.LookPath("redis-server")
	if err != nil {
		t.Skip("redis-server unavailable")
	}
	dir := t.TempDir()
	// Darwin limits Unix socket paths to 104 bytes; the temporary directory
	// supplied by the test runner may already exceed that length.
	socket := filepath.Join("/tmp", "budget-"+uuid.NewString()+".sock")
	cmd := exec.Command(bin, "--port", "0", "--unixsocket", socket, "--dir", dir, "--save", "", "--appendonly", "no")
	require.NoError(t, cmd.Start())
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait(); _ = os.Remove(socket) })
	opt := redis.Options{Network: "unix", Addr: socket}
	db := budgetTestClient(t, opt)
	require.Eventually(t, func() bool { return db.Ping(t.Context()).Err() == nil }, 3*time.Second, 20*time.Millisecond)
	cfg := budgetTestState(t)
	now := time.Now()
	g := resilience.LossyGrant{GroupID: 7, Category: resilience.LossyGrantCompactionOmit, Version: 3, MaxCount: 3, ExpiresAt: now.Add(time.Hour), Reviewer: "tester", EndCondition: "review"}
	cfg.EncryptedState.LossyGrants = []resilience.LossyGrant{g}
	mode := resilience.CompactionOmit
	cfg.EncryptedState.GroupOverrides[g.GroupID] = resilience.EncryptedStateOverride{CompactionOnReject: &mode}
	cfg.EncryptedState.ErrorBudget.Mode = resilience.ErrorBudgetEnforce
	first, ok := NewResilienceStore(db).(*resilienceStore)
	require.True(t, ok)
	second, ok := NewResilienceStore(budgetTestClient(t, opt)).(*resilienceStore)
	require.True(t, ok)
	stores := []*resilienceStore{first, second}
	activateBudget(t, first, cfg)
	e := terminalFixture(now, 7, opaquestate.ActionCompactionNotice)
	var wg sync.WaitGroup
	var wins, failures atomic.Int64
	for i := 0; i < 32; i++ {
		wg.Add(1)
		go func(s *resilienceStore) {
			defer wg.Done()
			if _, err := s.CountBudgetTerminal(t.Context(), e, cfg.EncryptedState.ErrorBudget, 0); err != nil {
				failures.Add(1)
			}
			taken, err := (&gatewayCache{rdb: s.rdb}).TakeLossyGrantUse(t.Context(), g)
			if err != nil {
				failures.Add(1)
			}
			if taken {
				wins.Add(1)
			}
		}(stores[i%2])
	}
	wg.Wait()
	require.Zero(t, failures.Load())
	require.Zero(t, wins.Load())
	st, err := stores[0].ReadBudget(t.Context(), 7, cfg.EncryptedState.ErrorBudget, cfg.EncryptedState.LossyGrants)
	require.NoError(t, err)
	require.EqualValues(t, 1, st.Total)
	require.Zero(t, st.GrantRemaining["compaction_omit:v3"])
	decision := cfg.EncryptedStateFor(7, "").CompactionOnRejectAt(now)
	cache := &gatewayCache{rdb: db}
	allowed, err := cache.TakeLossyGrantUse(t.Context(), decision.Grant)
	require.NoError(t, err)
	require.False(t, allowed)
	require.Equal(t, resilience.CompactionInformThenOmit, decision.WithoutGrant().Mode)
	require.Equal(t, resilience.CompactionInformThenOmit, cfg.EncryptedStateFor(7, "").CompactionOnRejectAt(g.ExpiresAt).Mode)
	require.NoError(t, db.Close())
	allowed, err = cache.TakeLossyGrantUse(context.Background(), g)
	require.NoError(t, err)
	require.False(t, allowed)
}

func TestErrorBudgetStoredGrantCannotSpendAfterPolicyOrModeChange(t *testing.T) {
	ctx := t.Context()
	cfg := budgetTestState(t)
	pg := newObservationPostgres(t)
	_, err := pg.ExecContext(ctx, "CREATE TABLE settings (id BIGSERIAL PRIMARY KEY, key TEXT UNIQUE NOT NULL, value TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL)")
	require.NoError(t, err)
	repo := NewSettingRepository(ent.NewClient(ent.Driver(entsql.OpenDB(dialect.Postgres, pg))))
	mr := miniredis.RunT(t)
	db := budgetTestClient(t, redis.Options{Addr: mr.Addr()})
	svc := service.NewResilienceService(repo, NewResilienceStore(db))
	cache := &gatewayCache{rdb: db}
	approval := service.BudgetApproval{BothColors: true, Actor: 1, Record: 7}
	save := func(next resilience.Settings) resilience.Settings {
		t.Helper()
		stored, err := svc.UpdateSettingsWithBudgetApproval(ctx, next, approval)
		require.NoError(t, err)
		raw, err := repo.GetValue(ctx, resilience.SettingKey)
		require.NoError(t, err)
		durable, err := resilience.Parse(raw)
		require.NoError(t, err)
		require.Equal(t, stored, durable)
		return stored
	}
	cfg.EncryptedState.ErrorBudget.Mode = resilience.ErrorBudgetEnforce
	cfg = save(cfg)
	omit := resilience.CompactionOmit
	g := resilience.LossyGrant{GroupID: 7, Category: resilience.LossyGrantCompactionOmit, Version: 3, MaxCount: 1, ExpiresAt: time.Now().UTC().Truncate(time.Second).Add(time.Hour), Reviewer: "tester", EndCondition: "review"}
	cfg.EncryptedState.LossyGrants = []resilience.LossyGrant{g}
	cfg.EncryptedState.GroupOverrides[7] = resilience.EncryptedStateOverride{CompactionOnReject: &omit}
	old := save(cfg)
	const counter = "xy:enc:lossygrant:7:compaction_omit:3"
	// A previous release could have published an available debit. Even a
	// still-open manifest and a stale snapshot cannot authorize this entry.
	require.NoError(t, db.HSet(ctx, grantManifest, counter, fmt.Sprintf("1:%d:0", g.ExpiresAt.UnixMilli())).Err())
	require.NoError(t, db.Set(ctx, counter, 0, 0).Err())
	assertDenied := func() {
		t.Helper()
		allowed, err := cache.TakeLossyGrantUse(ctx, g)
		require.NoError(t, err)
		require.False(t, allowed)
	}
	assertDenied()
	next := old.Clone()
	fail := resilience.CompactionFail
	next.EncryptedState.GroupOverrides[7] = resilience.EncryptedStateOverride{CompactionOnReject: &fail}
	protected := save(next)
	require.Equal(t, fail, protected.EncryptedStateFor(7, "").CompactionOnRejectAt(time.Now()).Mode)
	resilience.Publish(old)
	assertDenied()
	resilience.Publish(protected)
	next = save(old)
	// Model the last permitted debit made before upgrading, then eviction.
	require.NoError(t, db.Set(ctx, counter, 1, 0).Err())
	require.EqualValues(t, 1, db.Del(ctx, counter).Val())
	next.EncryptedState.ErrorBudget.Mode = resilience.ErrorBudgetObserve
	next = save(next)
	next.EncryptedState.ErrorBudget.Mode = resilience.ErrorBudgetEnforce
	next = save(next)
	require.Equal(t, []resilience.LossyGrant{g}, next.EncryptedState.LossyGrants)
	assertDenied()
	require.Zero(t, db.Exists(ctx, counter).Val())
}

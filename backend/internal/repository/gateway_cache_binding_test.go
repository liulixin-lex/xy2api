package repository

import (
	"context"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/google/uuid"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
)

func TestStickyBindingGenerationConcurrentCommit(t *testing.T) {
	addr := os.Getenv("SCHEDULING_TEST_REDIS_ADDR")
	if addr == "" {
		addr = miniredis.RunT(t).Addr()
	}
	one := redis.NewClient(&redis.Options{Addr: addr})
	two := redis.NewClient(&redis.Options{Addr: addr})
	ctx := context.Background()
	const group = int64(-1020)
	key := "openai:v2:generation:" + uuid.NewString()
	t.Cleanup(func() { _ = one.Del(ctx, sessionBindingKeys(group, key)...).Err(); _ = one.Close(); _ = two.Close() })
	first, second := &gatewayCache{rdb: one}, &gatewayCache{rdb: two}
	require.NoError(t, first.SetSessionAccountID(ctx, group, key, 1, time.Hour))
	snapshot, err := first.GetSessionBinding(ctx, group, key)
	require.NoError(t, err)
	other, err := second.GetSessionBinding(ctx, group, key)
	require.NoError(t, err)
	require.Equal(t, snapshot, other)
	start := make(chan struct{})
	var wg sync.WaitGroup
	var changed [2]service.BindingCommitResult
	var errs [2]error
	for i, cache := range []*gatewayCache{first, second} {
		wg.Add(1)
		go func(i int, cache *gatewayCache) {
			defer wg.Done()
			<-start
			changed[i], errs[i] = cache.CommitSessionBinding(ctx, group, key, snapshot, int64(i+2), time.Hour, service.BindingCommitOptions{})
		}(i, cache)
	}
	close(start)
	wg.Wait()
	require.NoError(t, errs[0])
	require.NoError(t, errs[1])
	require.ElementsMatch(t, []service.BindingCommitStatus{service.BindingCommitted, service.BindingChanged}, []service.BindingCommitStatus{changed[0].Status, changed[1].Status}, "only one completion may commit the captured generation")
	winner, loser := changed[0], changed[1]
	if loser.Status == service.BindingCommitted {
		winner, loser = loser, winner
	}
	require.Equal(t, snapshot.Generation, winner.ObservedGen)
	require.NotEmpty(t, winner.NewGen)
	require.Equal(t, winner.NewGen, loser.ObservedGen)
	require.Empty(t, loser.NewGen)
	current, err := first.GetSessionBinding(ctx, group, key)
	require.NoError(t, err)
	require.NotEqual(t, snapshot.Generation, current.Generation)
	ok, err := second.CommitSessionBinding(ctx, group, key, current, 1, time.Hour, service.BindingCommitOptions{})
	require.NoError(t, err)
	require.Equal(t, service.BindingCommitted, ok.Status)
	ok, err = first.CommitSessionBinding(ctx, group, key, snapshot, 4, time.Hour, service.BindingCommitOptions{})
	require.NoError(t, err)
	require.Equal(t, service.BindingChanged, ok.Status, "A -> B -> A must reject the old completion")
	beforeDelete, err := first.GetSessionBinding(ctx, group, key)
	require.NoError(t, err)
	require.NoError(t, first.DeleteSessionAccountID(ctx, group, key))
	_, err = first.ClaimSessionAccountID(ctx, group, key, 1, time.Hour, true)
	require.NoError(t, err)
	ok, err = second.CommitSessionBinding(ctx, group, key, beforeDelete, 4, time.Hour, service.BindingCommitOptions{})
	require.NoError(t, err)
	require.Equal(t, service.BindingChanged, ok.Status, "recreation must invalidate outstanding completions")
}

func TestStickyBindingGenerationExpiresWithBinding(t *testing.T) {
	fixture := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: fixture.Addr()})
	t.Cleanup(func() { _ = client.Close() })
	cache := &gatewayCache{rdb: client}
	ctx := context.Background()
	const group = int64(7)
	const key = "openai:v2:expiry"
	require.NoError(t, cache.SetSessionAccountID(ctx, group, key, 1, time.Minute))
	old, err := cache.GetSessionBinding(ctx, group, key)
	require.NoError(t, err)
	require.NoError(t, cache.RefreshSessionTTL(ctx, group, key, time.Hour))
	fixture.FastForward(2 * time.Minute)
	current, err := cache.GetSessionBinding(ctx, group, key)
	require.NoError(t, err)
	require.Equal(t, old, current)
	fixture.FastForward(time.Hour)
	_, err = cache.GetSessionBinding(ctx, group, key)
	require.ErrorIs(t, err, service.ErrStickySessionNotFound)
	created, err := cache.SetSessionAccountIDIfAbsent(ctx, group, key, 1, time.Hour)
	require.NoError(t, err)
	require.True(t, created)
	ok, err := cache.CommitSessionBinding(ctx, group, key, old, 2, time.Hour, service.BindingCommitOptions{})
	require.NoError(t, err)
	require.Equal(t, service.BindingChanged, ok.Status)
}

func TestSessionAvoidNeverShortensExistingFailureMemory(t *testing.T) {
	fixture := miniredis.RunT(t)
	one := redis.NewClient(&redis.Options{Addr: fixture.Addr()})
	two := redis.NewClient(&redis.Options{Addr: fixture.Addr()})
	t.Cleanup(func() { _ = one.Close(); _ = two.Close() })
	first, second := NewResilienceStore(one), NewResilienceStore(two)
	ctx := context.Background()
	const session = "synthetic-avoid"
	require.NoError(t, first.AddSessionAvoid(ctx, 7, session, 1, 10*time.Minute))
	key := sessionKey(resilienceSessionAvoidPrefix, 7, session)
	original := one.ZScore(ctx, key, "1").Val()
	require.NoError(t, second.AddSessionAvoid(ctx, 7, session, 1, 2*time.Minute))
	require.Equal(t, original, one.ZScore(ctx, key, "1").Val(), "same target keeps its longer deadline")
	require.NoError(t, second.AddSessionAvoid(ctx, 7, session, 2, 2*time.Minute))
	require.Greater(t, one.PTTL(ctx, key).Val(), 9*time.Minute, "another target cannot shorten the set lifetime")
	avoid, err := second.SessionAvoid(ctx, 7, session)
	require.NoError(t, err)
	require.Contains(t, avoid, int64(1))
	require.Contains(t, avoid, int64(2))
}

func TestStickyBindingGenerationAdoptsExistingScalar(t *testing.T) {
	client := redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr()})
	t.Cleanup(func() { _ = client.Close() })
	cache := &gatewayCache{rdb: client}
	ctx := context.Background()
	const session = "openai:legacy-synthetic"
	require.NoError(t, client.Set(ctx, buildSessionKey(7, session), 101, time.Minute).Err())
	expected, err := cache.GetSessionBinding(ctx, 7, session)
	require.NoError(t, err)
	require.EqualValues(t, 101, expected.AccountID)
	require.NotEmpty(t, expected.Generation)
	require.Equal(t, "101", client.Get(ctx, buildSessionKey(7, session)).Val(), "scalar owner format remains readable")
	changed, err := cache.CommitSessionBinding(ctx, 7, session, expected, 102, time.Minute, service.BindingCommitOptions{})
	require.NoError(t, err)
	require.Equal(t, service.BindingCommitted, changed.Status)
}

func TestStickyBindingGenerationFencesLateFailure(t *testing.T) {
	addr := os.Getenv("SCHEDULING_TEST_REDIS_ADDR")
	if addr == "" {
		addr = miniredis.RunT(t).Addr()
	}
	first := redis.NewClient(&redis.Options{Addr: addr})
	second := redis.NewClient(&redis.Options{Addr: addr})
	ctx := context.Background()
	const group = int64(-1022)
	key := "openai:" + uuid.NewString()
	session := "sticky_change:" + uuid.NewString()
	avoidKey := sessionKey(resilienceSessionAvoidPrefix, group, session)
	writtenKey := sessionKey(resilienceSessionAvoidWrittenPrefix, group, session)
	t.Cleanup(func() {
		_ = first.Del(ctx, append(sessionBindingKeys(group, key), avoidKey, writtenKey)...).Err()
		_ = first.Close()
		_ = second.Close()
	})
	one, two := &gatewayCache{rdb: first}, &gatewayCache{rdb: second}
	require.NoError(t, one.SetSessionAccountID(ctx, group, key, 100, time.Hour))
	expected, err := one.GetSessionBinding(ctx, group, key)
	require.NoError(t, err)
	changed, err := two.CommitSessionBinding(ctx, group, key, expected, 101, time.Hour, service.BindingCommitOptions{})
	require.NoError(t, err)
	require.Equal(t, service.BindingCommitted, changed.Status)
	recorded, err := one.RecordSessionBindingFailure(ctx, group, key, session, expected, 101, 2*time.Minute)
	require.NoError(t, err)
	require.Zero(t, recorded, "an older failure cannot avoid a newly successful binding")
	require.Zero(t, first.Exists(ctx, avoidKey, writtenKey).Val())
	latest, err := two.GetSessionBinding(ctx, group, key)
	require.NoError(t, err)
	recorded, err = two.RecordSessionBindingFailure(ctx, group, key, session, latest, 102, 2*time.Minute)
	require.NoError(t, err)
	require.Positive(t, recorded)
	avoided, err := NewResilienceStore(first).SessionAvoid(ctx, group, session)
	require.NoError(t, err)
	require.Contains(t, avoided, int64(102))
}

func TestStickyFirstBindingCannotOverwriteConcurrentSuccess(t *testing.T) {
	addr := os.Getenv("SCHEDULING_TEST_REDIS_ADDR")
	if addr == "" {
		addr = miniredis.RunT(t).Addr()
	}
	one := redis.NewClient(&redis.Options{Addr: addr})
	two := redis.NewClient(&redis.Options{Addr: addr})
	ctx := context.Background()
	key := "openai:v2:first:" + uuid.NewString()
	legacy := "openai:legacy:" + uuid.NewString()
	keys := append(sessionBindingKeys(7, key), sessionBindingKeys(7, legacy)...)
	t.Cleanup(func() { _ = one.Del(ctx, keys...).Err(); _ = one.Close(); _ = two.Close() })
	first, second := &gatewayCache{rdb: one}, &gatewayCache{rdb: two}
	var changed [2]service.BindingCommitResult
	var errs [2]error
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, cache := range []*gatewayCache{first, second} {
		wg.Add(1)
		go func(i int, cache *gatewayCache) {
			defer wg.Done()
			<-start
			changed[i], errs[i] = cache.CommitSessionBinding(ctx, 7, key, service.StickySessionBinding{}, int64(i+1), time.Hour, service.BindingCommitOptions{})
		}(i, cache)
	}
	close(start)
	wg.Wait()
	require.NoError(t, errs[0])
	require.NoError(t, errs[1])
	require.ElementsMatch(t, []service.BindingCommitStatus{service.BindingCommitted, service.BindingChanged}, []service.BindingCommitStatus{changed[0].Status, changed[1].Status}, "the first successful delivery establishes one owner")
	require.NoError(t, first.DeleteSessionAccountID(ctx, 7, key))
	expected, err := first.ResolveSessionBinding(ctx, 7, key, legacy, false)
	require.ErrorIs(t, err, service.ErrStickySessionNotFound)
	require.True(t, expected.BothKeysMissing)
	require.NoError(t, second.SetSessionAccountID(ctx, 7, legacy, 10, time.Hour))
	ok, err := first.CommitSessionBinding(ctx, 7, key, expected, 1, time.Hour, service.BindingCommitOptions{})
	require.NoError(t, err)
	require.Equal(t, service.BindingChanged, ok.Status, "a newly discovered legacy owner also prevents first-binding replacement")
}

func TestStickyBindingRefreshAndDeleteRequireObservedGeneration(t *testing.T) {
	fixture := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: fixture.Addr()})
	t.Cleanup(func() { _ = client.Close() })
	cache := &gatewayCache{rdb: client}
	ctx := context.Background()
	const group = int64(731)
	const key = "openai:synthetic-generation"
	require.NoError(t, cache.SetSessionAccountID(ctx, group, key, 11, time.Hour))
	observed, err := cache.GetSessionBinding(ctx, group, key)
	require.NoError(t, err)

	renewed, err := cache.RefreshSessionBinding(ctx, group, key, observed, time.Minute, false)
	require.NoError(t, err)
	require.True(t, renewed)
	current, err := cache.GetSessionBinding(ctx, group, key)
	require.NoError(t, err)
	require.Equal(t, observed, current, "same-owner renewal preserves its generation")

	committed, err := cache.CommitSessionBinding(ctx, group, key, current, 12, time.Hour, service.BindingCommitOptions{})
	require.NoError(t, err)
	require.Equal(t, service.BindingCommitted, committed.Status)

	renewed, err = cache.RefreshSessionBinding(ctx, group, key, observed, time.Hour, false)
	require.NoError(t, err)
	require.False(t, renewed, "a late same-owner renewal cannot refresh the replaced generation")
	deleted, err := cache.DeleteSessionBinding(ctx, group, key, observed)
	require.NoError(t, err)
	require.False(t, deleted, "a late owner deletion cannot remove the replacement")

	winner, err := cache.GetSessionBinding(ctx, group, key)
	require.NoError(t, err)
	committed, err = cache.CommitSessionBinding(ctx, group, key, winner, 11, time.Hour, service.BindingCommitOptions{})
	require.NoError(t, err)
	require.Equal(t, service.BindingCommitted, committed.Status)
	deleted, err = cache.DeleteSessionBinding(ctx, group, key, observed)
	require.NoError(t, err)
	require.False(t, deleted, "A-to-B-to-A rejects the first A generation")
}

func TestStickyBindingMissingAliasDoesNotAuthorizeCreate(t *testing.T) {
	fixture := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: fixture.Addr()})
	t.Cleanup(func() { _ = client.Close() })
	cache := &gatewayCache{rdb: client}
	ctx := context.Background()
	const group = int64(732)
	const primary, legacy = "openai:v2:synthetic-missing-primary", "openai:synthetic-legacy"
	require.NoError(t, cache.SetSessionAccountID(ctx, group, legacy, 22, time.Hour))
	expected, err := cache.ResolveSessionBinding(ctx, group, primary, legacy, false)
	require.ErrorIs(t, err, service.ErrStickySessionNotFound)
	require.False(t, expected.BothKeysMissing)
	require.Equal(t, legacy, expected.LegacyKey)
	result, err := cache.CommitSessionBinding(ctx, group, primary, expected, 33, time.Hour, service.BindingCommitOptions{CreateAlias: true})
	require.NoError(t, err)
	require.Equal(t, service.BindingChanged, result.Status)
	require.Equal(t, "22", client.Get(ctx, buildSessionKey(group, legacy)).Val())
	require.EqualValues(t, 0, client.Exists(ctx, buildSessionKey(group, primary)).Val())

	// Even if the old key now expires, this request never observed both missing.
	require.NoError(t, client.Del(ctx, sessionBindingKeys(group, legacy)...).Err())
	result, err = cache.CommitSessionBinding(ctx, group, primary, expected, 33, time.Hour, service.BindingCommitOptions{CreateAlias: true})
	require.NoError(t, err)
	require.Equal(t, service.BindingChanged, result.Status)
	require.Zero(t, client.Exists(ctx, buildSessionKey(group, primary)).Val())

	missing, err := cache.ResolveSessionBinding(ctx, group, "openai:v2:synthetic-empty", "openai:synthetic-empty-legacy", false)
	require.ErrorIs(t, err, service.ErrStickySessionNotFound)
	require.True(t, missing.BothKeysMissing)
	result, err = cache.CommitSessionBinding(ctx, group, "openai:v2:synthetic-empty", missing, 33, time.Hour, service.BindingCommitOptions{CreateAlias: true})
	require.NoError(t, err)
	require.Equal(t, service.BindingCommitted, result.Status)
	require.Equal(t, "33", client.Get(ctx, buildSessionKey(group, "openai:synthetic-empty-legacy")).Val())
}

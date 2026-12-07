//go:build unit

package repository

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"log/slog"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
)

func TestStickyRequestWriteOrdering(t *testing.T) {
	addr := os.Getenv("SCHEDULING_TEST_REDIS_ADDR")
	if addr == "" {
		addr = miniredis.RunT(t).Addr()
	}
	client := redis.NewClient(&redis.Options{Addr: addr})
	t.Cleanup(func() { _ = client.Close() })
	cache := &gatewayCache{rdb: client}
	gateway := service.NewGatewayService(nil, nil, nil, nil, nil, nil, nil, cache, &config.Config{}, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
	ctx := context.Background()
	group := int64(-1178)
	key := "session:" + uuid.NewString()
	t.Cleanup(func() { _ = client.Del(ctx, sessionBindingKeys(group, key)...).Err() })
	seed := func() { require.NoError(t, cache.SetSessionAccountID(ctx, group, key, 1, time.Minute)) }
	observe := func() context.Context {
		request := service.WithStickyBindingReads(ctx)
		owner, err := gateway.GetCachedSessionAccountID(request, &group, key)
		require.NoError(t, err)
		require.EqualValues(t, 1, owner)
		return request
	}
	verify := func(want int64) {
		owner, err := cache.GetSessionAccountID(ctx, group, key)
		require.NoError(t, err)
		require.Equal(t, want, owner)
	}
	for _, first := range []int64{2, 3} {
		seed()
		a, b := observe(), observe()
		require.NoError(t, gateway.BindStickySessionAfterProfitAdmission(a, &group, key, first))
		require.NoError(t, gateway.BindStickySessionAfterProfitAdmission(b, &group, key, 5-first))
		require.NoError(t, gateway.BindStickySession(b, &group, key, 1))
		verify(first)
	}
	t.Run("read error stays unwritable after recovery", func(t *testing.T) {
		require.NoError(t, client.Del(ctx, sessionBindingKeys(group, key)...).Err())
		require.NoError(t, client.LPush(ctx, buildSessionKey(group, key), "wrong-type").Err())
		request := service.WithStickyBindingReads(ctx)
		_, err := gateway.GetCachedSessionAccountID(request, &group, key)
		require.Error(t, err)
		require.NoError(t, client.Del(ctx, buildSessionKey(group, key)).Err())
		require.NoError(t, gateway.BindStickySessionAfterProfitAdmission(request, &group, key, 3))
		require.EqualValues(t, 0, client.Exists(ctx, sessionBindingKeys(group, key)...).Val())
	})
	t.Run("old writer in flight then drained", func(t *testing.T) {
		binary := os.Getenv("STICKY_LEGACY_WRITER")
		if binary == "" {
			t.Skip("set STICKY_LEGACY_WRITER to the writer built against the old revision")
		}
		seed()
		request, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		require.True(t, filepath.IsAbs(binary), "use the absolute path of the locally built baseline fixture")
		old := exec.CommandContext(request, binary, addr, fmt.Sprint(group), key, "1") // #nosec G702 -- opt-in test harness supplies the trusted baseline executable; fixture data is passed as argv.
		stdin, err := old.StdinPipe()
		require.NoError(t, err)
		stdout, err := old.StdoutPipe()
		require.NoError(t, err)
		old.Stderr = os.Stderr
		require.NoError(t, old.Start())
		defer func() {
			_ = stdin.Close()
			if old.ProcessState == nil {
				_ = old.Process.Kill()
				_ = old.Wait()
			}
		}()
		line, err := bufio.NewReader(stdout).ReadString('\n')
		require.NoError(t, err)
		require.Equal(t, "1\n", line)
		require.NoError(t, gateway.BindStickySessionAfterProfitAdmission(observe(), &group, key, 2))
		verify(2)
		_, err = fmt.Fprintln(stdin, "release")
		require.NoError(t, err)
		require.NoError(t, old.Wait())
		verify(1)

		// No old process remains. Both new requests see the same A, but
		// the late one cannot restore it after its peer has committed B.
		late, winner := observe(), observe()
		require.NoError(t, gateway.BindStickySessionAfterProfitAdmission(winner, &group, key, 2))
		require.NoError(t, gateway.BindStickySessionAfterProfitAdmission(late, &group, key, 1))
		verify(2)
	})
}

func TestStickyDisabledAliasGuardsOnlyCreation(t *testing.T) {
	fixture := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: fixture.Addr()})
	t.Cleanup(func() { _ = client.Close() })
	cache := &gatewayCache{rdb: client}
	gateway := service.NewOpenAIGatewayService(nil, nil, nil, nil, nil, nil, cache, &config.Config{}, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
	const seed = "synthetic-session"
	legacy := fmt.Sprintf("openai:%x", sha256.Sum256([]byte(seed)))
	ginCtx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ginCtx.Request = httptest.NewRequest("POST", "/v1/responses", nil)
	ginCtx.Request.Header.Set("session_id", seed)
	hash := gateway.GenerateExplicitSessionHash(ginCtx, nil)
	require.NotEmpty(t, hash)
	base := ginCtx.Request.Context()
	request := service.WithStickyBindingReads(base)
	require.NoError(t, cache.SetSessionAccountID(base, 0, legacy, 7, time.Minute))
	require.NoError(t, gateway.BindStickySession(request, nil, hash, 9))
	require.False(t, fixture.Exists(buildSessionKey(0, "openai:"+hash)))
	require.Equal(t, "7", client.Get(base, buildSessionKey(0, legacy)).Val())
	require.NoError(t, cache.DeleteSessionAccountID(base, 0, legacy))
	require.NoError(t, gateway.BindStickySession(request, nil, hash, 9))
	require.False(t, fixture.Exists(buildSessionKey(0, "openai:"+hash)), "the observed legacy-only miss cannot become a create")
	require.NoError(t, gateway.BindStickySession(service.WithStickyBindingReads(base), nil, hash, 9))
	require.Equal(t, "9", client.Get(base, buildSessionKey(0, "openai:"+hash)).Val())
	require.False(t, fixture.Exists(buildSessionKey(0, legacy)), "disabled dual-write leaves the alias absent")
}

func TestStickyV2AdmissionAfterReservationExpires(t *testing.T) {
	for _, winner := range []int64{0, 7, 9} {
		t.Run(fmt.Sprintf("new_owner_%d", winner), func(t *testing.T) {
			fixture := miniredis.RunT(t)
			client := redis.NewClient(&redis.Options{Addr: fixture.Addr()})
			t.Cleanup(func() { _ = client.Close() })
			cache := &gatewayCache{rdb: client}
			cfg := &config.Config{}
			cfg.Gateway.OpenAIWS.StickySessionTTLSeconds = 7200
			slots := service.NewConcurrencyService(NewConcurrencyCache(client, 15, 900))
			gateway := service.NewOpenAIGatewayService(nil, nil, nil, nil, nil, nil, cache, cfg, nil, slots, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
			const session, key = "v2:wait", "openai:v2:wait"
			ctx := context.Background()
			busy, err := slots.AcquireAccountSlot(ctx, 7, 1)
			require.NoError(t, err)
			require.True(t, busy.Acquired)
			require.NoError(t, gateway.BindStickySession(ctx, nil, session, 7))
			require.Equal(t, 30*time.Second, fixture.TTL(buildSessionKey(0, key)))
			waiter := service.WithFreshStickyBindingReads(ctx)
			require.NoError(t, gateway.BindStickySession(waiter, nil, session, 7))
			waiting, err := slots.AcquireAccountSlot(waiter, 7, 1)
			require.NoError(t, err)
			require.False(t, waiting.Acquired)
			fixture.FastForward(31 * time.Second)
			busy.ReleaseFunc()
			var before service.StickySessionBinding
			if winner != 0 {
				require.NoError(t, cache.SetSessionAccountID(ctx, 0, key, winner, time.Minute))
				var err error
				before, err = cache.GetSessionBinding(ctx, 0, key)
				require.NoError(t, err)
			}
			admitted, err := slots.AcquireAccountSlot(waiter, 7, 1)
			require.NoError(t, err)
			require.True(t, admitted.Acquired)
			defer admitted.ReleaseFunc()
			require.NoError(t, gateway.BindStickySessionAfterProfitAdmission(waiter, nil, session, 7))
			after, err := cache.GetSessionBinding(ctx, 0, key)
			require.NoError(t, err)
			if winner == 0 {
				require.EqualValues(t, 7, after.AccountID)
				require.Equal(t, 2*time.Hour, fixture.TTL(buildSessionKey(0, key)))
			} else {
				require.Equal(t, before, after)
				require.Equal(t, time.Minute, fixture.TTL(buildSessionKey(0, key)))
			}
		})
	}
}

func TestGroupStableSinceReadHasNoSideEffects(t *testing.T) {
	fixture := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: fixture.Addr()})
	t.Cleanup(func() { _ = client.Close() })
	store := NewResilienceStore(client)
	ctx := context.Background()
	since, err := store.GroupStableSince(ctx, 3)
	require.NoError(t, err)
	require.True(t, since.IsZero())
	require.Empty(t, fixture.Keys())
	first, err := store.MarkGroupStable(ctx, 3, time.Now())
	require.NoError(t, err)
	fixture.FastForward(time.Minute)
	key := resilienceGroupStablePrefix + "3"
	ttl := fixture.TTL(key)
	since, err = store.GroupStableSince(ctx, 3)
	require.NoError(t, err)
	require.Equal(t, first, since)
	require.Equal(t, ttl, fixture.TTL(key))
	require.NoError(t, store.MarkFallbackKey(ctx, 3, 7, time.Minute))
	sinceAfterMove, err := store.GroupStableSince(ctx, 3)
	require.NoError(t, err)
	require.True(t, sinceAfterMove.IsZero())
	cleared, err := store.ClearFallbackKeyIfStable(ctx, 3, 7, since)
	require.NoError(t, err)
	require.False(t, cleared, "a concurrent primary failure cancels the return")
	remembered, err := store.FallbackKey(ctx, 3, 7)
	require.NoError(t, err)
	require.True(t, remembered)
	recovered, err := store.MarkGroupStable(ctx, 3, time.Now().Add(time.Minute))
	require.NoError(t, err)
	type outcome struct {
		cleared bool
		err     error
	}
	results := make(chan outcome, 2)
	for range 2 {
		go func() {
			won, err := NewResilienceStore(client).ClearFallbackKeyIfStable(ctx, 3, 7, recovered)
			results <- outcome{won, err}
		}()
	}
	firstReturn, secondReturn := <-results, <-results
	require.NoError(t, firstReturn.err)
	require.NoError(t, secondReturn.err)
	require.NotEqual(t, firstReturn.cleared, secondReturn.cleared, "only the instance deleting membership counts and logs a return")
	require.NoError(t, store.RefreshFallbackKey(ctx, 3, 7, time.Minute))
	remembered, err = store.FallbackKey(ctx, 3, 7)
	require.NoError(t, err)
	require.False(t, remembered, "a late healthy refresh cannot undo a completed return")
}

type fallbackTestAccounts struct {
	service.AccountRepository
	primary int64
	healthy bool
}

func (a fallbackTestAccounts) ListByGroup(_ context.Context, id int64) ([]service.Account, error) {
	if id == a.primary && !a.healthy {
		return nil, nil
	}
	return []service.Account{{ID: 1, Platform: service.PlatformOpenAI, Status: service.StatusActive, Schedulable: true}}, nil
}

type fallbackTestGroups struct {
	service.GroupRepository
}

func (fallbackTestGroups) GetByIDLite(_ context.Context, id int64) (*service.Group, error) {
	return &service.Group{ID: id, Platform: service.PlatformOpenAI, Status: service.StatusActive}, nil
}

// Hold both instances after they observed the same stable window.
type concurrentReturnStore struct {
	service.ResilienceStore
	ready   chan struct{}
	release chan struct{}
}

func (s concurrentReturnStore) ClearFallbackKeyIfStable(ctx context.Context, g, k int64, since time.Time) (bool, error) {
	s.ready <- struct{}{}
	<-s.release
	return s.ResilienceStore.ClearFallbackKeyIfStable(ctx, g, k, since)
}
func TestAvailabilityFallbackConcurrentReturn(t *testing.T) {
	ctx := context.Background()
	client := redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr()})
	t.Cleanup(func() { _ = client.Close() })
	store := concurrentReturnStore{NewResilienceStore(client), make(chan struct{}, 2), make(chan struct{})}
	primary := time.Now().UnixNano()
	fallback := primary + 1
	key := &service.APIKey{ID: 7, GroupID: &primary, Group: &service.Group{ID: primary, Platform: service.PlatformOpenAI, Status: service.StatusActive, AvailabilityFallbackGroupID: &fallback}}
	require.NoError(t, store.MarkFallbackKey(ctx, primary, key.ID, time.Hour))
	_, err := store.MarkGroupStable(ctx, primary, time.Now().Add(-time.Hour))
	require.NoError(t, err)
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	result := make(chan *service.Group, 2)
	for range 2 {
		instance := service.NewResilienceService(nil, store)
		instance.ConfigureFallbackGroups(fallbackTestAccounts{primary: primary, healthy: true}, fallbackTestGroups{})
		go func() { result <- instance.AvailabilityFallbackGroup(ctx, key) }()
	}
	for range 2 {
		select {
		case <-store.ready:
		case <-time.After(5 * time.Second):
			close(store.release)
			t.Fatal("both instances must observe the membership before deletion")
		}
	}
	close(store.release)
	require.Nil(t, <-result)
	require.Nil(t, <-result)
	require.Equal(t, 1, strings.Count(logs.String(), "msg=resilience.fallback_return "))
	var returns int64
	for _, row := range resilience.Snapshot(time.Minute) {
		if row.Name == resilience.MetricFallbackReturn && row.GroupID == primary {
			returns += row.Count
		}
	}
	require.EqualValues(t, 1, returns)
}

func TestAvailabilityFallbackProcessRestart(t *testing.T) {
	addr := os.Getenv("SCHEDULING_TEST_REDIS_ADDR")
	if addr == "" {
		addr = miniredis.RunT(t).Addr()
	}
	client := redis.NewClient(&redis.Options{Addr: addr})
	t.Cleanup(func() { _ = client.Close() })
	ctx := context.Background()
	store := NewResilienceStore(client)
	primary := time.Now().UnixNano()
	restarted := os.Getenv("STICKY_TEST_MOVED_GROUP")
	if restarted != "" {
		var err error
		primary, err = strconv.ParseInt(restarted, 10, 64)
		require.NoError(t, err)
	}
	fallback := primary + 1
	gw := service.NewResilienceService(nil, store)
	gw.ConfigureFallbackGroups(fallbackTestAccounts{primary: primary, healthy: restarted != ""}, fallbackTestGroups{})
	key := &service.APIKey{ID: 7, GroupID: &primary, Group: &service.Group{ID: primary, Platform: service.PlatformOpenAI, Status: service.StatusActive, AvailabilityFallbackGroupID: &fallback}}
	if restarted != "" {
		got := gw.AvailabilityFallbackGroup(ctx, key)
		if os.Getenv("STICKY_TEST_STABLE") == "yes" {
			require.Nil(t, got, "return only after the shared window")
		} else {
			require.NotNil(t, got, "a fresh process has no local move history")
			require.Equal(t, fallback, got.ID)
		}
		return
	}
	stableKey := resilienceGroupStablePrefix + strconv.FormatInt(primary, 10)
	t.Cleanup(func() { _ = client.Del(ctx, stableKey, resilienceFallbackKey(primary, key.ID)).Err() })
	require.NotNil(t, gw.AvailabilityFallbackGroup(ctx, key), "the first process moved the key")
	for _, stable := range []string{"no", "yes"} {
		if stable == "yes" {
			since, err := store.GroupStableSince(ctx, primary)
			require.NoError(t, err)
			require.False(t, since.IsZero(), "recovery started in the second process")
			// Advance only the isolated test group's recovery start.
			require.NoError(t, client.Set(ctx, stableKey, since.Add(-24*time.Hour).UnixMilli(), time.Hour).Err())
		}
		executable, err := os.Executable()
		require.NoError(t, err)
		probe := exec.CommandContext(t.Context(), executable, "-test.run=^TestAvailabilityFallbackProcessRestart$") // #nosec G702 -- run this same test binary with a fixed test selector.
		probe.Env = append(os.Environ(), "SCHEDULING_TEST_REDIS_ADDR="+addr, "STICKY_TEST_MOVED_GROUP="+strconv.FormatInt(primary, 10), "STICKY_TEST_STABLE="+stable)
		out, err := probe.CombinedOutput()
		require.NoError(t, err, "%s", out)
		remembered, err := store.FallbackKey(ctx, primary, key.ID)
		require.NoError(t, err)
		require.Equal(t, stable == "no", remembered)
	}
}

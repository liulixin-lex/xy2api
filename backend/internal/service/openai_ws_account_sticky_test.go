package service

import (
	"context"
	"maps"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
)

func TestOpenAIGatewayService_SelectAccountByPreviousResponseID_Hit(t *testing.T) {
	ctx := context.Background()
	groupID := int64(23)
	account := Account{
		ID:          2,
		Platform:    PlatformOpenAI,
		Type:        AccountTypeAPIKey,
		Status:      StatusActive,
		Schedulable: true,
		Concurrency: 2,
		Extra: map[string]any{
			"openai_apikey_responses_websockets_v2_enabled": true,
		},
	}
	cache := &stubGatewayCache{}
	store := NewOpenAIWSStateStore(cache)
	cfg := newOpenAIWSV2TestConfig()

	svc := &OpenAIGatewayService{
		accountRepo:        stubOpenAIAccountRepo{accounts: []Account{account}},
		cache:              cache,
		cfg:                cfg,
		concurrencyService: NewConcurrencyService(stubConcurrencyCache{}),
		openaiWSStateStore: store,
	}

	require.NoError(t, store.BindResponseAccount(ctx, groupID, "resp_prev_1", account.ID, time.Hour))

	selection, err := svc.SelectAccountByPreviousResponseID(ctx, &groupID, "resp_prev_1", "gpt-5.1", nil, false)
	require.NoError(t, err)
	require.NotNil(t, selection)
	require.NotNil(t, selection.Account)
	require.Equal(t, account.ID, selection.Account.ID)
	require.True(t, selection.Acquired)
	if selection.ReleaseFunc != nil {
		selection.ReleaseFunc()
	}
}

func TestOpenAIGatewayService_SelectAccountByPreviousResponseID_QuotaAutoPausedMiss(t *testing.T) {
	ctx := context.Background()
	groupID := int64(23)
	account := Account{
		ID:          77,
		Platform:    PlatformOpenAI,
		Type:        AccountTypeAPIKey,
		Status:      StatusActive,
		Schedulable: true,
		Concurrency: 2,
		Extra: map[string]any{
			"openai_apikey_responses_websockets_v2_enabled": true,
			"codex_5h_used_percent":                         96.0,
			"auto_pause_5h_threshold":                       0.95,
		},
	}
	cache := &stubGatewayCache{}
	store := NewOpenAIWSStateStore(cache)
	cfg := newOpenAIWSV2TestConfig()
	svc := &OpenAIGatewayService{
		accountRepo:        stubOpenAIAccountRepo{accounts: []Account{account}},
		cache:              cache,
		cfg:                cfg,
		concurrencyService: NewConcurrencyService(stubConcurrencyCache{}),
		openaiWSStateStore: store,
	}

	require.NoError(t, store.BindResponseAccount(ctx, groupID, "resp_prev_quota", account.ID, time.Hour))

	selection, err := svc.SelectAccountByPreviousResponseID(ctx, &groupID, "resp_prev_quota", "gpt-5.1", nil, false)
	require.NoError(t, err)
	require.Nil(t, selection, "超过 5h 配额阈值的账号不应继续命中 previous_response_id 粘连")

	// Auto-pause is transient, so the binding is preserved: the chain can resume on the
	// same account once the quota window resets.
	boundAccountID, getErr := store.GetResponseAccount(ctx, groupID, "resp_prev_quota")
	require.NoError(t, getErr)
	require.Equal(t, account.ID, boundAccountID)
}

func TestOpenAIGatewayService_SelectAccountByPreviousResponseID_RateLimitedMiss(t *testing.T) {
	ctx := context.Background()
	groupID := int64(23)
	rateLimitedUntil := time.Now().Add(30 * time.Minute)
	account := Account{
		ID:               12,
		Platform:         PlatformOpenAI,
		Type:             AccountTypeAPIKey,
		Status:           StatusActive,
		Schedulable:      true,
		Concurrency:      1,
		RateLimitResetAt: &rateLimitedUntil,
		Extra: map[string]any{
			"openai_apikey_responses_websockets_v2_enabled": true,
		},
	}
	cache := &stubGatewayCache{}
	store := NewOpenAIWSStateStore(cache)
	cfg := newOpenAIWSV2TestConfig()
	svc := &OpenAIGatewayService{
		accountRepo:        stubOpenAIAccountRepo{accounts: []Account{account}},
		cache:              cache,
		cfg:                cfg,
		concurrencyService: NewConcurrencyService(stubConcurrencyCache{}),
		openaiWSStateStore: store,
	}

	require.NoError(t, store.BindResponseAccount(ctx, groupID, "resp_prev_rl", account.ID, time.Hour))

	selection, err := svc.SelectAccountByPreviousResponseID(ctx, &groupID, "resp_prev_rl", "gpt-5.1", nil, false)
	require.NoError(t, err)
	require.Nil(t, selection, "限额中的账号不应继续命中 previous_response_id 粘连")
	boundAccountID, getErr := store.GetResponseAccount(ctx, groupID, "resp_prev_rl")
	require.NoError(t, getErr)
	require.Zero(t, boundAccountID)
}

func TestOpenAIGatewayService_SelectAccountByPreviousResponseID_DBRuntimeRecheckRateLimitedMiss(t *testing.T) {
	ctx := context.Background()
	groupID := int64(24)
	rateLimitedUntil := time.Now().Add(30 * time.Minute)
	staleAccount := &Account{
		ID:          13,
		Platform:    PlatformOpenAI,
		Type:        AccountTypeAPIKey,
		Status:      StatusActive,
		Schedulable: true,
		Concurrency: 1,
		Extra: map[string]any{
			"openai_apikey_responses_websockets_v2_enabled": true,
		},
	}
	dbAccount := Account{
		ID:               13,
		Platform:         PlatformOpenAI,
		Type:             AccountTypeAPIKey,
		Status:           StatusActive,
		Schedulable:      true,
		Concurrency:      1,
		RateLimitResetAt: &rateLimitedUntil,
		Extra: map[string]any{
			"openai_apikey_responses_websockets_v2_enabled": true,
		},
	}
	cache := &stubGatewayCache{}
	store := NewOpenAIWSStateStore(cache)
	cfg := newOpenAIWSV2TestConfig()
	snapshotCache := &openAISnapshotCacheStub{
		accountsByID: map[int64]*Account{dbAccount.ID: staleAccount},
	}
	svc := &OpenAIGatewayService{
		accountRepo:        stubOpenAIAccountRepo{accounts: []Account{dbAccount}},
		cache:              cache,
		cfg:                cfg,
		concurrencyService: NewConcurrencyService(stubConcurrencyCache{}),
		openaiWSStateStore: store,
		schedulerSnapshot:  &SchedulerSnapshotService{cache: snapshotCache},
	}

	require.NoError(t, store.BindResponseAccount(ctx, groupID, "resp_prev_db_rl", dbAccount.ID, time.Hour))

	selection, err := svc.SelectAccountByPreviousResponseID(ctx, &groupID, "resp_prev_db_rl", "gpt-5.1", nil, false)
	require.NoError(t, err)
	require.Nil(t, selection, "DB 中已限流的账号不应继续命中 previous_response_id 粘连")
	boundAccountID, getErr := store.GetResponseAccount(ctx, groupID, "resp_prev_db_rl")
	require.NoError(t, getErr)
	require.Zero(t, boundAccountID)
}

func TestOpenAIGatewayService_SelectAccountByPreviousResponseID_Excluded(t *testing.T) {
	ctx := context.Background()
	groupID := int64(23)
	account := Account{
		ID:          8,
		Platform:    PlatformOpenAI,
		Type:        AccountTypeAPIKey,
		Status:      StatusActive,
		Schedulable: true,
		Concurrency: 1,
		Extra: map[string]any{
			"openai_apikey_responses_websockets_v2_enabled": true,
		},
	}
	cache := &stubGatewayCache{}
	store := NewOpenAIWSStateStore(cache)
	cfg := newOpenAIWSV2TestConfig()
	svc := &OpenAIGatewayService{
		accountRepo:        stubOpenAIAccountRepo{accounts: []Account{account}},
		cache:              cache,
		cfg:                cfg,
		concurrencyService: NewConcurrencyService(stubConcurrencyCache{}),
		openaiWSStateStore: store,
	}

	require.NoError(t, store.BindResponseAccount(ctx, groupID, "resp_prev_2", account.ID, time.Hour))

	selection, err := svc.SelectAccountByPreviousResponseID(ctx, &groupID, "resp_prev_2", "gpt-5.1", map[int64]struct{}{account.ID: {}}, false)
	require.NoError(t, err)
	require.Nil(t, selection)
}

func TestOpenAIGatewayService_SelectAccountByPreviousResponseID_APIKeyForceHTTPHit(t *testing.T) {
	ctx := context.Background()
	groupID := int64(23)
	account := Account{
		ID:          11,
		Platform:    PlatformOpenAI,
		Type:        AccountTypeAPIKey,
		Status:      StatusActive,
		Schedulable: true,
		Concurrency: 1,
		Extra: map[string]any{
			"openai_ws_force_http":            true,
			"responses_websockets_v2_enabled": true,
		},
	}
	cache := &stubGatewayCache{}
	store := NewOpenAIWSStateStore(cache)
	cfg := newOpenAIWSV2TestConfig()
	svc := &OpenAIGatewayService{
		accountRepo:        stubOpenAIAccountRepo{accounts: []Account{account}},
		cache:              cache,
		cfg:                cfg,
		concurrencyService: NewConcurrencyService(stubConcurrencyCache{}),
		openaiWSStateStore: store,
	}

	require.NoError(t, store.BindResponseAccount(ctx, groupID, "resp_prev_force_http", account.ID, time.Hour))

	selection, err := svc.SelectAccountByPreviousResponseID(ctx, &groupID, "resp_prev_force_http", "gpt-5.1", nil, false)
	require.NoError(t, err)
	require.NotNil(t, selection, "API-key HTTP continuation must retain the key/project that created the response")
	require.NotNil(t, selection.Account)
	require.Equal(t, account.ID, selection.Account.ID)
	if selection.ReleaseFunc != nil {
		selection.ReleaseFunc()
	}
}

func TestOpenAIGatewayService_SelectAccountByPreviousResponseID_OAuthForceHTTPIgnored(t *testing.T) {
	ctx := context.Background()
	groupID := int64(23)
	account := Account{
		ID:          12,
		Platform:    PlatformOpenAI,
		Type:        AccountTypeOAuth,
		Status:      StatusActive,
		Schedulable: true,
		Concurrency: 1,
		Extra: map[string]any{
			"openai_ws_force_http":            true,
			"responses_websockets_v2_enabled": true,
		},
	}
	cache := &stubGatewayCache{}
	store := NewOpenAIWSStateStore(cache)
	svc := &OpenAIGatewayService{
		accountRepo:        stubOpenAIAccountRepo{accounts: []Account{account}},
		cache:              cache,
		cfg:                newOpenAIWSV2TestConfig(),
		concurrencyService: NewConcurrencyService(stubConcurrencyCache{}),
		openaiWSStateStore: store,
	}

	require.NoError(t, store.BindResponseAccount(ctx, groupID, "resp_prev_oauth_force_http", account.ID, time.Hour))

	selection, err := svc.SelectAccountByPreviousResponseID(ctx, &groupID, "resp_prev_oauth_force_http", "gpt-5.1", nil, false)
	require.NoError(t, err)
	require.Nil(t, selection, "OAuth HTTP fallback cannot preserve WSv2 continuation state")
}

func TestOpenAIGatewayService_SelectAccountByPreviousResponseID_BusyKeepsSticky(t *testing.T) {
	ctx := context.Background()
	groupID := int64(23)
	accounts := []Account{
		{
			ID:          21,
			Platform:    PlatformOpenAI,
			Type:        AccountTypeAPIKey,
			Status:      StatusActive,
			Schedulable: true,
			Concurrency: 1,
			Priority:    0,
			Extra: map[string]any{
				"openai_apikey_responses_websockets_v2_enabled": true,
			},
		},
		{
			ID:          22,
			Platform:    PlatformOpenAI,
			Type:        AccountTypeAPIKey,
			Status:      StatusActive,
			Schedulable: true,
			Concurrency: 1,
			Priority:    9,
			Extra: map[string]any{
				"openai_apikey_responses_websockets_v2_enabled": true,
			},
		},
	}

	cache := &stubGatewayCache{}
	store := NewOpenAIWSStateStore(cache)
	cfg := newOpenAIWSV2TestConfig()
	cfg.Gateway.Scheduling.StickySessionMaxWaiting = 2
	cfg.Gateway.Scheduling.StickySessionWaitTimeout = 30 * time.Second

	concurrencyCache := stubConcurrencyCache{
		acquireResults: map[int64]bool{
			21: false, // previous_response 命中的账号繁忙
			22: true,  // 次优账号可用（若回退会命中）
		},
		waitCounts: map[int64]int{
			21: 999,
		},
	}

	svc := &OpenAIGatewayService{
		accountRepo:        stubOpenAIAccountRepo{accounts: accounts},
		cache:              cache,
		cfg:                cfg,
		concurrencyService: NewConcurrencyService(concurrencyCache),
		openaiWSStateStore: store,
	}

	require.NoError(t, store.BindResponseAccount(ctx, groupID, "resp_prev_busy", 21, time.Hour))

	selection, err := svc.SelectAccountByPreviousResponseID(ctx, &groupID, "resp_prev_busy", "gpt-5.1", nil, false)
	require.NoError(t, err)
	require.NotNil(t, selection)
	require.NotNil(t, selection.Account)
	require.Equal(t, int64(21), selection.Account.ID, "busy previous_response sticky account should remain selected")
	require.False(t, selection.Acquired)
	require.NotNil(t, selection.WaitPlan)
	require.Equal(t, int64(21), selection.WaitPlan.AccountID)
}

func TestOpenAIGatewayService_SelectAccountByPreviousResponseID_CapabilityMismatchKeepsSticky(t *testing.T) {
	ctx := context.Background()
	groupID := int64(25)
	account := Account{
		ID:          31,
		Platform:    PlatformOpenAI,
		Type:        AccountTypeAPIKey,
		Status:      StatusActive,
		Schedulable: true,
		Concurrency: 1,
		Credentials: map[string]any{
			"openai_capabilities": []any{"chat_completions"},
		},
		Extra: map[string]any{
			"openai_apikey_responses_websockets_v2_enabled": true,
		},
	}
	cache := &stubGatewayCache{}
	store := NewOpenAIWSStateStore(cache)
	cfg := newOpenAIWSV2TestConfig()
	svc := &OpenAIGatewayService{
		accountRepo:        stubOpenAIAccountRepo{accounts: []Account{account}},
		cache:              cache,
		cfg:                cfg,
		concurrencyService: NewConcurrencyService(stubConcurrencyCache{}),
		openaiWSStateStore: store,
	}

	require.NoError(t, store.BindResponseAccount(ctx, groupID, "resp_prev_capability", account.ID, time.Hour))

	selection, err := svc.selectAccountByPreviousResponseIDForCapability(
		ctx,
		&groupID,
		"resp_prev_capability",
		"text-embedding-3-small",
		nil,
		OpenAIEndpointCapabilityEmbeddings,
		false,
	)
	require.NoError(t, err)
	require.Nil(t, selection)
	boundAccountID, getErr := store.GetResponseAccount(ctx, groupID, "resp_prev_capability")
	require.NoError(t, getErr)
	require.Equal(t, account.ID, boundAccountID)
}

type wsStickyRenewCache struct {
	stubGatewayCache
	readErr    error
	generation string
	refreshed  time.Duration
}

func (c *wsStickyRenewCache) GetSessionBinding(ctx context.Context, group int64, key string) (StickySessionBinding, error) {
	if c.readErr != nil {
		return StickySessionBinding{}, c.readErr
	}
	id, err := c.GetSessionAccountID(ctx, group, key)
	if err != nil {
		return StickySessionBinding{}, err
	}
	return StickySessionBinding{AccountID: id, Generation: c.generation}, nil
}

func (c *wsStickyRenewCache) RefreshSessionBinding(ctx context.Context, group int64, key string, expected StickySessionBinding, ttl time.Duration, _ bool) (bool, error) {
	now, err := c.GetSessionBinding(ctx, group, key)
	if err != nil || now != expected {
		return false, err
	}
	c.refreshed = ttl
	return true, nil
}

func TestOpenAIWSStickyRenewalExtendsOnlyItsOwnBinding(t *testing.T) {
	groupID := int64(23)
	const session, key = "v2:ws-renew", "openai:v2:ws-renew"
	for _, row := range []struct {
		name      string
		owner     int64 // 0: no binding
		spillover bool
		rebound   bool
		want      time.Duration // 0: not renewed
	}{
		{name: "still owned", owner: 7, want: 2 * time.Hour},
		{name: "rebound elsewhere", owner: 8},
		{name: "A to B to A after admission", owner: 7, rebound: true},
		{name: "expired binding is not recreated"},
		{name: "spillover connection", owner: 7, spillover: true},
	} {
		t.Run(row.name, func(t *testing.T) {
			bindings := map[string]int64{}
			if row.owner > 0 {
				bindings[key] = row.owner
			}
			before := maps.Clone(bindings)
			cache := &wsStickyRenewCache{stubGatewayCache: stubGatewayCache{sessionBindings: bindings}, generation: "first"}
			cfg := &config.Config{}
			cfg.Gateway.OpenAIWS.StickySessionTTLSeconds = 7200
			svc := &OpenAIGatewayService{cache: cache, cfg: cfg}
			ctx := WithStickyBindingReads(context.Background())
			svc.stickyRead(ctx, &groupID, session)
			renewal := svc.NewOpenAIWSStickyRenewal(ctx, &groupID, session, 7, row.spillover)
			require.NoError(t, renewal.TurnSucceeded(context.Background(), 1))
			require.Empty(t, cache.refreshed, "renewal is throttled right after the admission bind")
			if row.rebound {
				require.NoError(t, cache.SetSessionAccountID(context.Background(), groupID, key, 8, time.Hour))
				require.NoError(t, cache.SetSessionAccountID(context.Background(), groupID, key, 7, time.Hour))
				cache.generation = "third"
			}
			if renewal != nil {
				renewal.renewedAt.Store(time.Now().Add(-openAIWSStickyRenewInterval).UnixNano())
			}
			require.NoError(t, renewal.TurnSucceeded(context.Background(), 1))
			if row.want > 0 {
				require.Equal(t, row.want, cache.refreshed)
			} else {
				require.Empty(t, cache.refreshed)
			}
			require.Equal(t, before, cache.sessionBindings, "renewal never writes a binding")
		})
	}
}

func TestOpenAIWSStickyRenewalRecoveryTiming(t *testing.T) {
	const key = "openai:v2:ws"
	ctx := WithStickyBindingReads(context.Background())
	cache := &wsStickyRenewCache{stubGatewayCache: stubGatewayCache{sessionBindings: map[string]int64{key: 7}}, generation: "one", readErr: context.DeadlineExceeded}
	svc := &OpenAIGatewayService{cache: cache}
	svc.stickyRead(ctx, nil, "v2:ws")
	r := svc.NewOpenAIWSStickyRenewal(ctx, nil, "v2:ws", 7, false)
	r.renewedAt.Store(0)
	succeed := func(turn int) {
		require.NoError(t, r.TurnSucceeded(ctx, turn))
	}
	cache.readErr = nil
	succeed(1)
	require.Zero(t, cache.refreshed)
	r.BeginTurn(2)
	succeed(2)
	require.Zero(t, cache.refreshed, "unknown admission waits for the next interval")
	r.renewedAt.Store(0)
	r.BeginTurn(3)
	succeed(3)
	require.Positive(t, cache.refreshed)
	cache.refreshed = 0
	r.renewedAt.Store(0)
	r.BeginTurn(4)
	cache.generation = "rebound"
	succeed(4)
	require.Zero(t, cache.refreshed)
	r.BeginTurn(5)
	succeed(4)
	require.Zero(t, cache.refreshed, "late completion cannot borrow the next turn's read")
	succeed(5)
	require.Positive(t, cache.refreshed)

	cache.refreshed = 0
	r.renewedAt.Store(0)
	r.BeginTurn(6)
	cache.readErr = context.DeadlineExceeded
	require.ErrorIs(t, r.TurnSucceeded(ctx, 6), context.DeadlineExceeded)
	require.Zero(t, cache.refreshed)
	cache.readErr = nil
	r.BeginTurn(7)
	succeed(7)
	require.Zero(t, cache.refreshed, "a transient read error keeps the normal interval")
	r.renewedAt.Store(0)
	r.BeginTurn(8)
	succeed(8)
	require.Positive(t, cache.refreshed)
}

func TestOpenAIWSStickyFailureNeedsDispatchedObservation(t *testing.T) {
	ctx := WithStickyBindingReads(context.Background())
	const session, key = "v2:cleanup", "openai:v2:cleanup"
	cache := &stubGatewayCache{}
	svc := &OpenAIGatewayService{cache: cache}
	r := svc.NewOpenAIWSStickyRenewal(ctx, nil, session, 7, false)
	hooks := &OpenAIWSIngressHooks{StickyRenewal: r}
	require.NoError(t, cache.SetSessionAccountID(ctx, 0, key, 7, time.Hour))
	assertPreserved := func(turn int) {
		t.Helper()
		require.NoError(t, svc.deleteStickySessionAccountIDIfOwner(hooks.stickyTurnContext(ctx, turn), nil, session, 7))
		owner, err := cache.GetSessionAccountID(ctx, 0, key)
		require.NoError(t, err)
		require.EqualValues(t, 7, owner)
	}
	assertPreserved(1)
	r.renewedAt.Store(0)
	require.NoError(t, r.TurnSucceeded(ctx, 1))
	r.BeginTurn(2)
	assertPreserved(1)
	require.NoError(t, svc.deleteStickySessionAccountIDIfOwner(hooks.stickyTurnContext(ctx, 2), nil, session, 7))
	_, err := cache.GetSessionAccountID(ctx, 0, key)
	require.ErrorIs(t, err, ErrStickySessionNotFound)
}

func TestWaitOpenAIStickyCapacityStopsWithTheContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	tries := 0
	acquired, err := WaitOpenAIStickyCapacity(ctx, func() (bool, error) {
		tries++
		cancel()
		return false, nil
	})
	require.False(t, acquired)
	require.ErrorIs(t, err, context.Canceled)
	require.Equal(t, 1, tries, "a cancelled wait does not retry")
}

func newOpenAIWSV2TestConfig() *config.Config {
	cfg := &config.Config{}
	cfg.Gateway.OpenAIWS.Enabled = true
	cfg.Gateway.OpenAIWS.OAuthEnabled = true
	cfg.Gateway.OpenAIWS.APIKeyEnabled = true
	cfg.Gateway.OpenAIWS.ResponsesWebsocketsV2 = true
	cfg.Gateway.OpenAIWS.StickyResponseIDTTLSeconds = 3600
	return cfg
}

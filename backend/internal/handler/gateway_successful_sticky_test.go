//go:build unit

package handler

import (
	"context"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/liulixin-lex/xy2api/internal/testutil"
	"github.com/stretchr/testify/require"
)

type successfulStickyValueKey struct{}

type cancelOnSuccessWriter struct {
	*httptest.ResponseRecorder
	cancel context.CancelFunc
}

func (w *cancelOnSuccessWriter) Write(body []byte) (int, error) {
	n, err := w.ResponseRecorder.Write(body)
	w.cancel()
	return n, err
}

type successfulStickyCache struct {
	sessionAnchorHandlerCache
	t              *testing.T
	detachedWrites int
	renewed        bool
}

func (c *successfulStickyCache) RefreshSessionBinding(ctx context.Context, g int64, k string, e service.StickySessionBinding, ttl time.Duration, alias bool) (bool, error) {
	if ctx.Err() != nil {
		return false, ctx.Err()
	}
	if _, hasDeadline := ctx.Deadline(); hasDeadline {
		c.detachedWrites++
		require.Equal(c.t, "retained", ctx.Value(successfulStickyValueKey{}))
		require.Equal(c.t, "claude-sonnet-4-5", resilience.StateFrom(ctx).Model())
	}
	ok, err := c.sessionAnchorHandlerCache.RefreshSessionBinding(ctx, g, k, e, ttl, alias)
	if _, deadline := ctx.Deadline(); deadline {
		c.renewed = ok
	}
	return ok, err
}

func TestGatewaySuccessfulStickyBindingSurvivesClientCancellation(t *testing.T) {
	for _, winner := range []int64{0, 9204, 9201} {
		t.Run(fmt.Sprint(winner), func(t *testing.T) { testGatewaySuccessfulSticky(t, winner) })
	}
}

func testGatewaySuccessfulSticky(t *testing.T, winner int64) {
	withHandlerResilience(t, nil)
	const groupID = int64(9200)
	group := &service.Group{ID: groupID, Hydrated: true, Platform: service.PlatformAnthropic, Status: service.StatusActive}
	account := &service.Account{ID: 9201, Platform: service.PlatformAnthropic, Type: service.AccountTypeAPIKey, Status: service.StatusActive, Schedulable: true, Concurrency: 1,
		Credentials: map[string]any{"api_key": "test"}, Extra: map[string]any{"anthropic_passthrough": true}, AccountGroups: []service.AccountGroup{{GroupID: groupID, AccountID: 9201}}}
	cache := &successfulStickyCache{t: t}
	cfg := &config.Config{RunMode: config.RunModeSimple}
	snapshot := service.NewSchedulerSnapshotService(&fakeSchedulerCache{accounts: []*service.Account{account}}, nil, nil, nil, nil)
	gw := service.NewGatewayService(nil, &fakeGroupRepo{group: group}, nil, nil, nil, nil, nil, cache, cfg, snapshot, nil, nil, nil, nil, nil, sessionAnchorHandlerUpstream{}, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
	billing := service.NewBillingCacheService(nil, nil, nil, nil, nil, nil, cfg, nil)
	t.Cleanup(billing.Stop)
	h := &GatewayHandler{gatewayService: gw, billingCacheService: billing, concurrencyHelper: NewConcurrencyHelper(service.NewConcurrencyService(&fakeConcurrencyCache{}), SSEPingFormatClaude, 0), cfg: cfg}
	parent, cancel := context.WithCancel(context.WithValue(context.Background(), successfulStickyValueKey{}, "retained"))
	defer cancel()
	writer := &cancelOnSuccessWriter{ResponseRecorder: httptest.NewRecorder(), cancel: func() {
		cancel()
		if winner != 0 {
			require.Len(t, cache.bindings, 1)
			for key := range cache.bindings {
				require.NoError(t, cache.SetSessionAccountID(context.Background(), key.groupID, key.hash, 9204, time.Hour))
				if winner != 9204 {
					require.NoError(t, cache.SetSessionAccountID(context.Background(), key.groupID, key.hash, winner, time.Hour))
				}
			}
		}
	}}
	c := newGatewayConvertUsageContext(writer, "/v1/messages", `{"model":"claude-sonnet-4-5","max_tokens":16,"messages":[{"role":"user","content":"hello"}],"metadata":{"user_id":"stable-session"}}`)
	c.Request = c.Request.WithContext(resilience.WithRequestState(parent, resilience.NewRequestState()))
	h.Messages(c)
	require.Equal(t, 200, writer.Code)
	require.ErrorIs(t, parent.Err(), context.Canceled)
	require.Equal(t, winner == 0, cache.renewed, "the successful write must compare the original generation")
	if winner != 0 {
		for _, id := range cache.bindings {
			require.Equal(t, winner, id)
		}
	}
	require.Equal(t, 1, cache.detachedWrites, "the successful refresh must finish synchronously with values and a deadline")
}

func TestGatewaySuccessfulStickyReselection(t *testing.T) {
	const key = "attempt-session"
	ctx := context.Background()
	cache := testutil.NewRedisGatewayCache(t)
	gateway := service.NewGatewayService(nil, nil, nil, nil, nil, nil, nil, cache, &config.Config{}, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/messages", nil)
	require.NoError(t, cache.SetSessionAccountID(ctx, 0, key, 1, time.Hour))
	first := beginStickySelection(c)
	id, err := gateway.GetCachedSessionAccountID(first, nil, key)
	require.NoError(t, err)
	require.EqualValues(t, 1, id)
	require.NoError(t, cache.SetSessionAccountID(ctx, 0, key, 2, time.Minute))
	next := beginStickySelection(c)
	id, err = gateway.GetCachedSessionAccountID(next, nil, key)
	require.NoError(t, err)
	require.EqualValues(t, 2, id)
	require.NoError(t, gateway.BindStickySessionAfterProfitAdmission(context.WithoutCancel(first), nil, key, 3))
	id, err = cache.GetSessionAccountID(ctx, 0, key)
	require.NoError(t, err)
	require.EqualValues(t, 2, id, "a late write retains the original attempt's evidence")
	require.NoError(t, gateway.BindStickySessionAfterProfitAdmission(next, nil, key, 3))
	id, err = cache.GetSessionAccountID(ctx, 0, key)
	require.NoError(t, err)
	require.EqualValues(t, 3, id)
}

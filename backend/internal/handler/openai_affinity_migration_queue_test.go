//go:build unit

package handler

import (
	"context"
	"fmt"
	"net/http/httptest"
	"testing"
	"testing/synctest"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

// Record generation-checked operations while the queue uses synctest's clock.
type migrationQueueBindings struct {
	sessionAnchorHandlerCache
	calls []string
}

func (c *migrationQueueBindings) GetSessionBinding(ctx context.Context, g int64, k string) (service.StickySessionBinding, error) {
	c.calls = append(c.calls, "read")
	return c.sessionAnchorHandlerCache.GetSessionBinding(ctx, g, k)
}
func (c *migrationQueueBindings) ResolveSessionBinding(ctx context.Context, g int64, k, alias string, adopt bool) (service.StickySessionBinding, error) {
	c.calls = append(c.calls, "resolve")
	return c.sessionAnchorHandlerCache.ResolveSessionBinding(ctx, g, k, alias, adopt)
}
func (c *migrationQueueBindings) CommitSessionBinding(ctx context.Context, g int64, k string, e service.StickySessionBinding, id int64, ttl time.Duration, o service.BindingCommitOptions) (service.BindingCommitResult, error) {
	c.calls = append(c.calls, "commit")
	return c.sessionAnchorHandlerCache.CommitSessionBinding(ctx, g, k, e, id, ttl, o)
}
func (c *migrationQueueBindings) RefreshSessionBinding(ctx context.Context, g int64, k string, e service.StickySessionBinding, ttl time.Duration, create bool) (bool, error) {
	c.calls = append(c.calls, "refresh")
	return c.sessionAnchorHandlerCache.RefreshSessionBinding(ctx, g, k, e, ttl, create)
}
func (c *migrationQueueBindings) DeleteSessionBinding(ctx context.Context, g int64, k string, e service.StickySessionBinding) (bool, error) {
	c.calls = append(c.calls, "delete")
	return c.sessionAnchorHandlerCache.DeleteSessionBinding(ctx, g, k, e)
}

func migrationQueueAffinity(ctx context.Context, on bool) context.Context {
	settings := resilience.Defaults()
	settings.Collab.TreeAffinity = on
	return service.WithOpenAICollabTreeAffinity(ctx, resilience.NewCollabTreeAffinity(16, time.Hour), &settings, 0, resilience.CollabTreeHint{Scope: resilience.CollabRecordScope{Tenant: "tenant", Group: "group", Tree: "tree"}, Thread: "child", Parent: "root"}, resilience.CollabRoleChild, true)
}

func TestCollabAffinityMigrationQueueOperations(t *testing.T) {
	withHandlerResilience(t, nil)
	type outcome struct {
		status      int
		body, retry string
		elapsed     time.Duration
		selected    int64
	}
	for migration := range 4 {
		for _, legacy := range []bool{false, true} {
			for _, free := range []bool{false, true} {
				var ordinaryCalls []string
				var ordinaryOutcome, capacityOutcome outcome
				for _, path := range []string{"off", "ordinary", "affinity"} {
					t.Run(fmt.Sprintf("migration=%d/legacy=%t/free=%t/%s", migration, legacy, free, path), func(t *testing.T) {
						cfg := &config.Config{RunMode: config.RunModeSimple}
						cfg.Gateway.OpenAIWS.SessionHashReadOldFallback = migration&1 != 0
						cfg.Gateway.OpenAIWS.SessionHashDualWriteOld = migration&2 != 0
						cfg.Gateway.Scheduling.StickySessionWaitTimeout = 120 * time.Second
						cfg.Gateway.Scheduling.FallbackWaitTimeout = 120 * time.Second
						bindings := &migrationQueueBindings{}
						cache := &queueReselectionCache{freeB: false, attempts: map[int64]int{}}
						concurrency := service.NewConcurrencyService(cache)
						repo := &queueReselectionRepo{accounts: []service.Account{*profitSlotTestAccount(1, 1), *profitSlotTestAccount(2, 1)}}
						gateway := service.NewOpenAIGatewayService(repo, nil, nil, nil, nil, nil, bindings, cfg, nil, concurrency, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil)
						h := &OpenAIGatewayHandler{gatewayService: gateway, concurrencyHelper: NewConcurrencyHelper(concurrency, SSEPingFormatClaude, 0)}
						synctest.Test(t, func(t *testing.T) {
							w := httptest.NewRecorder()
							c, _ := gin.CreateTestContext(w)
							c.Request = httptest.NewRequest("POST", "/v1/responses", nil)
							c.Request.Header.Set("session_id", "queue-example")
							session := gateway.GenerateExplicitSessionHash(c, nil)
							ctx := context.Background()
							if legacy {
								ctx = c.Request.Context()
							}
							if path != "ordinary" {
								ctx = service.WithOpenAIEncryptedContentMigrationGuard(ctx, []byte(`{"input":[{"type":"agent_message","content":[{"type":"encrypted_content","encrypted_content":"synthetic"}]}]}`))
							}
							if path != "ordinary" {
								ctx = migrationQueueAffinity(ctx, path == "affinity")
							}
							c.Request = c.Request.WithContext(ctx)
							start := time.Now()
							selection, decision, err := gateway.SelectAccountWithScheduler(ctx, nil, "", session, "m", nil, service.OpenAIUpstreamTransportHTTPSSE, false)
							require.NoError(t, err)
							require.NotNil(t, selection.WaitPlan)
							require.EqualValues(t, 1, selection.Account.ID)
							cache.freeB = free

							selectNext := func(ctx context.Context, excluded map[int64]struct{}) (*service.AccountSelectionResult, service.OpenAIAccountScheduleDecision, error) {
								return gateway.SelectAccountWithScheduler(ctx, nil, "", session, "m", excluded, service.OpenAIUpstreamTransportHTTPSSE, false)
							}
							started := false
							release, result := h.tryOneQueueReselection(c, nil, session, &selection, &decision, nil, false, selectNext, false, &started, zap.NewNop())
							got := outcome{w.Code, w.Body.String(), w.Header().Get("Retry-After"), time.Since(start), 0}
							require.Equal(t, 120*time.Second, got.elapsed)
							if path != "off" && free {
								require.Equal(t, openAISlotAcquireOK, result)
								require.EqualValues(t, 2, selection.Account.ID)
								got.selected = selection.Account.ID
								release()
							} else {
								require.Equal(t, openAISlotAcquireFailed, result)
								require.Equal(t, 429, got.status)
								require.Nil(t, release)
							}
							switch path {
							case "off":
								capacityOutcome = got
								require.NotEmpty(t, bindings.calls, "initial ordinary selection reads the session")
							case "ordinary":
								ordinaryCalls = bindings.calls
								ordinaryOutcome = got
								if !free {
									require.Equal(t, capacityOutcome, got)
								}
							case "affinity":
								require.Equal(t, ordinaryCalls, bindings.calls)
								require.Equal(t, ordinaryOutcome, got)
								if !free {
									require.Equal(t, capacityOutcome, got)
								}
							}
							t.Logf("path=%s operations=%d trace=%v status=%d selected=%d wait=%s", path, len(bindings.calls), bindings.calls, got.status, got.selected, got.elapsed)
						})
					})
				}
			}
		}
	}
}

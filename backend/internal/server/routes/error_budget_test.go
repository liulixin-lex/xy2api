//go:build unit

package routes

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/handler"
	"github.com/liulixin-lex/xy2api/internal/handler/admin"
	"github.com/liulixin-lex/xy2api/internal/repository"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
)

func TestErrorBudgetAdminAdmissionAndManualReview(t *testing.T) {
	cfg := resilience.Defaults()
	prev, d := resilience.Current(), opaquestate.DefaultDigester()
	t.Cleanup(func() { resilience.Publish(*prev); opaquestate.SetDefaultDigester(d) })
	digester, err := opaquestate.NewDigester([]byte("synthetic-budget-admin"))
	require.NoError(t, err)
	opaquestate.SetDefaultDigester(digester)
	resilience.Publish(cfg)
	mr := miniredis.RunT(t)
	now := time.Now().UTC()
	mr.SetTime(now)
	db := redis.NewClient(&redis.Options{Addr: mr.Addr(), MaxRetries: -1})
	t.Cleanup(func() { _ = db.Close() })
	store := repository.NewResilienceStore(db)
	svc := service.NewResilienceService(nil, store)
	h := admin.NewResilienceHandler(svc)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: 17})
		c.Next()
	})
	registerResilienceRoutes(r.Group("/api/v1/admin"), &handler.Handlers{Admin: &handler.AdminHandlers{Resilience: h}})
	const settings = "/api/v1/admin/settings/gateway-resilience"
	const group = "/api/v1/admin/resilience/groups/7/error-budget"
	call := func(method, path, body string, approval map[string]string) int {
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		for k, v := range approval {
			req.Header.Set(k, v)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w.Code
	}
	trial := `{"encrypted_state":{"group_overrides":{"7":{"compaction_on_reject":"fail"}}}}`
	enforce := `{"encrypted_state":{"error_budget":{"mode":"enforce","max_new_visible_per_group":0}}}`
	both := map[string]string{"X-Budget-Deployment": "both-supported", "X-Budget-Review-ID": "9"}
	evidence := map[string]string{"X-Budget-Review-ID": "9"}
	ordinary := `{"stall":{"text_stall_seconds":100}}`
	initial := resilience.Current()
	require.Equal(t, http.StatusConflict, call("PUT", settings, trial, both))
	require.Same(t, initial, resilience.Current())
	mr.Close()
	require.Equal(t, http.StatusConflict, call("PUT", settings, trial, evidence))
	require.Same(t, initial, resilience.Current())
	require.Equal(t, http.StatusOK, call("PUT", settings, ordinary, nil))
	require.NoError(t, mr.Restart())
	combined := `{"encrypted_state":{"error_budget":{"mode":"enforce"},"group_overrides":{"7":{"compaction_on_reject":"fail"}}}}`
	require.Equal(t, http.StatusConflict, call("PUT", settings, combined, both))
	require.Equal(t, http.StatusConflict, call("PUT", settings, enforce, nil))
	require.Equal(t, http.StatusOK, call("PUT", settings, enforce, both))
	// A repeated deployment header or emergency approval cannot bypass a
	// missing/pending publication while adding a new visible terminal.
	const manifest = "xy:enc:budget:grants"
	mr.Del(manifest)
	require.Equal(t, http.StatusConflict, call("PUT", settings, trial, both))
	require.Equal(t, http.StatusOK, call("PUT", settings, enforce, both))
	require.NoError(t, mr.Set(manifest+":write", "pending"))
	require.Equal(t, http.StatusConflict, call("PUT", settings, trial, both))
	mr.Del(manifest + ":write")
	require.Equal(t, http.StatusOK, call("PUT", settings, trial, evidence))
	snapshot := resilience.Current().Clone()
	limits := snapshot.EncryptedState.ErrorBudget
	budgetStore, ok := store.(service.BudgetStore)
	require.True(t, ok)
	_, err = budgetStore.CountBudgetTerminal(t.Context(), service.BudgetTerminal{RequestID: uuid.NewString(), GroupID: 7, At: now, Outcome: opaquestate.FinalFailed, Attributed: []service.BudgetAttribution{{Behavior: opaquestate.BehaviorCheckpointProtection, Action: opaquestate.ActionCompactionNotice}}}, limits, 0)
	require.NoError(t, err)
	require.Equal(t, snapshot, *resilience.Current())
	require.Equal(t, http.StatusOK, call("GET", group, "", nil))
	expand := `{"encrypted_state":{"group_overrides":{"7":{"compaction_on_reject":"fail"},"8":{"compaction_on_reject":"fail"}}}}`
	require.Equal(t, http.StatusConflict, call("PUT", settings, expand, nil))
	require.Equal(t, snapshot, *resilience.Current())
	require.Equal(t, http.StatusOK, call("PUT", settings, expand, map[string]string{"X-Budget-Override": "emergency", "X-Budget-Review-ID": "12"}))
	unlock := `{"behavior":"checkpoint_protection","rule_version":1,"review_id":14}`
	require.Equal(t, http.StatusConflict, call("PUT", group+"/unlock", unlock, nil))
	mr.SetTime(now.Add(168 * time.Hour))
	require.Equal(t, http.StatusOK, call("PUT", group+"/unlock", unlock, nil))
	mr.Close()
	require.Equal(t, http.StatusConflict, call("PUT", settings, `{"encrypted_state":{"compaction_on_reject":"inform_then_omit"}}`, evidence))
	require.Equal(t, http.StatusOK, call("PUT", settings, ordinary, nil))
}

// A save cannot return a group that left a legacy value to it: not by
// writing the value, deleting the override, replacing the map or changing the
// inherited global value. Rejected saves leave the live settings alone.
func TestUpdateResilienceSettingsEncryptedStateTransitions(t *testing.T) {
	orig := resilience.Current().Clone()
	t.Cleanup(func() { resilience.Publish(orig) })
	resilience.Publish(resilience.Defaults())
	db := redis.NewClient(&redis.Options{Addr: miniredis.RunT(t).Addr(), MaxRetries: -1})
	t.Cleanup(func() { _ = db.Close() })
	h := admin.NewResilienceHandler(service.NewResilienceService(nil, repository.NewResilienceStore(db)))
	put := func(body string) int {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: 1})
		c.Request = httptest.NewRequest(http.MethodPut, "/api/v1/admin/settings/gateway-resilience", strings.NewReader(`{"encrypted_state":`+body+`}`))
		c.Request.Header.Set("X-Budget-Deployment", "both-supported")
		c.Request.Header.Set("X-Budget-Review-ID", "7")
		h.UpdateSettings(c)
		return w.Code
	}
	require.Equal(t, http.StatusOK, put(`{"error_budget":{"mode":"enforce"}}`))
	grok := func(group int64) resilience.GrokCompactFailedStatusMode {
		return resilience.Current().EncryptedStateFor(group, "").GrokCompactFailedStatus
	}

	// First deployment: legacy values may be written anywhere.
	require.Equal(t, http.StatusOK, put(`{"grok_compact_failed_status":"legacy_completed","group_overrides":{"7":{"grok_compact_failed_status":"legacy_completed"}}}`))
	require.Equal(t, http.StatusOK, put(`{"group_overrides":{"4":{"grok_compact_failed_status":"as_upstream"}}}`))
	for _, body := range []string{
		`{"group_overrides":{"4":{"grok_compact_failed_status":"legacy_completed"}}}`, // written back
		`{"group_overrides":{}}`,                            // map replaced
		`{"group_overrides":null}`,                          // cleared
		`{"group_overrides":{"4":{"classifier":"legacy"}}}`, // override replaced without the key
	} {
		live := resilience.Current()
		require.Equal(t, http.StatusBadRequest, put(body), body)
		require.Same(t, live, resilience.Current(), body)
		require.Equal(t, resilience.GrokCompactAsUpstream, grok(4), body)
	}
	// Moving every group: the global value changes and the override goes.
	require.Equal(t, http.StatusOK, put(`{"grok_compact_failed_status":"as_upstream","group_overrides":null}`))
	require.Equal(t, resilience.GrokCompactAsUpstream, grok(4))
	require.Equal(t, http.StatusBadRequest, put(`{"grok_compact_failed_status":"legacy_completed"}`))
	require.Equal(t, http.StatusBadRequest, put(`{"group_overrides":{"9":{"grok_compact_failed_status":"legacy_completed"}}}`))

	// The last-resort policies: once a group left the legacy value, lossy
	// continuation is omit or marker with a grant, never the legacy value.
	require.Equal(t, http.StatusOK, put(`{"group_overrides":{"3":{"compaction_on_reject":"inform_then_omit","current_task_on_reject":"fail"}}}`))
	require.Equal(t, http.StatusBadRequest, put(`{"group_overrides":{"3":{"compaction_on_reject":"legacy_omit","current_task_on_reject":"fail"}}}`))
	require.Equal(t, http.StatusBadRequest, put(`{"group_overrides":{"3":{"compaction_on_reject":"inform_then_omit"}}}`))
	require.Equal(t, http.StatusOK, put(`{"group_overrides":{"3":{"compaction_on_reject":"omit","current_task_on_reject":"marker"}},"lossy_grants":[`+
		`{"group_id":3,"category":"compaction_omit","max_count":3,"expires_at":"2030-01-01T00:00:00Z","reviewer":"ops","end_condition":"e","version":1}]}`))
	es := resilience.Current().EncryptedState
	require.Equal(t, resilience.CompactionOmit, *es.GroupOverrides[3].CompactionOnReject)
	require.Equal(t, resilience.CurrentTaskMarker, *es.GroupOverrides[3].CurrentTaskOnReject)
}

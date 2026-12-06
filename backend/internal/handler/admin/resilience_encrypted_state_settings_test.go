//go:build unit

package admin

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

const testLossyGrant = `{"group_id":4,"category":"compaction_omit","max_count":3,"expires_at":"2030-01-01T00:00:00Z","reviewer":"ops","end_condition":"until the relay is fixed","version":1}`

func TestUpdateResilienceSettingsEncryptedState(t *testing.T) {
	orig := resilience.Current().Clone()
	t.Cleanup(func() { resilience.Publish(orig) })
	resilience.Publish(resilience.Defaults())
	live := resilience.Current()
	h := NewResilienceHandler(service.NewResilienceService(nil, nil))

	// Invalid values, group-only values set globally and unknown keys are
	// rejected and leave the live snapshot alone.
	for _, body := range []string{
		`{"encrypted_state":{"classifier":"bogus"}}`,
		`{"encrypted_state":{"compaction_on_reject":"omit"}}`,
		`{"encrypted_state":{"holdout_percent":5}}`, // the shared key was split per behavior
		`{"encrypted_state":{"error_budget":{"window_seconds":3600}}}`,
		`{"encrypted_state":{"unknown":true}}`,
		`{"encrypted_state":{"group_overrides":{"4":{"unknown":true}}}}`,
		`{"encrypted_state":{"group_overrides":{"x":{}}}}`,
		`{"encrypted_state":{"error_budget":{"mode":"enforce","unknown":1}}}`,
		`{"encrypted_state":{"lossy_grants":[{"group_id":4}]}}`,
		`{"encrypted_state":{"origin_retry":"on"}}`, // not provided by this version
		`{"encrypted_state":{"group_overrides":{"4":{"origin_retry":"on"}}}}`,
	} {
		require.Equal(t, http.StatusBadRequest, putResilienceSettings(t, h, body), body)
		require.Same(t, live, resilience.Current(), body)
	}

	// The removed shared key names its replacements.
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	put, _ := gin.CreateTestContext(w)
	put.Request = httptest.NewRequest(http.MethodPut, "/api/v1/admin/settings/gateway-resilience",
		strings.NewReader(`{"encrypted_state":{"group_overrides":{"4":{"holdout_percent":5}}}}`))
	h.UpdateSettings(put)
	require.Equal(t, http.StatusBadRequest, w.Code)
	require.Contains(t, w.Body.String(), `unknown field \"holdout_percent\"`)
	require.Contains(t, w.Body.String(), "compaction_holdout_percent and current_task_holdout_percent at the same level")

	require.Equal(t, http.StatusOK, putResilienceSettings(t, h, `{"encrypted_state":{"group_overrides":{"4":{"origin_retry":"off","compaction_holdout_percent":5},"5":{"origin_retry":"off"}},"lossy_grants":[`+testLossyGrant+`]}}`))
	es := resilience.Current().EncryptedState
	require.Len(t, es.GroupOverrides, 2)
	require.Equal(t, resilience.OriginRetryOff, *es.GroupOverrides[4].OriginRetry)
	require.Len(t, es.LossyGrants, 1)
	require.Equal(t, resilience.ClaudeSignatureClockFixed10s, es.ClaudeSignatureClock, "omitted keys keep their value")

	// Omitting the section, or its collections, keeps them.
	require.Equal(t, http.StatusOK, putResilienceSettings(t, h, `{"stall":{"text_stall_seconds":100}}`))
	require.Len(t, resilience.Current().EncryptedState.GroupOverrides, 2)
	require.Equal(t, http.StatusOK, putResilienceSettings(t, h, `{"encrypted_state":{"error_budget":{"max_new_visible_per_group":3}}}`))
	es = resilience.Current().EncryptedState
	require.Len(t, es.GroupOverrides, 2)
	require.Len(t, es.LossyGrants, 1)
	require.Equal(t, 3, es.ErrorBudget.MaxNewVisiblePerGroup)
	require.Equal(t, resilience.ErrorBudgetObserve, es.ErrorBudget.Mode, "nested fields merge")

	// A given map replaces the current one, so a group can be removed, and a
	// group's override is replaced as a whole.
	require.Equal(t, http.StatusOK, putResilienceSettings(t, h, `{"encrypted_state":{"group_overrides":{"4":{"current_task_holdout_percent":2}}}}`))
	es = resilience.Current().EncryptedState
	require.Len(t, es.GroupOverrides, 1)
	require.Nil(t, es.GroupOverrides[4].OriginRetry)
	require.Equal(t, 2, *es.GroupOverrides[4].CurrentTaskHoldoutPercent)
	require.Nil(t, es.GroupOverrides[4].CompactionHoldoutPercent)

	// A given list replaces the grants with fresh elements; null clears.
	require.Equal(t, http.StatusOK, putResilienceSettings(t, h, `{"encrypted_state":{"lossy_grants":[{"group_id":6,"category":"m3_marker_current_task","max_count":1,"expires_at":"2031-01-01T00:00:00Z","reviewer":"r","end_condition":"e","version":2}]}}`))
	es = resilience.Current().EncryptedState
	require.Len(t, es.LossyGrants, 1)
	require.Equal(t, int64(6), es.LossyGrants[0].GroupID)
	require.Equal(t, resilience.LossyGrantM3MarkerCurrentTask, es.LossyGrants[0].Category)
	require.Equal(t, http.StatusOK, putResilienceSettings(t, h, `{"encrypted_state":{"group_overrides":null,"lossy_grants":null}}`))
	es = resilience.Current().EncryptedState
	require.Empty(t, es.GroupOverrides)
	require.NotNil(t, es.GroupOverrides)
	require.Empty(t, es.LossyGrants)
	require.NotNil(t, es.LossyGrants)

	// The full document the admin page sends back round-trips unchanged.
	gin.SetMode(gin.TestMode)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/admin/settings/gateway-resilience", nil)
	h.GetSettings(c)
	require.Equal(t, http.StatusOK, rec.Code)
	var got struct {
		Data struct {
			Settings json.RawMessage `json:"settings"`
			Defaults struct {
				EncryptedState json.RawMessage `json:"encrypted_state"`
			} `json:"defaults"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	want, err := json.Marshal(resilience.DefaultEncryptedStateSettings())
	require.NoError(t, err)
	require.JSONEq(t, string(want), string(got.Data.Defaults.EncryptedState))
	before := resilience.Current().Clone()
	require.Equal(t, http.StatusOK, putResilienceSettings(t, h, string(got.Data.Settings)))
	require.Equal(t, before, resilience.Current().Clone())
}

// A save cannot return a group that left a legacy value to it: not by
// writing the value, deleting the override, replacing the map or changing the
// inherited global value. Rejected saves leave the live settings alone.
func TestUpdateResilienceSettingsEncryptedStateTransitions(t *testing.T) {
	orig := resilience.Current().Clone()
	t.Cleanup(func() { resilience.Publish(orig) })
	resilience.Publish(resilience.Defaults())
	h := NewResilienceHandler(service.NewResilienceService(nil, nil))
	put := func(body string) int { return putResilienceSettings(t, h, `{"encrypted_state":`+body+`}`) }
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

func TestEncryptedStateCollectionsGiven(t *testing.T) {
	for body, want := range map[string][2]bool{
		`{}`:                       {false, false},
		`{"encrypted_state":null}`: {false, false},
		`{"encrypted_state":{"classifier":"legacy"}}`:                    {false, false},
		`{"encrypted_state":{"group_overrides":{}}}`:                     {true, false},
		`{"encrypted_state":{"GROUP_OVERRIDES":null}}`:                   {true, false},
		`{"encrypted_state":{"lossy_grants":[]}}`:                        {false, true},
		`{"encrypted_state":{"group_overrides":{},"lossy_grants":null}}`: {true, true},
		`not json`: {false, false},
	} {
		o, g := encryptedStateCollectionsGiven([]byte(body))
		require.Equal(t, want, [2]bool{o, g}, body)
	}
}

// origin_retry=on is not provided by this version: a save that holds it is
// rejected with the values it can write, globally and in a group override,
// including a document that was loaded with a stored on (which runs as
// shadow until an administrator saves off or shadow).
func TestUpdateResilienceSettingsRejectsOriginRetryOn(t *testing.T) {
	orig := resilience.Current().Clone()
	t.Cleanup(func() { resilience.Publish(orig) })
	resilience.Publish(resilience.Defaults())
	h := NewResilienceHandler(service.NewResilienceService(nil, nil))
	put := func(body string) (int, string) {
		gin.SetMode(gin.TestMode)
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPut, "/api/v1/admin/settings/gateway-resilience", strings.NewReader(body))
		h.UpdateSettings(c)
		return w.Code, w.Body.String()
	}
	const why = "origin_retry must be off or shadow: on is not provided by this version"

	live := resilience.Current()
	code, body := put(`{"encrypted_state":{"origin_retry":"on"}}`)
	require.Equal(t, http.StatusBadRequest, code)
	require.Contains(t, body, "encrypted_state."+why)
	require.Contains(t, body, "GATEWAY_RESILIENCE_SETTINGS_INVALID")
	code, body = put(`{"encrypted_state":{"group_overrides":{"4":{"origin_retry":"on"}}}}`)
	require.Equal(t, http.StatusBadRequest, code)
	require.Contains(t, body, "encrypted_state.group_overrides[4]."+why)
	require.Same(t, live, resilience.Current())

	// A document loaded with a stored on.
	loaded, err := resilience.Parse(`{"encrypted_state":{"origin_retry":"on","group_overrides":{"4":{"origin_retry":"on"}}}}`)
	require.NoError(t, err)
	resilience.Publish(loaded)
	live = resilience.Current()
	require.Equal(t, resilience.OriginRetryShadow, live.EncryptedStateFor(4, "s").OriginRetry)
	code, body = put(`{"stall":{"text_stall_seconds":100}}`)
	require.Equal(t, http.StatusBadRequest, code, "the saved document still holds on")
	require.Contains(t, body, "encrypted_state."+why)
	require.Contains(t, body, "encrypted_state.group_overrides[4]."+why)
	require.Same(t, live, resilience.Current())

	code, body = put(`{"encrypted_state":{"origin_retry":"shadow","group_overrides":{"4":{"origin_retry":"off"}}}}`)
	require.Equal(t, http.StatusOK, code, body)
	require.Equal(t, resilience.OriginRetryShadow, resilience.Current().EncryptedState.OriginRetry)
	require.Equal(t, resilience.OriginRetryOff, *resilience.Current().EncryptedState.GroupOverrides[4].OriginRetry)
}

//go:build unit

package repository

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

func TestErrorBudgetPostgresReplayAndReport(t *testing.T) {
	db := newObservationPostgres(t)
	ctx := t.Context()
	for _, q := range []string{
		"CREATE TABLE usage_logs(id bigserial primary key, gateway_request_id text,origin_group_id bigint,group_id bigint,api_key_id bigint,client_family text, model text,created_at timestamptz,opaque_state jsonb)",
		"CREATE TABLE gateway_unbilled_requests(id bigserial primary key,request_id text,group_id bigint,api_key_id bigint, model text,created_at timestamptz,opaque_state jsonb)",
	} {
		_, err := db.ExecContext(ctx, q)
		require.NoError(t, err)
	}
	at := time.Now().UTC().Truncate(time.Second)
	put := func(billed bool, id string, group int64, when time.Time, doc string) {
		q := "INSERT INTO gateway_unbilled_requests(request_id,group_id,created_at,opaque_state,api_key_id,model) VALUES($1,$2,$3,$4,5,'fixture')"
		if billed {
			q = "INSERT INTO usage_logs(gateway_request_id,group_id,created_at,opaque_state,api_key_id,model) VALUES($1,$2,$3,$4,5,'fixture')"
		}
		_, err := db.ExecContext(ctx, q, id, group, when, doc)
		require.NoError(t, err)
	}
	id := uuid.NewString()
	reject := `{"kind":"signature_invalid"}`
	doc := func(arm, outcome, actions string) string {
		return fmt.Sprintf(`{"in":{"compaction":1},"final":{"outcome":"%s"},"rejections":[%s],"actions":%s,"assignments":[{"experiment":"compaction_on_reject","behavior":"checkpoint_protection","rule_version":1,"bucket":"%s"}]}`, outcome, reject, actions, arm)
	}
	refusal := doc("trial", "failed", `[{"action":"compaction_notice","trigger_seq":null,"count":1}]`)
	put(true, id, 42, at, refusal)
	_, err := db.ExecContext(ctx, "UPDATE usage_logs SET origin_group_id=7 WHERE gateway_request_id=$1", id)
	require.NoError(t, err)
	put(false, id, 7, at, refusal)
	put(true, uuid.NewString(), 7, at, doc("holdout", "failed", "[]"))
	put(true, uuid.NewString(), 7, at, doc("trial", "completed", `[{"action":"compaction_omit","lossy":true,"count":1}]`))
	put(false, uuid.NewString(), 7, at, doc("control", "canceled", "[]"))
	put(false, uuid.NewString(), 8, at, refusal)
	put(false, uuid.NewString(), 7, at, `{"actions":[],"final":{"outcome":"unknown"},"assignments":{}}`)
	week := at.Add(-15 * 24 * time.Hour)
	put(false, uuid.NewString(), 7, week, doc("control", "completed", "[]"))
	repo := resilienceRepository{db: db}
	lo, hi := at.Add(-time.Hour), at.Add(time.Hour)
	events := map[string]service.BudgetTerminal{}
	add := func(e service.BudgetTerminal) error { events[e.RequestID] = e; return nil }
	require.NoError(t, repo.BudgetTerminals(ctx, lo, hi, add))
	require.Len(t, events, 2)
	require.Equal(t, opaquestate.ActionCompactionNotice, events[id].Attributed[0].Action)
	baseline, err := repo.BudgetControlV0(ctx, 7, lo, hi)
	require.NoError(t, err)
	require.EqualValues(t, 2, baseline)
	var cursors [2]int64
	require.NoError(t, repo.BudgetRecent(ctx, &cursors, add))
	long := uuid.NewString()
	put(false, long, 7, at.Add(-4*time.Hour), refusal)
	require.NoError(t, repo.BudgetRecent(ctx, &cursors, add))
	require.Contains(t, events, long)
	report, err := repo.BudgetReport(ctx, 7, lo, hi, &week)
	require.NoError(t, err)
	require.JSONEq(t, "5", string(report["persisted_requests"]))
	require.JSONEq(t, "5", string(report["requests_with_record"]))
	var comparisons []struct {
		Arms  map[string]struct{ Exposures, Failures int }
		Delta float64 `json:"delta_per_10k"`
	}
	require.NoError(t, json.Unmarshal(report["comparison"], &comparisons))
	require.Len(t, comparisons, 1)
	require.Equal(t, 2, comparisons[0].Arms["trial"].Exposures)
	require.Equal(t, 1, comparisons[0].Arms["trial"].Failures)
	require.Zero(t, comparisons[0].Delta)
	require.Contains(t, string(report["lossy"]), `"baseline_actions": 0`)
	require.Contains(t, string(report["b14_logical_turns"]), "v0")
	// Only the dispatch carrying the authorized edit determines its phase.
	for _, delivery := range []string{"completed", "none", "unknown", "unsent"} {
		dispatch := "[]"
		if delivery != "unsent" {
			dispatch = fmt.Sprintf(`[{"seq":1,"applied":["a1"],"delivery":"%s"}]`, delivery)
		}
		doc := fmt.Sprintf(`{"record":"complete","dispatch":%s,"actions":[{"id":"a1","action":"compaction_omit","count":1,"lossy":true,"grant_version":4}]}`, dispatch)
		put(true, uuid.NewString(), 7, at, doc)
	}
	report, err = repo.BudgetReport(ctx, 7, lo, hi, nil)
	require.NoError(t, err)
	var phases []struct {
		Phase string
		Uses  int
	}
	require.NoError(t, json.Unmarshal(report["grant_usage"], &phases))
	require.Len(t, phases, 4)
	for _, p := range phases {
		require.Equal(t, 1, p.Uses)
	}

}

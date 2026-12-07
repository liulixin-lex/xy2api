//go:build unit

package opaquestatequeries

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"math/rand"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	_ "github.com/lib/pq"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/migrations"
	"github.com/stretchr/testify/require"
)

func TestOpaqueStateQueryFilesAreStatements(t *testing.T) {
	require.Equal(t, []string{"b01_classified_rejections", "b09_markers", "b10_known_lossy_success", "b13_terminals_by_rule",
		"b13_v0", "b13_v0_error_table", "b14_logical_turns", "b15_v3_stop_line_lossy"}, Names())
	for _, name := range Names() {
		q := Get(name)
		require.NotEmpty(t, q, name)
		upper := strings.ToUpper(q)
		for _, write := range []string{"INSERT ", "UPDATE ", "DELETE ", "ALTER ", "DROP ", "TRUNCATE ", "CREATE "} {
			require.NotContains(t, upper, write, "%s must be read-only", name)
		}
		var code []string
		for _, line := range strings.Split(q, "\n") {
			if !strings.HasPrefix(strings.TrimSpace(line), "--") {
				code = append(code, line)
			}
		}
		statement := strings.TrimSpace(strings.Join(code, "\n"))
		require.Equal(t, 1, strings.Count(statement, ";"), "%s is one statement", name)
		require.True(t, strings.HasSuffix(statement, ";"), name)
		require.Contains(t, q, "created_at >= $1 AND created_at < $2", "%s bounds the window", name)
		requireTypeGuards(t, name, code)
	}
	require.Empty(t, Get("missing"))
}

var (
	recordCast  = regexp.MustCompile(`\(([^()*]+)\)::(numeric|boolean|integer|int|bigint)`)
	recordShape = regexp.MustCompile(`(jsonb_array_length|jsonb_each|jsonb_array_elements)\(`)
)

// requireTypeGuards keeps every cast and every shape-dependent function
// over a record value inside the CASE that checked its JSON type: AND and
// OR leave the evaluation order to the planner, CASE does not.
func requireTypeGuards(t *testing.T, name string, lines []string) {
	t.Helper()
	for _, line := range lines {
		for _, m := range recordCast.FindAllStringIndex(line, -1) {
			require.Contains(t, line[:m[0]], "THEN", "%s: unguarded cast %q", name, line[m[0]:m[1]])
		}
		for _, m := range recordShape.FindAllStringIndex(line, -1) {
			guarded := strings.HasPrefix(line[m[1]:], "CASE WHEN jsonb_typeof(") || strings.Contains(line[:m[0]], "THEN")
			require.True(t, guarded, "%s: unguarded %q", name, strings.TrimSpace(line))
		}
	}
}

// The SQL lists must name exactly the lossy pre-send steps and the gateway
// terminal actions of the record vocabulary, and the V0 rule must be the
// same text in the two series that use it.
func TestOpaqueStateQueryListsMatchVocabulary(t *testing.T) {
	b10 := Get("b10_known_lossy_success")
	for _, step := range opaquestate.PreSteps() {
		require.Equal(t, step.Lossy(), strings.Contains(b10, "'"+step.String()+"'"), step.String())
	}
	q := Get("b13_v0")
	for _, code := range opaquestate.ActionCodes() {
		require.Equal(t, code.Terminal(), strings.Contains(q, "'"+code.String()+"'"), "b13_v0: %s", code)
	}
	rule := func(name string) string {
		text := Get(name)
		start := strings.Index(text, "-- v0 rule")
		end := strings.Index(text[start:], "AS unconfirmed_failure,")
		require.True(t, start >= 0 && end > 0, name)
		return text[start : start+end]
	}
	require.Equal(t, rule("b13_v0"), rule("b14_logical_turns"))

	// V0 counts only an explicit list of confirmed kinds: every kind of the
	// vocabulary is either listed or deliberately left out (none, a relay's
	// redacted wording, unconfirmed), so a kind added later stays out of V0
	// until it is classified.
	excluded := map[opaquestate.Kind]bool{opaquestate.KindNone: true, opaquestate.KindRelayRedacted: true, opaquestate.KindUnconfirmed: true}
	v0 := rule("b13_v0")
	list := v0[strings.Index(v0, "x.rej->>'kind' IN (")+len("x.rej->>'kind' IN ("):]
	list = list[:strings.Index(list, ")")]
	for _, kind := range opaquestate.Kinds() {
		require.Equal(t, !excluded[kind], strings.Contains(list, "'"+kind.String()+"'"), "v0 list: %s", kind)
	}
}

// startPostgres creates a private database over a Unix socket; it never
// reads a connection URL or touches an existing database.
func startPostgres(t *testing.T) *sql.DB {
	t.Helper()
	initdb, err := exec.LookPath("initdb")
	if err != nil {
		t.Skip("local PostgreSQL initdb unavailable")
	}
	pgctl, err := exec.LookPath("pg_ctl")
	if err != nil {
		t.Skip("local PostgreSQL pg_ctl unavailable")
	}
	dir, err := os.MkdirTemp("", "opq-pg-")
	require.NoError(t, err)
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	data := filepath.Join(dir, "data")
	run := func(binary string, args ...string) {
		t.Helper()
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, binary, args...)
		cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "LC_ALL=C"}
		out, err := cmd.CombinedOutput()
		require.NoError(t, err, string(out))
	}
	run(initdb, "-D", data, "--no-locale", "--encoding=UTF8", "--auth=trust", "--username=opaque_query_test")
	run(pgctl, "-D", data, "-l", filepath.Join(dir, "server.log"), "-o", "-h '' -k '"+dir+"'", "-w", "start")
	t.Cleanup(func() { run(pgctl, "-D", data, "-m", "immediate", "-w", "stop") })
	db, err := sql.Open("postgres", fmt.Sprintf("host='%s' dbname=postgres user=opaque_query_test sslmode=disable", dir))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	ctx := context.Background()
	for _, stmt := range []string{
		"CREATE TABLE usage_logs (id BIGSERIAL PRIMARY KEY, gateway_request_id TEXT, api_key_id BIGINT, group_id BIGINT, account_id BIGINT, client_family TEXT, created_at TIMESTAMPTZ NOT NULL)",
		"CREATE TABLE gateway_unbilled_requests (id BIGSERIAL PRIMARY KEY, request_id VARCHAR(64) UNIQUE NOT NULL, api_key_id BIGINT, group_id BIGINT, account_id BIGINT, created_at TIMESTAMPTZ NOT NULL)",
		"CREATE TABLE ops_error_logs (id BIGSERIAL PRIMARY KEY, created_at TIMESTAMPTZ, gateway_request_id VARCHAR(128), provider_error_code VARCHAR(64), error_message TEXT, upstream_error_message TEXT, error_body TEXT, upstream_error_detail TEXT, upstream_errors JSONB)",
		// The accounts the dispatches name (B1 reads each dispatch's platform from its account).
		"CREATE TABLE accounts (id BIGSERIAL PRIMARY KEY, platform VARCHAR(50) NOT NULL, deleted_at TIMESTAMPTZ)",
		"INSERT INTO accounts (id, platform) VALUES (1, 'openai'), (2, 'anthropic'), (3, 'kimi')",
	} {
		_, err := db.ExecContext(ctx, stmt)
		require.NoError(t, err)
	}
	// The record column comes from the real migration.
	migration, err := migrations.FS.ReadFile("329_usage_opaque_state.sql")
	require.NoError(t, err)
	tx, err := db.BeginTx(ctx, nil)
	require.NoError(t, err)
	_, err = tx.ExecContext(ctx, string(migration))
	require.NoError(t, err)
	require.NoError(t, tx.Commit())
	return db
}

type store struct {
	t    *testing.T
	db   *sql.DB
	base time.Time
	n    int
}

// add stores a row; doc is the opaque_state document (nil: no record).
func (s *store) add(table string, gw string, apiKey, group int64, offset time.Duration, doc any) {
	s.t.Helper()
	s.n++
	if gw == "" {
		gw = fmt.Sprintf("synthetic-gw-%04d", s.n)
	}
	var raw any
	switch d := doc.(type) {
	case nil:
	case *opaquestate.Recorder:
		j, err := d.JSON()
		require.NoError(s.t, err)
		norm, err := opaquestate.NormalizeRecord(j)
		require.NoError(s.t, err)
		raw = string(norm)
	case string:
		raw = d
	}
	var err error
	if table == "usage_logs" {
		_, err = s.db.Exec("INSERT INTO usage_logs (gateway_request_id, api_key_id, group_id, account_id, created_at, opaque_state) VALUES ($1,$2,$3,1,$4,$5)",
			gw, apiKey, group, s.base.Add(offset), raw)
	} else {
		_, err = s.db.Exec("INSERT INTO gateway_unbilled_requests (request_id, api_key_id, group_id, account_id, created_at, opaque_state) VALUES ($1,$2,$3,1,$4,$5)",
			gw, apiKey, group, s.base.Add(offset), raw)
	}
	require.NoError(s.t, err)
}

func queryRows(t *testing.T, db *sql.DB, name string, args ...any) ([]map[string]any, error) {
	t.Helper()
	tx, err := db.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	rows, err := tx.Query(Get(name), args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	cols, err := rows.Columns()
	require.NoError(t, err)
	var out []map[string]any
	for rows.Next() {
		values := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range values {
			ptrs[i] = &values[i]
		}
		require.NoError(t, rows.Scan(ptrs...))
		row := map[string]any{}
		for i, c := range cols {
			if b, ok := values[i].([]byte); ok {
				row[c] = string(b)
			} else {
				row[c] = values[i]
			}
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

func queryArgs(name string, from, to time.Time) []any {
	if name == "b14_logical_turns" {
		return []any{from, to, 300}
	}
	return []any{from, to}
}

func runAll(t *testing.T, db *sql.DB, from, to time.Time) map[string][]map[string]any {
	t.Helper()
	out := map[string][]map[string]any{}
	for _, name := range Names() {
		rows, err := queryRows(t, db, name, queryArgs(name, from, to)...)
		require.NoError(t, err, name)
		out[name] = rows
	}
	return out
}

func num(t *testing.T, row map[string]any, col string) int64 {
	t.Helper()
	switch v := row[col].(type) {
	case int64:
		return v
	case nil:
		return 0
	case string:
		var n int64
		_, err := fmt.Sscan(v, &n)
		require.NoError(t, err, col)
		return n
	}
	t.Fatalf("column %s has %T", col, row[col])
	return 0
}

func tenant(t *testing.T) opaquestate.TenantDigester {
	t.Helper()
	d, err := opaquestate.NewDigester([]byte("synthetic-query-secret"))
	require.NoError(t, err)
	return d.ForTenant(42)
}

// rec builds a record: an inbound census, dispatches, a final.
func rec(t *testing.T, outcome opaquestate.FinalOutcome, delivery opaquestate.Delivery, session, body string, edit func(*opaquestate.Recorder)) *opaquestate.Recorder {
	t.Helper()
	r := opaquestate.NewRecorder()
	r.RecordPlatform(opaquestate.PlatformOpenAI)
	var in opaquestate.Census
	in.Items.Add(opaquestate.CategoryReasoning, 1)
	r.RecordCensus(in)
	if session != "" {
		r.RecordSessionSource(opaquestate.SessionHeader) // only a header session is chain evidence
		r.RecordChainSession(tenant(t), session)
		r.RecordChainBody(tenant(t), opaquestate.FingerprintBody([]byte(body), opaquestate.NewBudget(time.Hour)))
	}
	if edit != nil {
		edit(r)
	}
	r.RecordFinal(opaquestate.Final{Outcome: outcome, Delivery: delivery})
	return r
}

func TestOpaqueStateQueriesOnSyntheticRows(t *testing.T) {
	db := startPostgres(t)
	base := time.Date(2026, 1, 10, 12, 0, 0, 0, time.UTC)
	s := &store{t: t, db: db, base: base}
	from, to := base.Add(-time.Hour), base.Add(time.Hour)

	// The review's counterexample: a legal record with only not_sent and no
	// inbound census, next to ordinary rows.
	onlyNotSent := opaquestate.NewRecorder()
	onlyNotSent.RecordNotSent()
	s.add("gateway_unbilled_requests", "", 1, 7, 0, onlyNotSent)

	// B14: failed -> completed -> failed is one chain and v1 only.
	for i, o := range []opaquestate.FinalOutcome{opaquestate.FinalFailed, opaquestate.FinalCompleted, opaquestate.FinalFailed} {
		d := opaquestate.DeliveryNone
		if o == opaquestate.FinalCompleted {
			d = opaquestate.DeliveryCompleted
		}
		s.add("usage_logs", "", 1, 7, time.Duration(i)*time.Second, rec(t, o, d, "chain-a", "body-a", nil))
	}
	// failed -> completed and delivered: vr.
	s.add("usage_logs", "", 1, 7, 10*time.Second, rec(t, opaquestate.FinalFailed, opaquestate.DeliveryNone, "chain-b", "body-b", nil))
	s.add("usage_logs", "", 1, 7, 11*time.Second, rec(t, opaquestate.FinalCompleted, opaquestate.DeliveryCompleted, "chain-b", "body-b", nil))
	// failed -> canceled: neither.
	s.add("usage_logs", "", 1, 7, 20*time.Second, rec(t, opaquestate.FinalFailed, opaquestate.DeliveryNone, "chain-c", "body-c", nil))
	s.add("usage_logs", "", 1, 7, 21*time.Second, rec(t, opaquestate.FinalCanceled, opaquestate.DeliveryNone, "chain-c", "body-c", nil))
	// A row without a record and an untrusted request.
	s.add("usage_logs", "", 1, 7, 30*time.Second, nil)
	s.add("usage_logs", "", 1, 7, 31*time.Second, rec(t, opaquestate.FinalFailed, opaquestate.DeliveryNone, "", "", nil))

	// B10: a completed request whose delivering dispatch carried a lossy
	// conversion, and one with no dispatch saying it delivered.
	conv, ok := opaquestate.NewConversion(opaquestate.ConvFieldToolStrict, opaquestate.ConvOmit, 0)
	require.True(t, ok)
	s.add("usage_logs", "", 2, 8, 40*time.Second, rec(t, opaquestate.FinalCompleted, opaquestate.DeliveryCompleted, "", "", func(r *opaquestate.Recorder) {
		failed := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1})
		r.FinishDispatch(failed, opaquestate.DispatchResult{HTTPStatus: 503, Outcome: opaquestate.OutcomeUpstreamError})
		won := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1, Conv: []opaquestate.Conversion{conv}})
		r.FinishDispatch(won, opaquestate.DispatchResult{HTTPStatus: 200, Outcome: opaquestate.OutcomeOK, Delivery: opaquestate.DeliveryCompleted})
	}))
	s.add("usage_logs", "", 2, 8, 41*time.Second, rec(t, opaquestate.FinalCompleted, opaquestate.DeliveryCompleted, "", "", func(r *opaquestate.Recorder) {
		r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1, Conv: []opaquestate.Conversion{conv}})
		r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1})
	}))

	// B1 across platforms: an OpenAI rejection, and an Anthropic request
	// whose dispatch carried reasoning (another platform's sends are not the
	// OpenAI denominator).
	s.add("usage_logs", "", 3, 9, 50*time.Second, rec(t, opaquestate.FinalFailed, opaquestate.DeliveryNone, "", "", func(r *opaquestate.Recorder) {
		var out opaquestate.CategoryCounts
		out.Add(opaquestate.CategoryReasoning, 1)
		seq := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1, Out: out})
		r.RecordRejection(opaquestate.Rejection{Seq: opaquestate.SeqRef(seq), Platform: opaquestate.PlatformOpenAI,
			Kind: opaquestate.KindCiphertextUnverifiable, Family: opaquestate.FamilyReasoning})
		r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1, OutState: opaquestate.CensusUnknown})
	}))
	anthropic := opaquestate.NewRecorder()
	anthropic.RecordPlatform(opaquestate.PlatformAnthropic)
	var out opaquestate.CategoryCounts
	out.Add(opaquestate.CategoryReasoning, 5)
	anthropic.BeginDispatch(opaquestate.DispatchStart{AccountID: 2, Out: out})
	s.add("usage_logs", "", 3, 9, 51*time.Second, anthropic)

	// B13: one gateway request with a usage row and an unbilled row counts
	// once; a protective terminal that also had a rejection shows the overlap.
	dup := rec(t, opaquestate.FinalFailed, opaquestate.DeliveryNone, "", "", func(r *opaquestate.Recorder) {
		seq := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1})
		r.RecordRejection(opaquestate.Rejection{Seq: opaquestate.SeqRef(seq), Kind: opaquestate.KindCiphertextUnverifiable})
	})
	s.add("usage_logs", "synthetic-dup", 4, 10, 60*time.Second, dup)
	s.add("gateway_unbilled_requests", "synthetic-dup", 4, 10, 60*time.Second, dup)
	protective := opaquestate.NewRecorder()
	seq := protective.BeginDispatch(opaquestate.DispatchStart{AccountID: 1})
	protective.RecordRejection(opaquestate.Rejection{Seq: opaquestate.SeqRef(seq), Kind: opaquestate.KindCiphertextUnverifiable})
	protective.RecordFinal(opaquestate.Final{Outcome: opaquestate.FinalFailed, Action: opaquestate.ActionCompactionRefused})
	s.add("usage_logs", "", 4, 11, 61*time.Second, protective)

	res := runAll(t, db, from, to)

	b14 := res["b14_logical_turns"][0]
	require.EqualValues(t, 1, num(t, b14, "v1"), "failed -> completed -> failed is v1")
	require.EqualValues(t, 1, num(t, b14, "vr"), "only failed -> delivered completion is vr")
	require.EqualValues(t, 1, num(t, b14, "tail_canceled"))
	require.EqualValues(t, 3, num(t, b14, "logical_turns"))
	require.EqualValues(t, num(t, b14, "logical_turns"), num(t, b14, "v1")+num(t, b14, "vr")+num(t, b14, "tail_canceled")+
		num(t, b14, "tail_unknown")+num(t, b14, "ok")+num(t, b14, "no_failure_unknown_tail"), "classes are exclusive and complete")
	require.GreaterOrEqual(t, num(t, b14, "requests_without_record"), int64(1))
	require.GreaterOrEqual(t, num(t, b14, "unknown_requests"), int64(1))

	b10 := res["b10_known_lossy_success"][0]
	require.EqualValues(t, 1, num(t, b10, "known_lossy_completed"))
	require.EqualValues(t, 1, num(t, b10, "by_conversion"))
	require.GreaterOrEqual(t, num(t, b10, "completed_winner_unknown"), int64(1), "no delivering dispatch: not attributed to the last one")

	var openai map[string]any
	for _, row := range res["b01_classified_rejections"] {
		if row["platform"] == "openai" && row["family"] == "reasoning" {
			openai = row
		}
	}
	require.NotNil(t, openai)
	require.EqualValues(t, 1, num(t, openai, "sends_with_category"), "another platform's dispatches are not the denominator")
	require.EqualValues(t, 1, num(t, openai, "sends_out_unknown"))

	var dupRows, v0 int64
	for _, row := range res["b13_v0"] {
		if num(t, row, "group_id") == 10 {
			dupRows += num(t, row, "requests")
			v0 += num(t, row, "v0")
		}
	}
	require.EqualValues(t, 1, dupRows, "one gateway request, two rows: counted once")
	require.EqualValues(t, 1, v0)
	var overlap bool
	for _, row := range res["b13_terminals_by_rule"] {
		if num(t, row, "group_id") == 11 {
			require.Equal(t, "behavior:checkpoint_protection", row["attributed_to"])
			overlap = row["also_vendor_rejection"] == true
		}
	}
	require.True(t, overlap)
}

// TestOpaqueStateQueriesAcceptEveryLegalShape runs every query over records
// generated from a full record by removing fields, nulling them, emptying
// them and replacing them with scalars of every JSON type, at every level.
// No query may fail on any of them.
func TestOpaqueStateQueriesAcceptEveryLegalShape(t *testing.T) {
	db := startPostgres(t)
	base := time.Date(2026, 2, 1, 0, 0, 0, 0, time.UTC)
	s := &store{t: t, db: db, base: base}
	full := rec(t, opaquestate.FinalFailed, opaquestate.DeliveryNone, "s", "b", func(r *opaquestate.Recorder) {
		var out opaquestate.CategoryCounts
		out.Add(opaquestate.CategoryReasoning, 2)
		seq := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1, Out: out})
		r.FinishDispatch(seq, opaquestate.DispatchResult{HTTPStatus: 400, StreamStatus: opaquestate.StreamFailed,
			Outcome: opaquestate.OutcomeRejected, Delivery: opaquestate.DeliveryNone})
		r.RecordRejection(opaquestate.Rejection{Seq: opaquestate.SeqRef(seq), Platform: opaquestate.PlatformOpenAI,
			Kind: opaquestate.KindCiphertextUnverifiable, Family: opaquestate.FamilyReasoning})
		id := r.RecordAction(opaquestate.Action{TriggerSeq: opaquestate.SeqRef(seq), Code: opaquestate.ActionReasoningOmit, Count: 1})
		r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1, Applied: []opaquestate.ActionID{id}})
		r.RecordShadow(opaquestate.Shadow{Seq: opaquestate.SeqRef(seq), Policy: opaquestate.PolicyM3Strict, Would: opaquestate.WouldNotTrigger})
		r.RecordMarkers(opaquestate.Markers{OutputScannable: true, FirstOutput: 1})
		r.RecordPlaceholder(opaquestate.PlaceholderM3, 1)
	})
	raw, err := full.JSON()
	require.NoError(t, err)
	var doc map[string]any
	require.NoError(t, json.Unmarshal(raw, &doc))

	replacements := []any{"<delete>", nil, []any{}, map[string]any{}, "text", 1.5, -7, true, false, []any{1, "x", nil}, map[string]any{"x": []any{}}}
	rng := rand.New(rand.NewSource(7))
	var mutate func(v any, depth int) any
	mutate = func(v any, depth int) any {
		switch x := v.(type) {
		case map[string]any:
			out := map[string]any{}
			for k, child := range x {
				if rng.Intn(4) == 0 {
					r := replacements[rng.Intn(len(replacements))]
					if r == "<delete>" {
						continue
					}
					out[k] = r
					continue
				}
				out[k] = mutate(child, depth+1)
			}
			return out
		case []any:
			out := make([]any, 0, len(x))
			for _, child := range x {
				if rng.Intn(5) == 0 {
					out = append(out, replacements[1+rng.Intn(len(replacements)-1)])
					continue
				}
				out = append(out, mutate(child, depth+1))
			}
			return out
		}
		return v
	}
	tables := []string{"usage_logs", "gateway_unbilled_requests"}
	for i := 0; i < 400; i++ {
		b, err := json.Marshal(mutate(doc, 0))
		require.NoError(t, err)
		s.add(tables[i%2], "", int64(1+i%3), int64(1+i%4), time.Duration(i)*time.Second, string(b))
	}
	// Roots that are not objects, and a missing record.
	for _, root := range []string{`null`, `[]`, `"x"`, `7`, `true`, `{}`} {
		s.add("usage_logs", "", 1, 1, time.Minute, root)
	}
	s.add("usage_logs", "", 1, 1, time.Minute, nil)
	_, err = db.Exec(`INSERT INTO ops_error_logs (created_at, gateway_request_id, error_message, upstream_errors) VALUES
		($1, 'synthetic-gw-0001', 'invalid_encrypted_content', '[{"message":"x"}]'), ($1, NULL, NULL, '"scalar"'), ($1, '', 'x', NULL)`, base)
	require.NoError(t, err)

	res := runAll(t, db, base.Add(-time.Hour), base.Add(24*time.Hour))
	require.Len(t, res["b14_logical_turns"], 1)
	require.Len(t, res["b09_markers"], 1)
	require.Len(t, res["b10_known_lossy_success"], 1)
}

// The review's counterexamples for the three acceptance denominators, on
// real PostgreSQL.
func TestOpaqueStateQueryDenominators(t *testing.T) {
	db := startPostgres(t)
	base := time.Date(2026, 3, 1, 12, 0, 0, 0, time.UTC)
	s := &store{t: t, db: db, base: base}
	from, to := base.Add(-time.Hour), base.Add(time.Hour)

	// B1: an OpenAI ingress request with one Claude thinking dispatch to an
	// Anthropic account, refused by Claude. The denominator is that
	// dispatch (its account's platform), not the request's ingress platform.
	cross := opaquestate.NewRecorder()
	cross.RecordPlatform(opaquestate.PlatformOpenAI)
	var thinking opaquestate.CategoryCounts
	thinking.Add(opaquestate.CategoryClaudeThinking, 1)
	seq := cross.BeginDispatch(opaquestate.DispatchStart{AccountID: 2, Out: thinking})
	cross.RecordRejection(opaquestate.Rejection{Seq: opaquestate.SeqRef(seq), Platform: opaquestate.PlatformAnthropic,
		Kind: opaquestate.KindSignatureInvalid, Family: opaquestate.FamilyClaudeThinking})
	s.add("usage_logs", "", 1, 30, 0, cross)

	// B13: one comparison group (same group, platform, client family) of 10
	// requests, all with reasoning in their census; one of them is V0.
	for i := 0; i < 10; i++ {
		r := opaquestate.NewRecorder()
		r.RecordPlatform(opaquestate.PlatformOpenAI)
		var in opaquestate.Census
		in.Items.Add(opaquestate.CategoryReasoning, 1)
		r.RecordCensus(in)
		outcome := opaquestate.FinalCompleted
		if i == 0 {
			d := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 1})
			r.RecordRejection(opaquestate.Rejection{Seq: opaquestate.SeqRef(d), Platform: opaquestate.PlatformOpenAI,
				Kind: opaquestate.KindCiphertextUnverifiable, Family: opaquestate.FamilyReasoning})
			outcome = opaquestate.FinalFailed
		}
		r.RecordFinal(opaquestate.Final{Outcome: outcome})
		s.add("usage_logs", "", 1, 20, time.Duration(i+1)*time.Second, r)
	}
	_, err := db.Exec("UPDATE usage_logs SET client_family = 'codex' WHERE group_id = 20")
	require.NoError(t, err)

	// B10: a record without "in" and one with "in": null are both census
	// unknown (SQL NULL from a missing field must not drop the first).
	s.add("usage_logs", "", 1, 40, 30*time.Second, `{"v":1,"record":"complete","not_sent":1}`)
	s.add("usage_logs", "", 1, 40, 31*time.Second, `{"v":1,"record":"complete","in":null,"not_sent":1}`)

	res := runAll(t, db, from, to)

	var b1 map[string]any
	for _, row := range res["b01_classified_rejections"] {
		if row["platform"] == "anthropic" && row["family"] == "claude_thinking" {
			b1 = row
		}
	}
	require.NotNil(t, b1)
	require.EqualValues(t, 1, num(t, b1, "rejections"))
	require.EqualValues(t, 1, num(t, b1, "sends_with_category"), "the dispatch's own account platform")
	require.EqualValues(t, 0, num(t, b1, "sends_out_unknown"))

	var b13 map[string]any
	for _, row := range res["b13_v0"] {
		if num(t, row, "group_id") == 20 && row["kind"] == "ciphertext_unverifiable" {
			b13 = row
		}
	}
	require.NotNil(t, b13)
	require.EqualValues(t, 1, num(t, b13, "v0"))
	require.EqualValues(t, 10, num(t, b13, "group_requests_with_opaque"))
	require.Equal(t, "1000.00", fmt.Sprint(b13["v0_per_10k"]), "V0 over the whole group's exposure")

	b10 := res["b10_known_lossy_success"][0]
	// The two records above and the B1 record (no census recorded) have no
	// usable "in": a missing in and a null in are both unknown.
	require.EqualValues(t, 3, num(t, b10, "census_unknown"))
}

// The review's counterexample on a real PostgreSQL: one failed request whose
// only rejection is unconfirmed (an operator keyword or a broad pattern),
// exported by the real recorder export and normalized for storage, on a
// dispatch counted only partially that did not show the family. Every query
// runs; V0 stays 0 in B13 and B14 and the request is reported as an
// unconfirmed failure in its own row; B1 reports the partial send as
// undetermined instead of leaving it out of every column.
func TestOpaqueStateQueriesUnconfirmedAndUndetermined(t *testing.T) {
	db := startPostgres(t)
	base := time.Date(2026, 4, 1, 12, 0, 0, 0, time.UTC)
	s := &store{t: t, db: db, base: base}
	from, to := base.Add(-time.Hour), base.Add(time.Hour)

	r := opaquestate.NewRecorder()
	r.RecordPlatform(opaquestate.PlatformAnthropic)
	var in opaquestate.Census
	in.Items.Add(opaquestate.CategoryClaudeThinking, 1)
	r.RecordCensus(in)
	seq := r.BeginDispatch(opaquestate.DispatchStart{AccountID: 2, OutState: opaquestate.CensusPartial})
	r.RecordRejection(opaquestate.Rejection{Seq: opaquestate.SeqRef(seq), Platform: opaquestate.PlatformAnthropic,
		Kind: opaquestate.KindUnconfirmed, Family: opaquestate.FamilyClaudeThinking})
	r.RecordFinal(opaquestate.Final{Outcome: opaquestate.FinalFailed, Delivery: opaquestate.DeliveryNone})
	_, raw, err := r.Export()
	require.NoError(t, err)
	norm, err := opaquestate.NormalizeRecord(raw)
	require.NoError(t, err)
	s.add("usage_logs", "", 1, 50, 0, string(norm))

	res := runAll(t, db, from, to)
	require.Len(t, res["b13_v0"], 1)
	b13 := res["b13_v0"][0]
	require.Equal(t, "unconfirmed", b13["kind"], "its own row")
	require.EqualValues(t, 0, num(t, b13, "v0"))
	require.EqualValues(t, 1, num(t, b13, "unconfirmed_failures"))
	require.EqualValues(t, 1, num(t, b13, "group_caliber_terminals"), "still a failed terminal of the group caliber")
	require.Equal(t, "0.00", fmt.Sprint(b13["v0_per_10k"]))

	b14 := res["b14_logical_turns"][0]
	require.EqualValues(t, 0, num(t, b14, "v0_requests"))
	require.EqualValues(t, 1, num(t, b14, "unconfirmed_failure_requests"))

	require.Len(t, res["b13_terminals_by_rule"], 1)
	require.Equal(t, "unconfirmed_rejection", res["b13_terminals_by_rule"][0]["attributed_to"])

	require.Len(t, res["b01_classified_rejections"], 1)
	b1 := res["b01_classified_rejections"][0]
	require.EqualValues(t, 1, num(t, b1, "rejections"))
	require.EqualValues(t, 0, num(t, b1, "sends_with_category"))
	require.EqualValues(t, 0, num(t, b1, "sends_out_unknown"))
	require.EqualValues(t, 1, num(t, b1, "sends_undetermined"), "partial and the family not seen: undetermined")
}

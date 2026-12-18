//go:build unit

package handler

import (
	"bytes"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

// cooledAccounts reads which accounts of the harness carry a cooldown, and
// checks that it is the only mark they carry.
func cooledAccounts(t *testing.T, accounts []service.Account) map[int64]time.Duration {
	t.Helper()
	cooled := map[int64]time.Duration{}
	for _, account := range accounts {
		for key, value := range account.Extra {
			if !strings.HasPrefix(key, service.CapabilityMarksExtraKey+"_") || value == nil {
				continue
			}
			mark := value.(map[string]any)
			require.Equal(t, "effort_unsupported", mark["reason"])
			require.Equal(t, "effort:persistent", mark["shape"])
			expires, err := time.Parse(time.RFC3339Nano, mark["expires_at"].(string))
			require.NoError(t, err)
			cooled[account.ID] = time.Until(expires)
		}
	}
	return cooled
}

// One refusal spares every later request at the level the wait, whoever sends
// it, and leaves the account first choice for everything else.
func TestPersistentEffortCooldown(t *testing.T) {
	for name, configure := range map[string]func([]service.Account){
		"native":      nil,
		"passthrough": func(accounts []service.Account) { accounts[0].Extra = map[string]any{"openai_passthrough": true} },
		"mapped model": func(accounts []service.Account) {
			accounts[0].Credentials["model_mapping"] = map[string]any{"gpt-6.3-astra": "upstream-astra", "gpt-6.2-astra": "gpt-6.2-astra", "gpt-4.1": "gpt-4.1"}
		},
	} {
		for wording, refusal := range persistentRefusals {
			t.Run(name+"/"+wording, func(t *testing.T) {
				withHandlerResilience(t, nil)
				up := runRelayBlockTurns(t, refusal, nil, configure, []relayBlockTurn{
					{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
					{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{2}},
					{persistentTurn("two", "disabled", "RISKY1"), "", http.StatusOK, []int64{2}},
					{persistentTurn("three", "max", "hello"), "", http.StatusOK, []int64{1}},
					{persistentTurn("four", "low", "hello"), "", http.StatusOK, []int64{1}},
					{"hello", "", http.StatusOK, []int64{1}},
					// Another model of the account was never refused.
					{strings.ReplaceAll(persistentTurn("five", "disabled", "hello"), "gpt-6.3-astra", "gpt-6.2-astra"), "", http.StatusOK, []int64{1}},
				})
				cooled := cooledAccounts(t, up.repo.accounts)
				require.Len(t, cooled, 1)
				require.InDelta(t, time.Hour, cooled[1], float64(time.Minute))
				require.Empty(t, up.repo.pauses)
			})
		}
	}
}

func TestPersistentEffortCooldownOnChatOnlyAccount(t *testing.T) {
	withHandlerResilience(t, nil)
	up := runRelayBlockTurns(t, persistentRefused, nil, func(accounts []service.Account) {
		accounts[0].Extra = map[string]any{"openai_responses_supported": false}
	}, []relayBlockTurn{
		{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
		{persistentTurn("two", "disabled", "RISKY1"), "", http.StatusOK, []int64{2}},
	})
	require.Contains(t, cooledAccounts(t, up.repo.accounts), int64(1))
}

// The session moves once and keeps its prompt cache: its turns do not look for
// an account again each time.
func TestPersistentEffortCooldownMovesSession(t *testing.T) {
	withHandlerResilience(t, nil)
	hosts := []string{"a.example", "b.example", "c.example"}
	samePriority := func(accounts []service.Account) { accounts[2].Priority = accounts[1].Priority }
	runRelayBlockTurns(t, persistentRefused, hosts, samePriority, []relayBlockTurn{
		{persistentTurn("one", "high", "hello"), "", http.StatusOK, []int64{1}},
		{persistentTurn("two", "high", "hello"), "", http.StatusOK, []int64{1}},
		{persistentTurn("other", "disabled", "RISKY1 DOWN3"), "", http.StatusOK, []int64{1, 2}},
		{persistentTurn("one", "disabled", "hello"), "", http.StatusOK, []int64{2}},
		{persistentTurn("one", "high", "hello"), "", http.StatusOK, []int64{2}},
		{persistentTurn("one", "disabled", "hello"), "", http.StatusOK, []int64{2}},
		{persistentTurn("two", "high", "hello"), "", http.StatusOK, []int64{1}},
	})
}

// A sub-agent at the level leaves its parent where it is.
func TestPersistentEffortCooldownKeepsThreadTree(t *testing.T) {
	thread := func(effort, metadata string) string {
		return `{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":"tree","reasoning":{"effort":"` + effort + `"},"client_metadata":{` + metadata + `},"input":"hello"}`
	}
	root, child := `"thread_id":"root"`, `"thread_id":"child","x-codex-parent-thread-id":"root"`
	withHandlerResilience(t, nil)
	runRelayBlockTurns(t, persistentRefused, nil, nil, []relayBlockTurn{
		{persistentTurn("other", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
		{thread("high", root), "", http.StatusOK, []int64{1}},
		{thread("disabled", child), "", http.StatusOK, []int64{2}},
		{thread("disabled", child), "", http.StatusOK, []int64{2}},
		{thread("high", root), "", http.StatusOK, []int64{1}},
		// The root may move its own session.
		{thread("disabled", root), "", http.StatusOK, []int64{2}},
		{thread("high", root), "", http.StatusOK, []int64{2}},
	})
}

// A sub-agent that worked on another account compacts there. Its checkpoint
// does not go to the session's account, which neither issued it nor takes the
// level.
func TestPersistentEffortCooldownKeepsSubAgentCheckpoint(t *testing.T) {
	const checkpoint = `[{"type":"compaction","id":"cmp_1","encrypted_content":"gAAAAissuer2"},{"type":"message","role":"user","content":"RISKY1"}]`
	for name, key := range map[string]string{"shared session": "root", "own session": "child"} {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			child := func(effort, input string) string {
				return `{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":"` + key + `","reasoning":{"effort":"` + effort + `"},"client_metadata":{"thread_id":"child","x-codex-parent-thread-id":"root"},"input":` + input + `}`
			}
			root := `{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":"root","reasoning":{"effort":"high"},"client_metadata":{"thread_id":"root"},"input":"hello"}`
			runRelayBlockTurns(t, persistentRefused, nil, nil, []relayBlockTurn{
				{root, "", http.StatusOK, []int64{1}},
				{child("high", `"hello"`), "", http.StatusOK, []int64{1}},
				{persistentTurn("other", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
				{child("disabled", `"hello"`), "", http.StatusOK, []int64{2}},
				{child("disabled", checkpoint), "", http.StatusOK, []int64{2}},
				{child("disabled", checkpoint), "", http.StatusOK, []int64{2}},
				{root, "", http.StatusOK, []int64{1}},
			})
		})
	}
}

// With every account cooling, the request is sent as if none were, and the
// client reads the refusal instead of "no account".
func TestPersistentEffortCooldownIsNoDeadEnd(t *testing.T) {
	withHandlerResilience(t, nil)
	up := runRelayBlockTurns(t, persistentRefused, nil, nil, []relayBlockTurn{
		{persistentTurn("one", "disabled", "RISKY1 RISKY2"), "", http.StatusBadRequest, []int64{1, 2}},
		{persistentTurn("two", "disabled", "RISKY1 RISKY2"), "", http.StatusBadRequest, []int64{1, 2}},
		// One of them takes the level again.
		{persistentTurn("three", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
		{persistentTurn("four", "disabled", "hello"), "", http.StatusOK, []int64{1}},
	})
	require.Len(t, cooledAccounts(t, up.repo.accounts), 2)

	// The account left over fails: the cooled one is the last resort.
	runRelayBlockTurns(t, persistentRefused, nil, nil, []relayBlockTurn{
		{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
		{persistentTurn("two", "disabled", "DOWN2"), "", http.StatusOK, []int64{2, 1}},
	})
}

// The account that took a session over may fail once. The session goes back to
// it on the next turn, not to the one that refuses.
func TestPersistentEffortCooldownSurvivesFailedMove(t *testing.T) {
	withHandlerResilience(t, nil)
	runRelayBlockTurns(t, persistentRefused, nil, nil, []relayBlockTurn{
		{persistentTurn("one", "high", "hello"), "", http.StatusOK, []int64{1}},
		{persistentTurn("other", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
		{persistentTurn("one", "disabled", "RISKY1 DOWN2"), "", http.StatusBadRequest, []int64{2, 1}},
		{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{2}},
		{persistentTurn("one", "high", "hello"), "", http.StatusOK, []int64{2}},
	})
}

// A request with an image tool is refused, and spared the refusal, like others.
func TestPersistentEffortCooldownWithImageTool(t *testing.T) {
	withHandlerResilience(t, nil)
	turn := func(session string) string {
		return strings.Replace(persistentTurn(session, "disabled", "RISKY1"), `"stream":false`, `"stream":false,"tools":[{"type":"image_generation"}]`, 1)
	}
	runRelayBlockTurns(t, persistentRefused, nil, nil, []relayBlockTurn{
		{turn("one"), "", http.StatusOK, []int64{1, 2}},
		{turn("two"), "", http.StatusOK, []int64{2}},
		{persistentTurn("three", "disabled", "RISKY1"), "", http.StatusOK, []int64{2}},
	})
}

// The selection that goes without the cooldown is one selection: its log names
// the account that served, and the session has not left it.
func TestPersistentEffortCooldownLogsOneSelection(t *testing.T) {
	withHandlerResilience(t, nil)
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	runRelayBlockTurns(t, persistentRefused, []string{"a.example"}, nil, []relayBlockTurn{
		{persistentTurn("one", "high", "hello"), "", http.StatusOK, []int64{1}},
		{persistentTurn("other", "disabled", "RISKY1"), "", http.StatusBadRequest, []int64{1}},
		{persistentTurn("one", "disabled", "hello"), "", http.StatusOK, []int64{1}},
		{persistentTurn("new", "disabled", "hello"), "", http.StatusOK, []int64{1}},
	})
	require.Contains(t, logs.String(), "resilience.persistent_effort_cooldown")
	require.NotContains(t, logs.String(), "openai.sticky_bypass")
	sessions := 0
	for line := range strings.Lines(logs.String()) {
		if strings.Contains(line, "sched_quality.new_session") {
			sessions++
			require.EqualValues(t, 1, gjson.Get(line, "selected_account_id").Int(), line)
		}
	}
	require.Equal(t, 3, sessions)
}

// The cooldown ends by itself and with a change of credentials.
func TestPersistentEffortCooldownEnds(t *testing.T) {
	for name, end := range map[string]func(*service.Account){
		"expired": func(a *service.Account) {
			for key, value := range a.Extra {
				if mark, ok := value.(map[string]any); ok && strings.HasPrefix(key, service.CapabilityMarksExtraKey+"_") {
					mark["expires_at"] = time.Now().Add(-time.Second).Format(time.RFC3339Nano)
				}
			}
		},
		"new key": func(a *service.Account) { a.Credentials["api_key"] = "another-key" },
	} {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			refuse := []relayBlockTurn{{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}}}
			up := runRelayBlockTurns(t, persistentRefused, nil, nil, refuse)
			cooled := up.repo.accounts
			again := func(end func(*service.Account), want ...int64) {
				runRelayBlockTurns(t, persistentRefused, nil, func(accounts []service.Account) {
					accounts[0].Extra = cooled[0].Extra
					end(&accounts[0])
				}, []relayBlockTurn{{persistentTurn("two", "disabled", "hello"), "", http.StatusOK, want}})
			}
			again(func(*service.Account) {}, 2)
			again(end, 1)
		})
	}
}

// Requests that one account alone can serve go there whatever it refused.
func TestPersistentEffortCooldownKeepsBoundRequests(t *testing.T) {
	compacted := `[{"type":"compaction","id":"cmp_1","encrypted_content":"gAAAAissuer1"},{"type":"message","role":"user","content":"hello"}]`
	refusedElsewhere := relayBlockTurn{persistentTurn("other", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}}
	owned := relayBlockTurn{persistentTurn("one", "high", "hello"), "", http.StatusOK, []int64{1}}
	for name, turns := range map[string][]relayBlockTurn{
		"held history": {owned, refusedElsewhere, {persistentTurn("one", "disabled", compacted), "", http.StatusOK, []int64{1}}},
		"held history without an owner": {refusedElsewhere,
			{persistentTurn("one", "disabled", compacted), "", http.StatusOK, []int64{2}}},
		"chain": {owned, refusedElsewhere,
			{`{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":"one","reasoning":{"effort":"disabled"},"previous_response_id":"resp_1_1","input":"hello"}`, "", http.StatusOK, []int64{1}}},
		"stored item": {owned, refusedElsewhere,
			{persistentTurn("one", "disabled", `[{"type":"item_reference","id":"msg_1"}]`), "", http.StatusOK, []int64{1}}},
		"sub-agent task": {
			{`{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":"root","reasoning":{"effort":"high"},"client_metadata":{"thread_id":"root"},"input":"hello"}`, "", http.StatusOK, []int64{1}},
			refusedElsewhere,
			{`{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":"child","reasoning":{"effort":"disabled"},"client_metadata":{"thread_id":"child","x-codex-parent-thread-id":"root"},"input":[{"type":"agent_message","content":[{"type":"encrypted_content","encrypted_content":"gAAAAissuer1"}]}]}`, "", http.StatusOK, []int64{1}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			runRelayBlockTurns(t, persistentRefused, nil, nil, turns)
		})
	}
}

// Only a refusal of the level starts it.
func TestPersistentEffortCooldownNeedsARefusedLevel(t *testing.T) {
	for name, tc := range map[string]struct{ request, refusal string }{
		"another level":   {persistentTurn("one", "max", "RISKY1"), persistentRefused},
		"unexplained":     {persistentTurn("one", "disabled", "RISKY1"), unexplained400},
		"other parameter": {persistentTurn("one", "disabled", "RISKY1"), `{"error":{"message":"Unsupported parameter","type":"invalid_request_error","param":"reasoning.summary"}}`},
	} {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			up, _, _ := runRelayBlock(t, EndpointResponses, []string{"a.example"}, map[int64]string{1: tc.refusal}, relayBlockOptions{body: tc.request})
			require.Empty(t, cooledAccounts(t, up.repo.accounts))
		})
	}
	t.Run("switched off", func(t *testing.T) {
		withHandlerResilience(t, func(s *resilience.Settings) { s.Enabled = false })
		up, _, _ := runRelayBlock(t, EndpointResponses, []string{"a.example"}, map[int64]string{1: persistentRefused}, relayBlockOptions{body: persistentTurn("one", "disabled", "RISKY1")})
		require.Empty(t, cooledAccounts(t, up.repo.accounts))
	})
}

// An account that stands in for a cooling one is treated like one reached after
// the refusal: its own limits do not end the request.
func TestPersistentEffortCooldownKeepsLookingPastStandIn(t *testing.T) {
	chatOnly := func(a *service.Account) { a.Extra = map[string]any{"openai_responses_supported": false} }
	const tools = `,"tools":[{"type":"function","name":"run","parameters":{"type":"object","properties":{}}}]`
	checkpoint := persistentTurn("one", "disabled", `[{"type":"compaction","id":"cmp_1","encrypted_content":"gAAAAissuer9"},{"type":"message","role":"user","content":"go on"}]`)
	type standIn struct {
		configure     func(*service.Account)
		body, refusal string
	}
	cases := map[string]standIn{
		"chat only, tools":      {configure: chatOnly, body: effortRequest("disabled", tools)},
		"chat only, checkpoint": {configure: chatOnly, body: checkpoint},
		"vague passthrough": {configure: func(a *service.Account) { a.Extra = map[string]any{"openai_passthrough": true} },
			body: effortRequest("disabled", ""), refusal: unexplained400},
	}
	for name, codes := range map[string][]any{"with 400": {float64(http.StatusBadRequest)}, "without 400": {float64(http.StatusUnauthorized)}} {
		cases["vague, custom codes "+name] = standIn{configure: func(a *service.Account) {
			a.Credentials["custom_error_codes_enabled"], a.Credentials["custom_error_codes"] = true, codes
		}, body: effortRequest("disabled", ""), refusal: unexplained400}
	}
	for wording, refusal := range persistentRefusals {
		cases["official, "+wording] = standIn{configure: func(a *service.Account) {
			a.Type = service.AccountTypeOAuth
			a.Credentials = map[string]any{"access_token": "test-token", "chatgpt_account_id": "test-account"}
		}, body: effortRequest("disabled", ""), refusal: refusal}
	}
	hosts := []string{"a.example", "b.example", "c.example"}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			var cooling map[string]any
			run := func() *relayBlockUpstream {
				refusals := map[int64]string{1: persistentRefused}
				if tc.refusal != "" {
					refusals[2] = tc.refusal
				}
				up, rec, _ := runRelayBlock(t, EndpointResponses, hosts, refusals, relayBlockOptions{body: tc.body, configure: func(accounts []service.Account) {
					tc.configure(&accounts[1])
					accounts[0].Extra = cooling
				}})
				require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
				require.Empty(t, up.repo.pauses)
				return up
			}
			served := []int64{3}
			if tc.refusal != "" {
				served = []int64{2, 3}
			}
			up := run()
			require.Equal(t, append([]int64{1}, served...), up.accounts, "refused in this request")
			cooling = up.repo.accounts[0].Extra
			up = run()
			require.Equal(t, served, up.accounts, "cooling")
			if name == "chat only, checkpoint" {
				require.Contains(t, up.wires[0], "gAAAAissuer9")
			}
		})
	}
}

// coolingExtra returns what a refusal leaves on account id of hosts.
func coolingExtra(t *testing.T, hosts []string, id int64) map[string]any {
	t.Helper()
	up, _, _ := runRelayBlock(t, EndpointResponses, hosts, map[int64]string{id: persistentRefused}, relayBlockOptions{body: effortRequest("disabled", ""), configure: func(accounts []service.Account) {
		for i := range accounts {
			accounts[i].Schedulable = accounts[i].ID == id
		}
	}})
	require.Len(t, cooledAccounts(t, up.repo.accounts), 1)
	return up.repo.accounts[id-1].Extra
}

// With the last account cooling, the others' answers get the handling they have
// without it: a cause goes to the client, and a relay's own 404 leaves the site.
func TestPersistentEffortCooldownKeepsExplainedAnswers(t *testing.T) {
	for name, tc := range map[string]struct {
		hosts    []string
		refusals map[int64]string
		status   int
		codes    bool // account 1 has custom error codes without the status
		want     []int64
	}{
		"relay's own 404": {[]string{"b.example", "b.example", "b.example", "b.example", "c.example", "a.example"},
			map[int64]string{1: unexplained404, 2: unexplained404, 3: unexplained404, 4: unexplained404}, http.StatusNotFound, false, []int64{1, 5}},
		"context window in a 502": {[]string{"b.example", "a.example"},
			map[int64]string{1: `{"error":{"code":"context_length_exceeded","message":"Your input exceeds the context window of this model"}}`}, http.StatusBadGateway, false, []int64{1}},
		"cyber policy in a 403": {[]string{"b.example", "a.example"},
			map[int64]string{1: `{"error":{"code":"cyber_policy","type":"invalid_request_error","message":"This content was flagged"}}`}, http.StatusForbidden, false, []int64{1}},
		"cyber policy, custom codes": {[]string{"b.example", "a.example"},
			map[int64]string{1: `{"error":{"code":"cyber_policy","type":"invalid_request_error","message":"This content was flagged"}}`}, http.StatusBadRequest, true, []int64{1}},
	} {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			last := len(tc.hosts)
			cooling := coolingExtra(t, tc.hosts, int64(last))
			run := func(extra map[string]any) string {
				up, rec, _ := runRelayBlock(t, EndpointResponses, tc.hosts, tc.refusals, relayBlockOptions{refusalStatus: tc.status, body: effortRequest("disabled", ""), configure: func(accounts []service.Account) {
					accounts[last-1].Extra = extra
					if tc.codes {
						accounts[0].Credentials["custom_error_codes_enabled"] = true
						accounts[0].Credentials["custom_error_codes"] = []any{float64(http.StatusUnauthorized)}
					}
				}})
				require.Equal(t, tc.want, up.accounts, rec.Body.String())
				return fmt.Sprint(rec.Code, rec.Body.String())
			}
			require.Equal(t, run(nil), run(cooling))
		})
	}
}

// Where the other sites refuse without a cause, the cooling account is asked
// after all: it tells the client what to change.
func TestPersistentEffortCooldownStillNamesTheCause(t *testing.T) {
	withHandlerResilience(t, nil)
	hosts := []string{"a.example", "b.example", "c.example"}
	cooling := coolingExtra(t, hosts, 1)
	up, rec, _ := runRelayBlock(t, EndpointResponses, hosts, map[int64]string{1: persistentRefused, 2: unexplained400, 3: unexplained400},
		relayBlockOptions{body: effortRequest("disabled", ""), configure: func(accounts []service.Account) { accounts[0].Extra = cooling }})
	require.Equal(t, []int64{2, 3, 1}, up.accounts)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	require.Contains(t, rec.Body.String(), "reasoning level is not available")
}

// A sub-agent's later turns no longer come across the account it avoids. The
// next one still stands in for it.
func TestPersistentEffortCooldownStandInForSubAgent(t *testing.T) {
	withHandlerResilience(t, nil)
	body := func(session, effort, metadata string) string {
		return `{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":"` + session + `","reasoning":{"effort":"` + effort + `"},"client_metadata":{` + metadata + `},"input":"RISKY1","tools":[{"type":"function","name":"run","parameters":{"type":"object","properties":{}}}]}`
	}
	root := strings.Replace(body("root", "high", `"thread_id":"root"`), "RISKY1", "hello", 1)
	child := body("root", "disabled", `"thread_id":"child","x-codex-parent-thread-id":"root"`)
	runRelayBlockTurns(t, persistentRefused, []string{"a.example", "b.example", "c.example"}, func(accounts []service.Account) {
		accounts[1].Extra = map[string]any{"openai_responses_supported": false}
	}, []relayBlockTurn{
		{root, "", http.StatusOK, []int64{1}},
		{body("other", "disabled", `"thread_id":"other"`), "", http.StatusOK, []int64{1, 3}},
		{child, "", http.StatusOK, []int64{3}},
		{child, "", http.StatusOK, []int64{3}},
		{child, "", http.StatusOK, []int64{3}},
		{root, "", http.StatusOK, []int64{1}},
	})
}

// An answer that is not about the request does not end it on a stand-in, as it
// does not after a refusal. One about a part of the request does.
func TestPersistentEffortCooldownMovesPastSiteFaults(t *testing.T) {
	hosts := []string{"a.example", "b.example", "c.example"}
	passthrough := func(a *service.Account) { a.Extra = map[string]any{"openai_passthrough": true} }
	for name, tc := range map[string]struct {
		status    int
		answer    string
		configure func(*service.Account)
		want      []int64
	}{
		"no such path":      {http.StatusNotFound, `{"error":{"message":"Invalid URL (POST /v1/responses)","type":"invalid_request_error","param":"","code":""}}`, nil, []int64{2, 3}},
		"upstream timeout":  {http.StatusRequestTimeout, `{"error":{"message":"stream timeout","type":"upstream_error"}}`, nil, []int64{2, 3}},
		"key has no access": {http.StatusForbidden, `{"error":{"message":"The group is not available for this key","type":"new_api_error"}}`, passthrough, []int64{2, 3}},
		"missing file":      {http.StatusNotFound, `{"error":{"message":"No such file","type":"invalid_request_error","param":"","code":""}}`, nil, []int64{2}},
	} {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			cooling := coolingExtra(t, hosts, 1)
			up, rec, _ := runRelayBlock(t, EndpointResponses, hosts, map[int64]string{1: persistentRefused, 2: tc.answer}, relayBlockOptions{refusalStatus: tc.status, body: effortRequest("disabled", ""), configure: func(accounts []service.Account) {
				accounts[0].Extra = cooling
				if tc.configure != nil {
					tc.configure(&accounts[1])
				}
			}})
			require.Equal(t, tc.want, up.accounts, rec.Body.String())
			require.Equal(t, len(tc.want) == 2, rec.Code == http.StatusOK, rec.Body.String())
		})
	}
}

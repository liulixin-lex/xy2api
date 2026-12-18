//go:build unit

package handler

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const (
	persistentRefused = `{"error":{"code":"invalid_request","message":"The requested reasoning level is not available, use one of low, medium, high, xhigh, max","param":"","type":"invalid_request"}}`
	// Two forms that the model availability check takes for a missing model.
	persistentRefusedAsModel = `{"error":{"message":"reasoning effort \"disabled\" for this model is not supported","type":"invalid_request_error"}}`
	persistentRefusedAsCode  = `{"error":{"code":"model_not_supported","message":"This model does not support reasoning effort 'disabled'","type":"invalid_request_error","param":"model"}}`
)

// persistentRefusals are the forms an account must be spared for alike.
var persistentRefusals = map[string]string{"level": persistentRefused, "model": persistentRefusedAsModel, "model code": persistentRefusedAsCode}

func effortRequest(effort, extra string) string {
	return fmt.Sprintf(`{"model":"gpt-6.3-astra","stream":false,"reasoning":{"effort":%q},"input":"hello"%s}`, effort, extra)
}

// The level is sent unchanged to the next site, whatever the refusal says.
func TestPersistentEffortRefusalSwitchesSite(t *testing.T) {
	hosts := []string{"a.example", "a.example", "b.example", "c.example"}
	for name, body := range map[string]string{
		"level only":       persistentRefused,
		"named as a model": persistentRefusedAsModel,
		"model code":       persistentRefusedAsCode,
		"cli proxy":        `{"error":{"message":"level \"disabled\" not supported, valid levels: low, medium, high, xhigh, max","type":"invalid_request_error","code":"invalid_request"}}`,
		"provider wording": `{"error":{"message":"Unsupported value: 'disabled' is not supported.","type":"invalid_request_error","param":"reasoning.effort","code":"unsupported_value"}}`,
		"chinese":          `{"error":{"message":"不支持的推理档位","type":"new_api_error"}}`,
		"detail":           `{"detail":"Invalid reasoning effort: disabled"}`,
	} {
		for _, status := range []int{http.StatusBadRequest, http.StatusUnprocessableEntity} {
			t.Run(fmt.Sprintf("%s/%d", name, status), func(t *testing.T) {
				withHandlerResilience(t, nil)
				up, rec, _ := runRelayBlock(t, EndpointResponses, hosts, map[int64]string{1: body}, relayBlockOptions{refusalStatus: status, body: effortRequest("disabled", "")})
				require.Equal(t, []int64{1, 3}, up.accounts, rec.Body.String())
				require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
				require.Contains(t, rec.Body.String(), "served")
				for _, wire := range up.wires {
					require.Equal(t, "disabled", gjson.Get(wire, "reasoning.effort").String())
				}
			})
		}
	}
}

// The settings that keep an account out of other switches do not matter here:
// the relay said what is wrong, and it is not the account.
func TestPersistentEffortRefusalSwitchesFromAnyAccount(t *testing.T) {
	for name, configure := range map[string]func(*service.Account){
		"passthrough": func(a *service.Account) { a.Extra = map[string]any{"openai_passthrough": true} },
		"chat only":   func(a *service.Account) { a.Extra = map[string]any{"openai_responses_supported": false} },
		"custom statuses": func(a *service.Account) {
			a.Credentials["custom_error_codes_enabled"] = true
			a.Credentials["custom_error_codes"] = []any{float64(http.StatusUnauthorized)}
		},
	} {
		for kind, refusal := range persistentRefusals {
			t.Run(name+"/"+kind, func(t *testing.T) {
				withHandlerResilience(t, nil)
				options := relayBlockOptions{body: effortRequest("disabled", ""), configure: func(accounts []service.Account) { configure(&accounts[0]) }}
				up, rec, _ := runRelayBlock(t, EndpointResponses, []string{"a.example", "b.example"}, map[int64]string{1: refusal}, options)
				require.Equal(t, []int64{1, 2}, up.accounts, rec.Body.String())
				require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
				require.Equal(t, "disabled", gjson.Get(up.wires[1], "reasoning.effort").String())

				// Everyone refuses: two more sites, and the first answer.
				all := map[int64]string{1: refusal}
				for id := int64(2); id <= 5; id++ {
					all[id] = strings.ReplaceAll(strings.ReplaceAll(refusal, "not ", "not, says the next site, "), "requested", "other")
				}
				up, rec, _ = runRelayBlock(t, EndpointResponses, []string{"a.example", "b.example", "c.example", "d.example", "e.example"}, all, options)
				require.Equal(t, []int64{1, 2, 3}, up.accounts, rec.Body.String())
				require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
				require.NotContains(t, rec.Body.String(), "next site")
			})
		}
	}
}

func TestPersistentEffortRefusalAfterHeartbeats(t *testing.T) {
	withHandlerResilience(t, nil)
	options := relayBlockOptions{heartbeat: true, body: strings.Replace(effortRequest("disabled", ""), `"stream":false`, `"stream":true`, 1)}
	up, rec, _ := runRelayBlock(t, EndpointResponses, []string{"a.example", "b.example"}, map[int64]string{1: persistentRefused}, options)
	require.Equal(t, []int64{1, 2}, up.accounts, rec.Body.String())
	require.Contains(t, rec.Body.String(), "served")
	require.NotContains(t, rec.Body.String(), "reasoning level")

	up, rec, _ = runRelayBlock(t, EndpointResponses, []string{"a.example"}, map[int64]string{1: persistentRefused}, options)
	require.Equal(t, []int64{1}, up.accounts)
	require.Contains(t, rec.Body.String(), "reasoning level is not available")
}

// Without another site the client gets exactly what it got before.
func TestPersistentEffortRefusalAnswer(t *testing.T) {
	hosts := []string{"a.example", "b.example", "c.example", "d.example"}
	options := relayBlockOptions{body: effortRequest("disabled", "")}
	withHandlerResilience(t, func(s *resilience.Settings) { s.Enabled = false })
	up, direct, _ := runRelayBlock(t, EndpointResponses, hosts, map[int64]string{1: persistentRefused}, options)
	require.Equal(t, []int64{1}, up.accounts)
	require.Equal(t, http.StatusBadRequest, direct.Code)

	other := strings.ReplaceAll(persistentRefused, "not available", "unknown here")
	for name, tc := range map[string]struct {
		hosts    []string
		refusals map[int64]string
		status   map[int64]int
		failures map[int64]int
		want     []int64
	}{
		"no other site":    {hosts[:1], nil, nil, nil, []int64{1}},
		"two more refuse":  {hosts, map[int64]string{2: other, 3: other, 4: other}, nil, nil, []int64{1, 2, 3}},
		"next is down":     {hosts[:2], nil, nil, map[int64]int{2: http.StatusBadGateway}, []int64{1, 2}},
		"next is limited":  {hosts[:2], nil, nil, map[int64]int{2: http.StatusTooManyRequests}, []int64{1, 2}},
		"next locks out":   {hosts[:2], nil, nil, map[int64]int{2: http.StatusUnauthorized}, []int64{1, 2}},
		"next is vague":    {hosts[:2], map[int64]string{2: unexplained400}, nil, nil, []int64{1, 2}},
		"vague, then down": {hosts[:3], map[int64]string{2: unexplained400}, nil, map[int64]int{3: http.StatusBadGateway}, []int64{1, 2, 3}},
		"next has no path": {hosts[:2], map[int64]string{2: `{"error":{"message":"Route not found."}}`}, map[int64]int{2: http.StatusNotFound}, nil, []int64{1, 2}},
	} {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			refusals := map[int64]string{1: persistentRefused}
			for id, body := range tc.refusals {
				refusals[id] = body
			}
			options := options
			options.refusalByID, options.failures = tc.status, tc.failures
			up, rec, _ := runRelayBlock(t, EndpointResponses, tc.hosts, refusals, options)
			require.Equal(t, tc.want, slices.Compact(up.accounts), rec.Body.String())
			require.Equal(t, direct.Code, rec.Code, rec.Body.String())
			require.JSONEq(t, direct.Body.String(), rec.Body.String())
			require.Empty(t, rec.Header().Get("Retry-After"))
		})
	}

	t.Run("the next site finds another fault", func(t *testing.T) {
		withHandlerResilience(t, nil)
		up, rec, _ := runRelayBlock(t, EndpointResponses, hosts, map[int64]string{1: persistentRefused,
			2: `{"error":{"message":"Invalid value: 'x'","type":"invalid_request_error","param":"input[0].role","code":"invalid_value"}}`}, options)
		require.Equal(t, []int64{1, 2}, up.accounts)
		require.Equal(t, http.StatusBadRequest, rec.Code)
		require.Equal(t, "Invalid value: 'x'", gjson.Get(rec.Body.String(), "error.message").String())
	})
	t.Run("after a refusal without a cause", func(t *testing.T) {
		withHandlerResilience(t, nil)
		up, rec, _ := runRelayBlock(t, EndpointResponses, hosts, map[int64]string{1: unexplained400, 2: persistentRefused}, options)
		require.Equal(t, []int64{1, 2, 3}, up.accounts)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	})
	t.Run("on a passthrough account", func(t *testing.T) {
		withHandlerResilience(t, nil)
		options := options
		options.configure = func(accounts []service.Account) { accounts[1].Extra = map[string]any{"openai_passthrough": true} }
		up, rec, _ := runRelayBlock(t, EndpointResponses, hosts, map[int64]string{1: persistentRefused, 2: persistentRefused}, options)
		require.Equal(t, []int64{1, 2, 3}, up.accounts)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	})
}

func TestPersistentEffortRefusalKeepsOtherRequests(t *testing.T) {
	persistent := effortRequest("disabled", "")
	for name, tc := range map[string]struct {
		request, refusal string
	}{
		"another level":            {request: effortRequest("max", ""), refusal: persistentRefused},
		"no level":                 {request: `{"model":"gpt-6.3-astra","stream":false,"input":"hello"}`, refusal: persistentRefused},
		"reasoning item":           {request: persistent, refusal: `{"error":{"message":"Item 'rs_1' of type 'reasoning' was provided without its required following item.","type":"invalid_request_error","param":"input"}}`},
		"reasoning item, no param": {request: persistent, refusal: `{"error":{"message":"The reasoning item could not be used","type":"upstream_error"}}`},
		"summary":                  {request: persistent, refusal: `{"error":{"message":"Unsupported parameter","type":"invalid_request_error","param":"reasoning.summary"}}`},
		"policy":                   {request: persistent, refusal: `{"error":{"message":"reasoning effort","type":"invalid_request_error","code":"cyber_policy"}}`},
		"context length":           {request: persistent, refusal: `{"error":{"message":"reasoning effort","type":"invalid_request_error","code":"context_length_exceeded"}}`},
		"conversation":             {request: effortRequest("disabled", `,"conversation":"conv_1"`), refusal: persistentRefused},
		"stored item":              {request: `{"model":"gpt-6.3-astra","stream":false,"reasoning":{"effort":"disabled"},"input":[{"type":"item_reference","id":"msg_1"}]}`, refusal: persistentRefused},
	} {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			up, rec, _ := runRelayBlock(t, EndpointResponses, []string{"a.example", "b.example"}, map[int64]string{1: tc.refusal}, relayBlockOptions{body: tc.request})
			require.Equal(t, []int64{1}, up.accounts, rec.Body.String())
			require.GreaterOrEqual(t, rec.Code, http.StatusBadRequest)
		})
	}
}

// runPersistentTurns looks at the switch alone: the cooldown that would keep
// later requests off a refusing account is not stored.
func runPersistentTurns(t *testing.T, refusal string, hosts []string, configure func([]service.Account), turns []relayBlockTurn) *relayBlockTurnsUpstream {
	t.Helper()
	return runRelayBlockTurnsOn(t, &relayBlockRepo{losesMarks: true}, refusal, hosts, configure, turns)
}

func persistentTurn(session, effort, input string) string {
	if !strings.HasPrefix(input, "[") {
		input = fmt.Sprintf("%q", input)
	}
	return fmt.Sprintf(`{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":%q,"reasoning":{"effort":%q},"input":%s}`, session, effort, input)
}

// Each turn is served, the streak moves the session, and the refusing account
// stays first choice for everything else, also when the refusal reads like a
// missing model.
func TestPersistentEffortRefusalOverTurns(t *testing.T) {
	for name, refusal := range persistentRefusals {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			up := runPersistentTurns(t, refusal, nil, nil, []relayBlockTurn{
				{persistentTurn("one", "high", "hello"), "", http.StatusOK, []int64{1}},
				{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
				{persistentTurn("one", "high", "hello"), "", http.StatusOK, []int64{1}},
				{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
				{persistentTurn("one", "disabled", "RISKY1 again"), "", http.StatusOK, []int64{1, 2}},
				{persistentTurn("one", "disabled", "RISKY1 once more"), "", http.StatusOK, []int64{2}},
				{persistentTurn("two", "xhigh", "hello"), "", http.StatusOK, []int64{1}},
				{persistentTurn("three", "max", "hello"), "", http.StatusOK, []int64{1}},
			})
			require.Empty(t, up.repo.pauses)
		})
	}
}

// The account keeps serving the model also where the request may not move, and
// wording that reads like a missing model moves it no more than any other.
func TestPersistentEffortRefusalNeverPausesTheModel(t *testing.T) {
	stored := `[{"type":"item_reference","id":"msg_1"},{"type":"message","role":"user","content":"RISKY1"}]`
	for name, configure := range map[string]func([]service.Account){
		"native":      nil,
		"passthrough": func(accounts []service.Account) { accounts[0].Extra = map[string]any{"openai_passthrough": true} },
	} {
		for kind, refusal := range persistentRefusals {
			t.Run(name+"/"+kind, func(t *testing.T) {
				withHandlerResilience(t, nil)
				up := runPersistentTurns(t, refusal, nil, configure, []relayBlockTurn{
					{persistentTurn("one", "disabled", stored), "", http.StatusBadRequest, []int64{1}},
					{persistentTurn("two", "disabled", stored), "", http.StatusBadRequest, []int64{1}},
					{persistentTurn("three", "disabled", stored), "", http.StatusBadRequest, []int64{1}},
					{persistentTurn("four", "high", "hello"), "", http.StatusOK, []int64{1}},
				})
				require.Empty(t, up.repo.pauses)
			})
		}
	}
}

// A second or third account is no more at fault than the first.
func TestPersistentEffortRefusalSparesNextAccounts(t *testing.T) {
	hosts := []string{"a.example", "b.example", "c.example"}
	for name, configure := range map[string]func([]service.Account){
		"native":      nil,
		"passthrough": func(accounts []service.Account) { accounts[1].Extra = map[string]any{"openai_passthrough": true} },
		"chat only": func(accounts []service.Account) {
			accounts[1].Extra = map[string]any{"openai_responses_supported": false}
		},
	} {
		for kind, refusal := range persistentRefusals {
			t.Run(name+"/"+kind, func(t *testing.T) {
				withHandlerResilience(t, nil)
				answered := http.StatusOK
				if name == "chat only" {
					answered = http.StatusBadGateway // the test upstream only speaks Responses
				}
				up := runPersistentTurns(t, refusal, hosts, configure, []relayBlockTurn{
					{persistentTurn("one", "disabled", "RISKY1 RISKY2"), "", http.StatusOK, []int64{1, 2, 3}},
					{persistentTurn("two", "disabled", "RISKY1 RISKY2"), "", http.StatusOK, []int64{1, 2, 3}},
					{persistentTurn("three", "disabled", "RISKY1 RISKY2"), "", http.StatusOK, []int64{1, 2, 3}},
					{persistentTurn("four", "high", "DOWN1"), "", answered, []int64{1, 2}},
				})
				require.Empty(t, up.repo.pauses)
			})
		}
	}
}

// An account that cannot take tool calls is passed over, not the last word.
func TestPersistentEffortRefusalPassesChatOnlyAccount(t *testing.T) {
	chatOnly := func(accounts []service.Account) {
		accounts[1].Extra = map[string]any{"openai_responses_supported": false}
	}
	options := relayBlockOptions{configure: chatOnly, body: effortRequest("disabled", `,"tools":[{"type":"function","name":"run","parameters":{"type":"object","properties":{}}}]`)}
	withHandlerResilience(t, nil)
	up, rec, _ := runRelayBlock(t, EndpointResponses, []string{"a.example", "b.example", "c.example"}, map[int64]string{1: persistentRefused}, options)
	require.Equal(t, []int64{1, 3}, up.accounts, rec.Body.String())
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	up, rec, _ = runRelayBlock(t, EndpointResponses, []string{"a.example", "b.example"}, map[int64]string{1: persistentRefused}, options)
	require.Equal(t, []int64{1}, up.accounts)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	require.Contains(t, rec.Body.String(), "reasoning level is not available")
}

// The Chat conversion has no place for a checkpoint, so such a history is not
// sent there.
func TestPersistentEffortRefusalKeepsCheckpointFromChat(t *testing.T) {
	chatOnly := func(accounts []service.Account) {
		accounts[1].Extra = map[string]any{"openai_responses_supported": false}
	}
	options := relayBlockOptions{configure: chatOnly, body: persistentTurn("one", "disabled", `[{"type":"compaction","id":"cmp_1","encrypted_content":"gAAAAissuer9"},{"type":"message","role":"user","content":"go on"}]`)}
	withHandlerResilience(t, nil)
	up, rec, _ := runRelayBlock(t, EndpointResponses, []string{"a.example", "b.example", "c.example"}, map[int64]string{1: persistentRefused}, options)
	require.Equal(t, []int64{1, 3}, up.accounts, rec.Body.String())
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Contains(t, up.wires[1], "gAAAAissuer9")
}

// An official account takes over a refused request like any other. As the first
// account it keeps its own handling.
func TestPersistentEffortRefusalOnOfficialAccount(t *testing.T) {
	official := func(id int64) func([]service.Account) {
		return func(accounts []service.Account) {
			accounts[id-1].Type = service.AccountTypeOAuth
			accounts[id-1].Credentials = map[string]any{"access_token": "test-token", "chatgpt_account_id": "test-account"}
		}
	}
	hosts := []string{"a.example", "b.example", "c.example"}
	withHandlerResilience(t, nil)
	up, rec, _ := runRelayBlock(t, EndpointResponses, hosts, map[int64]string{1: persistentRefused, 2: persistentRefused}, relayBlockOptions{configure: official(2), body: effortRequest("disabled", "")})
	require.Equal(t, []int64{1, 2, 3}, up.accounts, rec.Body.String())
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	up, rec, _ = runRelayBlock(t, EndpointResponses, hosts, map[int64]string{1: persistentRefused}, relayBlockOptions{configure: official(1), body: effortRequest("disabled", "")})
	require.Equal(t, []int64{1}, up.accounts, rec.Body.String())
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
}

// History that only its issuer can read stays with the session's account. On
// any other account it has left the issuer already, so the request moves on.
func TestPersistentEffortRefusalAndBoundHistory(t *testing.T) {
	compacted := func(text string) string {
		return `[{"type":"compaction","id":"cmp_1","encrypted_content":"gAAAAissuer2"},{"type":"message","role":"user","content":"` + text + `"}]`
	}
	encrypted := func(text string) string {
		return `[{"type":"message","role":"user","content":"` + text + `"},{"type":"agent_message","content":[{"type":"encrypted_content","encrypted_content":"gAAAAissuer2"}]}]`
	}
	run := func(t *testing.T, name string, turns func(history func(string) string) []relayBlockTurn) {
		for kind, history := range map[string]func(string) string{"compacted": compacted, "encrypted": encrypted} {
			for wording, refusal := range persistentRefusals {
				t.Run(name+"/"+kind+"/"+wording, func(t *testing.T) {
					withHandlerResilience(t, nil)
					runPersistentTurns(t, refusal, []string{"a.example", "b.example", "c.example"}, nil, turns(history))
				})
			}
		}
	}
	run(t, "moves", func(history func(string) string) []relayBlockTurn {
		return []relayBlockTurn{
			// No account owns the session yet.
			{persistentTurn("new", "disabled", history("RISKY1")), "", http.StatusOK, []int64{1, 2}},
			{persistentTurn("new", "high", history("hello")), "", http.StatusOK, []int64{2}},
			// Its own account refuses: the client decides, the binding stays.
			{persistentTurn("new", "disabled", history("RISKY2")), "", http.StatusBadRequest, []int64{2}},
			{persistentTurn("new", "high", history("hello")), "", http.StatusOK, []int64{2}},
			// Its own account is down and another one refuses.
			{persistentTurn("new", "disabled", history("DOWN2 RISKY1")), "", http.StatusOK, []int64{2, 1, 3}},
		}
	})
	run(t, "owner gone", func(history func(string) string) []relayBlockTurn {
		return []relayBlockTurn{
			{persistentTurn("new", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
			{persistentTurn("new", "high", history("STOP2")), "", http.StatusOK, []int64{2}},
			{persistentTurn("new", "disabled", history("RISKY1")), "", http.StatusOK, []int64{1, 3}},
		}
	})
	// Two in a row move the session, whether the request itself moved or not.
	run(t, "streak", func(history func(string) string) []relayBlockTurn {
		return []relayBlockTurn{
			{persistentTurn("new", "high", "hello"), "", http.StatusOK, []int64{1}},
			{persistentTurn("new", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
			{persistentTurn("new", "disabled", history("RISKY1")), "", http.StatusBadRequest, []int64{1}},
			{persistentTurn("new", "disabled", history("RISKY1")), "", http.StatusOK, []int64{2}},
		}
	})
}

// A sub-agent with its own session gets its task, in ciphertext, from the
// parent's account.
func TestPersistentEffortRefusalKeepsSubAgentTask(t *testing.T) {
	withHandlerResilience(t, nil)
	root := `{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":"root","reasoning":{"effort":"high"},"client_metadata":{"thread_id":"root"},"input":"hello"}`
	child := `{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":"child","reasoning":{"effort":"disabled"},"client_metadata":{"thread_id":"child","x-codex-parent-thread-id":"root"},"input":[{"type":"message","role":"user","content":"RISKY1"},{"type":"agent_message","content":[{"type":"encrypted_content","encrypted_content":"gAAAAissuer1"}]}]}`
	runPersistentTurns(t, persistentRefused, nil, nil, []relayBlockTurn{
		{root, "", http.StatusOK, []int64{1}},
		{child, "", http.StatusBadRequest, []int64{1}},
		{root, "", http.StatusOK, []int64{1}},
	})
}

// Relays without the level may follow each other. The session leaves each of
// them after two refusals.
func TestPersistentEffortRefusalLeavesEveryRefusingOwner(t *testing.T) {
	withHandlerResilience(t, nil)
	runPersistentTurns(t, persistentRefused, []string{"a.example", "b.example", "c.example"}, nil, []relayBlockTurn{
		{persistentTurn("one", "high", "hello"), "", http.StatusOK, []int64{1}},
		{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
		{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
		{persistentTurn("one", "disabled", "RISKY1 RISKY2"), "", http.StatusOK, []int64{2, 3}},
		{persistentTurn("one", "disabled", "RISKY1 RISKY2"), "", http.StatusOK, []int64{2, 3}},
		{persistentTurn("one", "disabled", "RISKY1 RISKY2"), "", http.StatusOK, []int64{3}},
	})
}

// A chained request cannot leave its account and must not unbind the session.
func TestPersistentEffortRefusalKeepsChain(t *testing.T) {
	withHandlerResilience(t, nil)
	chained := `{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":"one","reasoning":{"effort":"disabled"},"previous_response_id":"resp_2_1","input":"RISKY2"}`
	runPersistentTurns(t, persistentRefused, nil, nil, []relayBlockTurn{
		{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
		{chained, "", http.StatusBadRequest, []int64{2}},
		{persistentTurn("one", "high", "hello"), "", http.StatusOK, []int64{2}},
	})
}

// A site that failed once is asked again: it may be the only one that serves.
func TestPersistentEffortRefusalRetriesNextSite(t *testing.T) {
	withHandlerResilience(t, nil)
	runPersistentTurns(t, persistentRefused, nil, nil, []relayBlockTurn{
		{persistentTurn("one", "high", "hello"), "", http.StatusOK, []int64{1}},
		{persistentTurn("one", "disabled", "RISKY1 DOWN2"), "", http.StatusBadRequest, []int64{1, 2}},
		{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}},
		{persistentTurn("one", "disabled", "RISKY1 again"), "", http.StatusOK, []int64{2}},
	})
}

// A sub-agent at the persistent level does not move its parent.
func TestPersistentEffortRefusalKeepsThreadTree(t *testing.T) {
	thread := func(effort, text, metadata string) string {
		return `{"model":"gpt-6.3-astra","stream":false,"prompt_cache_key":"tree","reasoning":{"effort":"` + effort + `"},"client_metadata":{` + metadata + `},"input":"` + text + `"}`
	}
	root := func(text string) string { return thread("high", text, `"thread_id":"root"`) }
	child := func(text string) string {
		return thread("disabled", text, `"thread_id":"child","x-codex-parent-thread-id":"root"`)
	}
	withHandlerResilience(t, nil)
	runPersistentTurns(t, persistentRefused, nil, nil, []relayBlockTurn{
		{root("hello"), "", http.StatusOK, []int64{1}},
		{child("RISKY1"), "", http.StatusOK, []int64{1, 2}},
		{root("hello"), "", http.StatusOK, []int64{1}},
		{child("RISKY1 again"), "", http.StatusOK, []int64{1, 2}},
		{child("RISKY1 once more"), "", http.StatusOK, []int64{2}},
		{root("hello"), "", http.StatusOK, []int64{1}},
	})
}

// An account rule for the answer still applies, and pauses the account as the
// administrator asked.
func TestPersistentEffortRefusalFollowsAccountRule(t *testing.T) {
	withHandlerResilience(t, nil)
	runPersistentTurns(t, persistentRefused, []string{"a.example", "a.example"}, func(accounts []service.Account) {
		accounts[0].Credentials["temp_unschedulable_enabled"] = true
		accounts[0].Credentials["temp_unschedulable_rules"] = []any{map[string]any{
			"error_code": float64(http.StatusBadRequest), "keywords": []any{"reasoning level"}, "duration_minutes": float64(5),
		}}
	}, []relayBlockTurn{{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusOK, []int64{1, 2}}})
}

// On a passthrough account the rule pauses the account and leaves the answer.
func TestPersistentEffortRefusalRuleOnPassthroughAccount(t *testing.T) {
	withHandlerResilience(t, nil)
	runPersistentTurns(t, persistentRefused, []string{"a.example"}, func(accounts []service.Account) {
		accounts[0].Extra = map[string]any{"openai_passthrough": true}
		accounts[0].Credentials["temp_unschedulable_enabled"] = true
		accounts[0].Credentials["temp_unschedulable_rules"] = []any{map[string]any{
			"error_code": float64(http.StatusBadRequest), "keywords": []any{"reasoning level"}, "duration_minutes": float64(5),
		}}
	}, []relayBlockTurn{{persistentTurn("one", "disabled", "RISKY1"), "", http.StatusBadRequest, []int64{1}}})
}

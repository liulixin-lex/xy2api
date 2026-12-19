//go:build unit

package handler

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// A relay accepts the key, starts the stream and then passes on the 401 of an
// account of its own.
const relayStream401 = "event: response.failed\n" +
	`data: {"type":"response.failed","response":{"id":"resp_x","status":"failed","error":{"type":"authentication_error","code":"auth_not_found","message":"no auth available"}}}` + "\n\n"

func streamTurn(session, input string) string {
	return fmt.Sprintf(`{"model":"gpt-4.1","stream":true,"prompt_cache_key":%q,"input":%q}`, session, input)
}

// One such answer costs the client nothing and the account two minutes. Only
// the third round in a row puts the account in error.
func TestRelay401InStream(t *testing.T) {
	withHandlerResilience(t, nil)
	var stored service.Account
	run := func(turns ...relayBlockTurn) *service.Account {
		t.Helper()
		up := runRelayBlockTurns(t, relayStream401, nil, func(accounts []service.Account) {
			if stored.ID != 0 {
				accounts[0] = stored
			}
		}, turns)
		return &up.repo.accounts[0]
	}
	later := func(account *service.Account) {
		ended := time.Now().Add(-time.Second)
		stored = *account
		stored.TempUnschedulableUntil = &ended
	}
	failed := relayBlockTurn{streamTurn("one", "RISKY1"), "", http.StatusOK, []int64{1, 2}}

	account := run(failed, relayBlockTurn{streamTurn("two", "hello"), "", http.StatusOK, []int64{2}})
	require.Equal(t, service.StatusActive, account.Status)
	require.Equal(t, 1, resilience.AuthCooldownRound(account.TempUnschedulableReason), account.TempUnschedulableReason)

	later(account)
	account = run(relayBlockTurn{streamTurn("three", "hello"), "", http.StatusOK, []int64{1}})
	require.Empty(t, account.TempUnschedulableReason, "it served a request since")

	stored = *account
	account = run(failed)
	require.Equal(t, 1, resilience.AuthCooldownRound(account.TempUnschedulableReason), "counting starts over")
	later(account)
	account = run(failed)
	require.Equal(t, 2, resilience.AuthCooldownRound(account.TempUnschedulableReason))
	require.Equal(t, service.StatusActive, account.Status)
	later(account)
	account = run(failed)
	require.Equal(t, service.StatusError, account.Status)
	require.Contains(t, account.ErrorMessage, "Authentication failed (401)")
	require.Contains(t, account.ErrorMessage, "consecutive_401=3")
}

// The only account of a group goes on serving through the cooldown.
func TestRelay401OnTheOnlyAccount(t *testing.T) {
	withHandlerResilience(t, nil)
	up := runRelayBlockTurns(t, relayStream401, []string{"a.example"}, nil, []relayBlockTurn{
		{`{"model":"gpt-4.1","stream":false,"prompt_cache_key":"one","input":"RISKY1"}`, "", http.StatusBadGateway, []int64{1}},
		{streamTurn("two", "hello"), "", http.StatusOK, []int64{1}},
	})
	require.Equal(t, service.StatusActive, up.repo.accounts[0].Status)
}

//go:build unit

package service

import (
	"context"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
)

func RunStickyV2RenewalAtReservationExpiry(t *testing.T, cache GatewayCache, advance func(time.Duration)) {
	cfg := &config.Config{}
	cfg.Gateway.OpenAIWS.StickySessionTTLSeconds = 7200
	svc := &OpenAIGatewayService{cache: cache, cfg: cfg}
	state, ok := cache.(gatewaySessionBindingReader)
	require.True(t, ok)
	for _, winner := range []string{"empty", "same_account_new_generation", "other_account", "alias_only"} {
		t.Run(winner, func(t *testing.T) {
			session := "v2:" + winner
			key, alias := "openai:"+session, "openai:legacy-"+winner
			ctx := withOpenAILegacySessionHash(context.Background(), "legacy-"+winner)
			require.NoError(t, svc.BindStickySession(ctx, nil, session, 7))
			_, ttl, err := state.GetSessionAccountIDWithTTL(ctx, 0, key)
			require.NoError(t, err)
			require.Equal(t, 30*time.Second, ttl)

			request := WithFreshStickyBindingReads(ctx)
			observed, err := svc.getStickySessionAccountID(request, nil, session)
			require.NoError(t, err)
			require.EqualValues(t, 7, observed)
			advance(31 * time.Second)
			storedKey, storedOwner := key, int64(7)
			if winner == "other_account" {
				storedOwner = 9
			}
			if winner == "alias_only" {
				storedKey = alias
			}
			var before StickySessionBinding
			if winner != "empty" {
				require.NoError(t, cache.SetSessionAccountID(ctx, 0, storedKey, storedOwner, time.Minute))
				before, err = cache.GetSessionBinding(ctx, 0, storedKey)
				require.NoError(t, err)
			}
			require.NoError(t, svc.refreshStickySessionTTL(request, nil, session, 2*time.Hour, observed))
			if winner != "empty" {
				after, err := cache.GetSessionBinding(ctx, 0, storedKey)
				require.NoError(t, err)
				require.Equal(t, before, after)
				_, ttl, err = state.GetSessionAccountIDWithTTL(ctx, 0, storedKey)
				require.NoError(t, err)
				require.Equal(t, time.Minute, ttl)
			}
			if winner == "alias_only" {
				_, err = cache.GetSessionBinding(ctx, 0, key)
				require.ErrorIs(t, err, ErrStickySessionNotFound)
				advance(61 * time.Second)
			}
			if winner == "empty" {
				owner, ttl, err := state.GetSessionAccountIDWithTTL(ctx, 0, key)
				require.NoError(t, err)
				require.Equal(t, observed, owner)
				require.Equal(t, 2*time.Hour, ttl)
			}
			require.NoError(t, svc.BindStickySessionAfterProfitAdmission(request, nil, session, observed))
			owner, ttl, err := state.GetSessionAccountIDWithTTL(ctx, 0, key)
			require.NoError(t, err)
			require.Equal(t, storedOwner, owner)
			if winner == "empty" || winner == "alias_only" {
				require.Equal(t, 2*time.Hour, ttl)
			} else {
				require.Equal(t, time.Minute, ttl)
			}
		})
	}
}

func RunWSStickyRenewalRedisOperations(t *testing.T, cache GatewayCache, operations func() int64, advance func(time.Duration), setError func(string)) {
	t.Helper()
	for _, tc := range []struct {
		state       string
		dueCommands int64
	}{
		// Measured on the baseline with the repository cache and Redis command hook.
		{"unchanged", 2}, {"moved", 1}, {"expired", 1}, {"read_error", 1},
	} {
		t.Run(tc.state, func(t *testing.T) {
			ctx := WithStickyBindingReads(t.Context())
			session := "v2:" + tc.state
			key := "openai:" + session
			svc := &OpenAIGatewayService{cache: cache}
			require.NoError(t, svc.BindStickySessionAfterProfitAdmission(ctx, nil, session, 7))
			before := operations()
			renewal := svc.NewOpenAIWSStickyRenewal(ctx, nil, session, 7, false)
			require.Equal(t, before, operations(), "admission already captured the binding")
			var counts [8]int64
			for i := range counts {
				turn := i + 1
				if turn == 3 {
					renewal.renewedAt.Store(0)
					advance(10 * time.Minute)
					switch tc.state {
					case "moved":
						require.NoError(t, cache.SetSessionAccountID(ctx, 0, key, 9, time.Hour))
					case "expired":
						advance(time.Hour)
					case "read_error":
						setError("ERR binding unavailable")
						t.Cleanup(func() { setError("") })
					}
				}
				before = operations()
				if turn > 1 {
					renewal.BeginTurn(turn)
				}
				require.Equal(t, before, operations(), "turn %d dispatch", turn)
				err := renewal.TurnSucceeded(ctx, turn)
				counts[i] = operations() - before
				if tc.state == "read_error" && counts[i] > 0 {
					require.ErrorContains(t, err, "binding unavailable")
				} else {
					require.NoError(t, err)
				}
			}
			t.Logf("turns 1–8: %v", counts)
			require.Equal(t, [8]int64{2: tc.dueCommands}, counts)
		})
	}
}

func RunStickyV2AdmissionAfterRenewalError(t *testing.T, cache GatewayCache, advance func(time.Duration), setError func(string)) {
	state, ok := cache.(gatewaySessionBindingReader)
	require.True(t, ok)
	svc := &OpenAIGatewayService{cache: cache}
	for _, tc := range []struct {
		name    string
		elapsed time.Duration
	}{
		{"reserved", 10 * time.Second}, {"expired", 31 * time.Second},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := WithStickyBindingReads(t.Context())
			session := "v2:" + tc.name
			key := "openai:" + session
			require.NoError(t, svc.BindStickySession(ctx, nil, session, 7))
			owner, ttl, err := state.GetSessionAccountIDWithTTL(ctx, 0, key)
			require.NoError(t, err)
			require.EqualValues(t, 7, owner)
			require.Equal(t, 30*time.Second, ttl)
			setError("ERR renewal unavailable")
			err = svc.refreshStickySessionTTL(ctx, nil, session, time.Hour, owner)
			setError("")
			require.ErrorContains(t, err, "renewal unavailable")
			advance(tc.elapsed)
			require.NoError(t, svc.BindStickySessionAfterProfitAdmission(ctx, nil, session, owner))
			got, ttl, err := state.GetSessionAccountIDWithTTL(ctx, 0, key)
			t.Logf("admitted owner=%d ttl=%s err=%v", got, ttl, err)
			require.NoError(t, err)
			require.Equal(t, owner, got)
			require.Equal(t, time.Hour, ttl)
		})
	}
}

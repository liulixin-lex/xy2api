//go:build integration

package repository

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/service"
)

func TestUnifiedBillingMediaTerminalSettlement(t *testing.T) {
	ctx := t.Context()
	client := testEntClient(t)
	cleanup := func(t *testing.T, query string, args ...any) {
		t.Helper()
		// t.Context is canceled before cleanup, and settlement commits its own
		// transactions rather than participating in a test transaction rollback.
		if _, err := integrationDB.ExecContext(context.Background(), query, args...); err != nil {
			t.Errorf("clean media billing fixture: %v", err)
		}
	}
	cfg := &config.Config{}
	cfg.Default.RateMultiplier = 1
	svc := service.NewOpenAIGatewayService(nil, NewUsageLogRepository(client, integrationDB),
		NewUsageBillingRepository(client, integrationDB), nil, nil, nil, nil, cfg, nil, nil,
		service.NewBillingService(cfg, nil), nil, &service.BillingCacheService{}, nil,
		&service.DeferredService{}, nil, nil, nil, nil, nil, nil, nil)
	svc.StopOpenAICodexTicketHarvester()
	groupRepo := NewGroupRepository(client, integrationDB)
	imagePrice, videoPrice := 0.021, 0.037
	group := &service.Group{Name: "m09-" + uuid.NewString(), Platform: service.PlatformGrok,
		SubscriptionType: service.SubscriptionTypeStandard, Status: service.StatusActive, RateMultiplier: 1,
		ImagePrice2K: &imagePrice, VideoPrice720P: &videoPrice}
	require.NoError(t, groupRepo.Create(ctx, group))
	groupID := group.ID
	t.Cleanup(func() {
		cleanup(t, "DELETE FROM usage_group_daily_rollups WHERE group_id=$1", groupID)
		cleanup(t, "DELETE FROM groups WHERE id=$1", groupID)
	})
	group, err := groupRepo.GetByID(ctx, group.ID)
	require.NoError(t, err)
	account := mustCreateAccount(t, client, &service.Account{Name: "m09-media-" + uuid.NewString(),
		Platform: service.PlatformGrok, Type: service.AccountTypeAPIKey})
	t.Cleanup(func() {
		cleanup(t, "DELETE FROM scheduler_outbox WHERE account_id=$1", account.ID)
		cleanup(t, "DELETE FROM accounts WHERE id=$1", account.ID)
	})

	for _, tc := range []struct {
		mode   string
		result service.OpenAIForwardResult
		cost   float64
	}{
		{"image", service.OpenAIForwardResult{Model: "grok-imagine-image-quality", ImageCount: 3, ImageSize: service.ImageBillingSize2K}, 0.063},
		{"video", service.OpenAIForwardResult{Model: "grok-imagine-video", VideoCount: 1, VideoResolution: service.VideoBillingResolution720P, VideoDurationSeconds: 7}, 0.259},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			const initial = 10.0
			user := mustCreateUser(t, client, &service.User{Email: uuid.NewString() + "@example.invalid", PasswordHash: "fixture", Balance: initial})
			t.Cleanup(func() {
				cleanup(t, "DELETE FROM usage_dashboard_hourly_users WHERE user_id=$1", user.ID)
				cleanup(t, "DELETE FROM usage_dashboard_daily_users WHERE user_id=$1", user.ID)
				cleanup(t, "DELETE FROM users WHERE id=$1", user.ID)
			})
			key := mustCreateApiKey(t, client, &service.APIKey{UserID: user.ID, GroupID: &group.ID, Quota: 100})
			t.Cleanup(func() {
				for _, table := range []string{"usage_billing_intents", "usage_billing_dedup", "usage_billing_dedup_archive", "usage_logs"} {
					cleanup(t, "DELETE FROM "+table+" WHERE api_key_id=$1", key.ID)
				}
				cleanup(t, "DELETE FROM api_keys WHERE id=$1", key.ID)
			})
			key.Group = group
			requestID := "m09-" + uuid.NewString()
			if tc.mode == "video" {
				requestID = service.StableGrokVideoBillingRequestID(requestID)
			}
			record := func(ctx context.Context) error {
				result := tc.result // RecordUsage annotates the result for each delivery.
				result.RequestID, result.ResponseFactsKnown = requestID, true
				result.TerminalSeen, result.TerminalValid = true, true
				return svc.RecordUsage(ctx, &service.OpenAIRecordUsageInput{Result: &result, APIKey: key, Account: account, User: user})
			}
			const workers = 8
			gate := make(chan struct{})
			done := make(chan error, workers)
			for range workers {
				go func() { <-gate; done <- record(ctx) }()
			}
			close(gate)
			var recordErrors [workers]error
			for i := range workers {
				recordErrors[i] = <-done
			}
			for _, err := range recordErrors {
				require.NoError(t, err)
			}
			// Read the committed balance before injecting a late terminal callback.
			balance := func() float64 {
				var v float64
				require.NoError(t, integrationDB.QueryRowContext(ctx, "SELECT balance FROM users WHERE id=$1", user.ID).Scan(&v))
				return v
			}
			afterRace := balance()
			require.InDelta(t, initial-tc.cost, afterRace, 1e-8)
			require.NoError(t, record(ctx))
			afterLate := balance()
			require.Equal(t, afterRace, afterLate)
			var rows, dedup, images, seconds int
			var groupID int64
			var mode string
			var cost float64
			var observed bool
			require.NoError(t, integrationDB.QueryRowContext(ctx, `SELECT count(*), min(group_id), min(billing_mode),
				min(image_count), coalesce(min(video_duration_seconds),0), min(actual_cost), bool_or(usage_observed)
				FROM usage_logs WHERE request_id=$1 AND api_key_id=$2`, requestID, key.ID).Scan(&rows, &groupID, &mode, &images, &seconds, &cost, &observed))
			require.NoError(t, integrationDB.QueryRowContext(ctx, "SELECT count(*) FROM usage_billing_dedup WHERE request_id=$1 AND api_key_id=$2", requestID, key.ID).Scan(&dedup))
			require.Equal(t, 1, rows)
			require.Equal(t, 1, dedup)
			require.Equal(t, group.ID, groupID)
			require.Equal(t, tc.mode, mode)
			require.Equal(t, tc.result.ImageCount, images)
			require.Equal(t, tc.result.VideoDurationSeconds, seconds)
			require.False(t, observed)
			require.InDelta(t, tc.cost, cost, 1e-8)
			t.Logf("postgres request=%s group=%d media=%s images=%d seconds=%d token_usage_observed=%t concurrent=%d late=1 balance=%.8f -> %.8f -> %.8f usage_rows=%d dedup_rows=%d", requestID, groupID, mode, images, seconds, observed, workers, initial, afterRace, afterLate, rows, dedup)
		})
	}
}

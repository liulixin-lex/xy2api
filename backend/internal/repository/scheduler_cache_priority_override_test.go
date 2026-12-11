package repository

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// legacySchedulerAccountGroup 是加入 PriorityOverride 之前 service.AccountGroup 的 JSON 形状。
type legacySchedulerAccountGroup struct {
	AccountID int64
	GroupID   int64
	Pinned    bool
	CreatedAt time.Time

	Account *service.Account
	Group   *service.Group
}

func TestSchedulerMetadataPriorityOverrideRoundTrip(t *testing.T) {
	override := 2
	zero := 0
	account := service.Account{
		ID:       77,
		Platform: service.PlatformOpenAI,
		Priority: 50,
		AccountGroups: []service.AccountGroup{
			{AccountID: 77, GroupID: 1, PriorityOverride: &override},
			{AccountID: 77, GroupID: 2},
			{AccountID: 77, GroupID: 3, PriorityOverride: &zero},
		},
	}

	_, meta, err := marshalSchedulerCacheAccount(account)
	require.NoError(t, err)
	var decoded service.Account
	require.NoError(t, json.Unmarshal(meta, &decoded))
	require.Equal(t, 2, decoded.PriorityIn(1))
	require.Equal(t, 50, decoded.PriorityIn(2))
	require.Equal(t, 0, decoded.PriorityIn(3), "zero override must survive omitempty on the pointer")
	require.Equal(t, 50, decoded.Priority, "default priority must stay untouched")

	// 元数据持有独立副本，源账号后续修改不会串改缓存投影。
	slim := buildSchedulerMetadataAccount(account)
	override = 9
	require.Equal(t, 2, slim.PriorityIn(1))
}

func TestSchedulerMetadataWithoutPriorityOverrideKeepsLegacyJSON(t *testing.T) {
	created := time.Date(2025, 1, 2, 3, 4, 5, 0, time.UTC)
	account := service.Account{
		ID:       78,
		Platform: service.PlatformAnthropic,
		Priority: 10,
		GroupIDs: []int64{5, 6},
		AccountGroups: []service.AccountGroup{
			{AccountID: 78, GroupID: 5, Pinned: true, CreatedAt: created},
			{AccountID: 78, GroupID: 6, CreatedAt: created},
		},
	}

	_, meta, err := marshalSchedulerCacheAccount(account)
	require.NoError(t, err)
	require.NotContains(t, string(meta), "PriorityOverride")

	var raw map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(meta, &raw))
	legacy, err := json.Marshal([]legacySchedulerAccountGroup{
		{AccountID: 78, GroupID: 5, Pinned: true, CreatedAt: created},
		{AccountID: 78, GroupID: 6, CreatedAt: created},
	})
	require.NoError(t, err)
	require.Equal(t, string(legacy), string(raw["AccountGroups"]), "nil override must keep the cached membership bytes identical")

	// 旧格式缓存解码后覆盖值为 nil，即跟随默认优先级。
	var decoded service.Account
	require.NoError(t, json.Unmarshal(meta, &decoded))
	for _, membership := range decoded.AccountGroups {
		require.Nil(t, membership.PriorityOverride)
	}
	require.Equal(t, 10, decoded.PriorityIn(5))
}

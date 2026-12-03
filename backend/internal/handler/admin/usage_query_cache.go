package admin

import (
	"context"
	"time"

	"github.com/liulixin-lex/xy2api/internal/pkg/usagestats"
)

// 与 dashboard 查询缓存同款:30s TTL 进程内缓存,仅服务 /admin/usage/stats 读路径。
var usageStatsCache = newSnapshotCache(30 * time.Second)

// The site-wide RPM / TPM every open admin usage page polls: one read per 10 s, shared.
var usageRatesCache = newSnapshotCache(10 * time.Second)

type usageStatsCacheKeyData struct {
	Result                *int16 `json:"result"`
	RequestID             string `json:"request_id"`
	ModelFilterSource     string `json:"model_filter_source"`
	StartTime             string `json:"start_time"`
	EndTime               string `json:"end_time"`
	UserID                int64  `json:"user_id"`
	APIKeyID              int64  `json:"api_key_id"`
	AccountID             int64  `json:"account_id"`
	GroupID               int64  `json:"group_id"`
	Model                 string `json:"model"`
	BillingMode           string `json:"billing_mode"`
	RequestType           *int16 `json:"request_type"`
	Stream                *bool  `json:"stream"`
	NativeCompactionV2    *bool  `json:"native_compaction_v2"`
	BillingType           *int8  `json:"billing_type"`
	UpstreamModelMismatch *bool  `json:"upstream_model_mismatch"`
}

func usageStatsCacheKey(filters usagestats.UsageLogFilters) string {
	start := ""
	if filters.StartTime != nil {
		start = cacheKeyInstant(*filters.StartTime)
	}
	end := ""
	if filters.EndTime != nil {
		end = cacheKeyInstant(*filters.EndTime)
	}
	return mustMarshalDashboardCacheKey(usageStatsCacheKeyData{
		Result: filters.Result, RequestID: filters.RequestID, ModelFilterSource: filters.ModelFilterSource,
		StartTime:             start,
		EndTime:               end,
		UserID:                filters.UserID,
		APIKeyID:              filters.APIKeyID,
		AccountID:             filters.AccountID,
		GroupID:               filters.GroupID,
		Model:                 filters.Model,
		BillingMode:           filters.BillingMode,
		RequestType:           filters.RequestType,
		Stream:                filters.Stream,
		NativeCompactionV2:    filters.NativeCompactionV2,
		BillingType:           filters.BillingType,
		UpstreamModelMismatch: filters.UpstreamModelMismatch,
	})
}

// getStatsCached 命中则返回缓存,未命中则回源 usageService 并写缓存。
func (h *UsageHandler) getStatsCached(ctx context.Context, filters usagestats.UsageLogFilters) (*usagestats.AdminRequestStats, bool, error) {
	key := usageStatsCacheKey(filters)
	entry, hit, err := usageStatsCache.GetOrLoad(key, func() (any, error) {
		return h.usageService.AdminRequestStats(ctx, filters)
	})
	if err != nil {
		return nil, hit, err
	}
	stats, err := snapshotPayloadAs[*usagestats.AdminRequestStats](entry.Payload)
	return stats, hit, err
}

// getRatesCached reads the site-wide RPM / TPM through usageRatesCache.
func (h *UsageHandler) getRatesCached(ctx context.Context) (*usagestats.UsageRates, error) {
	entry, _, err := usageRatesCache.GetOrLoad("site", func() (any, error) {
		return h.usageService.GetRecentRates(ctx, 0)
	})
	if err != nil {
		return nil, err
	}
	return snapshotPayloadAs[*usagestats.UsageRates](entry.Payload)
}

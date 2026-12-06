package usagestats

import "time"

type DashboardDay struct {
	UserID             int64     `json:"user_id"`
	TodayStart         time.Time `json:"today_start"`
	TodayDurationSumMs int64     `json:"today_duration_sum_ms"`
	TodayDurationCount int64     `json:"today_duration_count"`
}

type UserDashboardSnapshot struct {
	UserDashboardStats
	DashboardDay
	TotalDurationSumMs int64 `json:"total_duration_sum_ms"`
	TotalDurationCount int64 `json:"total_duration_count"`
}

type PlatformDashboardToday struct {
	Platform        string  `json:"platform"`
	TodayRequests   int64   `json:"today_requests"`
	TodayTokens     int64   `json:"today_tokens"`
	TodayActualCost float64 `json:"today_actual_cost"`
}

type UserDashboardTodayStats struct {
	DashboardDay
	// API Key 统计
	TotalAPIKeys  int64 `json:"total_api_keys"`
	ActiveAPIKeys int64 `json:"active_api_keys"`

	// 今日 Token 使用统计
	TodayRequests            int64   `json:"today_requests"`
	TodayInputTokens         int64   `json:"today_input_tokens"`
	TodayOutputTokens        int64   `json:"today_output_tokens"`
	TodayCacheCreationTokens int64   `json:"today_cache_creation_tokens"`
	TodayCacheReadTokens     int64   `json:"today_cache_read_tokens"`
	TodayTokens              int64   `json:"today_tokens"`
	TodayCost                float64 `json:"today_cost"`        // 今日标准计费
	TodayActualCost          float64 `json:"today_actual_cost"` // 今日实际扣除

	// 性能指标
	Rpm int64 `json:"rpm"` // 近5分钟平均每分钟请求数
	Tpm int64 `json:"tpm"` // 近5分钟平均每分钟Token数

	ByPlatform []PlatformDashboardToday `json:"by_platform,omitempty"`
}

func (s *UserDashboardSnapshot) TodayStats() UserDashboardTodayStats {
	today := UserDashboardTodayStats{
		DashboardDay:             s.DashboardDay,
		TotalAPIKeys:             s.TotalAPIKeys,
		ActiveAPIKeys:            s.ActiveAPIKeys,
		TodayRequests:            s.TodayRequests,
		TodayInputTokens:         s.TodayInputTokens,
		TodayOutputTokens:        s.TodayOutputTokens,
		TodayCacheCreationTokens: s.TodayCacheCreationTokens,
		TodayCacheReadTokens:     s.TodayCacheReadTokens,
		TodayTokens:              s.TodayTokens,
		TodayCost:                s.TodayCost,
		TodayActualCost:          s.TodayActualCost,
		Rpm:                      s.Rpm,
		Tpm:                      s.Tpm,
	}
	for _, p := range s.ByPlatform {
		if p.TodayRequests == 0 {
			continue
		}
		today.ByPlatform = append(today.ByPlatform, PlatformDashboardToday{
			Platform: p.Platform, TodayRequests: p.TodayRequests, TodayTokens: p.TodayTokens, TodayActualCost: p.TodayActualCost,
		})
	}
	return today
}

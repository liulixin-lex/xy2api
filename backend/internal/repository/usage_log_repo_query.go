package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	dbaccount "github.com/liulixin-lex/xy2api/ent/account"
	dbapikey "github.com/liulixin-lex/xy2api/ent/apikey"
	dbgroup "github.com/liulixin-lex/xy2api/ent/group"
	"github.com/liulixin-lex/xy2api/ent/schema/mixins"
	dbuser "github.com/liulixin-lex/xy2api/ent/user"
	dbusersub "github.com/liulixin-lex/xy2api/ent/usersubscription"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/pagination"
	"github.com/liulixin-lex/xy2api/internal/pkg/usagestats"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
)

const usageLogSelectColumns = "id, user_id, api_key_id, account_id, request_id, model, requested_model, upstream_model, upstream_response_model, upstream_model_mismatch, group_id, subscription_id, input_tokens, output_tokens, cache_creation_tokens, cache_read_tokens, cache_creation_5m_tokens, cache_creation_1h_tokens, image_output_tokens, image_output_cost, image_input_tokens, image_input_cost, input_cost, output_cost, cache_creation_cost, cache_read_cost, total_cost, actual_cost, rate_multiplier, account_rate_multiplier, billing_type, request_type, stream, openai_ws_mode, duration_ms, first_token_ms, user_agent, ip_address, image_count, image_size, image_input_size, image_output_size, image_size_source, image_size_breakdown, video_count, video_resolution, video_duration_seconds, service_tier, reasoning_effort, requested_reasoning_effort, inbound_endpoint, upstream_endpoint, cache_ttl_overridden, long_context_billing_applied, channel_id, model_mapping_chain, billing_tier, billing_mode, account_stats_cost, upstream_request_id, session_id, native_compaction_v2, created_at, origin_group_id, end_to_end_first_output_ms, attempt_first_output_ms, anthropic_cache_ttl_policy, anthropic_cache_ttl_applied, body_bytes, first_read_ms, body_eof_ms, anchor_basis, anchor_eligible, body_receipt_repeat, pre_dispatch_ms, keepalive_commit_ms, wire_status, dispatch_count, min_dispatch_remaining_ms, final_deadline_ms, client_family, client_cancel_ms, cancel_stage, cdn_observed, budget_start_mode, budget_t0_unix_ms, gateway_request_id, result, switches, fallback, takeover, request_scope, usage_observed, usage_source, terminal_event_seen, terminal_event_valid, response_body_type, degradations, pricing_source, profit_basis, dispatch_phases, service_tier_details, collab_observation, metering_adjustment, supplier_cost_estimate, opaque_state"

func (r *usageLogRepository) GetByID(ctx context.Context, id int64) (log *service.UsageLog, err error) {
	query := "SELECT " + usageLogSelectColumns + " FROM usage_logs WHERE id = $1"
	rows, err := r.sql.QueryContext(ctx, query, id)
	if err != nil {
		return nil, err
	}
	defer func() {
		// 保持主错误优先；仅在无错误时回传 Close 失败。
		// 同时清空返回值，避免误用不完整结果。
		if closeErr := rows.Close(); closeErr != nil && err == nil {
			err = closeErr
			log = nil
		}
	}()
	if !rows.Next() {
		if err = rows.Err(); err != nil {
			return nil, err
		}
		return nil, service.ErrUsageLogNotFound
	}
	log, err = scanUsageLog(rows)
	if err != nil {
		return nil, err
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	return log, nil
}

func (r *usageLogRepository) ListByUser(ctx context.Context, userID int64, params pagination.PaginationParams) ([]service.UsageLog, *pagination.PaginationResult, error) {
	return r.listUsageLogsWithPagination(ctx, "WHERE user_id = $1", []any{userID}, params)
}

func (r *usageLogRepository) ListByAPIKey(ctx context.Context, apiKeyID int64, params pagination.PaginationParams) ([]service.UsageLog, *pagination.PaginationResult, error) {
	return r.listUsageLogsWithPagination(ctx, "WHERE api_key_id = $1", []any{apiKeyID}, params)
}

func (r *usageLogRepository) ListByAccount(ctx context.Context, accountID int64, params pagination.PaginationParams) ([]service.UsageLog, *pagination.PaginationResult, error) {
	return r.listUsageLogsWithPagination(ctx, "WHERE account_id = $1", []any{accountID}, params)
}

func (r *usageLogRepository) ListByUserAndTimeRange(ctx context.Context, userID int64, startTime, endTime time.Time) ([]service.UsageLog, *pagination.PaginationResult, error) {
	query := "SELECT " + usageLogSelectColumns + " FROM usage_logs WHERE user_id = $1 AND created_at >= $2 AND created_at < $3 ORDER BY id DESC LIMIT 10000"
	logs, err := r.queryUsageLogs(ctx, query, userID, startTime, endTime)
	return logs, nil, err
}

func (r *usageLogRepository) ListByAPIKeyAndTimeRange(ctx context.Context, apiKeyID int64, startTime, endTime time.Time) ([]service.UsageLog, *pagination.PaginationResult, error) {
	query := "SELECT " + usageLogSelectColumns + " FROM usage_logs WHERE api_key_id = $1 AND created_at >= $2 AND created_at < $3 ORDER BY id DESC LIMIT 10000"
	logs, err := r.queryUsageLogs(ctx, query, apiKeyID, startTime, endTime)
	return logs, nil, err
}

func (r *usageLogRepository) ListByAccountAndTimeRange(ctx context.Context, accountID int64, startTime, endTime time.Time) ([]service.UsageLog, *pagination.PaginationResult, error) {
	query := "SELECT " + usageLogSelectColumns + " FROM usage_logs WHERE account_id = $1 AND created_at >= $2 AND created_at < $3 ORDER BY id DESC LIMIT 10000"
	logs, err := r.queryUsageLogs(ctx, query, accountID, startTime, endTime)
	return logs, nil, err
}

func (r *usageLogRepository) ListByModelAndTimeRange(ctx context.Context, modelName string, startTime, endTime time.Time) ([]service.UsageLog, *pagination.PaginationResult, error) {
	query := fmt.Sprintf("SELECT %s FROM usage_logs WHERE %s = $1 AND created_at >= $2 AND created_at < $3 ORDER BY id DESC LIMIT 10000", usageLogSelectColumns, rawUsageLogModelColumn)
	logs, err := r.queryUsageLogs(ctx, query, modelName, startTime, endTime)
	return logs, nil, err
}

func (r *usageLogRepository) Delete(ctx context.Context, id int64) error {
	_, err := r.sql.ExecContext(ctx, "DELETE FROM usage_logs WHERE id = $1", id)
	return err
}

// UsageLogFilters represents filters for usage log queries
type UsageLogFilters = usagestats.UsageLogFilters

// ListWithFilters lists usage logs with optional filters (for admin)
func (r *usageLogRepository) ListWithFilters(ctx context.Context, params pagination.PaginationParams, filters UsageLogFilters) ([]service.UsageLog, *pagination.PaginationResult, error) {
	whereClause, args := usageExportWhere(filters)
	var (
		logs []service.UsageLog
		page *pagination.PaginationResult
		err  error
	)
	if shouldUseFastUsageLogTotal(filters) {
		logs, page, err = r.listUsageLogsWithFastPagination(ctx, whereClause, args, params)
	} else {
		logs, page, err = r.listUsageLogsWithPagination(ctx, whereClause, args, params)
	}
	if err != nil {
		return nil, nil, err
	}

	if err := r.hydrateUsageLogAssociations(ctx, logs); err != nil {
		return nil, nil, err
	}
	return logs, page, nil
}

func upstreamModelMismatchCondition(column string, mismatch bool) string {
	if mismatch {
		return column + " IS TRUE"
	}
	return column + " IS FALSE"
}

func shouldUseFastUsageLogTotal(filters UsageLogFilters) bool {
	if filters.ExactTotal {
		return false
	}
	// 强选择过滤下记录集通常较小，保留精确总数。
	return filters.SkipTotal || (filters.UserID == 0 && filters.APIKeyID == 0 && filters.AccountID == 0)
}

func (r *usageLogRepository) listUsageLogsWithPagination(ctx context.Context, whereClause string, args []any, params pagination.PaginationParams) ([]service.UsageLog, *pagination.PaginationResult, error) {
	countQuery := "SELECT COUNT(*) FROM usage_logs " + whereClause
	var total int64
	if err := scanSingleRow(ctx, r.sql, countQuery, args, &total); err != nil {
		return nil, nil, err
	}

	limitPos := len(args) + 1
	offsetPos := len(args) + 2
	listArgs := append(append([]any{}, args...), params.Limit(), params.Offset())
	query := fmt.Sprintf("SELECT %s FROM usage_logs %s ORDER BY %s LIMIT $%d OFFSET $%d", usageLogSelectColumns, whereClause, usageLogOrderBy(params), limitPos, offsetPos)
	logs, err := r.queryUsageLogs(ctx, query, listArgs...)
	if err != nil {
		return nil, nil, err
	}
	return logs, paginationResultFromTotal(total, params), nil
}

func (r *usageLogRepository) listUsageLogsWithFastPagination(ctx context.Context, whereClause string, args []any, params pagination.PaginationParams) ([]service.UsageLog, *pagination.PaginationResult, error) {
	limit := params.Limit()
	offset := params.Offset()

	limitPos := len(args) + 1
	offsetPos := len(args) + 2
	listArgs := append(append([]any{}, args...), limit+1, offset)
	query := fmt.Sprintf("SELECT %s FROM usage_logs %s ORDER BY %s LIMIT $%d OFFSET $%d", usageLogSelectColumns, whereClause, usageLogOrderBy(params), limitPos, offsetPos)

	logs, err := r.queryUsageLogs(ctx, query, listArgs...)
	if err != nil {
		return nil, nil, err
	}

	hasMore := false
	if len(logs) > limit {
		hasMore = true
		logs = logs[:limit]
	}

	total := int64(offset) + int64(len(logs))
	if hasMore {
		// 只保证“还有下一页”，避免对超大表做全量 COUNT(*)。
		total = int64(offset) + int64(limit) + 1
	}

	return logs, paginationResultFromTotal(total, params), nil
}

func usageLogOrderBy(params pagination.PaginationParams) string {
	sortBy := strings.ToLower(strings.TrimSpace(params.SortBy))
	sortOrder := strings.ToUpper(params.NormalizedSortOrder(pagination.SortOrderDesc))

	var column string
	switch sortBy {
	case "model":
		column = "COALESCE(NULLIF(TRIM(requested_model), ''), model)"
	case "created_at":
		column = "created_at"
	default:
		column = "id"
	}

	if column == "id" {
		return fmt.Sprintf("id %s", sortOrder)
	}
	return fmt.Sprintf("%s %s, id %s", column, sortOrder, sortOrder)
}

func (r *usageLogRepository) queryUsageLogs(ctx context.Context, query string, args ...any) (logs []service.UsageLog, err error) {
	rows, err := r.sql.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer func() {
		// 保持主错误优先；仅在无错误时回传 Close 失败。
		// 同时清空返回值，避免误用不完整结果。
		if closeErr := rows.Close(); closeErr != nil && err == nil {
			err = closeErr
			logs = nil
		}
	}()

	logs = make([]service.UsageLog, 0)
	for rows.Next() {
		var log *service.UsageLog
		log, err = scanUsageLog(rows)
		if err != nil {
			return nil, err
		}
		logs = append(logs, *log)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	return logs, nil
}

func (r *usageLogRepository) hydrateUsageLogAssociations(ctx context.Context, logs []service.UsageLog) error {
	// 关联数据使用 Ent 批量加载，避免把复杂 SQL 继续膨胀。
	if len(logs) == 0 {
		return nil
	}

	ids := collectUsageLogIDs(logs)
	users, err := r.loadUsers(ctx, ids.userIDs)
	if err != nil {
		return err
	}
	apiKeys, err := r.loadAPIKeys(ctx, ids.apiKeyIDs)
	if err != nil {
		return err
	}
	accounts, err := r.loadAccounts(ctx, ids.accountIDs)
	if err != nil {
		return err
	}
	groups, err := r.loadGroups(ctx, ids.groupIDs)
	if err != nil {
		return err
	}
	subs, err := r.loadSubscriptions(ctx, ids.subscriptionIDs)
	if err != nil {
		return err
	}

	for i := range logs {
		if user, ok := users[logs[i].UserID]; ok {
			logs[i].User = user
		}
		if key, ok := apiKeys[logs[i].APIKeyID]; ok {
			logs[i].APIKey = key
		}
		if acc, ok := accounts[logs[i].AccountID]; ok {
			logs[i].Account = acc
		}
		if logs[i].GroupID != nil {
			if group, ok := groups[*logs[i].GroupID]; ok {
				logs[i].Group = group
			}
		}
		if logs[i].OriginGroupID != nil {
			if group, ok := groups[*logs[i].OriginGroupID]; ok {
				logs[i].OriginGroupName = group.Name
				logs[i].OriginGroup = group
			}
		}
		if logs[i].SubscriptionID != nil {
			if sub, ok := subs[*logs[i].SubscriptionID]; ok {
				logs[i].Subscription = sub
			}
		}
	}
	return nil
}

type usageLogIDs struct {
	userIDs         []int64
	apiKeyIDs       []int64
	accountIDs      []int64
	groupIDs        []int64
	subscriptionIDs []int64
}

func collectUsageLogIDs(logs []service.UsageLog) usageLogIDs {
	idSet := func() map[int64]struct{} { return make(map[int64]struct{}) }

	userIDs := idSet()
	apiKeyIDs := idSet()
	accountIDs := idSet()
	groupIDs := idSet()
	subscriptionIDs := idSet()

	for i := range logs {
		userIDs[logs[i].UserID] = struct{}{}
		apiKeyIDs[logs[i].APIKeyID] = struct{}{}
		accountIDs[logs[i].AccountID] = struct{}{}
		if logs[i].GroupID != nil {
			groupIDs[*logs[i].GroupID] = struct{}{}
		}
		if logs[i].OriginGroupID != nil {
			groupIDs[*logs[i].OriginGroupID] = struct{}{}
		}
		if logs[i].SubscriptionID != nil {
			subscriptionIDs[*logs[i].SubscriptionID] = struct{}{}
		}
	}

	return usageLogIDs{
		userIDs:         setToSlice(userIDs),
		apiKeyIDs:       setToSlice(apiKeyIDs),
		accountIDs:      setToSlice(accountIDs),
		groupIDs:        setToSlice(groupIDs),
		subscriptionIDs: setToSlice(subscriptionIDs),
	}
}

func (r *usageLogRepository) loadUsers(ctx context.Context, ids []int64) (map[int64]*service.User, error) {
	out := make(map[int64]*service.User)
	if len(ids) == 0 {
		return out, nil
	}
	// 无条件穿透软删除：ids 来自调用方已按 user_id 筛选的日志行；普通用户路径强制 UserID=本人（本人必为活跃用户），不会借此解析他人已删身份；仅 admin 路径可借此显示已删用户。
	models, err := r.client.User.Query().Where(dbuser.IDIn(ids...)).All(mixins.SkipSoftDelete(ctx))
	if err != nil {
		return nil, err
	}
	for _, m := range models {
		out[m.ID] = userEntityToService(m)
	}
	return out, nil
}

func (r *usageLogRepository) loadAPIKeys(ctx context.Context, ids []int64) (map[int64]*service.APIKey, error) {
	out := make(map[int64]*service.APIKey)
	if len(ids) == 0 {
		return out, nil
	}
	models, err := r.client.APIKey.Query().Where(dbapikey.IDIn(ids...)).All(ctx)
	if err != nil {
		return nil, err
	}
	for _, m := range models {
		out[m.ID] = apiKeyEntityToService(m)
	}
	return out, nil
}

func (r *usageLogRepository) loadAccounts(ctx context.Context, ids []int64) (map[int64]*service.Account, error) {
	out := make(map[int64]*service.Account)
	if len(ids) == 0 {
		return out, nil
	}
	models, err := r.client.Account.Query().Where(dbaccount.IDIn(ids...)).All(ctx)
	if err != nil {
		return nil, err
	}
	for _, m := range models {
		out[m.ID] = accountEntityToService(m)
	}
	return out, nil
}

func (r *usageLogRepository) loadGroups(ctx context.Context, ids []int64) (map[int64]*service.Group, error) {
	out := make(map[int64]*service.Group)
	if len(ids) == 0 {
		return out, nil
	}
	models, err := r.client.Group.Query().Where(dbgroup.IDIn(ids...)).All(ctx)
	if err != nil {
		return nil, err
	}
	for _, m := range models {
		out[m.ID] = groupEntityToService(m)
	}
	return out, nil
}

func (r *usageLogRepository) loadSubscriptions(ctx context.Context, ids []int64) (map[int64]*service.UserSubscription, error) {
	out := make(map[int64]*service.UserSubscription)
	if len(ids) == 0 {
		return out, nil
	}
	models, err := r.client.UserSubscription.Query().Where(dbusersub.IDIn(ids...)).All(ctx)
	if err != nil {
		return nil, err
	}
	for _, m := range models {
		out[m.ID] = userSubscriptionEntityToService(m)
	}
	return out, nil
}

func scanUsageLog(scanner interface{ Scan(...any) error }) (*service.UsageLog, error) {
	var facts service.UsageLog
	var scope *string
	var notices, pricing, profitBasis, collabObservation, meteringAdjustment, opaqueState []byte
	var (
		id                           int64
		userID                       int64
		apiKeyID                     int64
		accountID                    int64
		requestID                    sql.NullString
		model                        string
		requestedModel               sql.NullString
		upstreamModel                sql.NullString
		upstreamResponseModel        sql.NullString
		upstreamModelMismatch        sql.NullBool
		groupID                      sql.NullInt64
		subscriptionID               sql.NullInt64
		inputTokens                  int
		outputTokens                 int
		cacheCreationTokens          int
		cacheReadTokens              int
		cacheCreation5m              int
		cacheCreation1h              int
		imageOutputTokens            int
		imageOutputCost              float64
		imageInputTokens             int
		imageInputCost               float64
		inputCost                    float64
		outputCost                   float64
		cacheCreationCost            float64
		cacheReadCost                float64
		totalCost                    float64
		actualCost                   float64
		rateMultiplier               float64
		accountRateMultiplier        sql.NullFloat64
		billingType                  int16
		requestTypeRaw               int16
		stream                       bool
		openaiWSMode                 bool
		durationMs                   sql.NullInt64
		firstTokenMs                 sql.NullInt64
		endToEndFirstOutputMs        sql.NullInt64
		attemptFirstOutputMs         sql.NullInt64
		userAgent                    sql.NullString
		ipAddress                    sql.NullString
		imageCount                   int
		imageSize                    sql.NullString
		imageInputSize               sql.NullString
		imageOutputSize              sql.NullString
		imageSizeSource              sql.NullString
		imageSizeBreakdown           sql.NullString
		videoCount                   int
		videoResolution              sql.NullString
		videoDurationSeconds         sql.NullInt64
		serviceTier                  sql.NullString
		reasoningEffort              sql.NullString
		requestedReasoningEffort     sql.NullString
		inboundEndpoint              sql.NullString
		upstreamEndpoint             sql.NullString
		cacheTTLOverridden           bool
		longContextBillingApplied    bool
		channelID                    sql.NullInt64
		modelMappingChain            sql.NullString
		billingTier                  sql.NullString
		billingMode                  sql.NullString
		accountStatsCost             sql.NullFloat64
		supplierCostEstimate         sql.NullFloat64
		upstreamRequestID            sql.NullString
		sessionID                    sql.NullString
		nativeCompactionV2           bool
		createdAt                    time.Time
		anthropicCacheTTLPolicy      sql.NullString
		anthropicCacheTTLApplied     sql.NullBool
		timingBodyBytes              sql.NullInt64
		timingFirstReadMs            sql.NullInt64
		timingBodyEOFMs              sql.NullInt64
		timingAnchorBasis            sql.NullString
		timingAnchorEligible         sql.NullBool
		timingBodyReceiptRepeat      sql.NullInt64
		timingPreDispatchMs          sql.NullInt64
		timingKeepaliveCommitMs      sql.NullInt64
		timingWireStatus             sql.NullInt64
		timingDispatchCount          sql.NullInt64
		timingMinDispatchRemainingMs sql.NullInt64
		timingFinalDeadlineMs        sql.NullInt64
		timingClientFamily           sql.NullString
		timingClientCancelMs         sql.NullInt64
		timingCancelStage            sql.NullString
		timingCDNObserved            sql.NullString
		timingBudgetStartMode        sql.NullString
		timingBudgetT0UnixMs         sql.NullInt64

		dispatchPhases          []byte
		serviceTierDetails      []byte
		gatewayRequestID        *string
		requestResult, switches *int16
		fallback, takeover      *bool
		originGroupID           sql.NullInt64
	)

	if err := scanner.Scan(
		&id,
		&userID,
		&apiKeyID,
		&accountID,
		&requestID,
		&model,
		&requestedModel,
		&upstreamModel,
		&upstreamResponseModel,
		&upstreamModelMismatch,
		&groupID,
		&subscriptionID,
		&inputTokens,
		&outputTokens,
		&cacheCreationTokens,
		&cacheReadTokens,
		&cacheCreation5m,
		&cacheCreation1h,
		&imageOutputTokens,
		&imageOutputCost,
		&imageInputTokens,
		&imageInputCost,
		&inputCost,
		&outputCost,
		&cacheCreationCost,
		&cacheReadCost,
		&totalCost,
		&actualCost,
		&rateMultiplier,
		&accountRateMultiplier,
		&billingType,
		&requestTypeRaw,
		&stream,
		&openaiWSMode,
		&durationMs,
		&firstTokenMs,
		&userAgent,
		&ipAddress,
		&imageCount,
		&imageSize,
		&imageInputSize,
		&imageOutputSize,
		&imageSizeSource,
		&imageSizeBreakdown,
		&videoCount,
		&videoResolution,
		&videoDurationSeconds,
		&serviceTier,
		&reasoningEffort,
		&requestedReasoningEffort,
		&inboundEndpoint,
		&upstreamEndpoint,
		&cacheTTLOverridden,
		&longContextBillingApplied,
		&channelID,
		&modelMappingChain,
		&billingTier,
		&billingMode,
		&accountStatsCost,
		&upstreamRequestID,
		&sessionID,
		&nativeCompactionV2,
		&createdAt,
		&originGroupID,
		&endToEndFirstOutputMs,
		&attemptFirstOutputMs,
		&anthropicCacheTTLPolicy,
		&anthropicCacheTTLApplied,
		&timingBodyBytes,
		&timingFirstReadMs,
		&timingBodyEOFMs,
		&timingAnchorBasis,
		&timingAnchorEligible,
		&timingBodyReceiptRepeat,
		&timingPreDispatchMs,
		&timingKeepaliveCommitMs,
		&timingWireStatus,
		&timingDispatchCount,
		&timingMinDispatchRemainingMs,
		&timingFinalDeadlineMs,
		&timingClientFamily,
		&timingClientCancelMs,
		&timingCancelStage,
		&timingCDNObserved,
		&timingBudgetStartMode,
		&timingBudgetT0UnixMs, &gatewayRequestID, &requestResult, &switches, &fallback, &takeover,
		&scope, &facts.UsageObserved, &facts.UsageSource, &facts.TerminalEventSeen, &facts.TerminalEventValid, &facts.ResponseBodyType, &notices, &pricing, &profitBasis, &dispatchPhases, &serviceTierDetails, &collabObservation, &meteringAdjustment, &supplierCostEstimate, &opaqueState,
	); err != nil {
		return nil, err
	}

	if scope != nil {
		facts.RequestScope = resilience.GatewayRequestScope(*scope)
	}
	if len(notices) > 0 {
		if err := json.Unmarshal(notices, &facts.ConversionNotices); err != nil {
			return nil, fmt.Errorf("decode degradations: %w", err)
		}
	}
	facts.PricingSource = append(json.RawMessage(nil), pricing...)
	log := &service.UsageLog{
		CollabObservation:    resilience.NormalizeCollabObservationJSON(collabObservation),
		OpaqueState:          opaquestate.NormalizeJSON(opaqueState),
		MeteringAdjustment:   meteringAdjustment,
		SupplierCostEstimate: nullFloat64Ptr(supplierCostEstimate),
		ProfitBasis:          append(json.RawMessage(nil), profitBasis...),
		ServiceTierDetails:   append(json.RawMessage(nil), serviceTierDetails...),
		RequestTiming:        resilience.RequestTiming{DispatchPhases: append(json.RawMessage(nil), dispatchPhases...)},
		RequestScope:         facts.RequestScope, UsageObserved: facts.UsageObserved, UsageSource: facts.UsageSource, TerminalEventSeen: facts.TerminalEventSeen, TerminalEventValid: facts.TerminalEventValid, ResponseBodyType: facts.ResponseBodyType, ConversionNotices: facts.ConversionNotices, PricingSource: facts.PricingSource,
		GatewayRequestID: gatewayRequestID, Result: requestResult, Switches: switches, Fallback: fallback, Takeover: takeover,
		ID:                        id,
		UserID:                    userID,
		APIKeyID:                  apiKeyID,
		AccountID:                 accountID,
		Model:                     model,
		RequestedModel:            coalesceTrimmedString(requestedModel, model),
		InputTokens:               inputTokens,
		OutputTokens:              outputTokens,
		CacheCreationTokens:       cacheCreationTokens,
		CacheReadTokens:           cacheReadTokens,
		CacheCreation5mTokens:     cacheCreation5m,
		CacheCreation1hTokens:     cacheCreation1h,
		ImageOutputTokens:         imageOutputTokens,
		ImageOutputCost:           imageOutputCost,
		ImageInputTokens:          imageInputTokens,
		ImageInputCost:            imageInputCost,
		InputCost:                 inputCost,
		OutputCost:                outputCost,
		CacheCreationCost:         cacheCreationCost,
		CacheReadCost:             cacheReadCost,
		TotalCost:                 totalCost,
		ActualCost:                actualCost,
		RateMultiplier:            rateMultiplier,
		AccountRateMultiplier:     nullFloat64Ptr(accountRateMultiplier),
		BillingType:               int8(billingType),
		RequestType:               service.RequestTypeFromInt16(requestTypeRaw),
		NativeCompactionV2:        nativeCompactionV2,
		ImageCount:                imageCount,
		VideoCount:                videoCount,
		CacheTTLOverridden:        cacheTTLOverridden,
		LongContextBillingApplied: longContextBillingApplied,
		CreatedAt:                 createdAt,
	}
	if anthropicCacheTTLPolicy.Valid {
		log.AnthropicCacheTTLPolicy = &anthropicCacheTTLPolicy.String
	}
	if anthropicCacheTTLApplied.Valid {
		log.AnthropicCacheTTLApplied = &anthropicCacheTTLApplied.Bool
	}
	if timingBodyBytes.Valid {
		log.BodyBytes = &timingBodyBytes.Int64
	}
	if timingFirstReadMs.Valid {
		log.FirstReadMs = &timingFirstReadMs.Int64
	}
	if timingBodyEOFMs.Valid {
		log.BodyEOFMs = &timingBodyEOFMs.Int64
	}
	if timingAnchorBasis.Valid {
		log.AnchorBasis = &timingAnchorBasis.String
	}
	if timingAnchorEligible.Valid {
		log.AnchorEligible = &timingAnchorEligible.Bool
	}
	if timingBodyReceiptRepeat.Valid {
		log.BodyReceiptRepeat = &timingBodyReceiptRepeat.Int64
	}
	if timingPreDispatchMs.Valid {
		log.PreDispatchMs = &timingPreDispatchMs.Int64
	}
	if timingKeepaliveCommitMs.Valid {
		log.KeepaliveCommitMs = &timingKeepaliveCommitMs.Int64
	}
	if timingWireStatus.Valid {
		log.WireStatus = &timingWireStatus.Int64
	}
	if timingDispatchCount.Valid {
		log.DispatchCount = &timingDispatchCount.Int64
	}
	if timingMinDispatchRemainingMs.Valid {
		log.MinDispatchRemainingMs = &timingMinDispatchRemainingMs.Int64
	}
	if timingFinalDeadlineMs.Valid {
		log.FinalDeadlineMs = &timingFinalDeadlineMs.Int64
	}
	if timingClientFamily.Valid {
		log.ClientFamily = &timingClientFamily.String
	}
	if timingClientCancelMs.Valid {
		log.ClientCancelMs = &timingClientCancelMs.Int64
	}
	if timingCancelStage.Valid {
		log.CancelStage = &timingCancelStage.String
	}
	if timingCDNObserved.Valid {
		log.CDNObserved = &timingCDNObserved.String
	}

	if timingBudgetStartMode.Valid {
		log.BudgetStartMode = &timingBudgetStartMode.String
	}
	if timingBudgetT0UnixMs.Valid {
		log.BudgetT0UnixMs = &timingBudgetT0UnixMs.Int64
	}

	// 先回填 legacy 字段，再基于 legacy + request_type 计算最终请求类型，保证历史数据兼容。
	log.Stream = stream
	log.OpenAIWSMode = openaiWSMode
	log.RequestType = log.EffectiveRequestType()
	log.Stream, log.OpenAIWSMode = service.ApplyLegacyRequestFields(log.RequestType, stream, openaiWSMode)

	if requestID.Valid {
		log.RequestID = requestID.String
	}
	if originGroupID.Valid {
		origin := originGroupID.Int64
		log.OriginGroupID = &origin
	}
	if groupID.Valid {
		value := groupID.Int64
		log.GroupID = &value
	}
	if subscriptionID.Valid {
		value := subscriptionID.Int64
		log.SubscriptionID = &value
	}
	if durationMs.Valid {
		value := int(durationMs.Int64)
		log.DurationMs = &value
	}
	if endToEndFirstOutputMs.Valid {
		v := endToEndFirstOutputMs.Int64
		log.EndToEndFirstOutputMs = &v
	}
	if attemptFirstOutputMs.Valid {
		v := attemptFirstOutputMs.Int64
		log.AttemptFirstOutputMs = &v
	}
	if firstTokenMs.Valid {
		value := int(firstTokenMs.Int64)
		log.FirstTokenMs = &value
	}
	if userAgent.Valid {
		log.UserAgent = &userAgent.String
	}
	if ipAddress.Valid {
		log.IPAddress = &ipAddress.String
	}
	if imageSize.Valid {
		log.ImageSize = &imageSize.String
	}
	if imageInputSize.Valid {
		log.ImageInputSize = &imageInputSize.String
	}
	if imageOutputSize.Valid {
		log.ImageOutputSize = &imageOutputSize.String
	}
	if imageSizeSource.Valid {
		log.ImageSizeSource = &imageSizeSource.String
	}
	log.ImageSizeBreakdown = stringIntMapFromNullJSON(imageSizeBreakdown)
	if videoResolution.Valid {
		log.VideoResolution = &videoResolution.String
	}
	if videoDurationSeconds.Valid {
		value := int(videoDurationSeconds.Int64)
		log.VideoDurationSeconds = &value
	}
	if serviceTier.Valid {
		log.ServiceTier = &serviceTier.String
	}
	if reasoningEffort.Valid {
		log.ReasoningEffort = &reasoningEffort.String
	}
	if requestedReasoningEffort.Valid {
		log.RequestedReasoningEffort = &requestedReasoningEffort.String
	}
	if inboundEndpoint.Valid {
		log.InboundEndpoint = &inboundEndpoint.String
	}
	if upstreamEndpoint.Valid {
		log.UpstreamEndpoint = &upstreamEndpoint.String
	}
	if upstreamModel.Valid {
		log.UpstreamModel = &upstreamModel.String
	}
	if upstreamResponseModel.Valid {
		log.UpstreamResponseModel = &upstreamResponseModel.String
	}
	if upstreamModelMismatch.Valid {
		value := upstreamModelMismatch.Bool
		log.UpstreamModelMismatch = &value
	}
	if channelID.Valid {
		value := channelID.Int64
		log.ChannelID = &value
	}
	if modelMappingChain.Valid {
		log.ModelMappingChain = &modelMappingChain.String
	}
	if billingTier.Valid {
		log.BillingTier = &billingTier.String
	}
	if billingMode.Valid {
		log.BillingMode = &billingMode.String
	}
	if accountStatsCost.Valid {
		log.AccountStatsCost = &accountStatsCost.Float64
	}
	if sessionID.Valid {
		log.SessionID = &sessionID.String
	}
	if upstreamRequestID.Valid {
		log.UpstreamRequestID = &upstreamRequestID.String
	}

	return log, nil
}

func nullInt64(v *int64) sql.NullInt64 {
	if v == nil {
		return sql.NullInt64{}
	}
	return sql.NullInt64{Int64: *v, Valid: true}
}

func nullInt(v *int) sql.NullInt64 {
	if v == nil {
		return sql.NullInt64{}
	}
	return sql.NullInt64{Int64: int64(*v), Valid: true}
}

func nullFloat64Ptr(v sql.NullFloat64) *float64 {
	if !v.Valid {
		return nil
	}
	out := v.Float64
	return &out
}

func nullString(v *string) sql.NullString {
	if v == nil || *v == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: *v, Valid: true}
}

func nullBool(v *bool) sql.NullBool {
	if v == nil {
		return sql.NullBool{}
	}
	return sql.NullBool{Bool: *v, Valid: true}
}

func nullStringIntMapJSON(v map[string]int) any {
	if len(v) == 0 {
		return nil
	}
	payload, err := json.Marshal(v)
	if err != nil {
		return nil
	}
	return string(payload)
}

func stringIntMapFromNullJSON(v sql.NullString) map[string]int {
	if !v.Valid || strings.TrimSpace(v.String) == "" {
		return nil
	}
	var out map[string]int
	if err := json.Unmarshal([]byte(v.String), &out); err != nil {
		return nil
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func coalesceTrimmedString(v sql.NullString, fallback string) string {
	if v.Valid && strings.TrimSpace(v.String) != "" {
		return v.String
	}
	return fallback
}

func setToSlice(set map[int64]struct{}) []int64 {
	out := make([]int64, 0, len(set))
	for id := range set {
		out = append(out, id)
	}
	return out
}

// usageLogGroupColumn is the group a usage row is matched and grouped by:
// the group that served it, or with callerGroup the group the request was
// made for (origin_group_id when an availability fallback group served it),
// which is how users see their usage. alias is "" or a table alias with its
// dot.
func usageLogGroupColumn(alias string, callerGroup bool) string {
	if callerGroup {
		return "COALESCE(" + alias + "origin_group_id, " + alias + "group_id)"
	}
	return alias + "group_id"
}

// usageExportWhere shares list and export filtering without pagination or association queries.
func usageExportWhere(filters UsageLogFilters) (string, []any) {
	conditions := make([]string, 0, 9)
	args := make([]any, 0, 9)

	if filters.UserID > 0 {
		conditions = append(conditions, fmt.Sprintf("user_id = $%d", len(args)+1))
		args = append(args, filters.UserID)
	}
	if filters.APIKeyID > 0 {
		conditions = append(conditions, fmt.Sprintf("api_key_id = $%d", len(args)+1))
		args = append(args, filters.APIKeyID)
	}
	if filters.AccountID > 0 {
		conditions = append(conditions, fmt.Sprintf("account_id = $%d", len(args)+1))
		args = append(args, filters.AccountID)
	}
	if filters.GroupID > 0 {
		conditions = append(conditions, fmt.Sprintf("%s = $%d", usageLogGroupColumn("", filters.CallerGroup), len(args)+1))
		args = append(args, filters.GroupID)
	}
	if requestID := strings.TrimSpace(filters.RequestID); requestID != "" {
		conditions = append(conditions, fmt.Sprintf("request_id = $%d", len(args)+1))
		args = append(args, requestID)
	}
	conditions, args = appendUsageLogModelWhereCondition(conditions, args, filters.Model, filters.ModelFilterSource)
	conditions, args = appendRequestTypeOrStreamWhereCondition(conditions, args, filters.RequestType, filters.Stream)
	conditions, args = appendNativeCompactionV2WhereCondition(conditions, args, filters.NativeCompactionV2, "")
	if filters.BillingType != nil {
		conditions = append(conditions, fmt.Sprintf("billing_type = $%d", len(args)+1))
		args = append(args, int16(*filters.BillingType))
	}
	conditions, args = appendUsageLogBillingModeWhereCondition(conditions, args, filters.BillingMode)
	if filters.UpstreamModelMismatch != nil {
		conditions = append(conditions, upstreamModelMismatchCondition("upstream_model_mismatch", *filters.UpstreamModelMismatch))
	}
	if filters.StartTime != nil {
		conditions = append(conditions, fmt.Sprintf("created_at >= $%d", len(args)+1))
		args = append(args, *filters.StartTime)
	}
	if filters.EndTime != nil {
		conditions = append(conditions, fmt.Sprintf("created_at < $%d", len(args)+1))
		args = append(args, *filters.EndTime)
	}

	return buildWhere(conditions), args
}

package service

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/ctxkey"
	"github.com/liulixin-lex/xy2api/internal/pkg/geminicli"
	"github.com/liulixin-lex/xy2api/internal/pkg/googleapi"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
	"github.com/liulixin-lex/xy2api/internal/util/responseheaders"
	"github.com/liulixin-lex/xy2api/internal/util/urlvalidator"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

const geminiStickySessionTTL = time.Hour

const (
	geminiMaxRetries     = 5
	geminiRetryBaseDelay = 1 * time.Second
	geminiRetryMaxDelay  = 16 * time.Second
)

const (
	// google.rpc.RetryInfo 的标准 @type（Vertex AI 429 响应携带，retryDelay 形如 "39s"）
	geminiRetryInfoTypeURL = "type.googleapis.com/google.rpc.RetryInfo"
	// RetryInfo.retryDelay 的上限，防止异常值导致账号长时间不可用
	geminiRetryInfoMaxDelay = 15 * time.Minute
	// Vertex（service_account，按量付费）429 无法解析重置时间时的兜底冷却：
	// 按量付费限速是短窗口 RPM/TPM，没有每日配额，不适用 PST 午夜重置
	geminiVertexFallbackCooldown = time.Minute
)

type GeminiMessagesCompatService struct {
	accountRepo               AccountRepository
	groupRepo                 GroupRepository
	cache                     GatewayCache
	schedulerSnapshot         *SchedulerSnapshotService
	tokenProvider             *GeminiTokenProvider
	rateLimitService          *RateLimitService
	httpUpstream              HTTPUpstream
	antigravityGatewayService *AntigravityGatewayService
	cfg                       *config.Config
	responseHeaderFilter      *responseheaders.CompiledHeaderFilter
}

func (s *GeminiMessagesCompatService) readUpstreamErrorBody(resp *http.Response) []byte {
	if resp == nil || resp.Body == nil {
		return nil
	}
	limit := gatewayUpstreamErrorBodyReadLimit
	if s != nil && s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody && s.cfg.Gateway.LogUpstreamErrorBodyMaxBytes > int(limit) {
		limit = int64(s.cfg.Gateway.LogUpstreamErrorBodyMaxBytes)
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, limit))
	return body
}

func NewGeminiMessagesCompatService(
	accountRepo AccountRepository,
	groupRepo GroupRepository,
	cache GatewayCache,
	schedulerSnapshot *SchedulerSnapshotService,
	tokenProvider *GeminiTokenProvider,
	rateLimitService *RateLimitService,
	httpUpstream HTTPUpstream,
	antigravityGatewayService *AntigravityGatewayService,
	cfg *config.Config,
) *GeminiMessagesCompatService {
	return &GeminiMessagesCompatService{
		accountRepo:               accountRepo,
		groupRepo:                 groupRepo,
		cache:                     cache,
		schedulerSnapshot:         schedulerSnapshot,
		tokenProvider:             tokenProvider,
		rateLimitService:          rateLimitService,
		httpUpstream:              httpUpstream,
		antigravityGatewayService: antigravityGatewayService,
		cfg:                       cfg,
		responseHeaderFilter:      compileResponseHeaderFilter(cfg),
	}
}

// GetTokenProvider returns the token provider for OAuth accounts
func (s *GeminiMessagesCompatService) GetTokenProvider() *GeminiTokenProvider {
	return s.tokenProvider
}

func (s *GeminiMessagesCompatService) SelectAccountForModel(ctx context.Context, groupID *int64, sessionHash string, requestedModel string) (*Account, error) {
	return s.SelectAccountForModelWithExclusions(ctx, groupID, sessionHash, requestedModel, nil)
}

func (s *GeminiMessagesCompatService) SelectAccountForModelWithExclusions(ctx context.Context, groupID *int64, sessionHash string, requestedModel string, excludedIDs map[int64]struct{}) (*Account, error) {
	// 1. 确定目标平台和调度模式
	// Determine target platform and scheduling mode
	platform, useMixedScheduling, hasForcePlatform, err := s.resolvePlatformAndSchedulingMode(ctx, groupID)
	if err != nil {
		return nil, err
	}

	ctx = WithStickyBindingReads(ctx)
	cacheKey := "gemini:" + sessionHash

	// 2. 尝试粘性会话命中
	// Try sticky session hit
	if account := s.tryStickySessionHit(ctx, groupID, sessionHash, cacheKey, requestedModel, excludedIDs, platform, useMixedScheduling); account != nil {
		return account, nil
	}

	// 3. 查询可调度账户（强制平台模式：优先按分组查找，找不到再查全部）
	// Query schedulable accounts (force platform mode: try group first, fallback to all)
	accounts, err := s.listSchedulableAccountsOnce(ctx, groupID, platform, hasForcePlatform)
	if err != nil {
		return nil, fmt.Errorf("query accounts failed: %w", err)
	}
	// 优先级按列出这批账号时所用的分组取有效值
	priorityGroupID := derefGroupID(groupID)
	// 强制平台模式下，分组中找不到账户时回退查询全部
	if len(accounts) == 0 && groupID != nil && hasForcePlatform {
		accounts, err = s.listSchedulableAccountsOnce(ctx, nil, platform, hasForcePlatform)
		if err != nil {
			return nil, fmt.Errorf("query accounts failed: %w", err)
		}
		// 回退查询不限分组，使用默认优先级
		priorityGroupID = 0
	}

	// 4. 按优先级 + LRU 选择最佳账号
	// Select best account by priority + LRU
	selected := s.selectBestGeminiAccount(ctx, accounts, requestedModel, excludedIDs, platform, useMixedScheduling, priorityGroupID)

	if selected == nil {
		if requestedModel != "" {
			return nil, fmt.Errorf("no available Gemini accounts supporting model: %s", requestedModel)
		}
		return nil, errors.New("no available Gemini accounts")
	}

	// 5. 设置粘性会话绑定
	// Set sticky session binding
	if sessionHash != "" {
		if read := gatewayStickyRead(ctx, s.cache, derefGroupID(groupID), cacheKey); read != nil {
			_ = read.bind(ctx, selected.ID, geminiStickySessionTTL, stickyWriteOptions{replace: true})
		}
	}

	return s.hydrateSelectedAccount(ctx, selected)
}

// resolvePlatformAndSchedulingMode 解析目标平台和调度模式。
// 返回：平台名称、是否使用混合调度、是否强制平台、错误。
//
// resolvePlatformAndSchedulingMode resolves target platform and scheduling mode.
// Returns: platform name, whether to use mixed scheduling, whether force platform, error.
func (s *GeminiMessagesCompatService) resolvePlatformAndSchedulingMode(ctx context.Context, groupID *int64) (platform string, useMixedScheduling bool, hasForcePlatform bool, err error) {
	// 优先检查 context 中的强制平台（/antigravity 路由）
	forcePlatform, hasForcePlatform := ctx.Value(ctxkey.ForcePlatform).(string)
	if hasForcePlatform && forcePlatform != "" {
		return forcePlatform, false, true, nil
	}

	if groupID != nil {
		// 根据分组 platform 决定查询哪种账号
		var group *Group
		if ctxGroup, ok := ctx.Value(ctxkey.Group).(*Group); ok && IsGroupContextValid(ctxGroup) && ctxGroup.ID == *groupID {
			group = ctxGroup
		} else {
			group, err = s.groupRepo.GetByIDLite(ctx, *groupID)
			if err != nil {
				return "", false, false, fmt.Errorf("get group failed: %w", err)
			}
		}
		// gemini 分组支持混合调度（包含启用了 mixed_scheduling 的 antigravity 账户）
		return group.Platform, group.Platform == PlatformGemini, false, nil
	}

	// 无分组时只使用原生 gemini 平台
	return PlatformGemini, true, false, nil
}

// tryStickySessionHit 尝试从粘性会话获取账号。
// 如果命中且账号可用则返回账号；如果账号不可用则清理会话并返回 nil。
//
// tryStickySessionHit attempts to get account from sticky session.
// Returns account if hit and usable; clears session and returns nil if account unavailable.
func (s *GeminiMessagesCompatService) tryStickySessionHit(
	ctx context.Context,
	groupID *int64,
	sessionHash, cacheKey, requestedModel string,
	excludedIDs map[int64]struct{},
	platform string,
	useMixedScheduling bool,
) *Account {
	if sessionHash == "" {
		return nil
	}

	accountID, err := gatewayStickyOwner(ctx, s.cache, derefGroupID(groupID), cacheKey)
	if err != nil || accountID <= 0 {
		return nil
	}

	if _, excluded := excludedIDs[accountID]; excluded {
		return nil
	}

	account, err := s.getSchedulableAccount(ctx, accountID)
	if err != nil {
		return nil
	}

	// 检查账号是否需要清理粘性会话
	// Check if sticky session should be cleared
	if shouldClearStickySession(account, requestedModel) {
		_, _ = deleteGatewayStickyOwner(ctx, s.cache, derefGroupID(groupID), cacheKey, accountID)
		return nil
	}

	// 验证账号是否可用于当前请求
	// Verify account is usable for current request
	if !s.isAccountUsableForRequest(ctx, account, requestedModel, platform, useMixedScheduling) {
		return nil
	}

	// 刷新会话 TTL 并返回账号
	// Refresh session TTL and return account
	if read := gatewayStickyRead(ctx, s.cache, derefGroupID(groupID), cacheKey); read != nil {
		_ = read.refresh(ctx, accountID, geminiStickySessionTTL)
	}
	return account
}

// isAccountUsableForRequest 检查账号是否可用于当前请求。
// 验证：模型调度、模型支持、平台匹配、速率限制预检。
//
// isAccountUsableForRequest checks if account is usable for current request.
// Validates: model scheduling, model support, platform matching, rate limit precheck.
func (s *GeminiMessagesCompatService) isAccountUsableForRequest(
	ctx context.Context,
	account *Account,
	requestedModel, platform string,
	useMixedScheduling bool,
) bool {
	return s.isAccountUsableForRequestWithPrecheck(ctx, account, requestedModel, platform, useMixedScheduling, nil)
}

func (s *GeminiMessagesCompatService) isAccountUsableForRequestWithPrecheck(
	ctx context.Context,
	account *Account,
	requestedModel, platform string,
	useMixedScheduling bool,
	precheckResult map[int64]bool,
) bool {
	// 检查模型调度能力
	// Check model scheduling capability
	if !account.IsSchedulableForModelWithContext(ctx, requestedModel) || resilienceModelBreakerBlocks(ctx, account, requestedModel) {
		return false
	}

	// 检查模型支持
	// Check model support
	if requestedModel != "" && !s.isModelSupportedByAccount(account, requestedModel) {
		return false
	}

	// 检查平台匹配
	// Check platform matching
	if !s.isAccountValidForPlatform(account, platform, useMixedScheduling) {
		return false
	}

	// 速率限制预检
	// Rate limit precheck
	if !s.passesRateLimitPreCheckWithCache(ctx, account, requestedModel, precheckResult) {
		return false
	}

	return true
}

// isAccountValidForPlatform 检查账号是否匹配目标平台。
// 原生平台直接匹配；混合调度模式下 antigravity 需要启用 mixed_scheduling。
//
// isAccountValidForPlatform checks if account matches target platform.
// Native platform matches directly; mixed scheduling mode requires antigravity to enable mixed_scheduling.
func (s *GeminiMessagesCompatService) isAccountValidForPlatform(account *Account, platform string, useMixedScheduling bool) bool {
	if account.Platform == platform {
		return true
	}
	if useMixedScheduling && account.Platform == PlatformAntigravity && account.IsMixedSchedulingEnabled() {
		return true
	}
	return false
}

func (s *GeminiMessagesCompatService) passesRateLimitPreCheckWithCache(ctx context.Context, account *Account, requestedModel string, precheckResult map[int64]bool) bool {
	if s.rateLimitService == nil || requestedModel == "" {
		return true
	}

	if precheckResult != nil {
		if ok, exists := precheckResult[account.ID]; exists {
			return ok
		}
	}

	ok, err := s.rateLimitService.PreCheckUsage(ctx, account, requestedModel)
	if err != nil {
		logger.LegacyPrintf("service.gemini_messages_compat", "[Gemini PreCheck] Account %d precheck error: %v", account.ID, err)
	}
	return ok
}

// selectBestGeminiAccount 从候选账号中选择最佳账号（优先级 + LRU + OAuth 优先）。
// 返回 nil 表示无可用账号。
//
// selectBestGeminiAccount selects best account from candidates (priority + LRU + OAuth preferred).
// Returns nil if no available account.
// groupID 为列出候选账号所用的分组，优先级按该分组内的有效值比较（0 表示默认优先级）。
func (s *GeminiMessagesCompatService) selectBestGeminiAccount(
	ctx context.Context,
	accounts []Account,
	requestedModel string,
	excludedIDs map[int64]struct{},
	platform string,
	useMixedScheduling bool,
	groupID int64,
) *Account {
	var selected *Account
	precheckResult := s.buildPreCheckUsageResultMap(ctx, accounts, requestedModel)

	for i := range accounts {
		acc := &accounts[i]

		// 跳过被排除的账号
		if _, excluded := excludedIDs[acc.ID]; excluded {
			continue
		}

		// 检查账号是否可用于当前请求
		if !s.isAccountUsableForRequestWithPrecheck(ctx, acc, requestedModel, platform, useMixedScheduling, precheckResult) {
			continue
		}

		// 选择最佳账号
		if selected == nil {
			selected = acc
			continue
		}

		if s.isBetterGeminiAccount(acc, selected, groupID) {
			selected = acc
		}
	}

	return selected
}

func (s *GeminiMessagesCompatService) buildPreCheckUsageResultMap(ctx context.Context, accounts []Account, requestedModel string) map[int64]bool {
	if s.rateLimitService == nil || requestedModel == "" || len(accounts) == 0 {
		return nil
	}

	candidates := make([]*Account, 0, len(accounts))
	for i := range accounts {
		candidates = append(candidates, &accounts[i])
	}

	result, err := s.rateLimitService.PreCheckUsageBatch(ctx, candidates, requestedModel)
	if err != nil {
		logger.LegacyPrintf("service.gemini_messages_compat", "[Gemini PreCheckBatch] failed: %v", err)
	}
	return result
}

// isBetterGeminiAccount 判断 candidate 是否比 current 更优。
// 规则：优先级更高（数值更小）优先；同优先级时，未使用过的优先（OAuth > 非 OAuth），其次是最久未使用的。
//
// isBetterGeminiAccount checks if candidate is better than current.
// Rules: higher priority (lower value) wins; same priority: never used (OAuth > non-OAuth) > least recently used.
// 优先级取 groupID 内的有效值（groupID<=0 时为默认优先级）。
func (s *GeminiMessagesCompatService) isBetterGeminiAccount(candidate, current *Account, groupID int64) bool {
	// 优先级更高（数值更小）
	candidatePriority, currentPriority := candidate.PriorityIn(groupID), current.PriorityIn(groupID)
	if candidatePriority < currentPriority {
		return true
	}
	if candidatePriority > currentPriority {
		return false
	}

	// 同优先级，比较最后使用时间
	switch {
	case candidate.LastUsedAt == nil && current.LastUsedAt != nil:
		// candidate 从未使用，优先
		return true
	case candidate.LastUsedAt != nil && current.LastUsedAt == nil:
		// current 从未使用，保持
		return false
	case candidate.LastUsedAt == nil && current.LastUsedAt == nil:
		// 都未使用，优先选择 OAuth 账号（更兼容 Code Assist 流程）
		return candidate.Type == AccountTypeOAuth && current.Type != AccountTypeOAuth
	default:
		// 都使用过，选择最久未使用的
		return candidate.LastUsedAt.Before(*current.LastUsedAt)
	}
}

// isModelSupportedByAccount 根据账户平台检查模型支持
func (s *GeminiMessagesCompatService) isModelSupportedByAccount(account *Account, requestedModel string) bool {
	if account.Platform == PlatformAntigravity {
		if strings.TrimSpace(requestedModel) == "" {
			return true
		}
		return mapAntigravityModel(account, requestedModel) != ""
	}
	return account.IsModelSupported(requestedModel)
}

// GetAntigravityGatewayService 返回 AntigravityGatewayService
func (s *GeminiMessagesCompatService) GetAntigravityGatewayService() *AntigravityGatewayService {
	return s.antigravityGatewayService
}

func (s *GeminiMessagesCompatService) getSchedulableAccount(ctx context.Context, accountID int64) (*Account, error) {
	if s.schedulerSnapshot != nil {
		return s.schedulerSnapshot.GetAccount(ctx, accountID)
	}
	return s.accountRepo.GetByID(ctx, accountID)
}

func (s *GeminiMessagesCompatService) hydrateSelectedAccount(ctx context.Context, account *Account) (*Account, error) {
	if account == nil || s.schedulerSnapshot == nil {
		return account, nil
	}
	hydrated, err := s.schedulerSnapshot.GetAccount(ctx, account.ID)
	if err != nil {
		return nil, err
	}
	if hydrated == nil {
		return nil, fmt.Errorf("selected gemini account %d not found during hydration", account.ID)
	}
	return hydrated, nil
}

func (s *GeminiMessagesCompatService) listSchedulableAccountsOnce(ctx context.Context, groupID *int64, platform string, hasForcePlatform bool) ([]Account, error) {
	if s.schedulerSnapshot != nil {
		accounts, _, err := s.schedulerSnapshot.ListSchedulableAccounts(ctx, groupID, platform, hasForcePlatform)
		return accounts, err
	}

	useMixedScheduling := platform == PlatformGemini && !hasForcePlatform
	queryPlatforms := []string{platform}
	if useMixedScheduling {
		queryPlatforms = []string{platform, PlatformAntigravity}
	}

	if groupID != nil {
		return s.accountRepo.ListSchedulableByGroupIDAndPlatforms(ctx, *groupID, queryPlatforms)
	}
	if s.cfg != nil && s.cfg.RunMode == config.RunModeSimple {
		return s.accountRepo.ListSchedulableByPlatforms(ctx, queryPlatforms)
	}
	return s.accountRepo.ListSchedulableUngroupedByPlatforms(ctx, queryPlatforms)
}

func (s *GeminiMessagesCompatService) validateUpstreamBaseURL(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return "", fmt.Errorf("invalid base_url: %w", err)
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	if host == "anthropic.com" || strings.HasSuffix(host, ".anthropic.com") {
		return "", errors.New("gemini credentials require a Gemini upstream endpoint")
	}
	if s.cfg != nil && !s.cfg.Security.URLAllowlist.Enabled {
		normalized, err := urlvalidator.ValidateURLFormat(raw, s.cfg.Security.URLAllowlist.AllowInsecureHTTP)
		if err != nil {
			return "", fmt.Errorf("invalid base_url: %w", err)
		}
		return normalized, nil
	}
	normalized, err := urlvalidator.ValidateHTTPSURL(raw, urlvalidator.ValidationOptions{
		AllowedHosts:     s.cfg.Security.URLAllowlist.UpstreamHosts,
		RequireAllowlist: true,
		AllowPrivate:     s.cfg.Security.URLAllowlist.AllowPrivateHosts,
	})
	if err != nil {
		return "", fmt.Errorf("invalid base_url: %w", err)
	}
	return normalized, nil
}

// AntigravityGeminiModelIDs returns the effective Gemini mappings of schedulable
// Antigravity accounts. Mixed routes must additionally respect the account opt-in.
func (s *GeminiMessagesCompatService) AntigravityGeminiModelIDs(ctx context.Context, groupID *int64, requireMixed bool) ([]string, error) {
	accounts, err := s.listSchedulableAccountsOnce(ctx, groupID, PlatformAntigravity, false)
	if err != nil {
		return nil, err
	}
	seen := make(map[string]struct{})
	for _, account := range accounts {
		if account.Platform != PlatformAntigravity || (requireMixed && !account.IsMixedSchedulingEnabled()) {
			continue
		}
		for model := range account.GetModelMapping() {
			if isAntigravityGeminiModel(model) {
				seen[model] = struct{}{}
			}
		}
	}
	models := make([]string, 0, len(seen))
	for model := range seen {
		models = append(models, model)
	}
	sort.Strings(models)
	return models, nil
}

// HasAntigravityAccounts 检查是否有可用的 antigravity 账户
func (s *GeminiMessagesCompatService) HasAntigravityAccounts(ctx context.Context, groupID *int64) (bool, error) {
	accounts, err := s.listSchedulableAccountsOnce(ctx, groupID, PlatformAntigravity, false)
	if err != nil {
		return false, err
	}
	return len(accounts) > 0, nil
}

// SelectAccountForAIStudioEndpoints selects an account that is likely to succeed against
// generativelanguage.googleapis.com (e.g. GET /v1beta/models).
//
// Preference order:
// 1) API key accounts (AI Studio)
// 2) OAuth accounts without project_id (AI Studio OAuth)
// 3) OAuth accounts explicitly marked as ai_studio
// 4) Any remaining Gemini accounts (fallback)
func (s *GeminiMessagesCompatService) SelectAccountForAIStudioEndpoints(ctx context.Context, groupID *int64) (*Account, error) {
	accounts, err := s.listSchedulableAccountsOnce(ctx, groupID, PlatformGemini, true)
	if err != nil {
		return nil, fmt.Errorf("query accounts failed: %w", err)
	}
	if len(accounts) == 0 {
		return nil, errors.New("no available Gemini accounts")
	}
	// 优先级按列出账号所用分组内的有效值比较
	priorityGroupID := derefGroupID(groupID)

	rank := func(a *Account) int {
		if a == nil {
			return 999
		}
		switch a.Type {
		case AccountTypeAPIKey:
			if strings.TrimSpace(a.GetCredential("api_key")) != "" {
				return 0
			}
			return 9
		case AccountTypeOAuth:
			if strings.TrimSpace(a.GetCredential("project_id")) == "" {
				return 1
			}
			if strings.TrimSpace(a.GetCredential("oauth_type")) == "ai_studio" {
				return 2
			}
			// Code Assist OAuth tokens often lack AI Studio scopes for models listing.
			return 3
		case AccountTypeServiceAccount:
			// Vertex service accounts use aiplatform.googleapis.com, not the AI Studio
			// endpoint (generativelanguage.googleapis.com), so they cannot serve these requests.
			return 999
		default:
			return 10
		}
	}

	var selected *Account
	for i := range accounts {
		acc := &accounts[i]
		if selected == nil {
			selected = acc
			continue
		}

		r1, r2 := rank(acc), rank(selected)
		if r1 < r2 {
			selected = acc
			continue
		}
		if r1 > r2 {
			continue
		}

		if accPriority, selectedPriority := acc.PriorityIn(priorityGroupID), selected.PriorityIn(priorityGroupID); accPriority < selectedPriority {
			selected = acc
		} else if accPriority == selectedPriority {
			switch {
			case acc.LastUsedAt == nil && selected.LastUsedAt != nil:
				selected = acc
			case acc.LastUsedAt != nil && selected.LastUsedAt == nil:
				// keep selected
			case acc.LastUsedAt == nil && selected.LastUsedAt == nil:
				if acc.Type == AccountTypeOAuth && selected.Type != AccountTypeOAuth {
					selected = acc
				}
			default:
				if acc.LastUsedAt.Before(*selected.LastUsedAt) {
					selected = acc
				}
			}
		}
	}

	if selected == nil {
		return nil, errors.New("no available Gemini accounts")
	}
	return s.hydrateSelectedAccount(ctx, selected)
}

func (s *GeminiMessagesCompatService) Forward(ctx context.Context, c *gin.Context, account *Account, body []byte) (result *ForwardResult, retErr error) {
	// This account attempt's dispatch state (observation only).
	ctx = withOpaqueAttempt(ctx, account)
	defer func() { retErr = annotateUpstreamFailoverError(retErr, account) }()
	var opaqueStream opaqueStreamFacts
	defer func() { finishOpaqueAttemptDispatch(ctx, c, result, retErr, opaqueStream) }()
	shadow := resilience.OpaqueClassifierTurnFrom(ctx)
	beginUpstreamResponseModelObservation(c)
	beginGeminiImageOutputObservation(c)
	startTime := time.Now()

	var req struct {
		Model  string `json:"model"`
		Stream bool   `json:"stream"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		return nil, fmt.Errorf("parse request: %w", err)
	}
	if strings.TrimSpace(req.Model) == "" {
		return nil, fmt.Errorf("missing model")
	}

	var lastSentGeminiBody []byte
	requestedEffort := gjson.GetBytes(body, "output_config.effort").String()
	defer func() {
		if result != nil && account.Type == AccountTypeAPIKey {
			result.ReasoningEffort = extractGeminiReasoningEffortFromBody(lastSentGeminiBody)
			if requestedEffort != "" {
				result.RequestedReasoningEffort = &requestedEffort
			}
		}
	}()

	originalModel := req.Model
	ctx = withGeminiRetryObservation(ctx)
	streamErrorsBefore := len(GetOpsStreamErrors(c))
	finishRecovery, recoveryErr := s.beginGeminiRecovery(ctx, account, originalModel, true)
	if recoveryErr != nil {
		return nil, recoveryErr
	}
	defer func() {
		finishRecovery(retErr == nil && result != nil && len(GetOpsStreamErrors(c)) == streamErrorsBefore)
	}()
	mappedModel := req.Model
	if account.Type == AccountTypeAPIKey || account.Type == AccountTypeServiceAccount {
		mappedModel = account.GetMappedModel(req.Model)
	}

	body = s.restoreToolSignatures(ctx, c, account, mappedModel, body)
	policy := geminiBridgePolicyFrom(ctx)
	var bridgeChanges geminiBridgeChanges
	var changes *geminiBridgeChanges
	if opaquestate.FromContext(ctx) != nil {
		changes = &bridgeChanges
	}
	convertRequest := func(body []byte, policy geminiBridgePolicy) ([]byte, error) {
		return policy.convert(body, geminiContentOptions{}, changes)
	}
	if account.Type == AccountTypeAPIKey {
		opts := geminiCompatConversionOptions(ctx)
		convertRequest = func(body []byte, policy geminiBridgePolicy) ([]byte, error) {
			return buildGeminiAPIKeyCompatRequestWithPolicy(body, mappedModel, opts, policy, changes)
		}
	}
	geminiReq, err := convertRequest(body, policy)
	if err != nil {
		var conversion *apicompat.UnsupportedConversionError
		if errors.As(err, &conversion) {
			return nil, err
		}
		return nil, s.writeClaudeError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
	}
	geminiReq = policy.finishCalls(geminiReq, account, mappedModel, changes)
	originalClaudeBody := body

	proxyURL := ""
	if account.ProxyID != nil && account.Proxy != nil {
		proxyURL = account.Proxy.URL()
	}

	var requestIDHeader string
	var buildReq func(ctx context.Context) (*http.Request, string, error)
	useUpstreamStream := req.Stream
	if account.Type == AccountTypeOAuth && !req.Stream && strings.TrimSpace(account.GetCredential("project_id")) != "" {
		// Code Assist's non-streaming generateContent may return no content; use streaming upstream and aggregate.
		useUpstreamStream = true
	}

	switch account.Type {
	case AccountTypeAPIKey:
		buildReq = func(ctx context.Context) (*http.Request, string, error) {
			apiKey := account.GetCredential("api_key")
			if strings.TrimSpace(apiKey) == "" {
				return nil, "", errors.New("gemini api_key not configured")
			}

			baseURL := account.GetGeminiBaseURL(geminicli.AIStudioBaseURL)
			normalizedBaseURL, err := s.validateUpstreamBaseURL(baseURL)
			if err != nil {
				return nil, "", err
			}

			action := "generateContent"
			if req.Stream {
				action = "streamGenerateContent"
			}
			fullURL, err := buildGeminiAIStudioModelActionURL(normalizedBaseURL, mappedModel, action, req.Stream)
			if err != nil {
				return nil, "", err
			}

			restGeminiReq := normalizeGeminiRequestForAIStudio(geminiReq)
			upstreamReq, err := newGroupPromptUpstreamRequest(ctx, http.MethodPost, fullURL, restGeminiReq, GroupPromptGemini)
			if err != nil {
				return nil, "", err
			}
			upstreamReq.Header.Set("Content-Type", "application/json")
			lastSentGeminiBody = restGeminiReq
			upstreamReq.Header.Set("x-goog-api-key", apiKey)
			return upstreamReq, "x-request-id", nil
		}
		requestIDHeader = "x-request-id"

	case AccountTypeOAuth:
		buildReq = func(ctx context.Context) (*http.Request, string, error) {
			if s.tokenProvider == nil {
				return nil, "", errors.New("gemini token provider not configured")
			}
			accessToken, err := s.tokenProvider.GetAccessToken(ctx, account)
			if err != nil {
				return nil, "", err
			}

			projectID := strings.TrimSpace(account.GetCredential("project_id"))

			action := "generateContent"
			if useUpstreamStream {
				action = "streamGenerateContent"
			}

			// Two modes for OAuth:
			// 1. With project_id -> Code Assist API (wrapped request)
			// 2. Without project_id -> AI Studio API (direct OAuth, like API key but with Bearer token)
			if projectID != "" {
				// Mode 1: Code Assist API
				baseURL, err := s.validateUpstreamBaseURL(geminicli.GeminiCliBaseURL)
				if err != nil {
					return nil, "", err
				}
				fullURL := fmt.Sprintf("%s/v1internal:%s", strings.TrimRight(baseURL, "/"), action)
				if useUpstreamStream {
					fullURL += "?alt=sse"
				}

				wrapped := map[string]any{
					"model":   mappedModel,
					"project": projectID,
				}
				wrapped["request"] = json.RawMessage(geminiReq)
				wrappedBytes, err := json.Marshal(wrapped)
				if err != nil {
					return nil, "", fmt.Errorf("failed to wrap gemini request: %w", err)
				}

				upstreamReq, err := newGroupPromptEnvelopeRequest(ctx, http.MethodPost, fullURL, wrappedBytes)
				if err != nil {
					return nil, "", err
				}
				upstreamReq.Header.Set("Content-Type", "application/json")
				upstreamReq.Header.Set("Authorization", "Bearer "+accessToken)
				upstreamReq.Header.Set("User-Agent", geminicli.GeminiCLIUserAgent)
				return upstreamReq, "x-request-id", nil
			} else {
				// Mode 2: AI Studio API with OAuth (like API key mode, but using Bearer token)
				baseURL := account.GetGeminiBaseURL(geminicli.AIStudioBaseURL)
				normalizedBaseURL, err := s.validateUpstreamBaseURL(baseURL)
				if err != nil {
					return nil, "", err
				}

				fullURL, err := buildGeminiAIStudioModelActionURL(normalizedBaseURL, mappedModel, action, useUpstreamStream)
				if err != nil {
					return nil, "", err
				}

				restGeminiReq := normalizeGeminiRequestForAIStudio(geminiReq)
				upstreamReq, err := newGroupPromptUpstreamRequest(ctx, http.MethodPost, fullURL, restGeminiReq, GroupPromptGemini)
				if err != nil {
					return nil, "", err
				}
				upstreamReq.Header.Set("Content-Type", "application/json")
				upstreamReq.Header.Set("Authorization", "Bearer "+accessToken)
				return upstreamReq, "x-request-id", nil
			}
		}
		requestIDHeader = "x-request-id"

	case AccountTypeServiceAccount:
		buildReq = func(ctx context.Context) (*http.Request, string, error) {
			if s.tokenProvider == nil {
				return nil, "", errors.New("gemini token provider not configured")
			}
			accessToken, err := s.tokenProvider.GetAccessToken(ctx, account)
			if err != nil {
				return nil, "", err
			}

			action := "generateContent"
			if req.Stream {
				action = "streamGenerateContent"
			}
			fullURL, err := buildVertexGeminiURL(account.VertexProjectID(), account.VertexLocation(mappedModel), mappedModel, action, req.Stream)
			if err != nil {
				return nil, "", err
			}

			restGeminiReq := normalizeGeminiRequestForAIStudio(geminiReq)
			upstreamReq, err := newGroupPromptUpstreamRequest(ctx, http.MethodPost, fullURL, restGeminiReq, GroupPromptGemini)
			if err != nil {
				return nil, "", err
			}
			upstreamReq.Header.Set("Content-Type", "application/json")
			upstreamReq.Header.Set("Authorization", "Bearer "+accessToken)
			return upstreamReq, "x-request-id", nil
		}
		requestIDHeader = "x-request-id"

	default:
		return nil, fmt.Errorf("unsupported account type: %s", account.Type)
	}

	attemptGuard := newGeminiAttempt(ctx, account, mappedModel, "generateContent", geminiReq, req.Stream, geminiMessagesOutputProtocol(c), startTime)
	attemptGuard.keepalive = StartGeminiUniqueCandidateKeepalive(c, account, req.Stream, attemptGuard.unique, attemptGuard.protocol)
	defer func() {
		retErr = attemptGuard.finish(c, s.rateLimitService, account, retErr, result)
		attemptGuard.close()
	}()

	var resp *http.Response
	var observedError bool
	signatureRetryStage := 0
	inPlaceRetries := 0
	for attempt := 1; attempt <= geminiMaxRetries; attempt++ {
		if shadow != nil {
			observedError = false
		}
		recordGeminiBridgeChanges(ctx, bridgeChanges)
		upstreamReq, idHeader, err := buildReq(attemptGuard.ctx)
		if err != nil {
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return nil, err
			}
			// Local build error: don't retry.
			if strings.Contains(err.Error(), "missing project_id") {
				return nil, s.writeClaudeError(c, http.StatusBadRequest, "invalid_request_error", err.Error())
			}
			return nil, s.writeClaudeError(c, http.StatusBadGateway, "upstream_error", err.Error())
		}
		requestIDHeader = idHeader

		attemptGuard.headerWait()
		attemptStart := time.Now()
		resilience.StateFrom(ctx).SetAttemptProfile(resilience.AttemptProfile{
			AccountID: account.ID, Model: originalModel, AttemptStart: attemptStart, Stream: req.Stream, BodyBytes: len(geminiReq),
		})
		attemptGuard.observeDispatch(attemptStart)
		recordGeminiDispatch(c, account, upstreamReq)
		resp, err = s.httpUpstream.Do(upstreamReq, proxyURL, account.ID, account.Concurrency)
		if err != nil {
			return nil, s.handleUpstreamTransportError(ctx, c, account, err)
		}

		// Special-case: signature/thought_signature validation errors are not transient, but may be fixed by
		// downgrading Claude thinking/tool history to plain text (conservative two-stage retry).
		attemptGuard.wrap(resp)

		if resp.StatusCode == http.StatusBadRequest && signatureRetryStage < 2 {
			respBody := s.readUpstreamErrorBody(resp)
			_ = resp.Body.Close()

			signatureRelated := isGeminiSignatureRelatedError(respBody)
			if shadow != nil {
				observeOpaqueHTTPRejection(shadow, account, opaquestate.DispatchRootRequest, resp, upstreamReq, respBody, geminiMessagesOutputProtocol(c), geminiSignatureLegacyVersion, signatureRelated)
				observedError = true
			}
			if signatureRelated {
				upstreamReqID := resp.Header.Get(requestIDHeader)
				if upstreamReqID == "" {
					upstreamReqID = resp.Header.Get("x-goog-request-id")
				}
				upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(respBody))
				upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
				upstreamDetail := ""
				if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
					upstreamDetail = string(respBody)
				}
				appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
					ProxyID:            opsUpstreamProxyID(account),
					ProxyName:          opsUpstreamProxyName(account),
					Platform:           account.Platform,
					AccountID:          account.ID,
					AccountName:        account.Name,
					UpstreamStatusCode: resp.StatusCode,
					UpstreamRequestID:  upstreamReqID,
					Kind:               "signature_error",
					Message:            upstreamMsg,
					ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
					Detail:             upstreamDetail,
				})

				// The second legacy stage turns tool results into text. Keep the
				// structured receipt when this history contains attachments.
				if signatureRetryStage > 0 && geminiHasToolResponseParts(geminiReq) {
					resp.Body = io.NopCloser(bytes.NewReader(respBody))
					break
				}

				var strippedClaudeBody []byte
				stageName := ""
				// 路径说明：本处上游是 Gemini，但被剥离的 body 是 Anthropic 格式。传 originalModel
				// （客户端原 Anthropic model）而非 mappedModel（上游 Gemini model），让剥离逻辑按
				// 客户端请求的 Anthropic 子协议族判定（详见 ResolveThinkingProtocol 文档）。
				switch signatureRetryStage {
				case 0:
					// Stage 1: disable thinking + thinking->text
					strippedClaudeBody = FilterThinkingBlocksForRetry(originalClaudeBody, originalModel)
					stageName = "thinking-only"
					signatureRetryStage = 1
				default:
					// Stage 2: additionally downgrade tool_use/tool_result blocks to text
					strippedClaudeBody = FilterSignatureSensitiveBlocksForRetry(originalClaudeBody, originalModel)
					stageName = "thinking+tools"
					signatureRetryStage = 2
				}
				previousChanges := bridgeChanges
				bridgeChanges = geminiBridgeChanges{}
				// Use the original conversion and first-call rules for recovery.
				retryGeminiReq, txErr := convertRequest(strippedClaudeBody, geminiBridgePolicy{})
				if txErr == nil {
					logger.LegacyPrintf("service.gemini_messages_compat", "Gemini account %d: detected signature-related 400, retrying with downgraded Claude blocks (%s)", account.ID, stageName)
					geminiReq = retryGeminiReq
					// Consume one retry budget attempt and continue with the updated request payload.
					if !sleepGeminiBackoffCtx(attemptGuard.ctx, 1) {
						return nil, context.Cause(attemptGuard.ctx)
					}
					continue
				}
				bridgeChanges = previousChanges
			}

			// Restore body for downstream error handling.
			resp = &http.Response{
				StatusCode: http.StatusBadRequest,
				Header:     resp.Header.Clone(),
				Body:       io.NopCloser(bytes.NewReader(respBody)),
			}
			break
		}

		// 错误策略优先：匹配则跳过重试直接处理。
		if matched, rebuilt := s.checkErrorPolicyInLoop(ctx, account, resp, mappedModel); matched {
			resp = rebuilt
			break
		} else {
			resp = rebuilt
		}

		if resp.StatusCode >= 400 && s.shouldRetryGeminiUpstreamError(account, resp.StatusCode) {
			respBody := s.readUpstreamErrorBody(resp)
			if shadow != nil && !observedError {
				observeOpaqueHTTPRejection(shadow, account, opaquestate.DispatchRootRequest, resp, upstreamReq, respBody, geminiMessagesOutputProtocol(c), geminiSignatureLegacyVersion, false)
				observedError = true
			}
			_ = resp.Body.Close()
			// Don't treat insufficient-scope as transient.
			if resp.StatusCode == 403 && isGeminiInsufficientScope(resp.Header, respBody) {
				resp = &http.Response{
					StatusCode: resp.StatusCode,
					Header:     resp.Header.Clone(),
					Body:       io.NopCloser(bytes.NewReader(respBody)),
				}
				break
			}
			if geminiRetryFits(attemptGuard.ctx, account, resp.Header, respBody) && attempt < geminiMaxRetries && !resilienceGeminiSkipInPlaceRetry(ctx, account, resp.StatusCode, resp.Header, respBody) && geminiInPlaceRetryAllowed(attemptGuard.ctx, &inPlaceRetries) {
				upstreamReqID := resp.Header.Get(requestIDHeader)
				if upstreamReqID == "" {
					upstreamReqID = resp.Header.Get("x-goog-request-id")
				}
				upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(respBody))
				upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
				upstreamDetail := ""
				if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
					upstreamDetail = string(respBody)
				}
				appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
					ProxyID:            opsUpstreamProxyID(account),
					ProxyName:          opsUpstreamProxyName(account),
					Platform:           account.Platform,
					AccountID:          account.ID,
					AccountName:        account.Name,
					UpstreamStatusCode: resp.StatusCode,
					UpstreamRequestID:  upstreamReqID,
					Kind:               "retry",
					Message:            upstreamMsg,
					ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
					Detail:             upstreamDetail,
				})

				logger.LegacyPrintf("service.gemini_messages_compat", "Gemini account %d: upstream status %d, retry %d/%d", account.ID, resp.StatusCode, attempt, geminiMaxRetries)
				if !sleepGeminiRetryCtx(attemptGuard.ctx, account, attempt) {
					return nil, context.Cause(attemptGuard.ctx)
				}
				continue
			}
			// Final attempt: surface the upstream error body (mapped below) instead of a generic retry error.
			resp = &http.Response{
				StatusCode: resp.StatusCode,
				Header:     resp.Header.Clone(),
				Body:       io.NopCloser(bytes.NewReader(respBody)),
			}
			break
		}

		break
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode >= 400 {
		respBody := s.readUpstreamErrorBody(resp)
		if shadow != nil && !observedError {
			observeOpaqueHTTPRejection(shadow, account, opaquestate.DispatchRootRequest, resp, nil, respBody, geminiMessagesOutputProtocol(c), geminiSignatureLegacyVersion, false)
		}
		recordGeminiMissingSignature(ctx, policy.provenance, opaquestate.ActionGeminiMissingSignatureBridge, resp.StatusCode, respBody)
		// 统一错误策略：自定义错误码 + 临时不可调度
		if s.rateLimitService != nil {
			policy := s.rateLimitService.CheckErrorPolicy(ctx, account, resp.StatusCode, respBody, mappedModel)
			switch policy {
			case ErrorPolicySkipped:
				upstreamReqID := resp.Header.Get(requestIDHeader)
				if upstreamReqID == "" {
					upstreamReqID = resp.Header.Get("x-goog-request-id")
				}
				if failoverErr := s.skippedErrorPolicyFailoverError(c, account, resp.StatusCode, resp.Header, respBody, upstreamReqID); failoverErr != nil {
					return nil, failoverErr
				}
				if account.IsCustomErrorCodesEnabled() {
					return nil, s.writeGeminiCustomCodeSkippedError(c, account, resp.StatusCode, upstreamReqID, respBody, func() {
						_ = s.writeClaudeError(c, http.StatusInternalServerError, "api_error", geminiCustomCodeSkippedClientMessage)
					})
				}
				// 池模式：客户端写出与 ErrorPolicyNone 相同（按上游真实状态码映射），仅跳过账号状态标记。
				return nil, s.writeGeminiMappedError(c, account, resp.StatusCode, upstreamReqID, respBody)
			case ErrorPolicyMatched, ErrorPolicyTempUnscheduled:
				if policy == ErrorPolicyMatched {
					s.handleGeminiUpstreamError(ctx, account, resp.StatusCode, resp.Header, respBody, originalModel)
				}
				upstreamReqID := resp.Header.Get(requestIDHeader)
				if upstreamReqID == "" {
					upstreamReqID = resp.Header.Get("x-goog-request-id")
				}
				upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(respBody))
				upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
				upstreamDetail := ""
				if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
					upstreamDetail = string(respBody)
				}
				appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
					ProxyID:            opsUpstreamProxyID(account),
					ProxyName:          opsUpstreamProxyName(account),
					Platform:           account.Platform,
					AccountID:          account.ID,
					AccountName:        account.Name,
					UpstreamStatusCode: resp.StatusCode,
					UpstreamRequestID:  upstreamReqID,
					Kind:               "failover",
					Message:            upstreamMsg,
					ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
					Detail:             upstreamDetail,
				})
				return nil, &UpstreamFailoverError{StatusCode: resp.StatusCode, ResponseBody: respBody, ResponseHeaders: resp.Header.Clone()}
			}
		}

		// ErrorPolicyNone → 原有逻辑
		s.handleGeminiUpstreamError(ctx, account, resp.StatusCode, resp.Header, respBody, originalModel)
		// 精确匹配服务端配置类 400 错误，触发 failover + 临时封禁
		if resp.StatusCode == http.StatusBadRequest {
			msg400 := strings.ToLower(strings.TrimSpace(extractUpstreamErrorMessage(respBody)))
			if isGoogleProjectConfigError(msg400) {
				upstreamReqID := resp.Header.Get(requestIDHeader)
				if upstreamReqID == "" {
					upstreamReqID = resp.Header.Get("x-goog-request-id")
				}
				upstreamMsg := sanitizeUpstreamErrorMessage(strings.TrimSpace(extractUpstreamErrorMessage(respBody)))
				upstreamDetail := ""
				if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
					upstreamDetail = string(respBody)
				}
				log.Printf("[Gemini] status=400 google_config_error failover=true upstream_message=%q account=%d", logredact.OpaqueText(upstreamMsg, opaquestate.DigesterFromContext(ctx)), account.ID)
				appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
					ProxyID:            opsUpstreamProxyID(account),
					ProxyName:          opsUpstreamProxyName(account),
					Platform:           account.Platform,
					AccountID:          account.ID,
					AccountName:        account.Name,
					UpstreamStatusCode: resp.StatusCode,
					UpstreamRequestID:  upstreamReqID,
					Kind:               "failover",
					Message:            upstreamMsg,
					ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
					Detail:             upstreamDetail,
				})
				return nil, &UpstreamFailoverError{StatusCode: resp.StatusCode, ResponseBody: respBody, ResponseHeaders: resp.Header.Clone(), RetryableOnSameAccount: true}
			}
		}
		if s.shouldFailoverGeminiUpstreamError(resp.StatusCode, respBody) {
			upstreamReqID := resp.Header.Get(requestIDHeader)
			if upstreamReqID == "" {
				upstreamReqID = resp.Header.Get("x-goog-request-id")
			}
			upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(respBody))
			upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
			upstreamDetail := ""
			if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
				upstreamDetail = string(respBody)
			}
			appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
				ProxyID:            opsUpstreamProxyID(account),
				ProxyName:          opsUpstreamProxyName(account),
				Platform:           account.Platform,
				AccountID:          account.ID,
				AccountName:        account.Name,
				UpstreamStatusCode: resp.StatusCode,
				UpstreamRequestID:  upstreamReqID,
				Kind:               "failover",
				Message:            upstreamMsg,
				ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
				Detail:             upstreamDetail,
			})
			return nil, &UpstreamFailoverError{StatusCode: resp.StatusCode, ResponseBody: respBody, ResponseHeaders: resp.Header.Clone()}
		}
		upstreamReqID := resp.Header.Get(requestIDHeader)
		if upstreamReqID == "" {
			upstreamReqID = resp.Header.Get("x-goog-request-id")
		}
		return nil, s.writeGeminiMappedError(c, account, resp.StatusCode, upstreamReqID, respBody)
	}

	requestID := geminiUpstreamRequestID(resp)
	if requestID != "" {
		c.Header("x-request-id", requestID)
	}

	var usage *ClaudeUsage
	var firstTokenMs *int
	var responseErr error
	if req.Stream {
		streamRes, err := s.handleStreamingResponse(c, resp, startTime, originalModel, account)
		if err != nil && streamRes == nil {
			return nil, err
		}
		opaqueStream = opaqueStreamFacts{stream: true, terminal: geminiCompatStreamTerminal(resp, streamRes.terminal)}
		responseErr = err
		usage = streamRes.usage
		firstTokenMs = streamRes.firstTokenMs
	} else {
		if useUpstreamStream {
			var best geminiResponseSignal
			collected, usageObj, _, err := collectGeminiSSEObserved(resp.Body, true, func(payload []byte) {
				attemptGuard.observeFacts(payload, "sse")
				if signal, ok := detectGeminiResponseSignal(payload); ok && signal.Kind > best.Kind {
					best = signal
				}
			})
			err = completeGeminiResponse(resp, err)
			if err != nil {
				classified := nonstreamReadError(ctx, resp, err)
				var failover *UpstreamFailoverError
				if errors.As(classified, &failover) || ctx.Err() != nil {
					return nil, classified
				}
				return nil, s.writeClaudeError(c, http.StatusBadGateway, "upstream_error", "Failed to read upstream stream")
			}
			collectedBytes, _ := json.Marshal(collected)
			if best.Kind == geminiSignalError {
				if failover := s.geminiResponseSignalFailoverError(c, resp, account, best, false, requestID); failover != nil {
					return nil, failover
				}
				return nil, s.writeGeminiResponseSignalError(c, account, best, false, requestID, geminiMessagesOutputProtocol(c))
			}
			if best.Kind == geminiSignalNone && isGeminiEmptyResponseBody(collectedBytes) {
				return nil, s.geminiEmptyResponseFailoverError(c, resp, account, false, requestID)
			}
			upstreamResponseModelObserverFromContext(c).ObserveGemini(collectedBytes)
			observeGeminiImageOutputs(c, collectedBytes)
			claudeResp, usageObj2, conversionErr := convertGeminiToClaudeMessage(collected, originalModel, collectedBytes, false, geminiCompatConversionOptions(ctx))
			if conversionErr != nil {
				// Same as the direct JSON reader: write the specific error and keep the usage read.
				responseErr = writeGeminiCompatConversionError(c, resp, geminiMessagesOutputProtocol(c), conversionErr)
			} else {
				responseErr = writeGeminiMessageJSON(c, claudeResp)
				if responseErr != nil {
					responseErr = writeGeminiCompatConversionError(c, resp, geminiMessagesOutputProtocol(c), responseErr)
				}
			}
			usage = usageObj2
			if usageObj != nil && (usageObj.InputTokensPresent || usageObj.OutputTokensPresent || usageObj.CacheReadInputTokensPresent) {
				usage = usageObj
			}
		} else {
			usage, err = s.handleNonStreamingResponse(c, resp, originalModel, account)
			if err != nil && usage == nil {
				return nil, err
			}
			responseErr = err
		}
		opaqueStream.terminal, _ = geminiAttemptOf(resp).opaqueDelivery()
	}

	// 图片生成计费
	imageInputSize := s.extractImageInputSize(body)
	imageSize := normalizeOpenAIImageSizeTier(imageInputSize)
	imageCount := resolveGeminiImageCount(c, originalModel, mappedModel)

	return &ForwardResult{
		RequestID:                     requestID,
		UpstreamHeaders:               resp.Header,
		Usage:                         *usage,
		Model:                         originalModel,
		UpstreamModel:                 mappedModel,
		UpstreamResponseModel:         observedUpstreamResponseModel(c),
		UpstreamResponseModelConflict: observedUpstreamResponseModelConflict(c),
		Stream:                        req.Stream,
		Duration:                      time.Since(startTime),
		FirstTokenMs:                  firstTokenMs,
		ImageCount:                    imageCount,
		ImageSize:                     imageSize,
		ImageInputSize:                imageInputSize,
	}, responseErr
}

func isGeminiSignatureRelatedError(respBody []byte) bool {
	msg := strings.ToLower(strings.TrimSpace(extractAntigravityErrorMessage(respBody)))
	if msg == "" {
		msg = strings.ToLower(string(respBody))
	}
	return strings.Contains(msg, "thought_signature") || strings.Contains(msg, "signature")
}

func (s *GeminiMessagesCompatService) ForwardNative(ctx context.Context, c *gin.Context, account *Account, originalModel string, action string, stream bool, body []byte) (result *ForwardResult, retErr error) {
	// This account attempt's dispatch state (observation only).
	ctx = withOpaqueAttempt(ctx, account)
	defer func() { retErr = annotateUpstreamFailoverError(retErr, account) }()
	var opaqueStream opaqueStreamFacts
	defer func() { finishOpaqueAttemptDispatch(ctx, c, result, retErr, opaqueStream) }()
	shadow := resilience.OpaqueClassifierTurnFrom(ctx)
	ResumeCommittedPreOutputKeepalive(c, time.Duration(resilience.Current().Keepalive.IntervalSeconds)*time.Second)
	beginUpstreamResponseModelObservation(c)
	beginGeminiImageOutputObservation(c)
	startTime := time.Now()

	if strings.TrimSpace(originalModel) == "" {
		return nil, s.writeGoogleError(c, http.StatusBadRequest, "Missing model in URL")
	}
	if strings.TrimSpace(action) == "" {
		return nil, s.writeGoogleError(c, http.StatusBadRequest, "Missing action in URL")
	}
	if len(body) == 0 {
		return nil, s.writeGoogleError(c, http.StatusBadRequest, "Request body is empty")
	}

	body = filterGeminiNativeEmptyParts(body)

	switch action {
	case "generateContent", "streamGenerateContent", "countTokens":
		// ok
	default:
		return nil, s.writeGoogleError(c, http.StatusNotFound, "Unsupported action: "+action)
	}

	// Retry eligibility still uses the legacy first-call body in preserve mode.
	preserve := resilience.GeminiSignatureViewFrom(ctx).GeminiNativePreserveForGroup
	baselineBody, _, filled := rewriteGeminiPartSignatures(body, fillGeminiFirstCallSignature)
	if !preserve {
		body = baselineBody
	} else if filled > 0 {
		body, _, filled = rewriteGeminiPartSignatures(body, fillGeminiMalformedFirstCallSignature)
	}
	if switched := geminiSignatureSwitchBaseline(ctx); switched != nil {
		baselineBody = ensureGeminiFunctionCallThoughtSignatures(filterGeminiNativeEmptyParts(switched))
	}
	countBody := body
	if action == "countTokens" {
		var err error
		countBody, err = ApplyGroupSystemPrompt(ctx, body, GroupPromptGemini)
		if err != nil {
			return nil, s.writeGoogleError(c, http.StatusBadRequest, err.Error())
		}
	}

	ctx = withGeminiRetryObservation(ctx)
	streamErrorsBefore := len(GetOpsStreamErrors(c))
	finishRecovery, recoveryErr := s.beginGeminiRecovery(ctx, account, originalModel, action != "countTokens")
	if recoveryErr != nil {
		return nil, recoveryErr
	}
	defer func() {
		finishRecovery(retErr == nil && result != nil && len(GetOpsStreamErrors(c)) == streamErrorsBefore)
	}()
	mappedModel := originalModel
	if account.Type == AccountTypeAPIKey || account.Type == AccountTypeServiceAccount {
		mappedModel = account.GetMappedModel(originalModel)
	}

	proxyURL := ""
	if account.ProxyID != nil && account.Proxy != nil {
		proxyURL = account.Proxy.URL()
	}

	useUpstreamStream := stream
	upstreamAction := action
	if account.Type == AccountTypeOAuth && !stream && action == "generateContent" && strings.TrimSpace(account.GetCredential("project_id")) != "" {
		// Code Assist's non-streaming generateContent may return no content; use streaming upstream and aggregate.
		useUpstreamStream = true
		upstreamAction = "streamGenerateContent"
	}
	forceAIStudio := action == "countTokens"

	var requestIDHeader string
	var buildReq func(ctx context.Context) (*http.Request, string, error)

	switch account.Type {
	case AccountTypeAPIKey:
		buildReq = func(ctx context.Context) (*http.Request, string, error) {
			apiKey := account.GetCredential("api_key")
			if strings.TrimSpace(apiKey) == "" {
				return nil, "", errors.New("gemini api_key not configured")
			}

			baseURL := account.GetGeminiBaseURL(geminicli.AIStudioBaseURL)
			normalizedBaseURL, err := s.validateUpstreamBaseURL(baseURL)
			if err != nil {
				return nil, "", err
			}

			fullURL, err := buildGeminiAIStudioModelActionURL(normalizedBaseURL, mappedModel, upstreamAction, useUpstreamStream)
			if err != nil {
				return nil, "", err
			}

			upstreamReq, err := newGroupPromptUpstreamRequest(ctx, http.MethodPost, fullURL, body, GroupPromptGemini)
			if err != nil {
				return nil, "", err
			}
			upstreamReq.Header.Set("Content-Type", "application/json")
			upstreamReq.Header.Set("x-goog-api-key", apiKey)
			return upstreamReq, "x-request-id", nil
		}
		requestIDHeader = "x-request-id"

	case AccountTypeOAuth:
		buildReq = func(ctx context.Context) (*http.Request, string, error) {
			if s.tokenProvider == nil {
				return nil, "", errors.New("gemini token provider not configured")
			}
			accessToken, err := s.tokenProvider.GetAccessToken(ctx, account)
			if err != nil {
				return nil, "", err
			}

			projectID := strings.TrimSpace(account.GetCredential("project_id"))

			// Two modes for OAuth:
			// 1. With project_id -> Code Assist API (wrapped request)
			// 2. Without project_id -> AI Studio API (direct OAuth, like API key but with Bearer token)
			if projectID != "" && !forceAIStudio {
				// Mode 1: Code Assist API
				baseURL, err := s.validateUpstreamBaseURL(geminicli.GeminiCliBaseURL)
				if err != nil {
					return nil, "", err
				}
				fullURL := fmt.Sprintf("%s/v1internal:%s", strings.TrimRight(baseURL, "/"), upstreamAction)
				if useUpstreamStream {
					fullURL += "?alt=sse"
				}

				wrapped := map[string]any{
					"model":   mappedModel,
					"project": projectID,
				}
				wrapped["request"] = json.RawMessage(body)
				wrappedBytes, err := json.Marshal(wrapped)
				if err != nil {
					return nil, "", fmt.Errorf("failed to wrap gemini request: %w", err)
				}

				upstreamReq, err := newGroupPromptEnvelopeRequest(ctx, http.MethodPost, fullURL, wrappedBytes)
				if err != nil {
					return nil, "", err
				}
				upstreamReq.Header.Set("Content-Type", "application/json")
				upstreamReq.Header.Set("Authorization", "Bearer "+accessToken)
				upstreamReq.Header.Set("User-Agent", geminicli.GeminiCLIUserAgent)
				return upstreamReq, "x-request-id", nil
			} else {
				// Mode 2: AI Studio API with OAuth (like API key mode, but using Bearer token)
				baseURL := account.GetGeminiBaseURL(geminicli.AIStudioBaseURL)
				normalizedBaseURL, err := s.validateUpstreamBaseURL(baseURL)
				if err != nil {
					return nil, "", err
				}

				fullURL, err := buildGeminiAIStudioModelActionURL(normalizedBaseURL, mappedModel, upstreamAction, useUpstreamStream)
				if err != nil {
					return nil, "", err
				}

				upstreamReq, err := newGroupPromptUpstreamRequest(ctx, http.MethodPost, fullURL, body, GroupPromptGemini)
				if err != nil {
					return nil, "", err
				}
				upstreamReq.Header.Set("Content-Type", "application/json")
				upstreamReq.Header.Set("Authorization", "Bearer "+accessToken)
				return upstreamReq, "x-request-id", nil
			}
		}
		requestIDHeader = "x-request-id"

	case AccountTypeServiceAccount:
		buildReq = func(ctx context.Context) (*http.Request, string, error) {
			if s.tokenProvider == nil {
				return nil, "", errors.New("gemini token provider not configured")
			}
			accessToken, err := s.tokenProvider.GetAccessToken(ctx, account)
			if err != nil {
				return nil, "", err
			}

			fullURL, err := buildVertexGeminiURL(account.VertexProjectID(), account.VertexLocation(mappedModel), mappedModel, upstreamAction, useUpstreamStream)
			if err != nil {
				return nil, "", err
			}

			upstreamReq, err := newGroupPromptUpstreamRequest(ctx, http.MethodPost, fullURL, body, GroupPromptGemini)
			if err != nil {
				return nil, "", err
			}
			upstreamReq.Header.Set("Content-Type", "application/json")
			upstreamReq.Header.Set("Authorization", "Bearer "+accessToken)
			return upstreamReq, "x-request-id", nil
		}
		requestIDHeader = "x-request-id"

	default:
		return nil, s.writeGoogleError(c, http.StatusBadGateway, "Unsupported account type: "+account.Type)
	}

	attemptGuard := newGeminiAttempt(ctx, account, mappedModel, action, baselineBody, stream, "gemini", startTime)
	attemptGuard.keepalive = StartGeminiUniqueCandidateKeepalive(c, account, stream, attemptGuard.unique, attemptGuard.protocol)
	defer func() {
		retErr = attemptGuard.finish(c, s.rateLimitService, account, retErr, result)
		attemptGuard.close()
	}()

	var resp *http.Response
	var observedError bool
	inPlaceRetries := 0
	signatureRepaired := false
	for attempt := 1; attempt <= geminiMaxRetries; attempt++ {
		if shadow != nil {
			observedError = false
		}
		recordGeminiSentinels(ctx, opaquestate.ActionGeminiSentinelNativeUnknown, opaquestate.PreGeminiSentinelNativeUnknown, filled)
		upstreamReq, idHeader, err := buildReq(attemptGuard.ctx)
		if err != nil {
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return nil, err
			}
			// Local build error: don't retry.
			if strings.Contains(err.Error(), "missing project_id") {
				return nil, s.writeGoogleError(c, http.StatusBadRequest, err.Error())
			}
			return nil, s.writeGoogleError(c, http.StatusBadGateway, err.Error())
		}
		requestIDHeader = idHeader

		attemptGuard.headerWait()
		attemptStart := time.Now()
		resilience.StateFrom(ctx).SetAttemptProfile(resilience.AttemptProfile{
			AccountID: account.ID, Model: originalModel, AttemptStart: attemptStart, Stream: stream, BodyBytes: len(baselineBody),
		})
		attemptGuard.observeDispatch(attemptStart)
		recordGeminiDispatch(c, account, upstreamReq)
		resp, err = s.httpUpstream.Do(upstreamReq, proxyURL, account.ID, account.Concurrency)
		if err != nil {
			transportErr := s.handleUpstreamTransportError(ctx, c, account, err)
			// countTokens 不因上游链路故障而失败：本地估算兜底，不换号。
			var failoverErr *UpstreamFailoverError
			if action == "countTokens" && errors.As(transportErr, &failoverErr) {
				estimated := estimateGeminiCountTokens(countBody)
				c.JSON(http.StatusOK, map[string]any{"totalTokens": estimated})
				return &ForwardResult{
					RequestID:     "",
					Usage:         ClaudeUsage{},
					Model:         originalModel,
					UpstreamModel: mappedModel,
					Stream:        false,
					Duration:      time.Since(startTime),
					FirstTokenMs:  nil,
				}, nil
			}
			return nil, transportErr
		}

		attemptGuard.wrap(resp)

		// 错误策略优先：匹配则跳过重试直接处理。
		if matched, rebuilt := s.checkErrorPolicyInLoop(ctx, account, resp, mappedModel); matched {
			resp = rebuilt
			break
		} else {
			resp = rebuilt
		}

		// Preserve same-source signatures on the first send. An explicit
		// provider rejection permits at most one Part-only repair before output.
		if action != "countTokens" && resp.StatusCode == http.StatusBadRequest && !signatureRepaired {
			respBody := s.readUpstreamErrorBody(resp)
			_ = resp.Body.Close()
			next, baselineNext, needsRepair := rejectedGeminiNativeSignatureRepair(body, baselineBody, respBody)
			if shadow != nil {
				observeOpaqueHTTPRejection(shadow, account, opaquestate.DispatchRootRequest, resp, upstreamReq, respBody, PreOutputProtocolGemini, geminiSignatureLegacyVersion, needsRepair)
				observedError = true
			}
			if needsRepair && attempt < geminiMaxRetries && !openAIStreamClientOutputStarted(c, false) &&
				attemptGuard.ctx.Err() == nil && geminiInPlaceRetryAllowed(attemptGuard.ctx, &inPlaceRetries) {
				body = next
				baselineBody = baselineNext
				signatureRepaired = true
				resilience.RecordConversionNotices(ctx, apicompat.ConversionNotice{Field: "contents.parts.thoughtSignature", Action: "map"})
				continue
			}
			resp.Body = io.NopCloser(bytes.NewReader(respBody))
		}

		if resp.StatusCode >= 400 && s.shouldRetryGeminiUpstreamError(account, resp.StatusCode) {
			respBody := s.readUpstreamErrorBody(resp)
			if shadow != nil && !observedError {
				observeOpaqueHTTPRejection(shadow, account, opaquestate.DispatchRootRequest, resp, upstreamReq, respBody, PreOutputProtocolGemini, geminiSignatureLegacyVersion, false)
				observedError = true
			}
			_ = resp.Body.Close()
			// Don't treat insufficient-scope as transient.
			if resp.StatusCode == 403 && isGeminiInsufficientScope(resp.Header, respBody) {
				resp = &http.Response{
					StatusCode: resp.StatusCode,
					Header:     resp.Header.Clone(),
					Body:       io.NopCloser(bytes.NewReader(respBody)),
				}
				break
			}
			if geminiRetryFits(attemptGuard.ctx, account, resp.Header, respBody) && attempt < geminiMaxRetries && !resilienceGeminiSkipInPlaceRetry(ctx, account, resp.StatusCode, resp.Header, respBody) && geminiInPlaceRetryAllowed(attemptGuard.ctx, &inPlaceRetries) {
				upstreamReqID := resp.Header.Get(requestIDHeader)
				if upstreamReqID == "" {
					upstreamReqID = resp.Header.Get("x-goog-request-id")
				}
				upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(respBody))
				upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
				upstreamDetail := ""
				if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
					upstreamDetail = string(respBody)
				}
				appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
					ProxyID:            opsUpstreamProxyID(account),
					ProxyName:          opsUpstreamProxyName(account),
					Platform:           account.Platform,
					AccountID:          account.ID,
					AccountName:        account.Name,
					UpstreamStatusCode: resp.StatusCode,
					UpstreamRequestID:  upstreamReqID,
					Kind:               "retry",
					Message:            upstreamMsg,
					ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
					Detail:             upstreamDetail,
				})

				logger.LegacyPrintf("service.gemini_messages_compat", "Gemini account %d: upstream status %d, retry %d/%d", account.ID, resp.StatusCode, attempt, geminiMaxRetries)
				if !sleepGeminiRetryCtx(attemptGuard.ctx, account, attempt) {
					return nil, context.Cause(attemptGuard.ctx)
				}
				continue
			}
			if action == "countTokens" {
				estimated := estimateGeminiCountTokens(countBody)
				c.JSON(http.StatusOK, map[string]any{"totalTokens": estimated})
				return &ForwardResult{
					RequestID:     "",
					Usage:         ClaudeUsage{},
					Model:         originalModel,
					UpstreamModel: mappedModel,
					Stream:        false,
					Duration:      time.Since(startTime),
					FirstTokenMs:  nil,
				}, nil
			}
			// Final attempt: surface the upstream error body (passed through below) instead of a generic retry error.
			resp = &http.Response{
				StatusCode: resp.StatusCode,
				Header:     resp.Header.Clone(),
				Body:       io.NopCloser(bytes.NewReader(respBody)),
			}
			break
		}

		break
	}
	defer func() { _ = resp.Body.Close() }()

	requestID := resp.Header.Get(requestIDHeader)
	if requestID == "" {
		requestID = resp.Header.Get("x-goog-request-id")
	}
	if requestID != "" {
		c.Header("x-request-id", requestID)
	}
	ResumeCommittedPreOutputKeepalive(c, time.Duration(resilience.Current().Keepalive.IntervalSeconds)*time.Second)

	isOAuth := account.Type == AccountTypeOAuth

	if resp.StatusCode >= 400 {
		respBody := s.readUpstreamErrorBody(resp)
		if shadow != nil && !observedError {
			observeOpaqueHTTPRejection(shadow, account, opaquestate.DispatchRootRequest, resp, nil, respBody, PreOutputProtocolGemini, geminiSignatureLegacyVersion, false)
		}
		recordGeminiMissingSignature(ctx, preserve, opaquestate.ActionGeminiMissingSignatureNative, resp.StatusCode, respBody)
		category := ""
		if action == "countTokens" {
			category = opsHTTPResilienceCategory(resp.StatusCode, resp.Header, respBody, "", account)
		}
		// Best-effort fallback for OAuth tokens missing AI Studio scopes when calling countTokens.
		// This avoids Gemini SDKs failing hard during preflight token counting.
		// Checked before error policy so it always works regardless of custom error codes.
		if action == "countTokens" && isOAuth && isGeminiInsufficientScope(resp.Header, respBody) {
			estimated := estimateGeminiCountTokens(countBody)
			c.JSON(http.StatusOK, map[string]any{"totalTokens": estimated})
			return &ForwardResult{
				RequestID:       requestID,
				UpstreamHeaders: resp.Header,
				Usage:           ClaudeUsage{},
				Model:           originalModel,
				UpstreamModel:   mappedModel,
				Stream:          false,
				Duration:        time.Since(startTime),
				FirstTokenMs:    nil,
			}, nil
		}

		// 统一错误策略：自定义错误码 + 临时不可调度
		if s.rateLimitService != nil {
			policy := s.rateLimitService.CheckErrorPolicy(ctx, account, resp.StatusCode, respBody, mappedModel)
			switch policy {
			case ErrorPolicySkipped:
				if failoverErr := s.skippedErrorPolicyFailoverError(c, account, resp.StatusCode, resp.Header, respBody, requestID, action != "countTokens"); failoverErr != nil {
					return nil, failoverErr
				}
				if account.IsCustomErrorCodesEnabled() {
					return nil, s.writeGeminiCustomCodeSkippedError(c, account, resp.StatusCode, requestID, respBody, func() {
						_ = s.writeGoogleError(c, http.StatusInternalServerError, geminiCustomCodeSkippedClientMessage)
					})
				}
				// 池模式：客户端写出与 ErrorPolicyNone 相同（状态码/响应体保真），仅跳过账号状态标记。
				return nil, s.writeGeminiNativeUpstreamError(c, account, resp, respBody, requestID, isOAuth)
			case ErrorPolicyMatched, ErrorPolicyTempUnscheduled:
				if policy == ErrorPolicyMatched {
					s.handleGeminiUpstreamErrorForAction(ctx, account, resp.StatusCode, resp.Header, respBody, action != "countTokens", originalModel)
				}
				evBody := unwrapIfNeeded(isOAuth, respBody)
				upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(evBody))
				upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
				upstreamDetail := ""
				if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
					upstreamDetail = string(evBody)
				}
				appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
					ProxyID:            opsUpstreamProxyID(account),
					ProxyName:          opsUpstreamProxyName(account),
					Platform:           account.Platform,
					AccountID:          account.ID,
					AccountName:        account.Name,
					UpstreamStatusCode: resp.StatusCode,
					UpstreamRequestID:  requestID,
					Kind:               "failover",
					ResilienceCategory: category,
					Message:            upstreamMsg,
					ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
					Detail:             upstreamDetail,
				})
				return nil, &UpstreamFailoverError{StatusCode: resp.StatusCode, ResponseBody: respBody, ResponseHeaders: resp.Header.Clone(), NonInference: action == "countTokens"}
			}
		}

		// ErrorPolicyNone → 原有逻辑
		s.handleGeminiUpstreamErrorForAction(ctx, account, resp.StatusCode, resp.Header, respBody, action != "countTokens", originalModel)
		// 精确匹配服务端配置类 400 错误，触发 failover + 临时封禁
		if resp.StatusCode == http.StatusBadRequest {
			msg400 := strings.ToLower(strings.TrimSpace(extractUpstreamErrorMessage(respBody)))
			if isGoogleProjectConfigError(msg400) {
				evBody := unwrapIfNeeded(isOAuth, respBody)
				upstreamMsg := sanitizeUpstreamErrorMessage(strings.TrimSpace(extractUpstreamErrorMessage(evBody)))
				upstreamDetail := ""
				if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
					upstreamDetail = string(evBody)
				}
				log.Printf("[Gemini] status=400 google_config_error failover=true upstream_message=%q account=%d", logredact.OpaqueText(upstreamMsg, opaquestate.DigesterFromContext(ctx)), account.ID)
				appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
					ProxyID:            opsUpstreamProxyID(account),
					ProxyName:          opsUpstreamProxyName(account),
					Platform:           account.Platform,
					AccountID:          account.ID,
					AccountName:        account.Name,
					UpstreamStatusCode: resp.StatusCode,
					UpstreamRequestID:  requestID,
					Kind:               "failover",
					ResilienceCategory: category,
					Message:            upstreamMsg,
					ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
					Detail:             upstreamDetail,
				})
				return nil, &UpstreamFailoverError{StatusCode: resp.StatusCode, ResponseBody: evBody, ResponseHeaders: resp.Header.Clone(), RetryableOnSameAccount: true, NonInference: action == "countTokens"}
			}
		}
		if s.shouldFailoverGeminiUpstreamError(resp.StatusCode, respBody, action != "countTokens") {
			evBody := unwrapIfNeeded(isOAuth, respBody)
			upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(evBody))
			upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
			upstreamDetail := ""
			if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
				upstreamDetail = string(evBody)
			}
			appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
				ProxyID:            opsUpstreamProxyID(account),
				ProxyName:          opsUpstreamProxyName(account),
				Platform:           account.Platform,
				AccountID:          account.ID,
				AccountName:        account.Name,
				UpstreamStatusCode: resp.StatusCode,
				UpstreamRequestID:  requestID,
				Kind:               "failover",
				ResilienceCategory: category,
				Message:            upstreamMsg,
				ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
				Detail:             upstreamDetail,
			})
			return nil, &UpstreamFailoverError{StatusCode: resp.StatusCode, ResponseBody: evBody, ResponseHeaders: resp.Header.Clone(), NonInference: action == "countTokens"}
		}

		return nil, s.writeGeminiNativeUpstreamError(c, account, resp, respBody, requestID, isOAuth)
	}

	var usage *ClaudeUsage
	var firstTokenMs *int

	var responseErr error
	if stream {
		opaqueStream.stream = true
		streamRes, err := s.handleNativeStreamingResponse(c, resp, startTime, isOAuth, account, requestID)
		if err != nil && streamRes == nil {
			return nil, err
		}
		opaqueStream = opaqueStreamFacts{stream: true, terminal: streamRes.terminal, relayed: streamRes.relayed}
		if strings.HasPrefix(strings.ToLower(c.Writer.Header().Get("Content-Type")), "application/json") {
			opaqueStream.stream = false
		}
		responseErr = err
		usage = streamRes.usage
		firstTokenMs = streamRes.firstTokenMs
	} else {
		if useUpstreamStream {
			var best geminiResponseSignal
			collected, usageObj, stats, err := collectGeminiSSEObserved(resp.Body, isOAuth, func(rawBytes []byte) {
				attemptGuard.observeFacts(rawBytes, "sse")
				if sig, ok := detectGeminiResponseSignal(rawBytes); ok && sig.Kind > best.Kind {
					best = sig
				}
			})
			err = completeGeminiResponse(resp, err)
			if err != nil {
				classified := nonstreamReadError(ctx, resp, err)
				var failover *UpstreamFailoverError
				if errors.As(classified, &failover) || ctx.Err() != nil {
					return nil, classified
				}
				return nil, s.writeGoogleError(c, http.StatusBadGateway, "Failed to read upstream stream")
			}
			b, _ := json.Marshal(collected)
			if best.Kind == geminiSignalError {
				if failover := s.geminiResponseSignalFailoverError(c, resp, account, best, false, requestID); failover != nil {
					return nil, failover
				}
				return nil, s.writeGeminiResponseSignalError(c, account, best, false, requestID, PreOutputProtocolGemini)
			}
			if best.Kind == geminiSignalNone && isGeminiEmptyResponseBody(b) {
				return nil, s.geminiEmptyResponseFailoverError(c, resp, account, false, requestID)
			}
			s.finalizeGeminiSSESignal(c, account, false, requestID, best, stats.dataEvents > 0, stats.fallback)
			upstreamResponseModelObserverFromContext(c).ObserveGemini(b)
			observeGeminiImageOutputs(c, b)
			c.Data(http.StatusOK, "application/json", b)
			usage = usageObj
		} else {
			usageResp, err := s.handleNativeNonStreamingResponse(c, resp, isOAuth, account, requestID)
			if err != nil {
				return nil, err
			}
			usage = usageResp
		}
		opaqueStream.terminal, _ = geminiAttemptOf(resp).opaqueDelivery()
	}

	if usage == nil {
		usage = &ClaudeUsage{}
	}

	// 图片生成计费
	imageInputSize := s.extractImageInputSize(body)
	imageSize := normalizeOpenAIImageSizeTier(imageInputSize)
	imageCount := resolveGeminiImageCount(c, originalModel, mappedModel)

	return &ForwardResult{
		RequestID:                     requestID,
		UpstreamHeaders:               resp.Header,
		Usage:                         *usage,
		Model:                         originalModel,
		UpstreamModel:                 mappedModel,
		UpstreamResponseModel:         observedUpstreamResponseModel(c),
		UpstreamResponseModelConflict: observedUpstreamResponseModelConflict(c),
		Stream:                        stream,
		ReasoningEffort:               extractGeminiReasoningEffortFromBody(body),
		Duration:                      time.Since(startTime),
		FirstTokenMs:                  firstTokenMs,
		ImageCount:                    imageCount,
		ImageSize:                     imageSize,
		ImageInputSize:                imageInputSize,
	}, responseErr
}

// checkErrorPolicyInLoop 在重试循环内预检查错误策略。
// 返回 true 表示策略已匹配（调用者应 break），resp 已重建可直接使用。
// 返回 false 表示 ErrorPolicyNone，resp 已重建，调用者继续走重试逻辑。
func (s *GeminiMessagesCompatService) checkErrorPolicyInLoop(
	ctx context.Context, account *Account, resp *http.Response, mappedModel string,
) (matched bool, rebuilt *http.Response) {
	if resp.StatusCode < 400 || s.rateLimitService == nil {
		return false, resp
	}
	body := s.readUpstreamErrorBody(resp)
	_ = resp.Body.Close()
	rebuilt = &http.Response{
		StatusCode: resp.StatusCode,
		Header:     resp.Header.Clone(),
		Body:       io.NopCloser(bytes.NewReader(body)),
	}
	policy := s.rateLimitService.CheckErrorPolicy(ctx, account, resp.StatusCode, body, mappedModel)
	return policy != ErrorPolicyNone, rebuilt
}

func (s *GeminiMessagesCompatService) shouldRetryGeminiUpstreamError(account *Account, statusCode int) bool {
	switch statusCode {
	case 429, 500, 502, 503, 504, 529:
		return true
	case 403:
		// GeminiCli OAuth occasionally returns 403 transiently (activation/quota propagation); allow retry.
		if account == nil || account.Type != AccountTypeOAuth {
			return false
		}
		oauthType := strings.ToLower(strings.TrimSpace(account.GetCredential("oauth_type")))
		if oauthType == "" && strings.TrimSpace(account.GetCredential("project_id")) != "" {
			// Legacy/implicit Code Assist OAuth accounts.
			oauthType = "code_assist"
		}
		return oauthType == "code_assist"
	default:
		return false
	}
}

func (s *GeminiMessagesCompatService) shouldFailoverGeminiUpstreamError(statusCode int, responseBody []byte, inference ...bool) bool {
	switch statusCode {
	case 401, 402, 403, 408, 429, 529:
		return true
	default:
		if statusCode >= 500 {
			return true
		}
	}
	if len(inference) > 0 && !inference[0] {
		return shouldFailoverUpstreamClassification(statusCode, classifyUpstreamHTTP(statusCode, nil, responseBody, ""))
	}
	return shouldFailoverClassifiedUpstreamError(statusCode, nil, responseBody)
}

// skippedErrorPolicyFailoverError 命中 ErrorPolicySkipped（池模式、或自定义错误码未命中）
// 时构造 failover 错误：可 failover 的状态码返回 UpstreamFailoverError，交给 handler 层换号
// （池模式账号按 pool_mode_retry_count 先同账号重试）；返回 nil 表示状态码不可 failover，
// 由调用方决定客户端写出。Skipped 只豁免账号状态标记，不豁免换号，与 OpenAI 网关路径一致。
func (s *GeminiMessagesCompatService) skippedErrorPolicyFailoverError(c *gin.Context, account *Account, statusCode int, headers http.Header, respBody []byte, upstreamRequestID string, inference ...bool) *UpstreamFailoverError {
	if !s.shouldFailoverGeminiUpstreamError(statusCode, respBody, inference...) {
		return nil
	}
	nonInference := len(inference) > 0 && !inference[0]
	category := ""
	if nonInference {
		category = opsHTTPResilienceCategory(statusCode, headers, respBody, "", account)
	}
	upstreamMsg := sanitizeUpstreamErrorMessage(strings.TrimSpace(extractUpstreamErrorMessage(respBody)))
	diagnostic := s.upstreamErrorDiagnostic(respBody, opaqueDiagnosticTenant(c))
	upstreamDetail := diagnostic.sample
	appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
		ProxyID:            opsUpstreamProxyID(account),
		ProxyName:          opsUpstreamProxyName(account),
		Platform:           account.Platform,
		AccountID:          account.ID,
		AccountName:        account.Name,
		UpstreamStatusCode: statusCode,
		UpstreamRequestID:  upstreamRequestID,
		Kind:               "failover",
		ResilienceCategory: category,
		Message:            upstreamMsg,
		Detail:             upstreamDetail,
		bodyDiagnostic:     diagnostic,
		classificationBody: respBody,
		ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
	})
	return &UpstreamFailoverError{
		StatusCode:             statusCode,
		NonInference:           nonInference,
		ResponseBody:           respBody,
		ResponseHeaders:        headers.Clone(),
		RetryableOnSameAccount: account.IsPoolMode() && account.IsPoolModeRetryableStatus(statusCode),
	}
}

// geminiCustomCodeSkippedClientMessage 自定义错误码未命中时对客户端隐藏上游细节的固定文案，
// 与 OpenAI 网关路径同场景的文案一致。
const geminiCustomCodeSkippedClientMessage = "Upstream gateway error"

func (s *GeminiMessagesCompatService) upstreamErrorDiagnostic(body []byte, tenant opaquestate.TenantDigester) opsBodyDiagnostic {
	if s.cfg == nil || !s.cfg.Gateway.LogUpstreamErrorBody {
		return opsBodyDiagnostic{}
	}
	return projectOpsBytesAtSource(body, tenant)
}

// writeGeminiCustomCodeSkippedError 处理自定义错误码未命中且不可 failover 的上游错误：
// 客户端统一收到 500 + 固定文案（由 write 按端点格式写出），不透传上游细节；
// 上游真实状态码与错误信息仅记录到 ops 错误日志。
func (s *GeminiMessagesCompatService) writeGeminiCustomCodeSkippedError(c *gin.Context, account *Account, upstreamStatus int, upstreamRequestID string, body []byte, write func()) error {
	upstreamMsg := sanitizeUpstreamErrorMessage(strings.TrimSpace(extractUpstreamErrorMessage(body)))
	diagnostic := s.upstreamErrorDiagnostic(body, opaqueDiagnosticTenant(c))
	upstreamDetail := diagnostic.sample
	setOpsUpstreamErrorWithDiagnostic(c, upstreamStatus, upstreamMsg, upstreamDetail, diagnostic)
	appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
		ProxyID:            opsUpstreamProxyID(account),
		ProxyName:          opsUpstreamProxyName(account),
		Platform:           account.Platform,
		AccountID:          account.ID,
		AccountName:        account.Name,
		UpstreamStatusCode: upstreamStatus,
		UpstreamRequestID:  upstreamRequestID,
		Kind:               "http_error",
		Message:            upstreamMsg,
		Detail:             upstreamDetail,
		bodyDiagnostic:     diagnostic,
		classificationBody: body,
		ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
	})
	write()
	if upstreamMsg == "" {
		return fmt.Errorf("gemini upstream error: %d (not in custom error codes)", upstreamStatus)
	}
	return newUpstreamError(fmt.Sprintf("gemini upstream error: %d (not in custom error codes) message=", upstreamStatus), upstreamMsg, opaqueDiagnosticTenant(c))
}

// writeGeminiNativeUpstreamError 将不可 failover 的上游错误按原始状态码与响应体透传给客户端，
// 并记录 ops 错误事件。状态码保真：下游据此区分请求级错误与可重试的链路故障。
func (s *GeminiMessagesCompatService) writeGeminiNativeUpstreamError(c *gin.Context, account *Account, resp *http.Response, respBody []byte, requestID string, isOAuth bool) error {
	respBody = unwrapIfNeeded(isOAuth, respBody)
	upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(respBody))
	upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
	diagnostic := s.upstreamErrorDiagnostic(respBody, opaqueDiagnosticTenant(c))
	upstreamDetail := diagnostic.sample
	if diagnostic.projected != "" {
		logger.LegacyPrintf("service.gemini_messages_compat", "[Gemini] native upstream error %d: %s", resp.StatusCode, diagnostic.projected)
	}
	setOpsUpstreamErrorWithDiagnostic(c, resp.StatusCode, upstreamMsg, upstreamDetail, diagnostic)
	appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
		ProxyID:            opsUpstreamProxyID(account),
		ProxyName:          opsUpstreamProxyName(account),
		Platform:           account.Platform,
		AccountID:          account.ID,
		AccountName:        account.Name,
		UpstreamStatusCode: resp.StatusCode,
		UpstreamRequestID:  requestID,
		Kind:               "http_error",
		Message:            upstreamMsg,
		Detail:             upstreamDetail,
		bodyDiagnostic:     diagnostic,
		classificationBody: respBody,
		ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
	})

	contentType := resp.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "application/json"
	}
	clientBody := sanitizeUpstreamErrorBodyForClient(respBody)
	MarkResponseCommitted(c)
	c.Data(resp.StatusCode, contentType, clientBody)
	if upstreamMsg == "" {
		return fmt.Errorf("gemini upstream error: %d", resp.StatusCode)
	}
	return newUpstreamError(fmt.Sprintf("gemini upstream error: %d message=", resp.StatusCode), upstreamMsg, opaqueDiagnosticTenant(c))
}

// sleepGeminiBackoffCtx waits the exponential back-off of an in-place retry
// with ±20 % jitter, bounded by the request budget. It returns false as soon
// as the client is gone (xy2api resilience §6.2: no uncancellable sleeps).
func sleepGeminiBackoffCtx(ctx context.Context, attempt int) bool {
	delay := geminiRetryBaseDelay * time.Duration(1<<uint(attempt-1))
	if delay > geminiRetryMaxDelay {
		delay = geminiRetryMaxDelay
	}
	delay = resilience.Jitter(delay, 0.2)
	if b := resilience.StateFrom(ctx).Budget(); b != nil {
		delay = b.ClampWaitWithTimer(delay, time.Now(), geminiRetryHasTimer(ctx))
	}
	return resilience.Sleep(ctx, delay)
}

// geminiInPlaceRetryAllowed reports whether a transient upstream failure may
// be retried on the same account. Under the request budget only
// budget.gemini_same_account_retries retries are made and each draws from
// the budget; otherwise the 0.3.0 limit applies.
func geminiInPlaceRetryAllowed(ctx context.Context, retries *int) bool {
	cfg := resilience.Current()
	budget := resilience.StateFrom(ctx).Budget()
	if !cfg.BudgetOn() || budget == nil {
		*retries++
		return true
	}
	if *retries >= cfg.Budget.GeminiSameAccountRetries {
		return false
	}
	if !budget.ConsumeInPlaceRetryWithTimer(0, false, time.Now(), geminiRetryHasTimer(ctx)) {
		return false
	}
	*retries++
	return true
}

var (
	sensitiveQueryParamRegex = regexp.MustCompile(`(?i)([?&](?:key|client_secret|access_token|refresh_token)=)[^&"\s]+`)
	upstreamOrgIDRegex       = regexp.MustCompile(`(?i)\borg-[a-z0-9][a-z0-9_-]{5,}\b`)
	upstreamProjectIDRegex   = regexp.MustCompile(`(?i)\bproj_[a-z0-9][a-z0-9_-]{5,}\b`)
	upstreamNamedIDRegex     = regexp.MustCompile(`(?i)\b((?:workspace|project|account)(?:[_-]?id|\s+id)(?:\s*[:=]\s*|\s+))(?:"[^"]*"|'[^']*'|[a-z0-9][a-z0-9._:-]*)`)
	upstreamPrefixedIDRegex  = regexp.MustCompile(`(?i)\b(?:workspace|account|acct)[_-][a-z0-9][a-z0-9_-]{5,}\b`)
	retryInRegex             = regexp.MustCompile(`Please retry in ([0-9.]+)s`)
)

func sanitizeUpstreamErrorMessage(msg string) string {
	if msg == "" {
		return msg
	}
	return sensitiveQueryParamRegex.ReplaceAllString(msg, `$1***`)
}

func sanitizeUpstreamErrorIdentifiers(msg string) string {
	if msg == "" {
		return msg
	}
	msg = upstreamNamedIDRegex.ReplaceAllString(msg, `${1}[redacted]`)
	msg = upstreamOrgIDRegex.ReplaceAllString(msg, "org-[redacted]")
	msg = upstreamProjectIDRegex.ReplaceAllString(msg, "proj_[redacted]")
	return upstreamPrefixedIDRegex.ReplaceAllString(msg, "[redacted]")
}

func sanitizeUpstreamErrorBodyForClient(body []byte) []byte {
	for _, path := range []string{"error.message", "response.error.message"} {
		message := gjson.GetBytes(body, path)
		if !message.Exists() || message.Type != gjson.String {
			continue
		}
		if sanitized := SanitizeUpstreamErrorMessage(message.String()); sanitized != message.String() {
			if updated, err := sjson.SetBytes(body, path, sanitized); err == nil {
				body = updated
			}
		}
	}
	return body
}

func (s *GeminiMessagesCompatService) writeGeminiMappedError(c *gin.Context, account *Account, upstreamStatus int, upstreamRequestID string, body []byte) error {
	MarkResponseCommitted(c)
	upstreamMsg := strings.TrimSpace(extractUpstreamErrorMessage(body))
	upstreamMsg = sanitizeUpstreamErrorMessage(upstreamMsg)
	diagnostic := s.upstreamErrorDiagnostic(body, opaqueDiagnosticTenant(c))
	upstreamDetail := diagnostic.sample
	setOpsUpstreamErrorWithDiagnostic(c, upstreamStatus, upstreamMsg, upstreamDetail, diagnostic)
	appendOpsUpstreamError(c, OpsUpstreamErrorEvent{
		ProxyID:            opsUpstreamProxyID(account),
		ProxyName:          opsUpstreamProxyName(account),
		Platform:           account.Platform,
		AccountID:          account.ID,
		AccountName:        account.Name,
		UpstreamStatusCode: upstreamStatus,
		UpstreamRequestID:  upstreamRequestID,
		Kind:               "http_error",
		Message:            upstreamMsg,
		Detail:             upstreamDetail,
		bodyDiagnostic:     diagnostic,
		classificationBody: body,
		ruleBodyLimit:      opsRuleBodyLimit(s.cfg),
	})

	if s.cfg != nil && s.cfg.Gateway.LogUpstreamErrorBody {
		logger.LegacyPrintf("service.gemini_messages_compat", "[Gemini] upstream error %d: %s", upstreamStatus, diagnostic.projected)
	}

	if status, errType, errMsg, matched := applyErrorPassthroughRule(
		c,
		PlatformGemini,
		upstreamStatus,
		body,
		http.StatusBadGateway,
		"upstream_error",
		"Upstream request failed",
	); matched {
		errMsg = SanitizeUpstreamErrorMessage(errMsg)
		writeGeminiMessagesError(c, status, errType, errMsg)
		if upstreamMsg == "" {
			upstreamMsg = errMsg
		}
		if upstreamMsg == "" {
			return fmt.Errorf("upstream error: %d (passthrough rule matched)", upstreamStatus)
		}
		return newUpstreamError(fmt.Sprintf("upstream error: %d (passthrough rule matched) message=", upstreamStatus), upstreamMsg, opaqueDiagnosticTenant(c))
	}

	var statusCode int
	var errType, errMsg string

	if mapped := mapGeminiErrorBodyToClaudeError(body); mapped != nil {
		errType = mapped.Type
		if mapped.Message != "" {
			errMsg = mapped.Message
		}
		if mapped.StatusCode > 0 {
			statusCode = mapped.StatusCode
		}
	}

	switch upstreamStatus {
	case 400:
		if statusCode == 0 {
			statusCode = http.StatusBadRequest
		}
		if errType == "" {
			errType = "invalid_request_error"
		}
		// 400 是确定性的请求错误：回传上游 message（已脱敏），客户端据此定位非法字段。
		if errMsg == "" {
			errMsg = upstreamMsg
		}
		if errMsg == "" {
			errMsg = "Invalid request"
		}
	case http.StatusUnavailableForLegalReasons:
		// A content-safety refusal is final: a 5xx would make clients retry it.
		statusCode, errType = http.StatusBadRequest, "invalid_request_error"
		if errMsg == "" {
			errMsg = upstreamMsg
		}
		if errMsg == "" {
			errMsg = "The upstream refused this request for content-safety reasons"
		}
	case 401:
		if statusCode == 0 {
			statusCode = http.StatusBadGateway
		}
		if errType == "" {
			errType = "authentication_error"
		}
		if errMsg == "" {
			errMsg = "Upstream authentication failed, please contact administrator"
		}
	case 403:
		if statusCode == 0 {
			statusCode = http.StatusBadGateway
		}
		if errType == "" {
			errType = "permission_error"
		}
		if errMsg == "" {
			errMsg = "Upstream access forbidden, please contact administrator"
		}
	case 404:
		if statusCode == 0 {
			statusCode = http.StatusNotFound
		}
		if errType == "" {
			errType = "not_found_error"
		}
		if errMsg == "" {
			errMsg = "Resource not found"
		}
	case 429:
		if statusCode == 0 {
			statusCode = http.StatusTooManyRequests
		}
		if errType == "" {
			errType = "rate_limit_error"
		}
		if errMsg == "" {
			errMsg = "Upstream rate limit exceeded, please retry later"
		}
	case 529:
		if statusCode == 0 {
			statusCode = http.StatusServiceUnavailable
		}
		if errType == "" {
			errType = "overloaded_error"
		}
		if errMsg == "" {
			errMsg = "Upstream service overloaded, please retry later"
		}
	case 500, 502, 503, 504:
		if statusCode == 0 {
			statusCode = http.StatusBadGateway
		}
		if errType == "" {
			switch upstreamStatus {
			case 504:
				errType = "timeout_error"
			case 503:
				errType = "overloaded_error"
			default:
				errType = "api_error"
			}
		}
		if errMsg == "" {
			errMsg = "Upstream service temporarily unavailable"
		}
	default:
		if statusCode == 0 {
			statusCode = http.StatusBadGateway
		}
		if errType == "" {
			errType = "upstream_error"
		}
		if errMsg == "" {
			errMsg = "Upstream request failed"
		}
	}

	writeGeminiMessagesError(c, statusCode, errType, SanitizeUpstreamErrorMessage(errMsg))
	if upstreamMsg == "" {
		return fmt.Errorf("upstream error: %d", upstreamStatus)
	}
	return newUpstreamError(fmt.Sprintf("upstream error: %d message=", upstreamStatus), upstreamMsg, opaqueDiagnosticTenant(c))
}

type claudeErrorMapping struct {
	Type       string
	Message    string
	StatusCode int
}

func mapGeminiErrorBodyToClaudeError(body []byte) *claudeErrorMapping {
	if len(body) == 0 {
		return nil
	}

	var parsed struct {
		Error struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
			Status  string `json:"status"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil
	}
	if strings.TrimSpace(parsed.Error.Status) == "" && parsed.Error.Code == 0 && strings.TrimSpace(parsed.Error.Message) == "" {
		return nil
	}

	mapped := &claudeErrorMapping{
		Type:    mapGeminiStatusToClaudeErrorType(parsed.Error.Status),
		Message: "",
	}
	if mapped.Type == "" {
		mapped.Type = "upstream_error"
	}

	switch strings.ToUpper(strings.TrimSpace(parsed.Error.Status)) {
	case "INVALID_ARGUMENT":
		mapped.StatusCode = http.StatusBadRequest
	case "NOT_FOUND":
		mapped.StatusCode = http.StatusNotFound
	case "RESOURCE_EXHAUSTED":
		mapped.StatusCode = http.StatusTooManyRequests
	default:
		// Keep StatusCode unset and let HTTP status mapping decide.
	}

	// Keep messages generic by default; upstream error message can be long or include sensitive fragments.
	return mapped
}

func mapGeminiStatusToClaudeErrorType(status string) string {
	switch strings.ToUpper(strings.TrimSpace(status)) {
	case "INVALID_ARGUMENT":
		return "invalid_request_error"
	case "PERMISSION_DENIED":
		return "permission_error"
	case "NOT_FOUND":
		return "not_found_error"
	case "RESOURCE_EXHAUSTED":
		return "rate_limit_error"
	case "UNAUTHENTICATED":
		return "authentication_error"
	case "UNAVAILABLE":
		return "overloaded_error"
	case "INTERNAL":
		return "api_error"
	case "DEADLINE_EXCEEDED":
		return "timeout_error"
	default:
		return ""
	}
}

type geminiStreamResult struct {
	usage        *ClaudeUsage
	firstTokenMs *int
	terminal     bool // the converted candidate carried a finish reason (observation only)
}

func (s *GeminiMessagesCompatService) handleNonStreamingResponse(c *gin.Context, resp *http.Response, originalModel string, account *Account) (*ClaudeUsage, error) {
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	err = completeGeminiResponse(resp, err)
	if err != nil {
		classified := nonstreamReadError(c.Request.Context(), resp, err)
		var failover *UpstreamFailoverError
		if errors.As(classified, &failover) || c.Request.Context().Err() != nil {
			return nil, classified
		}
		return nil, s.writeClaudeError(c, http.StatusBadGateway, "upstream_error", "Failed to read upstream response")
	}

	unwrappedBody, err := unwrapGeminiResponse(body)
	if err != nil {
		return nil, s.writeClaudeError(c, http.StatusBadGateway, "upstream_error", "Failed to parse upstream response")
	}
	observer := upstreamResponseModelObserverFromContext(c)
	if observer == nil {
		observer = beginUpstreamResponseModelObservation(c)
	}
	geminiAttemptOf(resp).observeFacts(unwrappedBody, "json")
	observer.ObserveGemini(unwrappedBody)
	observeGeminiImageOutputs(c, unwrappedBody)

	var geminiResp map[string]any
	if err := decodeOpenAIJSONUseNumber(unwrappedBody, &geminiResp); err != nil {
		return nil, s.writeClaudeError(c, http.StatusBadGateway, "upstream_error", "Failed to parse upstream response")
	}

	requestID := geminiUpstreamRequestID(resp)
	if isGeminiEmptyResponseBody(unwrappedBody) {
		return nil, s.geminiEmptyResponseFailoverError(c, resp, account, false, requestID)
	}
	if err := validateGeminiResponseProtocol(unwrappedBody); err != nil {
		return nil, writeGeminiCompatConversionError(c, resp, geminiMessagesOutputProtocol(c), err)
	}
	if signal, ok := detectGeminiResponseSignalInBody(unwrappedBody); ok {
		if failover := s.geminiResponseSignalFailoverError(c, resp, account, signal, false, requestID); failover != nil {
			return nil, failover
		}
		if signal.Kind == geminiSignalError {
			return nil, s.writeGeminiResponseSignalError(c, account, signal, false, requestID, geminiMessagesOutputProtocol(c))
		}
	}
	claudeResp, usage, err := convertGeminiToClaudeMessage(geminiResp, originalModel, unwrappedBody, false, geminiCompatResponseOptions(c))
	if err != nil {
		return usage, writeGeminiCompatConversionError(c, resp, geminiMessagesOutputProtocol(c), err)
	}
	if err := writeGeminiMessageJSON(c, claudeResp); err != nil {
		return usage, writeGeminiCompatConversionError(c, resp, geminiMessagesOutputProtocol(c), err)
	}

	return usage, nil
}

func (s *GeminiMessagesCompatService) handleStreamingResponse(c *gin.Context, resp *http.Response, startTime time.Time, originalModel string, account *Account) (result *geminiStreamResult, retErr error) {
	shadow := opaqueClassifierTurnForRequest(c)
	ResumeCommittedPreOutputKeepalive(c, time.Duration(resilience.Current().Keepalive.IntervalSeconds)*time.Second)
	upstreamBody, err := geminiJSONStreamReader(c, resp, s.cfg)
	if err != nil {
		var empty *geminiEmptyUpstreamResponseError
		if errors.As(err, &empty) {
			return nil, s.geminiEmptyResponseFailoverError(c, resp, account, true, geminiUpstreamRequestID(resp))
		}
		var syntaxError *json.SyntaxError
		if errors.As(err, &syntaxError) {
			return nil, s.writeClaudeError(c, http.StatusBadGateway, "upstream_error", "Failed to parse upstream response")
		}
		var conversion *apicompat.UpstreamConversionError
		if errors.As(err, &conversion) {
			err = writeGeminiCompatConversionError(c, resp, geminiMessagesOutputProtocol(c), err)
		}
		return nil, err
	}

	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		return nil, errors.New("streaming not supported")
	}

	resumeGeminiPreOutputKeepalive(c, resp)

	output := geminiResponsesOutputFrom(c)
	messageID := generateAnthropicMsgID()
	messageStart := map[string]any{
		"type": "message_start",
		"message": map[string]any{
			"id":            messageID,
			"type":          "message",
			"role":          "assistant",
			"model":         originalModel,
			"content":       []any{},
			"stop_reason":   nil,
			"stop_sequence": nil,
			"usage": map[string]any{
				"input_tokens":  0,
				"output_tokens": 0,
			},
		},
	}
	messageStarted := false
	startMessage := func() {
		if !messageStarted {
			messageStarted = true
			output.writeEvent(c, "message_start", messageStart)
			flusher.Flush()
		}
	}

	var firstTokenMs *int
	var usage ClaudeUsage
	var usageAccumulator geminiUsageAccumulator
	defer func() {
		var conversion *apicompat.UpstreamConversionError
		if errors.As(retErr, &conversion) {
			result = &geminiStreamResult{usage: &usage, firstTokenMs: firstTokenMs}
			retErr = writeGeminiCompatConversionError(c, resp, geminiMessagesOutputProtocol(c), retErr)
		}
	}()
	var toolArguments []string
	var terminalResponse map[string]any
	var bestSignal geminiResponseSignal

	finishReason := ""
	defer func() {
		if result != nil && retErr == nil {
			result.terminal = geminiFinishedReason(finishReason)
		}
	}()
	sawToolUse := false

	nextBlockIndex := 0
	openBlockIndex := -1
	openBlockType := ""
	seenText := ""
	seenThinking := ""
	openToolIndex := -1
	openToolID := ""
	openToolName := ""
	openToolSignature := ""
	seenToolJSON := ""

	reader := bufio.NewReader(upstreamBody)
	heartbeat := newGeminiStreamHeartbeat(c, resp, geminiMessagesOutputProtocol(c))
	for {
		line, err := heartbeat.readLine(reader, messageStarted)
		if err != nil && !errors.Is(err, io.EOF) {
			return nil, fmt.Errorf("stream read error: %w", err)
		}

		if !strings.HasPrefix(line, "data:") {
			if geminiForeignSSELine(line) {
				return nil, geminiProtocolMismatch()
			}
			if errors.Is(err, io.EOF) {
				break
			}
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if guardErr := observeGeminiStreamWithShadow(shadow, resp, account, []byte(payload), firstTokenMs != nil); guardErr != nil {
			return nil, guardErr
		}
		if isGeminiEmptySSEPayload([]byte(payload)) {
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return nil, err
			}
			continue
		}
		if payload == "" || payload == "[DONE]" {
			if errors.Is(err, io.EOF) {
				break
			}
			continue
		}

		unwrappedBytes, err := unwrapGeminiResponse([]byte(payload))
		if err != nil {
			continue
		}
		observer := upstreamResponseModelObserverFromContext(c)
		if observer == nil {
			observer = beginUpstreamResponseModelObservation(c)
		}
		if geminiStreamMayWrite(resp) {
			startMessage()
		}
		observer.ObserveGemini(unwrappedBytes)
		observeGeminiImageOutputs(c, unwrappedBytes)

		var geminiResp map[string]any
		if err := decodeOpenAIJSONUseNumber(unwrappedBytes, &geminiResp); err != nil {
			continue
		}
		if signal, ok := detectGeminiResponseSignal(unwrappedBytes); ok && signal.Kind > bestSignal.Kind {
			bestSignal = signal
		}
		if bestSignal.Kind == geminiSignalError {
			requestID := geminiUpstreamRequestID(resp)
			if failover := s.geminiResponseSignalFailoverError(c, resp, account, bestSignal, true, requestID); failover != nil {
				return nil, failover
			}
			if geminiResponseHasClientOutput(c) {
				s.markGeminiResponseSignal(c, account, bestSignal, true, requestID)
				return nil, geminiPostOutputSignalConversionError()
			}
			return nil, s.writeGeminiResponseSignalError(c, account, bestSignal, true, requestID, geminiMessagesOutputProtocol(c))
		}

		if u := usageAccumulator.merge(unwrappedBytes); u != nil {
			usage = *u
		}
		if fr := extractGeminiFinishReason(geminiResp); fr != "" {
			finishReason = fr
			terminalResponse = geminiResp
			if _, err := projectGeminiCompatTerminal(geminiResp, "anthropic", false, geminiCompatResponseOptions(c)); err != nil {
				return nil, err
			}
		}
		if feedback, ok := geminiResp["promptFeedback"].(map[string]any); ok && feedback["blockReason"] != nil {
			terminalResponse = geminiResp
		}

		parts := extractGeminiParts(geminiResp)
		for partIndex, part := range parts {
			if text, ok := part["text"].(string); ok && text != "" {
				// Close an open tool_use block before starting text, mirroring
				// the functionCall branch (which closes open text blocks) and
				// the chat-completions sibling's closeOpenTool(). Otherwise a
				// tool→text sequence keeps the tool_use block open while the
				// text block starts, emitting overlapping Anthropic content
				// blocks that violate the SSE contract.
				if openToolIndex >= 0 {
					toolArguments = append(toolArguments, seenToolJSON)
					output.writeEvent(c, "content_block_stop", map[string]any{
						"type":  "content_block_stop",
						"index": openToolIndex,
					})
					openToolIndex = -1
					openToolName = ""
					seenToolJSON = ""
				}

				blockType, textField, deltaType := "text", "text", "text_delta"
				seen := &seenText
				if thought, _ := part["thought"].(bool); thought {
					blockType, textField, deltaType = "thinking", "thinking", "thinking_delta"
					seen = &seenThinking
				}
				delta, newSeen := computeGeminiTextDelta(*seen, text)
				*seen = newSeen
				if delta == "" {
					continue
				}

				if openBlockType != blockType {
					if openBlockIndex >= 0 {
						output.writeEvent(c, "content_block_stop", map[string]any{
							"type":  "content_block_stop",
							"index": openBlockIndex,
						})
					}
					openBlockType = blockType
					openBlockIndex = nextBlockIndex
					nextBlockIndex++
					block := map[string]any{"type": blockType, textField: ""}
					if blockType == "thinking" {
						block["signature"] = ""
					}
					output.writeEvent(c, "content_block_start", map[string]any{
						"type": "content_block_start", "index": openBlockIndex, "content_block": block,
					})
				}

				if firstTokenMs == nil {
					ms := int(time.Since(startTime).Milliseconds())
					firstTokenMs = &ms
				}
				output.writeEvent(c, "content_block_delta", map[string]any{
					"type":  "content_block_delta",
					"index": openBlockIndex,
					"delta": map[string]any{
						"type":    deltaType,
						textField: delta,
					},
				})
				flusher.Flush()
				continue
			}

			if fc, ok := part["functionCall"].(map[string]any); ok && fc != nil {
				name, _ := fc["name"].(string)
				if strings.TrimSpace(name) == "" {
					name = "tool"
				}

				// Close any open text block before tool_use.
				if openBlockIndex >= 0 {
					output.writeEvent(c, "content_block_stop", map[string]any{
						"type":  "content_block_stop",
						"index": openBlockIndex,
					})
					openBlockIndex = -1
					openBlockType = ""
				}

				// If we receive streamed tool args in pieces, keep a single tool block open and emit deltas.
				callID, _ := fc["id"].(string)
				if openToolIndex >= 0 && (openToolName != name || (callID != "" && callID != openToolID) || (callID == "" && (partIndex > 0 || json.Valid([]byte(seenToolJSON))))) {
					toolArguments = append(toolArguments, seenToolJSON)
					output.writeEvent(c, "content_block_stop", map[string]any{
						"type":  "content_block_stop",
						"index": openToolIndex,
					})
					openToolIndex = -1
					openToolName = ""
					seenToolJSON = ""
				}

				if openToolIndex < 0 {
					toolBlock := geminiToolUseBlock(fc, name, map[string]any{})
					if signature, _ := part["thoughtSignature"].(string); signature != "" {
						toolBlock["signature"] = signature
					}
					openToolID, _ = toolBlock["id"].(string)
					openToolIndex = nextBlockIndex
					openToolName = name
					openToolSignature, _ = part["thoughtSignature"].(string)
					nextBlockIndex++
					sawToolUse = true

					output.writeEvent(c, "content_block_start", map[string]any{
						"type":          "content_block_start",
						"index":         openToolIndex,
						"content_block": toolBlock,
					})
				}

				argsJSONText := geminiFunctionCallArguments(fc)

				delta, newSeen := computeGeminiTextDelta(seenToolJSON, argsJSONText)
				seenToolJSON = newSeen
				if signature, _ := part["thoughtSignature"].(string); signature != "" {
					openToolSignature = signature
				}
				rememberGeminiToolSignature(c, openToolID, openToolName, seenToolJSON, openToolSignature)
				if delta != "" {
					output.writeEvent(c, "content_block_delta", map[string]any{
						"type":  "content_block_delta",
						"index": openToolIndex,
						"delta": map[string]any{
							"type":         "input_json_delta",
							"partial_json": delta,
						},
					})
				}
				flusher.Flush()
			}
		}

		if u := usageAccumulator.merge(unwrappedBytes); u != nil {
			usage = *u
		}

		// Process the final unterminated line at EOF as well.
		if errors.Is(err, io.EOF) {
			break
		}
	}

	if err := completeGeminiResponse(resp, nil); err != nil {
		return nil, err
	}
	if bestSignal.Kind == geminiSignalError {
		requestID := geminiUpstreamRequestID(resp)
		if failover := s.geminiResponseSignalFailoverError(c, resp, account, bestSignal, true, requestID); failover != nil {
			return nil, failover
		}
		if geminiResponseHasClientOutput(c) {
			s.markGeminiResponseSignal(c, account, bestSignal, true, requestID)
			return nil, geminiPostOutputSignalConversionError()
		}
		return nil, s.writeGeminiResponseSignalError(c, account, bestSignal, true, requestID, geminiMessagesOutputProtocol(c))
	}
	if !geminiAttemptOf(resp).semanticOutputStarted() && !geminiAttemptOf(resp).usageObserved() && bestSignal.Kind == geminiSignalNone {
		return nil, s.geminiEmptyResponseFailoverError(c, resp, account, true, geminiUpstreamRequestID(resp))
	}
	if terminalResponse == nil {
		terminalResponse = map[string]any{"candidates": []any{map[string]any{"finishReason": finishReason}}}
	}
	stopReason, err := projectGeminiCompatTerminal(terminalResponse, "anthropic", sawToolUse, geminiCompatResponseOptions(c))
	if err != nil {
		return nil, err
	}
	if openToolIndex >= 0 {
		toolArguments = append(toolArguments, seenToolJSON)
	}
	if stopReason == "tool_use" {
		for _, args := range toolArguments {
			if err := apicompat.ValidateToolArguments("function", args, true, false); err != nil {
				return nil, err
			}
		}
	}
	startMessage()
	if openBlockIndex >= 0 {
		output.writeEvent(c, "content_block_stop", map[string]any{
			"type":  "content_block_stop",
			"index": openBlockIndex,
		})
	}
	if openToolIndex >= 0 {
		output.writeEvent(c, "content_block_stop", map[string]any{
			"type":  "content_block_stop",
			"index": openToolIndex,
		})
	}

	usageObj := map[string]any{"output_tokens": usage.OutputTokens}
	if output != nil {
		usageObj["cache_read_input_tokens"] = usage.CacheReadInputTokens
		usageObj["cache_creation_input_tokens"] = usage.CacheCreationInputTokens
	}
	if usage.InputTokens > 0 {
		usageObj["input_tokens"] = usage.InputTokens
	}
	output.writeEvent(c, "message_delta", map[string]any{
		"type": "message_delta",
		"delta": map[string]any{
			"stop_reason":   stopReason,
			"stop_sequence": nil,
		},
		"usage": usageObj,
	})
	output.writeEvent(c, "message_stop", map[string]any{
		"type": "message_stop",
	})
	flusher.Flush()

	if output != nil && output.err != nil {
		return &geminiStreamResult{usage: &usage, firstTokenMs: firstTokenMs}, output.err
	}
	return &geminiStreamResult{usage: &usage, firstTokenMs: firstTokenMs}, nil
}

func writeSSE(w io.Writer, event string, data any) {
	if event != "" {
		_, _ = fmt.Fprintf(w, "event: %s\n", event)
	}
	b, _ := json.Marshal(data)
	_, _ = fmt.Fprintf(w, "data: %s\n\n", string(b))
}

func randomHex(nBytes int) string {
	b := make([]byte, nBytes)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// generateAnthropicMsgID 生成 Anthropic 官方格式的 message ID：msg_01 + 22 位 Base62
func generateAnthropicMsgID() string {
	const charset = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
	const idLen = 22
	randomBytes := make([]byte, idLen)
	if _, err := rand.Read(randomBytes); err != nil {
		return "msg_01" + randomHex(11)
	}
	b := make([]byte, idLen)
	for i := range b {
		b[i] = charset[int(randomBytes[i])%len(charset)]
	}
	return "msg_01" + string(b)
}

func (s *GeminiMessagesCompatService) writeClaudeError(c *gin.Context, status int, errType, message string) error {
	MarkResponseCommitted(c)
	writeGeminiMessagesError(c, status, errType, message)
	return fmt.Errorf("%s", message)
}

func writeGeminiMessagesError(c *gin.Context, status int, errType, message string) {
	if geminiResponsesOutputFrom(c) != nil {
		writeResponsesError(c, status, errType, message)
		return
	}
	c.JSON(status, gin.H{
		"type":  "error",
		"error": gin.H{"type": errType, "message": message},
	})
}

func (s *GeminiMessagesCompatService) writeGoogleError(c *gin.Context, status int, message string) error {
	MarkResponseCommitted(c)
	c.JSON(status, gin.H{
		"error": gin.H{
			"code":    status,
			"message": message,
			"status":  googleapi.HTTPStatusToGoogleStatus(status),
		},
	})
	return fmt.Errorf("%s", message)
}

func unwrapIfNeeded(isOAuth bool, raw []byte) []byte {
	if !isOAuth {
		return raw
	}
	inner, err := unwrapGeminiResponse(raw)
	if err != nil {
		return raw
	}
	return inner
}

// geminiSSECollectStats 记录一次 SSE 聚合读到的 data 事件数，以及非 data 行的兜底内容。
type geminiSSECollectStats struct {
	dataEvents int
	fallback   *geminiSSEFallbackBody
}

// collectGeminiSSEObserved 在聚合的同时把每个解包后的事件原文交给 observe（可为 nil）。
func collectGeminiSSEObserved(body io.Reader, isOAuth bool, observe func(rawBytes []byte)) (map[string]any, *ClaudeUsage, geminiSSECollectStats, error) {
	reader := bufio.NewReader(body)

	collected := make(map[string]any)
	candidates := make(map[int]map[string]any)
	usage := &ClaudeUsage{}
	var usageAccumulator geminiUsageAccumulator
	stats := geminiSSECollectStats{fallback: &geminiSSEFallbackBody{}}

collect:
	for {
		line, err := reader.ReadString('\n')
		if len(line) > 0 {
			trimmed := strings.TrimRight(line, "\r\n")
			if !strings.HasPrefix(trimmed, "data:") {
				if geminiForeignSSELine(trimmed) {
					return nil, usage, stats, geminiProtocolMismatch()
				}
				if stats.dataEvents == 0 {
					stats.fallback.AddLine(trimmed)
				}
			} else {
				payload := strings.TrimSpace(strings.TrimPrefix(trimmed, "data:"))
				switch payload {
				case "", "[DONE]":
					if payload == "[DONE]" {
						break collect
					}
				default:
					var parsed map[string]any
					var rawBytes []byte
					if isOAuth {
						innerBytes, err := unwrapGeminiResponse([]byte(payload))
						if err == nil {
							rawBytes = innerBytes
							_ = decodeOpenAIJSONUseNumber(innerBytes, &parsed)
						}
					} else {
						rawBytes = []byte(payload)
						_ = decodeOpenAIJSONUseNumber(rawBytes, &parsed)
					}
					if len(rawBytes) > 0 {
						if isGeminiEmptySSEPayload(rawBytes) {
							break
						}
						if err := validateGeminiResponseProtocol(rawBytes); err != nil {
							return nil, usage, stats, err
						}
						stats.dataEvents++
						if observe != nil {
							observe(rawBytes)
						}
					}
					if parsed != nil {
						mergeGeminiFrame(collected, candidates, parsed)
						if u := usageAccumulator.merge(rawBytes); u != nil {
							usage = u
						}
					}
				}
			}
		}

		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, nil, stats, err
		}
	}

	if len(candidates) > 0 {
		indices := make([]int, 0, len(candidates))
		for index := range candidates {
			indices = append(indices, index)
		}
		sort.Ints(indices)
		ordered := make([]any, 0, len(indices))
		for _, index := range indices {
			ordered = append(ordered, candidates[index])
		}
		collected["candidates"] = ordered
	}
	return collected, usage, stats, nil
}

func pickGeminiCollectResult(last map[string]any, lastWithParts map[string]any) map[string]any {
	if lastWithParts != nil {
		return lastWithParts
	}
	if last != nil {
		return last
	}
	return map[string]any{}
}

// Each candidate owns its own ordered parts and terminal metadata. A usage-only
// frame updates the envelope without replacing earlier candidates.
func mergeGeminiFrame(result map[string]any, byIndex map[int]map[string]any, frame map[string]any) {
	for key, value := range frame {
		if key != "candidates" {
			result[key] = value
		}
	}
	items, _ := frame["candidates"].([]any)
	for position, item := range items {
		incoming, ok := item.(map[string]any)
		if !ok {
			continue
		}
		index := position
		if n, ok := incoming["index"].(json.Number); ok {
			if explicit, err := strconv.Atoi(n.String()); err == nil {
				index = explicit
			}
		}
		candidate := byIndex[index]
		if candidate == nil {
			candidate = make(map[string]any)
			byIndex[index] = candidate
		}
		for key, value := range incoming {
			if key != "content" {
				candidate[key] = value
			}
		}
		source, _ := incoming["content"].(map[string]any)
		if source == nil {
			continue
		}
		content, _ := candidate["content"].(map[string]any)
		if content == nil {
			content = make(map[string]any)
			candidate["content"] = content
		}
		for key, value := range source {
			if key != "parts" {
				content[key] = value
			}
		}
		parts, _ := content["parts"].([]any)
		add, _ := source["parts"].([]any)
		for _, item := range add {
			part, _ := item.(map[string]any)
			text, isText := part["text"].(string)
			if isText && len(parts) > 0 {
				prev, _ := parts[len(parts)-1].(map[string]any)
				prevText, ok := prev["text"].(string)
				if ok && len(part) == len(prev) && (len(part) == 1 || len(part) == 2 && part["thought"] == true && prev["thought"] == true) {
					prev["text"] = prevText + text
					continue
				}
			}
			parts = append(parts, item)
		}
		content["parts"] = parts
	}
}

type geminiNativeStreamResult struct {
	usage        *ClaudeUsage
	firstTokenMs *int
	terminal     bool // the reader established a finish (observation only)
	relayed      bool // the reader saw content relayed (observation only)
}

func isGeminiInsufficientScope(headers http.Header, body []byte) bool {
	if strings.Contains(strings.ToLower(headers.Get("Www-Authenticate")), "insufficient_scope") {
		return true
	}
	lower := strings.ToLower(string(body))
	return strings.Contains(lower, "insufficient authentication scopes") || strings.Contains(lower, "access_token_scope_insufficient")
}

func estimateGeminiCountTokens(reqBody []byte) int {
	total := 0

	// systemInstruction.parts[].text
	gjson.GetBytes(reqBody, "systemInstruction.parts").ForEach(func(_, part gjson.Result) bool {
		if t := strings.TrimSpace(part.Get("text").String()); t != "" {
			total += estimateTokensForText(t)
		}
		return true
	})

	// contents[].parts[].text
	gjson.GetBytes(reqBody, "contents").ForEach(func(_, content gjson.Result) bool {
		content.Get("parts").ForEach(func(_, part gjson.Result) bool {
			if t := strings.TrimSpace(part.Get("text").String()); t != "" {
				total += estimateTokensForText(t)
			}
			return true
		})
		return true
	})

	if total < 0 {
		return 0
	}
	return total
}

func estimateTokensForText(s string) int {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	runes := []rune(s)
	if len(runes) == 0 {
		return 0
	}
	ascii := 0
	for _, r := range runes {
		if r <= 0x7f {
			ascii++
		}
	}
	asciiRatio := float64(ascii) / float64(len(runes))
	if asciiRatio >= 0.8 {
		// Roughly 4 chars per token for English-like text.
		return (len(runes) + 3) / 4
	}
	// For CJK-heavy text, approximate 1 rune per token.
	return len(runes)
}

type UpstreamHTTPResult struct {
	StatusCode int
	Headers    http.Header
	Body       []byte
}

func (s *GeminiMessagesCompatService) handleNativeNonStreamingResponse(c *gin.Context, resp *http.Response, isOAuth bool, account *Account, upstreamRequestID string) (*ClaudeUsage, error) {
	shadow := opaqueClassifierTurnForRequest(c)
	if s.cfg != nil && s.cfg.Gateway.GeminiDebugResponseHeaders {
		logger.LegacyPrintf("service.gemini_messages_compat", "[GeminiAPI] ========== Response Headers ==========")
		for key, values := range resp.Header {
			if strings.HasPrefix(strings.ToLower(key), "x-ratelimit") {
				logger.LegacyPrintf("service.gemini_messages_compat", "[GeminiAPI] %s: %v", key, values)
			}
		}
		logger.LegacyPrintf("service.gemini_messages_compat", "[GeminiAPI] ========================================")
	}

	respBody, err := ReadUpstreamResponseBody(resp.Body, s.cfg, c, openAITooLargeError)
	err = completeGeminiResponse(resp, err)
	if err != nil {
		return nil, nonstreamReadError(c.Request.Context(), resp, err)
	}

	if isOAuth {
		unwrappedBody, uwErr := unwrapGeminiResponse(respBody)
		if uwErr == nil {
			respBody = unwrappedBody
		}
	}
	if isGeminiEmptyResponseBody(respBody) {
		return nil, s.geminiEmptyResponseFailoverError(c, resp, account, false, upstreamRequestID)
	}
	if err := validateGeminiResponseProtocol(respBody); err != nil {
		return nil, writeGeminiCompatConversionError(c, resp, PreOutputProtocolGemini, err)
	}
	observer := upstreamResponseModelObserverFromContext(c)
	if observer == nil {
		observer = beginUpstreamResponseModelObservation(c)
	}
	geminiAttemptOf(resp).observeFacts(respBody, "json")
	observer.ObserveGemini(respBody)
	observeGeminiImageOutputs(c, respBody)
	if sig, ok := detectGeminiResponseSignalInBody(respBody); ok {
		if failover := s.geminiResponseSignalFailoverError(c, resp, account, sig, false, upstreamRequestID); failover != nil {
			return nil, failover
		}
		if sig.Kind == geminiSignalError {
			if shadow != nil {
				observeOpaqueRejection(shadow, account, opaquestate.DispatchRootRequest, opaquestate.CarrierJSONFailed, opaquestate.StreamError, resp.StatusCode, 0, false, PreOutputProtocolGemini, resp, nil, respBody, geminiSignatureLegacyVersion, false)
			}
			return nil, s.writeGeminiResponseSignalError(c, account, sig, false, upstreamRequestID, PreOutputProtocolGemini)
		}
		s.markGeminiResponseSignal(c, account, sig, false, upstreamRequestID)
	}

	responseheaders.WriteFilteredHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)

	contentType := resp.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "application/json"
	}
	c.Data(resp.StatusCode, contentType, respBody)

	if u := extractGeminiUsage(respBody); u != nil {
		return u, nil
	}
	return &ClaudeUsage{}, nil
}

func (s *GeminiMessagesCompatService) handleNativeStreamingResponse(c *gin.Context, resp *http.Response, startTime time.Time, isOAuth bool, account *Account, upstreamRequestID string) (result *geminiNativeStreamResult, retErr error) {
	shadow := opaqueClassifierTurnForRequest(c)
	if s.cfg != nil && s.cfg.Gateway.GeminiDebugResponseHeaders {
		logger.LegacyPrintf("service.gemini_messages_compat", "[GeminiAPI] ========== Streaming Response Headers ==========")
		for key, values := range resp.Header {
			if strings.HasPrefix(strings.ToLower(key), "x-ratelimit") {
				logger.LegacyPrintf("service.gemini_messages_compat", "[GeminiAPI] %s: %v", key, values)
			}
		}
		logger.LegacyPrintf("service.gemini_messages_compat", "[GeminiAPI] ====================================================")
	}

	if s.responseHeaderFilter != nil {
		responseheaders.WriteFilteredHeaders(c.Writer.Header(), resp.Header, s.responseHeaderFilter)
	}

	c.Status(resp.StatusCode)
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")

	contentType := resp.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "text/event-stream; charset=utf-8"
	}
	jsonFallback := strings.HasPrefix(strings.ToLower(contentType), "application/json")
	jsonAsSSE := jsonFallback && PreOutputKeepaliveCommitted(c)
	if jsonAsSSE {
		contentType = "text/event-stream"
	}
	c.Header("Content-Type", contentType)

	_, ok := c.Writer.(http.Flusher)
	if !ok {
		return nil, errors.New("streaming not supported")
	}

	// Headers suspended the heartbeat. JSON passthrough must not commit SSE
	// while its body is still arriving; an already committed stream keeps beating.
	if !jsonFallback || jsonAsSSE {
		resumeGeminiPreOutputKeepalive(c, resp)
	}
	upstreamBody, err := geminiNativeStreamReader(c, resp, s.cfg)
	if err != nil {
		var empty *geminiEmptyUpstreamResponseError
		if errors.As(err, &empty) {
			return nil, s.geminiEmptyResponseFailoverError(c, resp, account, true, upstreamRequestID)
		}
		var signal *geminiUpstreamResponseSignalError
		if errors.As(err, &signal) {
			if failover := s.geminiResponseSignalFailoverError(c, resp, account, signal.signal, true, upstreamRequestID); failover != nil {
				return nil, failover
			}
		}
		var syntax *json.SyntaxError
		if errors.As(err, &syntax) {
			err = geminiProtocolMismatch()
		}
		var conversion *apicompat.UpstreamConversionError
		if errors.As(err, &conversion) {
			err = writeGeminiCompatConversionError(c, resp, PreOutputProtocolGemini, err)
		}
		return nil, err
	}
	reader := bufio.NewReader(upstreamBody)
	output := &geminiNativeStreamWriter{c: c, resp: resp}
	heartbeat := newGeminiStreamHeartbeat(c, resp, PreOutputProtocolGemini)
	usage := &ClaudeUsage{}
	observer := upstreamResponseModelObserverFromContext(c)
	if observer == nil {
		observer = beginUpstreamResponseModelObservation(c)
	}
	var firstTokenMs *int
	defer func() {
		var conversion *apicompat.UpstreamConversionError
		if errors.As(retErr, &conversion) {
			result = &geminiNativeStreamResult{usage: usage, firstTokenMs: firstTokenMs}
			retErr = writeGeminiCompatConversionError(c, resp, PreOutputProtocolGemini, retErr)
		}
	}()

	var best geminiResponseSignal
	sawDataEvent := false
	sawSemanticOutput := false
	sawPromptFeedback := false
	stopAfterErrorFrame := false
	fallback := &geminiSSEFallbackBody{}

	for {
		line, err := heartbeat.readLine(reader, output.betweenEvents)
		if len(line) > 0 {
			trimmed := strings.TrimRight(line, "\r\n")
			if strings.HasPrefix(trimmed, "data:") {
				payload := strings.TrimSpace(strings.TrimPrefix(trimmed, "data:"))
				if guardErr := observeGeminiStreamWithShadow(shadow, resp, account, []byte(payload), firstTokenMs != nil); guardErr != nil {
					return nil, guardErr
				}
				if isGeminiEmptySSEPayload([]byte(payload)) {
					if errors.Is(err, io.EOF) {
						break
					}
					if err != nil {
						return nil, err
					}
					continue
				}
				// Keepalive / done markers
				if payload == "" || payload == "[DONE]" {
					if payload == "[DONE]" && !geminiAttemptOf(resp).semanticOutputStarted() {
						if errors.Is(err, io.EOF) {
							break
						}
						if err != nil {
							return nil, err
						}
						continue
					}
					if err := output.write(line); err != nil {
						return nil, err
					}
				} else {
					var rawToWrite string
					rawToWrite = payload

					var rawBytes []byte
					if isOAuth {
						innerBytes, err := unwrapGeminiResponse([]byte(payload))
						if err == nil {
							rawToWrite = string(innerBytes)
							rawBytes = innerBytes
						}
					} else {
						rawBytes = []byte(payload)
					}

					sawDataEvent = true
					sawSemanticOutput = sawSemanticOutput || geminiResponseHasSemanticOutput(rawBytes)
					sawPromptFeedback = sawPromptFeedback || geminiResponseHasPromptFeedback(rawBytes)
					if sig, ok := detectGeminiResponseSignal(rawBytes); ok && sig.Kind > best.Kind {
						best = sig
					}
					if best.Kind == geminiSignalError {
						if failover := s.geminiResponseSignalFailoverError(c, resp, account, best, true, upstreamRequestID); failover != nil {
							return nil, failover
						}
						if !geminiResponseHasClientOutput(c) {
							return nil, s.writeGeminiResponseSignalError(c, account, best, true, upstreamRequestID, PreOutputProtocolGemini)
						}
						stopAfterErrorFrame = true
					}
					if u := extractGeminiUsage(rawBytes); u != nil {
						usage = u
					}
					observer.ObserveGemini(rawBytes)
					observeGeminiImageOutputs(c, rawBytes)

					if firstTokenMs == nil && geminiStreamMayWrite(resp) {
						ms := int(time.Since(startTime).Milliseconds())
						firstTokenMs = &ms
					}

					if isOAuth {
						// SSE format requires double newline (\n\n) to separate events
						line = fmt.Sprintf("data: %s\n\n", rawToWrite)
					}
					if err := output.write(line); err != nil {
						return nil, err
					}
					if stopAfterErrorFrame {
						if err := output.write("\n"); err != nil {
							return nil, err
						}
						break
					}
				}
			} else {
				if geminiForeignSSELine(line) {
					return nil, geminiProtocolMismatch()
				}
				if !jsonFallback || jsonAsSSE || !sawDataEvent {
					// Some relays omit the media type and return a JSON document for a stream.
					// Validate the complete bounded document before committing its first byte.
					value := strings.TrimSpace(trimmed)
					if !sawDataEvent && (strings.HasPrefix(value, "{") || strings.HasPrefix(value, "[")) {
						raw, readErr := ReadUpstreamResponseBody(io.MultiReader(strings.NewReader(line), reader), s.cfg, c, openAITooLargeError)
						if readErr != nil {
							return nil, readErr
						}
						if err := validateGeminiResponseProtocol(raw); err != nil {
							return nil, err
						}
						if err := observeGeminiJSONResponse(resp, raw); err != nil {
							return nil, err
						}
						sawSemanticOutput = geminiResponseHasSemanticOutput(raw)
						sawPromptFeedback = geminiResponseHasPromptFeedback(raw)
						if sig, ok := detectGeminiResponseSignalInBody(raw); ok {
							best = sig
						}
						if best.Kind == geminiSignalError {
							if failover := s.geminiResponseSignalFailoverError(c, resp, account, best, true, upstreamRequestID); failover != nil {
								return nil, failover
							}
							return nil, s.writeGeminiResponseSignalError(c, account, best, true, upstreamRequestID, PreOutputProtocolGemini)
						}
						if !sawSemanticOutput && !sawPromptFeedback && best.Kind == geminiSignalNone {
							return nil, s.geminiEmptyResponseFailoverError(c, resp, account, true, upstreamRequestID)
						}
						shadowResponse := *resp
						shadowResponse.Header = resp.Header.Clone()
						shadowResponse.Header.Set("Content-Type", "application/json")
						shadowResponse.Body = io.NopCloser(bytes.NewReader(raw))
						if PreOutputKeepaliveCommitted(c) {
							frames, err := geminiJSONStreamReader(c, &shadowResponse, s.cfg)
							if err != nil {
								return nil, err
							}
							reader = bufio.NewReader(frames)
							continue
						}
						c.Header("Content-Type", "application/json")
						geminiAttemptOf(resp).observeFacts(raw, "json")
						observer.ObserveGemini(raw)
						observeGeminiImageOutputs(c, raw)
						if u := extractGeminiUsage(raw); u != nil {
							usage = u
						}
						fallback.AddLine(string(raw))
						if err := output.write(string(raw)); err != nil {
							return nil, err
						}
						break
					}
					field, _, _ := strings.Cut(trimmed, ":")
					if value != "" && field != "" && field != "id" && field != "retry" && field != "event" {
						return nil, geminiProtocolMismatch()
					}
					if !sawDataEvent {
						if output.pending.Len()+len(line) > ssePendingLimit {
							return nil, geminiProtocolMismatch()
						}
						_, _ = output.pending.WriteString(line)
						if errors.Is(err, io.EOF) {
							break
						}
						if err != nil {
							return nil, err
						}
						continue
					}
				}
				if !sawDataEvent {
					fallback.AddLine(trimmed)
				}
				if err := output.write(line); err != nil {
					return nil, err
				}
			}
		}

		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
	}

	if err := completeGeminiResponse(resp, nil); err != nil {
		return nil, err
	}
	if best.Kind == geminiSignalError {
		if failover := s.geminiResponseSignalFailoverError(c, resp, account, best, true, upstreamRequestID); failover != nil {
			return nil, failover
		}
	}
	if !sawSemanticOutput && !sawPromptFeedback && !geminiAttemptOf(resp).usageObserved() && best.Kind == geminiSignalNone {
		return nil, s.geminiEmptyResponseFailoverError(c, resp, account, true, upstreamRequestID)
	}
	if err := output.flush(); err != nil {
		return nil, err
	}
	s.finalizeGeminiSSESignal(c, account, true, upstreamRequestID, best, sawDataEvent, fallback)

	// Observation only: what the reader itself established (a JSON answer
	// the reader passed through without reading it establishes nothing).
	finished, content := geminiAttemptOf(resp).opaqueDelivery()
	return &geminiNativeStreamResult{usage: usage, firstTokenMs: firstTokenMs, terminal: finished, relayed: content}, nil
}

// ForwardAIStudioGET forwards a GET request to AI Studio (generativelanguage.googleapis.com) for
// endpoints like /v1beta/models and /v1beta/models/{model}.
//
// This is used to support Gemini SDKs that call models listing endpoints before generation.
func (s *GeminiMessagesCompatService) ForwardAIStudioGET(ctx context.Context, account *Account, path string) (*UpstreamHTTPResult, error) {
	if account == nil {
		return nil, errors.New("account is nil")
	}
	// path 会被直接拼到上游 base URL 后面，因此按路径护栏逐片段校验，
	// 见 upstream_path_guard.go。
	sanitizedPath, ok := sanitizedUpstreamPathSuffix(path)
	if !ok || sanitizedPath == "" {
		return nil, errors.New("invalid path")
	}
	path = sanitizedPath

	baseURL := account.GetGeminiBaseURL(geminicli.AIStudioBaseURL)
	normalizedBaseURL, err := s.validateUpstreamBaseURL(baseURL)
	if err != nil {
		return nil, err
	}
	fullURL := strings.TrimRight(normalizedBaseURL, "/") + path

	var proxyURL string
	if account.ProxyID != nil && account.Proxy != nil {
		proxyURL = account.Proxy.URL()
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fullURL, nil)
	if err != nil {
		return nil, err
	}

	switch account.Type {
	case AccountTypeAPIKey:
		apiKey := strings.TrimSpace(account.GetCredential("api_key"))
		if apiKey == "" {
			return nil, errors.New("gemini api_key not configured")
		}
		req.Header.Set("x-goog-api-key", apiKey)
	case AccountTypeOAuth:
		if s.tokenProvider == nil {
			return nil, errors.New("gemini token provider not configured")
		}
		accessToken, err := s.tokenProvider.GetAccessToken(ctx, account)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+accessToken)
	default:
		return nil, fmt.Errorf("unsupported account type: %s", account.Type)
	}

	resp, err := s.httpUpstream.Do(req, proxyURL, account.ID, account.Concurrency)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	wwwAuthenticate := resp.Header.Get("Www-Authenticate")
	filteredHeaders := responseheaders.FilterHeaders(resp.Header, s.responseHeaderFilter)
	if wwwAuthenticate != "" {
		filteredHeaders.Set("Www-Authenticate", wwwAuthenticate)
	}
	return &UpstreamHTTPResult{
		StatusCode: resp.StatusCode,
		Headers:    filteredHeaders,
		Body:       body,
	}, nil
}

// unwrapGeminiResponse 解包 Gemini OAuth 响应中的 response 字段
// 使用 gjson 零拷贝提取，避免完整 Unmarshal+Marshal
func unwrapGeminiResponse(raw []byte) ([]byte, error) {
	result := gjson.GetBytes(raw, "response")
	if result.Exists() && result.Type == gjson.JSON {
		return []byte(result.Raw), nil
	}
	return raw, nil
}

func convertGeminiToClaudeMessage(geminiResp map[string]any, originalModel string, rawData []byte, includeInlineData bool, opts ...apicompat.ConversionOptions) (map[string]any, *ClaudeUsage, error) {
	usage := extractGeminiUsage(rawData)
	if usage == nil {
		usage = &ClaudeUsage{}
	}

	parts := extractGeminiParts(geminiResp)
	sawToolUse := false
	for _, part := range parts {
		_, isTool := part["functionCall"].(map[string]any)
		sawToolUse = sawToolUse || isTool
	}
	stopReason, err := projectGeminiCompatTerminal(geminiResp, "anthropic", sawToolUse, opts...)
	if err != nil {
		return nil, usage, err
	}
	contentBlocks := make([]any, 0)
	if candidates, ok := geminiResp["candidates"].([]any); ok && len(candidates) > 0 {
		if cand, ok := candidates[0].(map[string]any); ok {
			if content, ok := cand["content"].(map[string]any); ok {
				if parts, ok := content["parts"].([]any); ok {
					for _, part := range parts {
						pm, ok := part.(map[string]any)
						if !ok {
							continue
						}
						if text, ok := pm["text"].(string); ok && text != "" {
							blockType, textField := "text", "text"
							if thought, _ := pm["thought"].(bool); thought {
								blockType, textField = "thinking", "thinking"
							}
							block := map[string]any{"type": blockType, textField: text}
							if blockType == "thinking" {
								signature, _ := pm["thoughtSignature"].(string)
								block["signature"] = signature
							}
							contentBlocks = append(contentBlocks, block)
						}
						if inlineData, ok := pm["inlineData"].(map[string]any); includeInlineData && ok {
							mimeType, _ := inlineData["mimeType"].(string)
							data, _ := inlineData["data"].(string)
							if isGeminiInlineImageMIMEType(mimeType) && isValidBase64(data) {
								contentBlocks = append(contentBlocks, map[string]any{
									"type": "text",
									"text": fmt.Sprintf("![image](data:%s;base64,%s)", mimeType, data),
								})
							}
						}
						if fc, ok := pm["functionCall"].(map[string]any); ok {
							name, _ := fc["name"].(string)
							if strings.TrimSpace(name) == "" {
								name = "tool"
							}
							args := fc["args"]
							if stopReason == "tool_use" {
								raw := geminiFunctionCallArguments(fc)
								if err := apicompat.ValidateToolArguments("function", raw, true, false); err != nil {
									return nil, usage, err
								}
								if err := decodeOpenAIJSONUseNumber([]byte(raw), &args); err != nil {
									return nil, usage, err
								}
							}
							toolBlock := geminiToolUseBlock(fc, name, args)
							if signature, _ := pm["thoughtSignature"].(string); signature != "" {
								toolBlock["signature"] = signature
							}
							contentBlocks = append(contentBlocks, toolBlock)
						}
					}
				}
			}
		}
	}

	resp := map[string]any{
		"id":            generateAnthropicMsgID(),
		"type":          "message",
		"role":          "assistant",
		"model":         originalModel,
		"content":       contentBlocks,
		"stop_reason":   stopReason,
		"stop_sequence": nil,
		"usage": map[string]any{
			"input_tokens":  usage.InputTokens,
			"output_tokens": usage.OutputTokens,
		},
	}

	return resp, usage, nil
}

func isGeminiInlineImageMIMEType(mimeType string) bool {
	switch mimeType {
	case "image/gif", "image/jpeg", "image/png", "image/webp":
		return true
	default:
		return false
	}
}

func isValidBase64(data string) bool {
	if data == "" {
		return false
	}
	_, err := base64.StdEncoding.DecodeString(data)
	return err == nil
}

func extractGeminiUsage(data []byte) *ClaudeUsage {
	usage := gjson.GetBytes(data, "usageMetadata")
	if !usage.Exists() {
		return nil
	}
	prompt, promptPresent := geminiUsageCount(usage.Get("promptTokenCount"))
	cand, candPresent := geminiUsageCount(usage.Get("candidatesTokenCount"))
	cached, cachedPresent := geminiUsageCount(usage.Get("cachedContentTokenCount"))
	thoughts, thoughtsPresent := geminiUsageCount(usage.Get("thoughtsTokenCount"))

	// 从 candidatesTokensDetails 提取 IMAGE 模态 token 数
	imageTokens := 0
	candidateDetails := usage.Get("candidatesTokensDetails")
	if candidateDetails.Exists() {
		candidateDetails.ForEach(func(_, detail gjson.Result) bool {
			if detail.Get("modality").String() == "IMAGE" {
				imageTokens = int(detail.Get("tokenCount").Int())
				return false
			}
			return true
		})
	}

	// 注意：Gemini 的 promptTokenCount 包含 cachedContentTokenCount，
	// 但 Claude 的 input_tokens 不包含 cache_read_input_tokens，需要减去
	result := &ClaudeUsage{
		InputTokens:                 max(prompt-cached, 0),
		OutputTokens:                cand + thoughts,
		CacheReadInputTokens:        cached,
		ImageOutputTokens:           imageTokens,
		InputTokensPresent:          promptPresent,
		OutputTokensPresent:         candPresent || thoughtsPresent,
		CacheReadInputTokensPresent: cachedPresent,
		UsageIncomplete:             !promptPresent || !candPresent,
		UsageInconsistent:           promptPresent && cachedPresent && cached > prompt,
	}
	if promptPresent {
		result.RawPromptTokens = &prompt
	}
	if cachedPresent {
		result.RawCacheReadTokens = &cached
	}
	return result
}

func geminiUsageCount(value gjson.Result) (int, bool) {
	count, err := strconv.Atoi(value.Raw)
	if value.Type != gjson.Number || err != nil || count < 0 {
		return 0, false
	}
	return count, true
}

// Gemini sends cumulative counters, sometimes on separate frames. Retain the
// last observed value of each counter, including an explicit correction to zero.
// Keep candidates and thoughts separate so repeated metadata never adds twice.
type geminiUsageAccumulator struct {
	fields map[string]json.RawMessage
}

func (a *geminiUsageAccumulator) merge(data []byte) *ClaudeUsage {
	metadata := gjson.GetBytes(data, "usageMetadata")
	if !metadata.Exists() {
		return nil
	}
	if a.fields == nil {
		a.fields = make(map[string]json.RawMessage)
	}
	for _, field := range []string{"promptTokenCount", "cachedContentTokenCount", "candidatesTokenCount", "thoughtsTokenCount"} {
		value := metadata.Get(field)
		if _, present := geminiUsageCount(value); present {
			a.fields[field] = json.RawMessage(value.Raw)
		}
	}
	if details := metadata.Get("candidatesTokensDetails"); details.IsArray() {
		a.fields["candidatesTokensDetails"] = json.RawMessage(details.Raw)
	}
	raw, _ := json.Marshal(map[string]any{"usageMetadata": a.fields})
	return extractGeminiUsage(raw)
}

func asInt(v any) (int, bool) {
	switch t := v.(type) {
	case float64:
		return int(t), true
	case int:
		return t, true
	case int64:
		return int(t), true
	case json.Number:
		i, err := t.Int64()
		if err != nil {
			return 0, false
		}
		return int(i), true
	default:
		return 0, false
	}
}

func (s *GeminiMessagesCompatService) handleGeminiUpstreamError(ctx context.Context, account *Account, statusCode int, headers http.Header, body []byte, requestedModel ...string) {
	s.handleGeminiUpstreamErrorForAction(ctx, account, statusCode, headers, body, true, requestedModel...)
}

func (s *GeminiMessagesCompatService) handleGeminiUpstreamErrorForAction(ctx context.Context, account *Account, statusCode int, headers http.Header, body []byte, inference bool, requestedModel ...string) {
	// 遵守自定义错误码策略：未命中则跳过所有限流处理
	if !account.ShouldHandleErrorCode(statusCode) {
		return
	}
	result := classifyUpstreamHTTP(statusCode, headers, body, "")
	if inference {
		result = classifyInferenceUpstreamHTTP(statusCode, headers, body, "")
	}
	if s.rateLimitService != nil && (statusCode == 401 || statusCode == 402 || statusCode == 403 || statusCode >= 500 || statusCode == 408 ||
		result.Category == resilience.CategoryBalance || result.Category == resilience.CategoryModelUnsupported ||
		(statusCode == http.StatusPaymentRequired && result.Category == resilience.CategoryAuth && result.Reason == "deactivated_workspace")) {
		s.rateLimitService.handleUpstreamError(ctx, account, statusCode, headers, body, inference, requestedModel...)
		return
	}
	if statusCode != 429 {
		return
	}
	// 池模式账号不写账号级限流：账号留在池内，由 failover / 同号重试消化 429。
	// 自定义错误码优先级高于池模式，开启后仍按其命中结果标记。
	if account.IsPoolMode() && !account.IsCustomErrorCodesEnabled() {
		return
	}

	if account.IsGeminiThirdPartyAPIKey() {
		if result.Category == resilience.CategoryClientError || result.Category == resilience.CategoryUpstreamRequestRestriction {
			return
		}
		s.handleGeminiRelay429(ctx, account, headers, body, firstRequestedModel(requestedModel))
		return
	}

	oauthType := account.GeminiOAuthType()
	tierID := account.GeminiTierID()
	projectID := strings.TrimSpace(account.GetCredential("project_id"))
	isCodeAssist := account.IsGeminiCodeAssist()

	resetAt := ParseGeminiRateLimitResetTime(body)
	if resetAt == nil {
		// 根据账号类型使用不同的默认重置时间
		var ra time.Time
		if isCodeAssist || oauthType == "google_one" {
			// Gemini CLI / Google One: fallback cooldown by tier
			cooldown := geminiCooldownForTier(tierID)
			if s.rateLimitService != nil {
				cooldown = s.rateLimitService.GeminiCooldown(ctx, account)
			}
			ra = time.Now().Add(cooldown)
			if isCodeAssist {
				logger.LegacyPrintf("service.gemini_messages_compat", "[Gemini 429] Account %d (Code Assist, tier=%s, project=%s) rate limited, cooldown=%v", account.ID, tierID, projectID, time.Until(ra).Truncate(time.Second))
			} else {
				logger.LegacyPrintf("service.gemini_messages_compat", "[Gemini 429] Account %d (Google One OAuth, tier=%s, project=%s) rate limited, cooldown=%v", account.ID, tierID, projectID, time.Until(ra).Truncate(time.Second))
			}
		} else if account.IsVertexServiceAccount() {
			// Vertex 按量付费：短窗限速，无每日配额，短冷却后即可恢复
			ra = time.Now().Add(geminiVertexFallbackCooldown)
			logger.LegacyPrintf("service.gemini_messages_compat", "[Gemini 429] Account %d (Vertex service account, project=%s) rate limited, cooldown=%v", account.ID, projectID, time.Until(ra).Truncate(time.Second))
		} else {
			// API Key / AI Studio OAuth: PST 午夜
			if ts := nextGeminiDailyResetUnix(); ts != nil {
				ra = time.Unix(*ts, 0)
				logger.LegacyPrintf("service.gemini_messages_compat", "[Gemini 429] Account %d (API Key/AI Studio, type=%s) rate limited, reset at PST midnight (%v)", account.ID, account.Type, ra)
			} else {
				// 兜底：5 分钟
				ra = time.Now().Add(5 * time.Minute)
				logger.LegacyPrintf("service.gemini_messages_compat", "[Gemini 429] Account %d rate limited, fallback to 5min", account.ID)
			}
		}
		_ = s.accountRepo.SetRateLimited(ctx, account.ID, ra)
		return
	}

	// 使用解析到的重置时间
	resetTime := time.Unix(*resetAt, 0)
	_ = s.accountRepo.SetRateLimited(ctx, account.ID, resetTime)
	logger.LegacyPrintf("service.gemini_messages_compat", "[Gemini 429] Account %d rate limited until %v (oauth_type=%s, tier=%s)",
		account.ID, resetTime, oauthType, tierID)
}

// ParseGeminiRateLimitResetTime 解析 Gemini 格式的 429 响应，返回重置时间的 Unix 时间戳
func ParseGeminiRateLimitResetTime(body []byte) *int64 {
	// 第一阶段：gjson 结构化提取
	errMsg := gjson.GetBytes(body, "error.message").String()
	if looksLikeGeminiDailyQuota(errMsg) {
		if ts := nextGeminiDailyResetUnix(); ts != nil {
			return ts
		}
	}

	// 遍历 error.details 查找 quotaResetDelay（AI Studio）或 RetryInfo.retryDelay（Vertex）
	var found *int64
	gjson.GetBytes(body, "error.details").ForEach(func(_, detail gjson.Result) bool {
		if v := detail.Get("metadata.quotaResetDelay").String(); v != "" {
			if dur, err := time.ParseDuration(v); err == nil {
				// Use ceil to avoid undercounting fractional seconds (e.g. 10.1s should not become 10s),
				// which can affect scheduling decisions around thresholds (like 10s).
				ts := time.Now().Unix() + int64(math.Ceil(dur.Seconds()))
				found = &ts
				return false
			}
			return true
		}
		// Vertex 标准错误格式：google.rpc.RetryInfo.retryDelay（"39s" / "1.5s"）
		if detail.Get("@type").String() == geminiRetryInfoTypeURL {
			if dur, err := time.ParseDuration(detail.Get("retryDelay").String()); err == nil && dur > 0 {
				if dur > geminiRetryInfoMaxDelay {
					dur = geminiRetryInfoMaxDelay
				}
				ts := time.Now().Unix() + int64(math.Ceil(dur.Seconds()))
				found = &ts
				return false
			}
		}
		return true
	})
	if found != nil {
		return found
	}

	// 第二阶段：regex 回退匹配 "Please retry in Xs"
	matches := retryInRegex.FindStringSubmatch(string(body))
	if len(matches) == 2 {
		if dur, err := time.ParseDuration(matches[1] + "s"); err == nil {
			ts := time.Now().Unix() + int64(math.Ceil(dur.Seconds()))
			return &ts
		}
	}

	return nil
}

func looksLikeGeminiDailyQuota(message string) bool {
	m := strings.ToLower(message)
	if strings.Contains(m, "per day") || strings.Contains(m, "requests per day") || strings.Contains(m, "quota") && strings.Contains(m, "per day") {
		return true
	}
	return false
}

func nextGeminiDailyResetUnix() *int64 {
	reset := geminiDailyResetTime(time.Now())
	ts := reset.Unix()
	return &ts
}

func extractGeminiFinishReason(geminiResp map[string]any) string {
	if candidates, ok := geminiResp["candidates"].([]any); ok && len(candidates) > 0 {
		if cand, ok := candidates[0].(map[string]any); ok {
			if fr, ok := cand["finishReason"].(string); ok {
				return fr
			}
		}
	}
	return ""
}

func extractGeminiParts(geminiResp map[string]any) []map[string]any {
	if candidates, ok := geminiResp["candidates"].([]any); ok && len(candidates) > 0 {
		if cand, ok := candidates[0].(map[string]any); ok {
			if content, ok := cand["content"].(map[string]any); ok {
				if partsAny, ok := content["parts"].([]any); ok && len(partsAny) > 0 {
					out := make([]map[string]any, 0, len(partsAny))
					for _, p := range partsAny {
						pm, ok := p.(map[string]any)
						if !ok {
							continue
						}
						out = append(out, pm)
					}
					return out
				}
			}
		}
	}
	return nil
}

func computeGeminiTextDelta(seen, incoming string) (delta, newSeen string) {
	incoming = strings.TrimSuffix(incoming, "\u0000")
	if incoming == "" {
		return "", seen
	}

	// Cumulative mode: incoming contains full text so far.
	if strings.HasPrefix(incoming, seen) {
		return strings.TrimPrefix(incoming, seen), incoming
	}
	// Duplicate/rewind: ignore.
	if strings.HasPrefix(seen, incoming) {
		return "", seen
	}
	// Delta mode: treat incoming as incremental chunk.
	return incoming, seen + incoming
}

func mapGeminiFinishReasonToClaudeStopReason(finishReason string, opts ...apicompat.ConversionOptions) (string, error) {
	_, reason, mapped, err := apicompat.ProjectTerminalWithMapping("gemini", "anthropic", "", finishReason, false, false)
	if mapped && len(opts) > 0 {
		recordGeminiConversion(opts[0], "candidates[0].finishReason", "map")
	}
	return reason, err
}

func projectGeminiCompatTerminal(response map[string]any, target string, tools bool, opts ...apicompat.ConversionOptions) (string, error) {
	reason := extractGeminiFinishReason(response)
	if feedback, ok := response["promptFeedback"].(map[string]any); ok && feedback["blockReason"] != nil && feedback["blockReason"] != "" {
		reason = "SAFETY"
	}
	if target == "anthropic" && !tools {
		return mapGeminiFinishReasonToClaudeStopReason(reason, opts...)
	}
	_, projected, mapped, err := apicompat.ProjectTerminalWithMapping("gemini", target, "", reason, tools, false)
	if mapped && len(opts) > 0 {
		recordGeminiConversion(opts[0], "candidates[0].finishReason", "map")
	}
	return projected, err
}

func geminiFunctionCallArguments(call map[string]any) string {
	if _, present := call["args"]; !present {
		return "{}"
	}
	if args, ok := call["args"].(string); ok {
		return args
	}
	raw, _ := json.Marshal(call["args"])
	return string(raw)
}

func writeGeminiCompatConversionError(c *gin.Context, resp *http.Response, protocol string, err error) error {
	if failover := geminiProtocolMismatchFailoverError(c, resp, err); failover != nil {
		return failover
	}
	errType := "server_error"
	if protocol == PreOutputProtocolAnthropic {
		errType = "api_error"
	}
	writeUpstreamConversionError(c, resp, "gemini", protocol, errType, "", conversionErrorText(err), err)
	return err
}

func convertClaudeMessagesToGeminiGenerateContent(body []byte) ([]byte, error) {
	return convertClaudeMessagesToGeminiGenerateContentWithOptions(body, geminiContentOptions{})
}

func convertClaudeMessagesToGeminiGenerateContentWithOptions(body []byte, opts geminiContentOptions) ([]byte, error) {
	var req map[string]any
	if err := decodeOpenAIJSONUseNumber(body, &req); err != nil {
		return nil, err
	}

	toolUseIDToName := make(map[string]string)

	systemText := extractClaudeSystemText(req["system"])
	contents, err := convertClaudeMessagesToGeminiContents(req["messages"], toolUseIDToName, opts)
	if err != nil {
		return nil, err
	}

	out := make(map[string]any)
	if systemText != "" {
		out["systemInstruction"] = map[string]any{
			"parts": []any{map[string]any{"text": systemText}},
		}
	}
	out["contents"] = contents

	if tools := convertClaudeToolsToGeminiTools(req["tools"]); tools != nil {
		out["tools"] = tools
	}

	generationConfig := convertClaudeGenerationConfig(req)
	if generationConfig != nil {
		out["generationConfig"] = generationConfig
	}

	encoded, err := json.Marshal(out)
	if err != nil {
		return nil, err
	}
	return preserveGeminiToolJSONSchemas(body, encoded, opts.conversion)
}

func extractClaudeSystemText(system any) string {
	switch v := system.(type) {
	case string:
		return strings.TrimSpace(v)
	case []any:
		var parts []string
		for _, p := range v {
			pm, ok := p.(map[string]any)
			if !ok {
				continue
			}
			if t, _ := pm["type"].(string); t != "text" {
				continue
			}
			if text, ok := pm["text"].(string); ok && strings.TrimSpace(text) != "" {
				parts = append(parts, text)
			}
		}
		return strings.TrimSpace(strings.Join(parts, "\n"))
	default:
		return ""
	}
}

func convertClaudeMessagesToGeminiContents(messages any, toolUseIDToName map[string]string, opts geminiContentOptions) ([]any, error) {
	arr, ok := messages.([]any)
	if !ok {
		return nil, errors.New("messages must be an array")
	}

	out := make([]any, 0, len(arr))
	for messageIndex, m := range arr {
		mm, ok := m.(map[string]any)
		if !ok {
			continue
		}
		role, _ := mm["role"].(string)
		role = strings.ToLower(strings.TrimSpace(role))
		gRole := "user"
		if role == "assistant" {
			gRole = "model"
		}

		parts := make([]any, 0)
		switch content := mm["content"].(type) {
		case string:
			// 字符串形式的 content，保留所有内容（包括空白）
			parts = append(parts, map[string]any{"text": content})
		case []any:
			// 如果只有一个 block，不过滤空白（让上游 API 报错）
			singleBlock := len(content) == 1

			var firstCall map[string]any
			var unknownCount int
			for blockIndex, block := range content {
				bm, ok := block.(map[string]any)
				if !ok {
					continue
				}
				bt, _ := bm["type"].(string)
				switch bt {
				case "text":
					if text, ok := bm["text"].(string); ok {
						// 单个 block 时保留所有内容（包括空白）
						// 多个 blocks 时过滤掉空白
						if singleBlock || strings.TrimSpace(text) != "" {
							parts = append(parts, map[string]any{"text": text})
						}
					}
				case "tool_use":
					id, _ := bm["id"].(string)
					name, _ := bm["name"].(string)
					if strings.TrimSpace(id) != "" && strings.TrimSpace(name) != "" {
						toolUseIDToName[id] = name
					}
					call := map[string]any{"name": name, "args": bm["input"]}
					if opts.ToolResponseMedia && id != "" {
						call["id"] = id
					}
					toolPart := map[string]any{"functionCall": call}
					if signature, _ := bm["signature"].(string); strings.TrimSpace(signature) != "" {
						toolPart["thoughtSignature"] = signature
					}
					if firstCall == nil {
						firstCall = toolPart
					}
					parts = append(parts, toolPart)
				case "document":
					part, err := geminiDocumentPart(bm, opts, fmt.Sprintf("messages[%d].content[%d]", messageIndex, blockIndex))
					if err != nil {
						return nil, err
					}
					for _, key := range []string{"title", "context"} {
						if s, ok := bm[key].(string); ok && s != "" {
							parts = append(parts, map[string]any{"text": s})
						}
					}
					parts = append(parts, part)
				case "tool_result":
					id, _ := bm["tool_use_id"].(string)
					part, err := geminiToolResultPart(bm, toolUseIDToName[id], opts, fmt.Sprintf("messages[%d].content[%d]", messageIndex, blockIndex))
					if err != nil {
						return nil, err
					}
					parts = append(parts, part)
				case "image":
					if src, ok := bm["source"].(map[string]any); ok {
						if srcType, _ := src["type"].(string); srcType == "base64" {
							mediaType, _ := src["media_type"].(string)
							data, _ := src["data"].(string)
							if mediaType != "" && data != "" {
								parts = append(parts, map[string]any{
									"inlineData": map[string]any{
										"mimeType": mediaType,
										"data":     data,
									},
								})
							}
						} else if srcType == "url" && opts.URLImages {
							if part := geminiURLImagePart(src); part != nil {
								parts = append(parts, part)
							}
						}
					}
				default:
					if b, err := json.Marshal(bm); err == nil {
						parts = append(parts, map[string]any{"text": string(b)})
						unknownCount++
					}
				}
			}
			// Preserve the legacy first-call bytes while the group uses the
			// compatibility path. Provenance groups finalize after conversion.
			if !opts.noSentinel && firstCall != nil && firstCall["thoughtSignature"] == nil {
				firstCall["thoughtSignature"] = geminiDummyThoughtSignature
				if opts.changes != nil {
					opts.changes.sentinels++
				}
			}
			if opts.changes != nil {
				opts.changes.legacyBlocks += unknownCount
			}
		default:
			// ignore
		}

		out = append(out, map[string]any{
			"role":  gRole,
			"parts": parts,
		})
	}
	return out, nil
}

func convertClaudeToolsToGeminiTools(tools any) []any {
	arr, ok := tools.([]any)
	if !ok || len(arr) == 0 {
		return nil
	}

	hasWebSearch := false
	funcDecls := make([]any, 0, len(arr))
	for _, t := range arr {
		tm, ok := t.(map[string]any)
		if !ok {
			continue
		}
		if isClaudeWebSearchToolMap(tm) {
			hasWebSearch = true
			continue
		}

		var name, desc string
		var params any

		// 检查是否为 custom 类型工具 (MCP)
		toolType, _ := tm["type"].(string)
		if toolType == "custom" {
			// Custom 格式: 从 custom 字段获取 description 和 input_schema
			custom, ok := tm["custom"].(map[string]any)
			if !ok {
				if tm["input_schema"] == nil {
					continue
				}
				custom = tm
			}
			name, _ = tm["name"].(string)
			desc, _ = custom["description"].(string)
			params = custom["input_schema"]
		} else {
			// 标准格式: 从顶层字段获取
			name, _ = tm["name"].(string)
			desc, _ = tm["description"].(string)
			params = tm["input_schema"]
		}

		if name == "" {
			continue
		}

		// 为 nil params 提供默认值
		if params == nil {
			params = map[string]any{
				"type":       "object",
				"properties": map[string]any{},
			}
		}
		// 清理 JSON Schema
		cleanedParams := cleanToolSchema(params)

		funcDecls = append(funcDecls, map[string]any{
			"name":        name,
			"description": desc,
			"parameters":  cleanedParams,
		})
	}

	out := make([]any, 0, 2)
	if len(funcDecls) > 0 {
		out = append(out, map[string]any{
			"functionDeclarations": funcDecls,
		})
	}
	if hasWebSearch {
		out = append(out, map[string]any{
			"googleSearch": map[string]any{},
		})
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func normalizeGeminiRequestForAIStudio(body []byte) []byte {
	if !json.Valid(body) {
		return body
	}
	tools := gjson.GetBytes(body, "tools")
	if !tools.IsArray() {
		return body
	}

	// Only rename the search declaration. Re-encoding the whole request through
	// float64 would change integers and raw schemas in generationConfig.
	normalized := body
	for index, tool := range tools.Array() {
		googleSearch := tool.Get("googleSearch")
		if !tool.IsObject() || !googleSearch.Exists() || tool.Get("google_search").Exists() {
			continue
		}
		prefix := fmt.Sprintf("tools.%d.", index)
		var err error
		normalized, err = sjson.SetRawBytes(normalized, prefix+"google_search", []byte(googleSearch.Raw))
		if err != nil {
			return body
		}
		normalized, err = sjson.DeleteBytes(normalized, prefix+"googleSearch")
		if err != nil {
			return body
		}
	}
	return normalized
}

func isClaudeWebSearchToolMap(tool map[string]any) bool {
	toolType, _ := tool["type"].(string)
	// A function named web_search is still a client-side function. This is
	// especially important for Chat Completions clients such as Hermes, whose
	// built-in runtime tools are represented as ordinary function tools.
	// Promote only explicitly typed server-side search tools to Gemini's
	// built-in googleSearch tool.
	return strings.HasPrefix(toolType, "web_search") || toolType == "google_search"
}

// cleanToolSchema 清理工具的 JSON Schema，移除 Gemini 不支持的字段
func cleanToolSchema(schema any) any {
	if schema == nil {
		return nil
	}

	switch v := schema.(type) {
	case map[string]any:
		cleaned := make(map[string]any)
		for key, value := range v {
			// Property names are user data, including names like "$ref" and "minLength".
			if properties, ok := value.(map[string]any); key == "properties" && ok {
				children := make(map[string]any, len(properties))
				for name, child := range properties {
					children[name] = cleanToolSchema(child)
				}
				cleaned[key] = children
				continue
			}
			// 跳过不支持的字段
			if key == "$schema" || key == "$id" || key == "$ref" ||
				key == "$defs" || key == "definitions" ||
				key == "additionalProperties" || key == "patternProperties" || key == "minLength" ||
				key == "maxLength" || key == "minItems" || key == "maxItems" || key == "exclusiveMinimum" ||
				key == "deprecated" {
				continue
			}
			// 递归清理嵌套对象
			cleaned[key] = cleanToolSchema(value)
		}
		if enum, ok := cleaned["enum"].([]any); ok {
			if normalized, ok := normalizeGeminiEnum(enum); ok {
				cleaned["enum"] = normalized
			} else {
				delete(cleaned, "enum")
			}
		}
		// 规范化 type 字段为大写
		if typeVal, ok := cleaned["type"].(string); ok {
			cleaned["type"] = strings.ToUpper(typeVal)
		} else if typeValues, ok := cleaned["type"].([]any); ok {
			for _, typeValue := range typeValues {
				typeName, ok := typeValue.(string)
				if ok && !strings.EqualFold(typeName, "null") {
					cleaned["type"] = strings.ToUpper(typeName)
					break
				}
			}
			if _, ok := cleaned["type"].([]any); ok {
				delete(cleaned, "type")
			}
		}
		if cleaned["type"] == "INTEGER" {
			if minimum, ok := incrementIntegralSchemaBound(v["exclusiveMinimum"]); ok {
				if existing, exists := cleaned["minimum"]; !exists || schemaNumberLess(existing, minimum) {
					cleaned["minimum"] = minimum
				}
			}
		}
		return cleaned
	case []any:
		cleaned := make([]any, len(v))
		for i, item := range v {
			cleaned[i] = cleanToolSchema(item)
		}
		return cleaned
	default:
		return v
	}
}

func normalizeGeminiEnum(values []any) ([]any, bool) {
	normalized := make([]any, len(values))
	for i, value := range values {
		if stringValue, ok := value.(string); ok {
			normalized[i] = stringValue
			continue
		}

		switch value.(type) {
		case nil, bool, float32, float64, int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64, json.Number:
			encoded, err := json.Marshal(value)
			if err != nil {
				return nil, false
			}
			normalized[i] = string(encoded)
		default:
			return nil, false
		}
	}
	return normalized, true
}

func incrementIntegralSchemaBound(value any) (any, bool) {
	switch v := value.(type) {
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) || v != math.Trunc(v) || v+1 <= v {
			return nil, false
		}
		return v + 1, true
	case int:
		if v == math.MaxInt {
			return nil, false
		}
		return v + 1, true
	case int64:
		if v == math.MaxInt64 {
			return nil, false
		}
		return v + 1, true
	case json.Number:
		i, err := v.Int64()
		if err != nil || i == math.MaxInt64 {
			return nil, false
		}
		return json.Number(fmt.Sprintf("%d", i+1)), true
	default:
		return nil, false
	}
}

func schemaNumberLess(left, right any) bool {
	leftNumber, leftOK := schemaNumberFloat64(left)
	rightNumber, rightOK := schemaNumberFloat64(right)
	return leftOK && rightOK && leftNumber < rightNumber
}

func schemaNumberFloat64(value any) (float64, bool) {
	switch v := value.(type) {
	case float64:
		return v, !math.IsNaN(v) && !math.IsInf(v, 0)
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case json.Number:
		n, err := v.Float64()
		return n, err == nil && !math.IsInf(n, 0)
	default:
		return 0, false
	}
}

func convertClaudeGenerationConfig(req map[string]any) map[string]any {
	out := make(map[string]any)
	if mt, ok := asInt(req["max_tokens"]); ok && mt > 0 {
		out["maxOutputTokens"] = mt
	}
	switch temp := req["temperature"].(type) {
	case float64, json.Number:
		out["temperature"] = temp
	}
	switch topP := req["top_p"].(type) {
	case float64, json.Number:
		out["topP"] = topP
	}
	if stopSeq, ok := req["stop_sequences"].([]any); ok && len(stopSeq) > 0 {
		out["stopSequences"] = stopSeq
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func (s *GeminiMessagesCompatService) extractImageInputSize(body []byte) string {
	var req struct {
		GenerationConfig *struct {
			ImageConfig *struct {
				ImageSize string `json:"imageSize"`
			} `json:"imageConfig"`
		} `json:"generationConfig"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		return ""
	}

	if req.GenerationConfig != nil && req.GenerationConfig.ImageConfig != nil {
		return strings.TrimSpace(req.GenerationConfig.ImageConfig.ImageSize)
	}

	return ""
}

package service

// Session identity, shared selection, quota admission and slot acquisition.

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/domain/schedquality"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai"
	"github.com/liulixin-lex/xy2api/internal/pkg/xai"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
)

const (
	openCodeSessionAffinityHeader = "X-Session-Affinity"
	openCodeSessionIDHeader       = "X-Session-Id"
	openCodeNativeSessionHeader   = "X-OpenCode-Session"
	codeBuddyConversationHeader   = "X-Conversation-ID"
)

var explicitOpenAIHeaderSessionNames = []string{
	"session-id",
	"session_id",
	"conversation_id",
	openCodeSessionAffinityHeader,
	openCodeSessionIDHeader,
	openCodeNativeSessionHeader,
	codeBuddyConversationHeader,
}

// explicitOpenAIHeaderSessionID resolves stable conversation identifiers sent
// by OpenAI-compatible clients. Keep this list limited to session-scoped
// fields: request/message IDs rotate every turn and would defeat sticky routing
// and upstream prompt caching.
func explicitOpenAIHeaderSessionID(c *gin.Context) string {
	if c == nil {
		return ""
	}

	for _, header := range explicitOpenAIHeaderSessionNames {
		if sessionID := strings.TrimSpace(c.GetHeader(header)); sessionID != "" {
			return sessionID
		}
	}
	return ""
}

// ExtractSessionID extracts the raw session ID from headers or body without hashing.
// Used by ForwardAsAnthropic to pass as prompt_cache_key for upstream cache.
func (s *OpenAIGatewayService) ExtractSessionID(c *gin.Context, body []byte) string {
	return explicitOpenAIRequestSessionID(c, body)
}

func explicitOpenAISessionID(c *gin.Context, body []byte) string {
	if c == nil {
		return ""
	}

	sessionID := explicitOpenAIHeaderSessionID(c)
	if sessionID == "" && len(body) > 0 {
		sessionID = strings.TrimSpace(openAIRequestPayloadView(body).Get("prompt_cache_key").String())
	}
	return sessionID
}

// openAIRequestPayloadView unwraps Responses WebSocket event envelopes while
// leaving ordinary HTTP objects untouched even when they contain a response
// field for another purpose.
func openAIRequestPayloadView(body []byte) gjson.Result {
	root := parseRawJSONView(body)
	eventType := strings.ToLower(strings.TrimSpace(root.Get("type").String()))
	if strings.HasPrefix(eventType, "response.") {
		if response := root.Get("response"); response.Exists() && response.IsObject() {
			return response
		}
	}
	return root
}

type openAISessionSource byte

const (
	openAISessionNone       openAISessionSource = 'n'
	openAISessionHeader     openAISessionSource = 'h'
	openAISessionGrokHeader openAISessionSource = 'g'
	openAISessionBody       openAISessionSource = 'b'
)

// explicitOpenAIRequestSession selects client-provided session evidence in
// ingress priority order. Keep the body value as sent on the wire.
func explicitOpenAIRequestSession(c *gin.Context, body []byte) (string, openAISessionSource) {
	if c == nil {
		return "", openAISessionNone
	}
	if session := explicitOpenAIHeaderSessionID(c); session != "" {
		return session, openAISessionHeader
	}
	if isGrokRequestContext(c) {
		if session := strings.TrimSpace(c.GetHeader(grokConversationIDHeader)); session != "" {
			return session, openAISessionGrokHeader
		}
	}
	if session := openAIRequestPayloadView(body).Get("prompt_cache_key").String(); strings.TrimSpace(session) != "" {
		return session, openAISessionBody
	}
	return "", openAISessionNone
}

// explicitOpenAIRequestSessionID uses the normalized sticky routing seed.
// Grok also accepts previous_response_id as a last-resort routing hint.
func explicitOpenAIRequestSessionID(c *gin.Context, body []byte) string {
	session, _ := explicitOpenAIRequestSessionIDWithSource(c, body)
	return session
}

// explicitOpenAIRequestSessionIDWithSource reports which routing input supplied the seed.
func explicitOpenAIRequestSessionIDWithSource(c *gin.Context, body []byte) (string, opaquestate.SessionSource) {
	session, source := explicitOpenAIRequestSession(c, body)
	switch source {
	case openAISessionHeader, openAISessionGrokHeader:
		return strings.TrimSpace(session), opaquestate.SessionHeader
	case openAISessionBody:
		return strings.TrimSpace(session), opaquestate.SessionBodyKey
	}
	if c != nil && isGrokRequestContext(c) && len(body) > 0 {
		if seed := grokPreviousResponseSessionSeed(body); seed != "" {
			return seed, opaquestate.SessionParentResponse
		}
	}
	return "", opaquestate.SessionNone
}

// grokPreviousResponseSessionSeed returns a stable sticky seed from a Responses
// previous_response_id. Only resp_* response ids are accepted; message ids and
// unknown shapes must not pin sticky routing or prompt-cache identity.
func grokPreviousResponseSessionSeed(body []byte) string {
	id := strings.TrimSpace(gjson.GetBytes(body, "previous_response_id").String())
	if id == "" {
		return ""
	}
	if ClassifyOpenAIPreviousResponseIDKind(id) != OpenAIPreviousResponseIDKindResponseID {
		return ""
	}
	// Namespace so content-derived seeds never collide with response ids.
	return "grok-prev-resp:" + id
}

func (s *OpenAIGatewayService) openAISessionHashesForSeed(c *gin.Context, body []byte, seed string) (current, legacy string) {
	seed = s.scopedOpenAISessionSeed(c, body, seed)
	current, legacy = deriveOpenAISessionHashes(seed)
	if strings.HasPrefix(seed, "openai-routing-v2:") {
		current = "v2:" + current
		legacy = ""
	}
	return current, legacy
}

// GenerateExplicitSessionHash generates a sticky-session hash only from explicit
// client session signals. It intentionally skips content-derived fallback and is
// used by stateless endpoints such as /v1/images.
func (s *OpenAIGatewayService) GenerateExplicitSessionHash(c *gin.Context, body []byte) string {
	if c == nil {
		return ""
	}
	sessionID := explicitOpenAIRequestSessionID(c, body)
	if sessionID == "" {
		return ""
	}

	currentHash, legacyHash := s.openAISessionHashesForSeed(c, body, sessionID)
	c.Set(openAICacheSessionGinKey, currentHash)
	if c.Request != nil {
		if diagnostic := s.newCacheDiagnostic(c, body, "ingress"); diagnostic != nil {
			c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), openAICacheDiagnosticKey{}, diagnostic))
		}
	}
	attachOpenAILegacySessionHashToGin(c, legacyHash)
	return currentHash
}

// GenerateSessionHash generates a sticky-session hash for OpenAI requests.
//
// Priority:
//  1. Header: session-id / session_id
//  2. Header: conversation_id
//  3. Header: x-session-affinity / x-session-id / x-opencode-session (OpenCode)
//  4. Header: x-conversation-id (CodeBuddy)
//  5. Header: x-grok-conv-id (Grok groups only)
//  6. Body:   prompt_cache_key
//  7. Body:   content-based fallback (model + system + tools + first user message)
//
// Grok sticky affinity is intentionally separate from the upstream
// prompt_cache_key identity (resolveGrokCacheIdentity): sticky pins an OAuth
// account for multi-turn routing, while the cache identity is tenant+model
// isolated for xAI server-side prompt cache. For Grok groups we scope the
// sticky seed with the client-requested model so switching models does not
// inherit a stale account binding (grok2api affinityKey pattern).
func (s *OpenAIGatewayService) GenerateSessionHash(c *gin.Context, body []byte) string {
	if c == nil {
		return ""
	}
	if monitorProbeRequest(c) {
		return ""
	}

	sessionID, source := explicitOpenAIRequestSessionIDWithSource(c, body)
	if sessionID == "" && len(body) > 0 {
		sessionID = deriveOpenAIContentSessionSeed(body)
		source = opaquestate.SessionContentSeed
	}
	if sessionID == "" {
		noteOpaqueSessionSource(c, opaquestate.SessionNone)
		return ""
	}
	noteOpaqueSessionSource(c, source)

	if isGrokRequestContext(c) {
		sessionID = grokStickyAffinitySeed(sessionID, body)
	}

	currentHash, legacyHash := s.openAISessionHashesForSeed(c, body, sessionID)
	c.Set(openAICacheSessionGinKey, currentHash)
	if c.Request != nil {
		if diagnostic := s.newCacheDiagnostic(c, body, "ingress"); diagnostic != nil {
			c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), openAICacheDiagnosticKey{}, diagnostic))
		}
	}
	attachOpenAILegacySessionHashToGin(c, legacyHash)
	if c.Request != nil && qualityRequest(c.Request.Context()) == nil {
		s.AttachOpenAIQualityRouting(c, currentHash, body)
	}
	return currentHash
}

// grokStickyAffinitySeed scopes sticky routing by model without changing the
// upstream prompt_cache_key written by applyGrokResponsesCacheIdentity.
func grokStickyAffinitySeed(sessionID string, body []byte) string {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return ""
	}
	model := ""
	if len(body) > 0 {
		model = strings.ToLower(strings.TrimSpace(gjson.GetBytes(body, "model").String()))
	}
	if model == "" {
		return "grok-affinity:v1:" + sessionID
	}
	return "grok-affinity:v1:" + model + ":" + sessionID
}

// GenerateSessionHashWithFallback 先按常规信号生成会话哈希；
// 当未携带 session_id/conversation_id/prompt_cache_key 时，使用 fallbackSeed 生成稳定哈希。
// 该方法用于 WS ingress，避免会话信号缺失时发生跨账号漂移。
func (s *OpenAIGatewayService) GenerateSessionHashWithFallback(c *gin.Context, body []byte, fallbackSeed string) string {
	if c == nil {
		return ""
	}
	if monitorProbeRequest(c) {
		return ""
	}
	sessionHash := s.GenerateSessionHash(c, body)
	if sessionHash != "" {
		return sessionHash
	}

	seed := strings.TrimSpace(fallbackSeed)
	if seed == "" {
		return ""
	}
	noteOpaqueSessionSource(c, opaquestate.SessionFallback)

	seed = s.scopedOpenAISessionSeed(c, body, seed)
	currentHash, legacyHash := deriveOpenAISessionHashes(seed)
	if strings.HasPrefix(seed, "openai-routing-v2:") {
		currentHash = "v2:" + currentHash
		legacyHash = ""
	}
	c.Set(openAICacheSessionGinKey, currentHash)
	if c.Request != nil {
		if diagnostic := s.newCacheDiagnostic(c, body, "ingress"); diagnostic != nil {
			c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), openAICacheDiagnosticKey{}, diagnostic))
		}
	}
	attachOpenAILegacySessionHashToGin(c, legacyHash)
	s.AttachOpenAIQualityRouting(c, currentHash, body)
	return currentHash
}

func resolveOpenAIUpstreamOriginator(c *gin.Context, isOfficialClient bool) string {
	if c != nil {
		if originator := strings.TrimSpace(c.GetHeader("originator")); originator != "" {
			return originator
		}
	}
	if isOfficialClient {
		return openai.CodexDefaultOriginator
	}
	return "opencode"
}

// BindStickySession sets session -> account binding with standard TTL.
func (s *OpenAIGatewayService) BindStickySession(ctx context.Context, groupID *int64, sessionHash string, accountID int64) error {
	if !resilience.CollabAttemptFrom(ctx).AccountEffectsAllowed() {
		return nil
	}
	if sessionHash == "" || accountID <= 0 {
		return nil
	}
	if !resilienceBindAllowed(ctx, accountID) {
		return nil
	}
	return s.setStickySessionAccountID(ctx, groupID, sessionHash, accountID, s.openAIStickyBindingTTL(groupID))
}

// SelectAccount selects an OpenAI account with sticky session support
func (s *OpenAIGatewayService) SelectAccount(ctx context.Context, groupID *int64, sessionHash string) (*Account, error) {
	return s.SelectAccountForModel(ctx, groupID, sessionHash, "")
}

// SelectAccountForModel selects an account supporting the requested model
func (s *OpenAIGatewayService) SelectAccountForModel(ctx context.Context, groupID *int64, sessionHash string, requestedModel string) (*Account, error) {
	return s.SelectAccountForModelWithExclusions(ctx, groupID, sessionHash, requestedModel, nil)
}

// SelectAccountForModelWithExclusions selects an account supporting the requested model while excluding specified accounts.
// SelectAccountForModelWithExclusions 选择支持指定模型的账号，同时排除指定的账号。
func (s *OpenAIGatewayService) SelectAccountForModelWithExclusions(ctx context.Context, groupID *int64, sessionHash string, requestedModel string, excludedIDs map[int64]struct{}) (*Account, error) {
	return s.selectAccountForModelWithExclusions(s.withOpenAIQuotaAutoPauseContext(ctx), groupID, PlatformOpenAI, sessionHash, requestedModel, excludedIDs, false, 0, "", true)
}

// SelectAccountForTokenCount selects an account for a non-billable token-count
// request. It applies the normal platform, model, capability, and runtime
// eligibility checks without acquiring or waiting for a generation slot.
func (s *OpenAIGatewayService) SelectAccountForTokenCount(
	ctx context.Context,
	groupID *int64,
	sessionHash string,
	requestedModel string,
	requiredCapability OpenAIEndpointCapability,
	platform string,
) (*Account, error) {
	ctx = WithOpenAIProfitControlSuppressed(ctx)
	ctx = withOpenAISelectionManualOnly(ctx)
	ctx = s.withOpenAIQuotaAutoPauseContext(ctx)
	return s.selectAccountForModelWithExclusions(
		ctx,
		groupID,
		platform,
		sessionHash,
		requestedModel,
		nil,
		false,
		0,
		requiredCapability,
		false,
	)
}

// NormalizeOpenAICompatiblePlatform 保留走 OpenAI 网关的平台（openai、grok 与多协议
// API Key 供应商，见平台清单）的原值，其他值一律归一为 openai。调度器据此对账号与请求做精确平台匹配：
// kimi 分组请求只命中 kimi 账号，语义与 openai/grok 一致。
// （upstream 曾将本函数改为未导出 normalizeOpenAICompatiblePlatform，本分支的
// handler 调度入口仍需导出，保持导出名。）
func NormalizeOpenAICompatiblePlatform(platform string) string {
	if domain.UsesOpenAIGateway(platform) {
		return platform
	}
	return PlatformOpenAI
}

// noAvailableOpenAISelectionError builds the standard "no account available" error
// while preserving the legacy /responses/compact error when applicable.
// details carries an optional machine-parseable exclusion summary (e.g.
// "pool=2, filtered: quota_auto_pause_7d=1 runtime_blocked=1") appended in
// parentheses. It is for server-side logs / ops diagnostics only: handlers
// never forward this error text to OpenAI-platform clients (they respond with
// the generic classification message). Callers that must preserve the legacy
// message pass "".
func noAvailableOpenAISelectionError(requestedModel string, compactBlocked bool, details string, capabilityOnly ...bool) error {
	if compactBlocked {
		return ErrNoAvailableCompactAccounts
	}
	message := "no available OpenAI accounts"
	if requestedModel != "" {
		message = fmt.Sprintf("no available OpenAI accounts supporting model: %s", requestedModel)
	}
	if details != "" {
		message += " (" + details + ")"
	}
	return openAINoAvailableSelectionError{message: message, capabilityOnly: len(capabilityOnly) > 0 && capabilityOnly[0]}
}

type openAINoAvailableSelectionError struct {
	exhaustion     *SelectionExhaustion
	message        string
	capabilityOnly bool
}

func (e openAINoAvailableSelectionError) CapabilityOnly() bool { return e.capabilityOnly }

func (e openAINoAvailableSelectionError) Error() string {
	return e.message
}

func (e openAINoAvailableSelectionError) Unwrap() error {
	if e.exhaustion != nil {
		return e.exhaustion.Snapshot()
	}
	return ErrNoAvailableAccounts
}

// openAICompactSupportTier classifies an OpenAI-compatible account by compact capability.
// 0 = explicitly unsupported, 1 = unknown / not yet probed, 2 = explicitly supported.
func openAICompactSupportTier(account *Account) int {
	if account == nil {
		return 0
	}
	if account.IsGrok() {
		return 2
	}
	if !account.IsOpenAI() {
		return 0
	}
	supported, known := account.OpenAICompactSupportKnown()
	if !known {
		return 1
	}
	if supported {
		return 2
	}
	return 0
}

// isOpenAICompatibleAccountEligibleForRequest 判断 OpenAI 兼容账号是否满足本次请求的调度条件。
// 检查内容包括：平台匹配、账号可用性、quota 自动暂停、spark 路由限制、模型支持及端点能力。
//
// 注意：对 spark 影子账号，调用方还须额外调用 parentHealthyForShadow(account, lookup)
// 检查母账号凭据可用性；该检查未内置于本函数，以避免注入 DB 依赖。
func isOpenAICompatibleAccountEligibleForRequest(ctx context.Context, account *Account, platform string, requestedModel string, requireCompact bool, requiredCapability OpenAIEndpointCapability, gateway ...*OpenAIGatewayService) bool {
	return openAICompatibleAccountEligibilityFailureReason(ctx, account, platform, requestedModel, requireCompact, requiredCapability, gateway...) == ""
}

// openAICompatibleAccountEligibilityFailureReason mirrors the legacy boolean
// eligibility check while naming its first veto point. Load-batch selection uses
// the reason only for server-side no-account diagnostics; the admission behavior
// remains unchanged.
func openAICompatibleAccountEligibilityFailureReason(ctx context.Context, account *Account, platform string, requestedModel string, requireCompact bool, requiredCapability OpenAIEndpointCapability, gateway ...*OpenAIGatewayService) string {
	if reason := openAICompatibleAccountEligibilityFailureReasonBeforeProfit(ctx, account, platform, requestedModel, requireCompact, requiredCapability, gateway...); reason != "" {
		return reason
	}
	// 分组利润控制：legacy 引擎的粘性/候选循环与 DB recheck 共用
	// 本判定，任何 fallback 都不能把利润不合格账号重新放回候选。
	if vetoed, reason := openAIProfitControlVetoReason(ctx, account); vetoed {
		return reason
	}
	return ""
}

// isOpenAICompatibleAccountEligibleForRequestBeforeProfit applies every
// ordinary scheduling gate. Legacy selection uses it before classifying the
// profit veto so earlier failures retain their actual reason.
func isOpenAICompatibleAccountEligibleForRequestBeforeProfit(ctx context.Context, account *Account, platform string, requestedModel string, requireCompact bool, requiredCapability OpenAIEndpointCapability, gateway ...*OpenAIGatewayService) bool {
	return openAICompatibleAccountEligibilityFailureReasonBeforeProfit(ctx, account, platform, requestedModel, requireCompact, requiredCapability, gateway...) == ""
}

func openAICompatibleAccountEligibilityFailureReasonBeforeProfit(ctx context.Context, account *Account, platform string, requestedModel string, requireCompact bool, requiredCapability OpenAIEndpointCapability, gateway ...*OpenAIGatewayService) (reason string) {
	defer func() {
		if account != nil && reason != "" {
			observed := reason
			if observed == "not_schedulable" {
				observed = accountSchedulingFailureReason(account)
			}
			observeSelectionFailure(ctx, account.ID, observed, nil)
		}
	}()
	platform = NormalizeOpenAICompatiblePlatform(platform)
	if account == nil {
		return "account_nil"
	}
	// account_model composite routes publish an alias that only accounts with an
	// explicit model mapping own. Both scheduler modes (advanced and legacy) must
	// enforce ownership before any priority/sticky/transport consideration; a
	// non-owner would forward the raw public alias and get model_not_found or
	// hit an unrelated same-name upstream model.
	if source, ok := CompositeRouteSourceFromContext(ctx); ok && source == CompositeRouteSourceAccount {
		if publicModel, modelOK := RequestedPublicModelFromContext(ctx); modelOK && !explicitModelMappingClaims(*account, publicModel) {
			return "account_model_not_owned"
		}
	}
	var service *OpenAIGatewayService
	if len(gateway) > 0 {
		service = gateway[0]
	}
	if reason := service.chatRequestCapabilityFailureReason(ctx, account); reason != "" {
		return reason
	}
	if accountRetryNotBeforeBlocked(ctx, account.ID) {
		return string(SelectionReasonRateLimited)
	}
	if account.Platform != platform || !account.IsOpenAICompatible() {
		return "platform_mismatch"
	}
	if !account.IsSchedulableForModelWithContext(ctx, requestedModel) {
		if account.IsSchedulable() {
			return "model_rate_limited"
		}
		return "not_schedulable"
	}
	if account.IsOpenAI() {
		if paused, reason := shouldAutoPauseOpenAIAccountByQuota(ctx, account); paused {
			// Debug level: this fires per-candidate on the scheduling hot path, so Info
			// would amplify into log spam once several accounts cross the threshold.
			slog.Debug("account_auto_paused_by_quota",
				"account_id", account.ID,
				"window", reason.window,
				"threshold", reason.threshold,
				"utilization", reason.utilization,
			)
			if reason.window != "" {
				return "quota_auto_pause_" + reason.window
			}
			return "quota_auto_pause"
		}
	}
	if account.IsGrok() {
		if paused, reason := shouldAutoPauseGrokAccountByQuota(account); paused {
			slog.Debug("grok_account_auto_paused_by_quota",
				"account_id", account.ID,
				"window", reason.window,
				"threshold", reason.threshold,
				"utilization", reason.utilization,
			)
			if reason.window != "" {
				return "quota_auto_pause_" + reason.window
			}
			return "quota_auto_pause"
		}
	}
	if requestedModel != "" && !account.IsModelSupported(requestedModel) {
		return "model_not_supported"
	}
	if reason := service.openAITierSelectionReason(ctx, account, requestedModel, requireCompact); reason != "" {
		return reason
	}
	if !account.SupportsOpenAIEndpointCapability(requiredCapability) {
		if account.IsGrok() && requiredCapability == OpenAIEndpointCapabilityGrokMediaGeneration {
			_, reason := account.GrokMediaGenerationEligibility()
			slog.Debug("grok_media_account_ineligible", "account_id", account.ID, "reason", reason)
		}
		return "capability_mismatch"
	}
	if account.Platform == PlatformOpenAI && requireCompact {
		compactOutbound := ""
		if len(gateway) > 0 && gateway[0] != nil {
			compactOutbound = gateway[0].openAICodexTicketOutboundModel(account, requestedModel, true)
		}
		if iqGateBlocksRequest(account, requestedModel, true, compactOutbound) {
			return "model_rate_limited"
		}
	}
	if requireCompact && openAICompactSupportTier(account) == 0 {
		return "compact_unsupported"
	}
	if !requireCompact {
		if reason := capabilityEligibilityReason(ctx, account, requestedModel, time.Now()); reason != "" {
			return reason
		}
	}

	return ""
}

type openAIQuotaAutoPauseDecision struct {
	window      string
	threshold   float64
	utilization float64
	reason      string
}

func shouldAutoPauseGrokAccountByQuota(account *Account) (bool, openAIQuotaAutoPauseDecision) {
	if account == nil || !account.IsGrok() || account.Type != AccountTypeOAuth {
		return false, openAIQuotaAutoPauseDecision{}
	}
	snapshot, err := grokQuotaSnapshotFromExtra(account.Extra)
	if err != nil || snapshot == nil {
		return false, openAIQuotaAutoPauseDecision{}
	}
	now := time.Now()
	if grokQuotaSnapshotStaleForPause(snapshot, now) {
		return false, openAIQuotaAutoPauseDecision{}
	}
	if grokQuotaRetryAfterActive(snapshot, now) {
		return true, openAIQuotaAutoPauseDecision{window: "retry_after", threshold: 1, utilization: 1}
	}
	if paused, decision := shouldAutoPauseGrokQuotaWindow("requests", snapshot.Requests, now); paused {
		return true, decision
	}
	if paused, decision := shouldAutoPauseGrokQuotaWindow("tokens", snapshot.Tokens, now); paused {
		return true, decision
	}
	return false, openAIQuotaAutoPauseDecision{}
}

func grokQuotaRetryAfterActive(snapshot *xai.QuotaSnapshot, now time.Time) bool {
	if snapshot == nil || snapshot.RetryAfterSeconds == nil || *snapshot.RetryAfterSeconds <= 0 {
		return false
	}
	if strings.TrimSpace(snapshot.UpdatedAt) == "" {
		return true
	}
	updatedAt, err := parseTime(snapshot.UpdatedAt)
	if err != nil {
		return true
	}
	retryAfterUntil := updatedAt.Add(time.Duration(*snapshot.RetryAfterSeconds) * time.Second)
	return now.Before(retryAfterUntil)
}

func shouldAutoPauseGrokQuotaWindow(name string, window *xai.QuotaWindow, now time.Time) (bool, openAIQuotaAutoPauseDecision) {
	if window == nil || window.Limit == nil || window.Remaining == nil || *window.Limit <= 0 {
		return false, openAIQuotaAutoPauseDecision{}
	}
	if window.ResetUnix != nil && *window.ResetUnix > 0 && !now.Before(time.Unix(*window.ResetUnix, 0)) {
		return false, openAIQuotaAutoPauseDecision{}
	}
	utilization := float64(*window.Limit-*window.Remaining) / float64(*window.Limit)
	if *window.Remaining <= 0 || utilization >= 1 {
		return true, openAIQuotaAutoPauseDecision{window: name, threshold: 1, utilization: utilization}
	}
	return false, openAIQuotaAutoPauseDecision{}
}

func grokQuotaSnapshotStaleForPause(snapshot *xai.QuotaSnapshot, now time.Time) bool {
	if snapshot == nil || strings.TrimSpace(snapshot.UpdatedAt) == "" {
		return false
	}
	updatedAt, err := parseTime(snapshot.UpdatedAt)
	if err != nil {
		return false
	}
	return now.Sub(updatedAt) >= openAICodexAutoPauseStaleAfter
}

func shouldAutoPauseOpenAIAccountByQuota(ctx context.Context, account *Account) (bool, openAIQuotaAutoPauseDecision) {
	if account == nil || !account.IsOpenAI() {
		return false, openAIQuotaAutoPauseDecision{}
	}
	if !rawQuotaAppliesToTarget(ctx, account) {
		return false, openAIQuotaAutoPauseDecision{}
	}
	// 自动用卡有独立阈值：达到消费阈值时必须先退出调度；仅达到普通暂停阈值时，
	// 只有新鲜状态明确存在可用卡才继续放行到消费阈值。
	if config := ResolveOpenAIAutoResetCreditConfig(account); config.Enabled {
		now := time.Now()
		utilization5h, has5h := resolveOpenAIQuotaUtilization(account.Extra, "5h", now)
		utilization7d, has7d := resolveOpenAIQuotaUtilization(account.Extra, "7d", now)
		if has5h && utilization5h >= config.Threshold5h {
			notifyOpenAIAutoResetFromScheduler(ctx, account.ID)
			return true, openAIQuotaAutoPauseDecision{window: "5h", threshold: config.Threshold5h, utilization: utilization5h, reason: "quota_auto_reset_pending_5h"}
		}
		if has7d && utilization7d >= config.Threshold7d {
			notifyOpenAIAutoResetFromScheduler(ctx, account.ID)
			return true, openAIQuotaAutoPauseDecision{window: "7d", threshold: config.Threshold7d, utilization: utilization7d, reason: "quota_auto_reset_pending_7d"}
		}

		disabled5h := resolveAccountExtraBool(account.Extra, "auto_pause_5h_disabled")
		disabled7d := resolveAccountExtraBool(account.Extra, "auto_pause_7d_disabled")
		pause5h, pause7d := resolveOpenAIQuotaAutoPauseThresholds(ctx, account)
		pauseReached5h := !disabled5h && pause5h > 0 && has5h && utilization5h >= pause5h
		pauseReached7d := !disabled7d && pause7d > 0 && has7d && utilization7d >= pause7d
		if pauseReached5h || pauseReached7d {
			state := openAIAutoResetStateFromExtra(account.Extra)
			if state != nil && state.Status == OpenAIAutoResetStatusAvailable && state.AvailableCount > 0 && !openAIAutoResetStateStale(state, now) {
				return false, openAIQuotaAutoPauseDecision{}
			}
			notifyOpenAIAutoResetFromScheduler(ctx, account.ID)
			if pauseReached5h {
				return true, openAIQuotaAutoPauseDecision{window: "5h", threshold: pause5h, utilization: utilization5h, reason: "quota_auto_reset_credit_check_5h"}
			}
			return true, openAIQuotaAutoPauseDecision{window: "7d", threshold: pause7d, utilization: utilization7d, reason: "quota_auto_reset_credit_check_7d"}
		}
	}
	// Per-account explicit-disable flags must take precedence over the global default.
	// Without these, leaving the account threshold blank means "use global default",
	// so an admin has no way to exempt a single account from auto-pause once a global
	// default exists. The disable flag is per-window so an account can opt out of
	// only 5h or only 7d auto-pause.
	disabled5h := resolveAccountExtraBool(account.Extra, "auto_pause_5h_disabled")
	disabled7d := resolveAccountExtraBool(account.Extra, "auto_pause_7d_disabled")
	threshold5h, threshold7d := resolveOpenAIQuotaAutoPauseThresholds(ctx, account)
	now := time.Now()
	if !disabled5h && threshold5h > 0 {
		if utilization, ok := resolveOpenAIQuotaUtilization(account.Extra, "5h", now); ok && utilization >= threshold5h {
			return true, openAIQuotaAutoPauseDecision{window: "5h", threshold: threshold5h, utilization: utilization}
		}
	}
	if !disabled7d && threshold7d > 0 {
		if utilization, ok := resolveOpenAIQuotaUtilization(account.Extra, "7d", now); ok && utilization >= threshold7d {
			return true, openAIQuotaAutoPauseDecision{window: "7d", threshold: threshold7d, utilization: utilization}
		}
	}
	return false, openAIQuotaAutoPauseDecision{}
}

// resolveAccountExtraBool reads a bool-like value from account extra, tolerating
// the few shapes JSON unmarshalling may produce (real bool, "true"/"false"
// strings, 0/1 numbers).
func resolveAccountExtraBool(extra map[string]any, key string) bool {
	if len(extra) == 0 {
		return false
	}
	value, ok := extra[key]
	if !ok || value == nil {
		return false
	}
	switch v := value.(type) {
	case bool:
		return v
	case string:
		parsed, err := strconv.ParseBool(strings.TrimSpace(v))
		return err == nil && parsed
	case float64:
		return v != 0
	case float32:
		return v != 0
	case int:
		return v != 0
	case int64:
		return v != 0
	case json.Number:
		if i, err := v.Int64(); err == nil {
			return i != 0
		}
	}
	return false
}

func resolveOpenAIQuotaAutoPauseThresholds(ctx context.Context, account *Account) (float64, float64) {
	threshold5h, _ := resolveAccountExtraNumber(account.Extra, "auto_pause_5h_threshold")
	threshold7d, _ := resolveAccountExtraNumber(account.Extra, "auto_pause_7d_threshold")
	threshold5h = clamp01(threshold5h)
	threshold7d = clamp01(threshold7d)
	if threshold5h > 0 && threshold7d > 0 {
		return threshold5h, threshold7d
	}
	settings := openAIQuotaAutoPauseSettingsFromContext(ctx)
	if threshold5h <= 0 {
		threshold5h = clamp01(settings.DefaultThreshold5h)
	}
	if threshold7d <= 0 {
		threshold7d = clamp01(settings.DefaultThreshold7d)
	}
	return threshold5h, threshold7d
}

func resolveAccountExtraNumber(extra map[string]any, keys ...string) (float64, bool) {
	if len(extra) == 0 {
		return 0, false
	}
	for _, key := range keys {
		value, ok := extra[key]
		if !ok || value == nil {
			continue
		}
		switch v := value.(type) {
		case float64:
			return v, true
		case float32:
			return float64(v), true
		case int:
			return float64(v), true
		case int64:
			return float64(v), true
		case json.Number:
			parsed, err := v.Float64()
			if err == nil {
				return parsed, true
			}
		case string:
			parsed, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
			if err == nil {
				return parsed, true
			}
		}
	}
	return 0, false
}

// resolveOpenAIQuotaUtilization returns the current utilization ratio (0..1) for the
// given Codex usage window. ok=false means there is no usable signal to pause on:
// either no snapshot exists, the window has rolled over, or an old snapshot has
// no known future reset. The stale guard matters because a paused account stops
// receiving requests, so its snapshot is never refreshed from upstream headers —
// without this check an old used_percent would keep the account paused forever even
// after the real window reset.
func resolveOpenAIQuotaUtilization(extra map[string]any, window string, now time.Time) (float64, bool) {
	usedPercent := readOpenAIQuotaUsedPercent(extra, window)
	if usedPercent <= 0 {
		return 0, false
	}
	if openAIQuotaWindowReset(extra, window, now) {
		return 0, false
	}
	// 快照过于陈旧且没有明确的未来重置时间时，不再据此暂停。放行后下一次响应头
	// 会刷新快照实现自愈，避免账号在错误/过期的 used% 上被永久跳过（issue #2994）。
	if openAICodexSnapshotStaleForPause(extra, now) && !openAIQuotaWindowResetPending(extra, window, now) {
		return 0, false
	}
	return usedPercent / 100, true
}

func openAIQuotaWindowResetPending(extra map[string]any, window string, now time.Time) bool {
	resetAt, ok := openAICodexWindowResetAt(extra, window)
	return ok && now.Before(resetAt)
}

// openAICodexSnapshotStaleForPause reports whether the Codex usage snapshot is stale
// enough that it should no longer keep an account auto-paused. It anchors on
// codex_usage_updated_at (always written by buildCodexUsageExtraUpdates). A missing or
// unparseable timestamp returns false (treated as fresh, so the account stays paused) —
// this is deliberate: it prevents any snapshot without a write time from silently escaping
// auto-pause, and a genuinely-exhausted account that is actively served refreshes the
// timestamp on every response so it never crosses the staleness bound.
func openAICodexSnapshotStaleForPause(extra map[string]any, now time.Time) bool {
	if len(extra) == 0 {
		return false
	}
	updatedRaw, ok := extra["codex_usage_updated_at"]
	if !ok {
		return false
	}
	updatedAt, err := parseTime(fmt.Sprint(updatedRaw))
	if err != nil {
		return false
	}
	return now.Sub(updatedAt) >= openAICodexAutoPauseStaleAfter
}

// openAIQuotaWindowReset reports whether the Codex usage window's reset time has
// already passed relative to now. It prefers the absolute codex_<window>_reset_at
// timestamp and falls back to codex_<window>_reset_after_seconds anchored at
// codex_usage_updated_at, mirroring AccountUsageService's window-progress logic.
func openAIQuotaWindowReset(extra map[string]any, window string, now time.Time) bool {
	resetAt, ok := openAICodexWindowResetAt(extra, window)
	return ok && !now.Before(resetAt)
}

// 绝对时间优先；相对倒计时必须锚定快照采样时间，不能随每次评分向后滑动。
func openAICodexWindowResetAt(extra map[string]any, window string) (time.Time, bool) {
	if len(extra) == 0 {
		return time.Time{}, false
	}
	if resetAtRaw, ok := extra["codex_"+window+"_reset_at"]; ok {
		if resetAt, err := parseTime(fmt.Sprint(resetAtRaw)); err == nil {
			return resetAt, true
		}
	}
	resetAfter := parseExtraInt(extra["codex_"+window+"_reset_after_seconds"])
	if resetAfter <= 0 {
		return time.Time{}, false
	}
	updatedAt, err := parseTime(fmt.Sprint(extra["codex_usage_updated_at"]))
	if err != nil {
		return time.Time{}, false
	}
	return updatedAt.Add(time.Duration(resetAfter) * time.Second), true
}

func readOpenAIQuotaUsedPercent(extra map[string]any, window string) float64 {
	if len(extra) == 0 {
		return 0
	}
	if value, ok := resolveAccountExtraNumber(extra, "codex_"+window+"_used_percent"); ok {
		return value
	}
	return 0
}

type openAIQuotaAutoPauseCtxKey struct{}

func withOpenAIQuotaAutoPauseSettings(ctx context.Context, settings OpsOpenAIAccountQuotaAutoPauseSettings) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithValue(ctx, openAIQuotaAutoPauseCtxKey{}, settings)
}

func openAIQuotaAutoPauseSettingsFromContext(ctx context.Context) OpsOpenAIAccountQuotaAutoPauseSettings {
	if ctx == nil {
		return OpsOpenAIAccountQuotaAutoPauseSettings{}
	}
	settings, _ := ctx.Value(openAIQuotaAutoPauseCtxKey{}).(OpsOpenAIAccountQuotaAutoPauseSettings)
	return settings
}

func (s *OpenAIGatewayService) withOpenAIQuotaAutoPauseContext(ctx context.Context) context.Context {
	if s == nil || s.settingService == nil {
		return ctx
	}
	return withOpenAIQuotaAutoPauseSettings(ctx, s.settingService.GetOpenAIQuotaAutoPauseSettings(ctx))
}

// resolveOpenAIAccountUpstreamModelForRequest resolves the upstream model that
// would be sent for a given request, honoring the legacy compact-only mapping
// when the caller is on the /responses/compact path.
func resolveOpenAIAccountUpstreamModelForRequest(account *Account, requestedModel string, requireCompact bool) string {
	// Forward checks the raw Chat Completions fallback before passthrough.
	// These API-key accounts therefore apply normal account model_mapping and
	// upstream normalization, but never compact_model_mapping.
	if shouldForwardOpenAIResponsesViaRawChatCompletions(account) {
		upstreamModel := resolveOpenAIForwardModel(account, requestedModel, "")
		return normalizeOpenAIModelForUpstream(account, upstreamModel)
	}

	// Passthrough accounts only replace authentication. Their Forward path
	// keeps the channel-mapped model in the request body and does not apply the
	// account's normal model_mapping. Legacy /responses/compact is the one
	// exception: forwardOpenAIPassthrough applies compact_model_mapping
	// directly to that channel-mapped model.
	if account != nil && account.IsOpenAIPassthroughEnabled() {
		upstreamModel := strings.TrimSpace(requestedModel)
		if upstreamModel == "" {
			return ""
		}
		if requireCompact {
			return resolveOpenAICompactForwardModel(account, upstreamModel)
		}
		return upstreamModel
	}

	// Compact mappings are keyed by the client-visible model. Prefer an exact
	// compact rule before ordinary account mapping; otherwise a normal alias can
	// hide the compact-specific rule and make scheduling disagree with Forward.
	if requireCompact && account != nil {
		if compactModel, matched := account.ResolveCompactMappedModel(strings.TrimSpace(requestedModel)); matched {
			if compactModel = strings.TrimSpace(compactModel); compactModel != "" {
				return compactModel
			}
		}
	}

	upstreamModel := resolveOpenAIForwardModel(account, requestedModel, "")
	if upstreamModel == "" {
		return ""
	}
	if requireCompact {
		compactModel := resolveOpenAICompactForwardModel(account, upstreamModel)
		if compactModel != upstreamModel {
			return compactModel
		}
	}
	return normalizeOpenAIModelForUpstream(account, upstreamModel)
}

// ResolveOpenAIAccountUpstreamModelForRequest exposes the scheduler's exact
// account mapping chain to handler-side outcome reporting.
func ResolveOpenAIAccountUpstreamModelForRequest(account *Account, requestedModel string, requireCompact bool) string {
	return resolveOpenAIAccountUpstreamModelForRequest(account, requestedModel, requireCompact)
}

// resolveOpenAIForwardMappedModels is the shared account mapping chain for
// Forward callers. billingModel retains the ordinary mapping used for usage
// accounting, while upstreamModel is the model the scheduler has admitted.
func resolveOpenAIForwardMappedModels(account *Account, requestedModel string, requireCompact bool) (billingModel, upstreamModel string) {
	requestedModel = strings.TrimSpace(requestedModel)
	if account != nil && account.IsOpenAIPassthroughEnabled() {
		billingModel = requestedModel
	} else if account != nil {
		billingModel = strings.TrimSpace(account.GetMappedModel(requestedModel))
	}
	if billingModel == "" {
		billingModel = requestedModel
	}
	upstreamModel = resolveOpenAIAccountUpstreamModelForRequest(account, requestedModel, requireCompact)
	if strings.TrimSpace(upstreamModel) == "" {
		upstreamModel = billingModel
	}
	return billingModel, upstreamModel
}

func resolveOpenAIErrorSchedulingModel(billingModel, upstreamModel string) string {
	if upstreamModel = strings.TrimSpace(upstreamModel); upstreamModel != "" {
		return upstreamModel
	}
	return strings.TrimSpace(billingModel)
}

func (s *OpenAIGatewayService) selectAccountForModelWithExclusions(ctx context.Context, groupID *int64, platform string, sessionHash string, requestedModel string, excludedIDs map[int64]struct{}, requireCompact bool, stickyAccountID int64, requiredCapability OpenAIEndpointCapability, preferLowUpstreamRate bool) (*Account, error) {
	ctx, excludedIDs = s.mergeStickyChangeExclusions(ctx, groupID, sessionHash, excludedIDs)
	if NormalizeOpenAICompatiblePlatform(platform) == PlatformOpenAI && !openAISelectionExempt(ctx) && !openAISelectionManualOnly(ctx) {
		s.prepareOpenAIStickyChange(ctx, groupID, sessionHash)
	}
	account, _, err := s.selectAccountForModelWithExclusionsStickyHit(ctx, groupID, platform, sessionHash, requestedModel, excludedIDs, requireCompact, stickyAccountID, requiredCapability, preferLowUpstreamRate)
	if err == nil {
		planOpenAIStickyReplacement(ctx, groupID, sessionHash, requestedModel, &AccountSelectionResult{Account: account})
	}
	s.recordOpenAISelectionFlags(ctx, groupID, requestedModel, &AccountSelectionResult{Account: account})
	return account, err
}

// selectAccountForModelWithExclusionsStickyHit 与 selectAccountForModelWithExclusions 相同，
// 另返回账号是否来自粘性会话命中。
func (s *OpenAIGatewayService) selectAccountForModelWithExclusionsStickyHit(ctx context.Context, groupID *int64, platform string, sessionHash string, requestedModel string, excludedIDs map[int64]struct{}, requireCompact bool, stickyAccountID int64, requiredCapability OpenAIEndpointCapability, preferLowUpstreamRate bool) (*Account, bool, error) {
	ctx = WithStickyBindingReads(ctx)
	platform = NormalizeOpenAICompatiblePlatform(platform)
	if s.checkChannelPricingRestriction(ctx, groupID, requestedModel) {
		slog.Warn("channel pricing restriction blocked request",
			"group_id", derefGroupID(groupID),
			"model", requestedModel)
		return nil, false, fmt.Errorf("%w supporting model: %s (channel pricing restriction)", ErrNoAvailableAccounts, requestedModel)
	}

	// 1. 尝试粘性会话命中
	// Try sticky session hit
	if account := s.tryStickySessionHit(ctx, groupID, platform, sessionHash, requestedModel, excludedIDs, requireCompact, stickyAccountID, requiredCapability); account != nil {
		return account, true, nil
	}

	// 2. 获取可调度的 OpenAI 账号
	// Get schedulable OpenAI accounts
	accounts, err := s.listSchedulableAccounts(ctx, groupID, platform)
	if err != nil {
		return nil, false, fmt.Errorf("query accounts failed: %w", err)
	}

	// 3. 按优先级 + LRU 选择最佳账号
	// Select by priority + LRU
	selected, compactBlocked, filterStats := s.selectBestAccount(ctx, groupID, platform, accounts, requestedModel, excludedIDs, requireCompact, requiredCapability, preferLowUpstreamRate)

	if selected == nil {
		return nil, false, capabilitySelectionError(ctx, noAvailableOpenAISelectionError(requestedModel, compactBlocked, filterStats.summary(""), filterStats.capabilityOnly()))
	}

	hydrated, err := s.hydrateSelectedAccount(ctx, selected)
	if err != nil {
		return nil, false, err
	}

	// 4. 设置粘性会话绑定（利润门下推迟到 handler 终检通过后再绑定，
	// 终检否决的账号不得成为新的粘性目标；无门保持既有 eager 绑定与 TTL）
	// Set sticky session binding (deferred until terminal admission under a profit gate)
	if sessionHash != "" && !gatewayProfitControlGateActive(ctx) {
		_ = s.setStickySessionAccountID(ctx, groupID, sessionHash, selected.ID, openaiStickySessionTTL)
	}

	return hydrated, false, nil
}

// tryStickySessionHit 尝试从粘性会话获取账号。
// 如果命中且账号可用则返回账号；如果账号不可用则清理会话并返回 nil。
//
// tryStickySessionHit attempts to get account from sticky session.
// Returns account if hit and usable; clears session and returns nil if account is unavailable.
func (s *OpenAIGatewayService) tryStickySessionHit(ctx context.Context, groupID *int64, platform string, sessionHash, requestedModel string, excludedIDs map[int64]struct{}, requireCompact bool, stickyAccountID int64, requiredCapability OpenAIEndpointCapability) *Account {
	if sessionHash == "" {
		return nil
	}
	platform = NormalizeOpenAICompatiblePlatform(platform)

	accountID := stickyAccountID
	if accountID <= 0 {
		var err error
		accountID, err = s.getStickySessionAccountID(ctx, groupID, sessionHash)
		if err != nil || accountID <= 0 {
			return nil
		}
	}

	account, err := s.getSchedulableAccount(ctx, accountID)
	if err != nil {
		resilience.StateFrom(ctx).NoteStickyBypassReason("owner_lookup_failed")
		return nil
	}
	if account == nil {
		resilience.StateFrom(ctx).NoteStickyBypassReason("owner_unavailable")
		return nil
	}

	if openAIProfitFloorExcluded(ctx, account) {
		resilience.StateFrom(ctx).NoteStickyBypassReason(openAIProfitFilterReasonFloor)
		_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
		return nil
	}
	excluded, firstOutput := stickyOwnerExclusions(ctx, accountID, excludedIDs)
	if excluded {
		resilience.StateFrom(ctx).NoteStickyBypassReason("owner_excluded")
		return nil
	}
	// xy2api resilience: a soft-penalised owner keeps the binding (design §4.2).
	if s.resilienceKeepOpenAISoftOwner(ctx, account, platform, requestedModel) {
		resilience.StateFrom(ctx).NoteStickyBypassReason("soft_owner_preserved")
		return nil
	}

	// 检查账号是否需要清理粘性会话
	// Check if sticky session should be cleared
	if shouldClearStickySession(account, requestedModel) {
		resilience.StateFrom(ctx).NoteStickyBypassReason("owner_should_clear")
		_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
		return nil
	}

	// 验证账号是否可用于当前请求
	// Verify account is usable for current request
	if !isOpenAICompatibleAccountEligibleForRequest(ctx, account, platform, requestedModel, false, requiredCapability, s) {
		resilience.StateFrom(ctx).NoteStickyBypassReason("owner_ineligible")
		return nil
	}
	if !parentHealthyForShadow(account, s.parentAccountLookup(ctx)) {
		resilience.StateFrom(ctx).NoteStickyBypassReason("shadow_parent_unhealthy")
		_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
		return nil
	}
	if s.isOpenAIAccountRequestRuntimeBlockedWithContext(ctx, account, requestedModel, requireCompact) {
		resilience.StateFrom(ctx).NoteStickyBypassReason("runtime_blocked")
		_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
		return nil
	}
	account, transient, profitReason := s.recheckOpenAIStickyOwnerFromDB(ctx, account, groupID, platform, requestedModel, requireCompact, requiredCapability)
	if transient {
		resilience.StateFrom(ctx).NoteStickyBypassReason("owner_recheck_transient")
		return nil
	}
	if account == nil || !s.openAIAccountMatchesSchedulingGroup(account, groupID) {
		resilience.StateFrom(ctx).NoteStickyBypassReason("owner_group_mismatch")
		_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
		return nil
	}
	if profitReason != "" {
		resilience.StateFrom(ctx).NoteStickyBypassReason(profitReason)
		if profitReason == openAIProfitFilterReasonFloor {
			_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
		}
		return nil
	}
	if groupID != nil && s.needsUpstreamChannelRestrictionCheck(ctx, groupID) &&
		s.isUpstreamModelRestrictedByChannel(ctx, *groupID, account, requestedModel, requireCompact) {
		resilience.StateFrom(ctx).NoteStickyBypassReason("channel_upstream_restricted")
		_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
		return nil
	}

	if firstOutput {
		resilience.StateFrom(ctx).NoteStickyBypassReason("first_output_avoid")
		return nil
	}
	// 刷新会话 TTL 并返回账号
	// Refresh session TTL and return account
	_ = s.refreshStickySessionTTL(ctx, groupID, sessionHash, s.openAIStickyBindingTTL(groupID), accountID)
	return account
}

// selectBestAccount applies hard admission and the shared selection comparator.
// Returns nil if no available account. The second return reports whether at
// least one candidate was filtered out solely because it lacks compact support
// (only meaningful when the legacy /responses/compact requireCompact flag is
// true); the third contains deterministic
// exclusion diagnostics for the evaluated snapshot.
func (s *OpenAIGatewayService) selectBestAccount(ctx context.Context, groupID *int64, platform string, accounts []Account, requestedModel string, excludedIDs map[int64]struct{}, requireCompact bool, requiredCapability OpenAIEndpointCapability, preferLowUpstreamRate bool) (*Account, bool, openAISelectionFilterStats) {
	if _, ok := ctx.Value(selectionFailureEvidenceKey{}).(*selectionFailureEvidence); !ok {
		ctx = withSelectionFailureEvidence(ctx)
	}
	platform = NormalizeOpenAICompatiblePlatform(platform)
	compactBlocked := false
	filterStats := openAISelectionFilterStats{pool: len(accounts)}
	needsUpstreamCheck := s.needsUpstreamChannelRestrictionCheck(ctx, groupID)
	eligible := make([]*Account, 0, len(accounts))

	for i := range accounts {
		acc := &accounts[i]

		// 跳过被排除的账号
		// Skip excluded accounts
		if _, excluded := excludedIDs[acc.ID]; excluded {
			filterStats.exclude("excluded")
			continue
		}

		fresh := s.resolveFreshSchedulableOpenAIAccountBeforeProfit(ctx, acc, platform, requestedModel, false, requiredCapability)
		if fresh == nil {
			reason := ""
			if evidence, _ := ctx.Value(selectionFailureEvidenceKey{}).(*selectionFailureEvidence); evidence != nil && evidence.reasons[acc.ID] != "" {
				reason = string(evidence.reasons[acc.ID])
			}
			if reason == "" {
				reason = string(SelectionReasonDependencyError)
			}
			filterStats.exclude(reason)
			continue
		}
		fresh = s.recheckSelectedOpenAIAccountFromDBBeforeProfit(ctx, fresh, groupID, platform, requestedModel, false, requiredCapability)
		if fresh == nil {
			reason := string(SelectionReasonDependencyError)
			if evidence, _ := ctx.Value(selectionFailureEvidenceKey{}).(*selectionFailureEvidence); evidence != nil && evidence.reasons[acc.ID] != "" {
				reason = string(evidence.reasons[acc.ID])
			}
			filterStats.exclude(reason)
			continue
		}
		if needsUpstreamCheck && s.isUpstreamModelRestrictedByChannel(ctx, *groupID, fresh, requestedModel, requireCompact) {
			filterStats.exclude("channel_upstream_restricted")
			continue
		}
		if vetoed, reason := openAIProfitControlVetoReason(ctx, fresh); vetoed {
			filterStats.exclude(reason)
			continue
		}
		compactTier := 0
		if requireCompact {
			compactTier = openAICompactSupportTier(fresh)
			if compactTier == 0 {
				compactBlocked = true
				filterStats.exclude("compact_unsupported")
				continue
			}
		}

		eligible = append(eligible, fresh)
	}

	if len(eligible) == 0 {
		return nil, compactBlocked, filterStats
	}
	s.sortSelectionAccounts(ctx, eligible, OpenAIAccountScheduleRequest{GroupID: groupID, RequestedModel: requestedModel, RequireCompact: requireCompact, UseUpstreamTokenCost: preferLowUpstreamRate}, nil)
	return eligible[0], compactBlocked, filterStats
}

// SelectAccountWithLoadAwareness selects an account with load-awareness and wait plan.
func (s *OpenAIGatewayService) SelectAccountWithLoadAwareness(ctx context.Context, groupID *int64, sessionHash string, requestedModel string, excludedIDs map[int64]struct{}) (selection *AccountSelectionResult, err error) {
	ctx, handoff := beginSelectionHandoff(WithStickyBindingReads(ctx))
	defer handoff.finish(&selection)
	// A result's admission context belongs to the old selection. Only an
	// explicit caller constraint applies to a new public request.
	parent, _ := ctx.Value(openAISelectionRequestKey{}).(OpenAIAccountScheduleRequest)
	if explicit := openAIRequestCandidateConstraintFrom(ctx); explicit != nil || parent.candidateConstraint != nil {
		parent.candidateConstraint = explicit
		ctx = context.WithValue(ctx, openAISelectionRequestKey{}, parent)
	}
	ctx = context.WithValue(ctx, resilienceLastResortGateKey{}, false)
	ctx = s.withOpenAIQuotaAutoPauseContext(ctx)
	ctx = s.withOpenAIGroupPrivacyRequirement(ctx, groupID)
	// 分组利润控制：legacy 公共入口同样装门，保证不经
	// selectAccountWithScheduler 的调用方也无法绕过利润准入。
	ctx = s.withOpenAIProfitControlGate(ctx, groupID)
	return s.selectAccountWithLoadAwareness(ctx, groupID, PlatformOpenAI, sessionHash, requestedModel, excludedIDs, false, "", true)
}

func (s *OpenAIGatewayService) selectAccountWithLoadAwareness(ctx context.Context, groupID *int64, platform string, sessionHash string, requestedModel string, excludedIDs map[int64]struct{}, requireCompact bool, requiredCapability OpenAIEndpointCapability, useUpstreamTokenCost bool) (selection *AccountSelectionResult, selectionErr error) {
	newSessionLogState, _ := ctx.Value(openAINewSessionLogStateKey{}).(*openAINewSessionLogState)
	standalone := newSessionLogState == nil
	firstSelection := standalone && resilience.StateFrom(ctx).BeginAccountSelection()
	requestExcluded := len(excludedIDs) > 0
	if standalone {
		newSessionLogState = &openAINewSessionLogState{}
		defer func() { newSessionLogState.log(ctx, selection, selectionErr) }()
	}
	defer func() { s.recordOpenAISelectionFlags(ctx, groupID, requestedModel, selection) }()
	ctx, excludedIDs = s.mergeStickyChangeExclusions(ctx, groupID, sessionHash, excludedIDs)
	if NormalizeOpenAICompatiblePlatform(platform) == PlatformOpenAI && !openAISelectionExempt(ctx) && !openAISelectionManualOnly(ctx) {
		s.prepareOpenAIStickyChange(ctx, groupID, sessionHash)
	}
	resilience.StateFrom(ctx).ResetStickyBypassReason()
	defer func() { selectionErr = capabilitySelectionError(ctx, selectionErr) }()
	platform = NormalizeOpenAICompatiblePlatform(platform)
	if s.checkChannelPricingRestriction(ctx, groupID, requestedModel) {
		slog.Warn("channel pricing restriction blocked request",
			"group_id", derefGroupID(groupID),
			"model", requestedModel)
		return nil, fmt.Errorf("%w supporting model: %s (channel pricing restriction)", ErrNoAvailableAccounts, requestedModel)
	}

	cfg := s.schedulingConfig()
	needsUpstreamCheck := s.needsUpstreamChannelRestrictionCheck(ctx, groupID)
	parent, _ := ctx.Value(openAISelectionRequestKey{}).(OpenAIAccountScheduleRequest)
	req := OpenAIAccountScheduleRequest{GroupID: groupID, Platform: platform, SessionHash: sessionHash, RequestedModel: requestedModel, ExcludedIDs: excludedIDs, RequireCompact: requireCompact, RequiredCapability: requiredCapability, UseUpstreamTokenCost: useUpstreamTokenCost, baseExclusions: parent.baseExclusions, candidateConstraint: parent.candidateConstraint, RequirePrivacySet: s.openAIGroupRequiresPrivacySet(ctx, groupID)}
	req.NoWait = openAISelectionNoWait(ctx)
	if state, _ := ctx.Value(openAILegacyStickyCapacityKey{}).(*openAILegacyStickyCapacity); state != nil {
		req.RequiredTransport, req.RequiredImageCapability = state.transport, state.image
	}
	var stickyAccountID int64
	missingBinding := sessionHash == ""
	if sessionHash != "" && s.cache != nil {
		stickyAccountID, missingBinding, _ = s.lookupStickySessionAccount(ctx, groupID, sessionHash)
	}
	if firstSelection && missingBinding && !requestExcluded && req.candidateConstraint == nil && platform == PlatformOpenAI &&
		s.newSessionAliasAbsent(ctx, groupID, sessionHash) &&
		!openAISelectionExempt(ctx) && !openAISelectionManualOnly(ctx) {
		newSessionLogState.outcome = newOpenAINewSessionOutcome(ctx, req)
	}
	if !missingBinding || preserveOpenAIGuardianParentBinding(ctx, sessionHash) || preserveOpenAIRejectionBinding(ctx, sessionHash) {
		newSessionLogState.outcome = nil
	}
	req.newSessionOutcome = newSessionLogState.outcome
	ctx = context.WithValue(ctx, openAISelectionRequestKey{}, req)
	trial := s.newSelectionTrial(ctx, req, stickyAccountID)
	ctx = context.WithValue(ctx, selectionTrialContextKey{}, trial)
	defer func() {
		planOpenAIStickyReplacement(ctx, groupID, sessionHash, requestedModel, selection)
		trial.finish(ctx, selection)
	}()
	var accounts []Account
	var membersErr error
	loaded := false
	members := func() ([]Account, error) {
		if !loaded {
			accounts, membersErr = s.listSelectionMembers(ctx, groupID, platform)
			loaded = true
		}
		return accounts, membersErr
	}
	// ============ Layer 1: Sticky session ============
	if sessionHash != "" {
		accountID := stickyAccountID
		if accountID > 0 {
			account, err := s.getSchedulableAccount(ctx, accountID)
			excluded, firstOutput := stickyOwnerExclusions(ctx, accountID, excludedIDs)
			softOwner := false
			if err != nil {
				resilience.StateFrom(ctx).NoteStickyBypassReason("owner_lookup_failed")
			} else if account == nil {
				resilience.StateFrom(ctx).NoteStickyBypassReason("owner_unavailable")
			}
			if err == nil && account != nil {
				if openAIProfitFloorExcluded(ctx, account) {
					resilience.StateFrom(ctx).NoteStickyBypassReason(openAIProfitFilterReasonFloor)
					_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
					account = nil
				}
			}
			if err == nil && account != nil && excluded {
				resilience.StateFrom(ctx).NoteStickyBypassReason("owner_excluded")
			}
			if err == nil && account != nil && !excluded {
				softOwner = s.resilienceKeepOpenAISoftOwner(ctx, account, platform, requestedModel)
			}
			if softOwner {
				resilience.StateFrom(ctx).NoteStickyBypassReason("soft_owner_preserved")
			}
			if err == nil && account != nil && !excluded && !softOwner {
				clearSticky := shouldClearStickySession(account, requestedModel)
				if clearSticky {
					resilience.StateFrom(ctx).NoteStickyBypassReason("owner_should_clear")
					_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
				}
				eligible := !clearSticky && isOpenAICompatibleAccountEligibleForRequest(ctx, account, platform, requestedModel, false, requiredCapability, s)
				if !clearSticky && !eligible {
					resilience.StateFrom(ctx).NoteStickyBypassReason("owner_ineligible")
				}
				if eligible {
					var transient bool
					var profitReason string
					account, transient, profitReason = s.recheckOpenAIStickyOwnerFromDB(ctx, account, groupID, platform, requestedModel, requireCompact, requiredCapability)
					if account == nil {
						if !transient {
							resilience.StateFrom(ctx).NoteStickyBypassReason("owner_group_mismatch")
							_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
						} else {
							resilience.StateFrom(ctx).NoteStickyBypassReason("owner_recheck_transient")
						}
					} else if !s.openAIAccountMatchesSchedulingGroup(account, groupID) {
						resilience.StateFrom(ctx).NoteStickyBypassReason("owner_group_mismatch")
						_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
					} else if profitReason != "" {
						resilience.StateFrom(ctx).NoteStickyBypassReason(profitReason)
						if profitReason == openAIProfitFilterReasonFloor {
							_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
						}
					} else if s.isOpenAIAccountRequestRuntimeBlockedWithContext(ctx, account, requestedModel, requireCompact) {
						resilience.StateFrom(ctx).NoteStickyBypassReason("runtime_blocked")
						_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
					} else if needsUpstreamCheck && s.isUpstreamModelRestrictedByChannel(ctx, *groupID, account, requestedModel, requireCompact) {
						resilience.StateFrom(ctx).NoteStickyBypassReason("channel_upstream_restricted")
						_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
					} else if !parentHealthyForShadow(account, s.parentAccountLookup(ctx)) {
						resilience.StateFrom(ctx).NoteStickyBypassReason("shadow_parent_unhealthy")
						_ = s.deleteStickySessionAccountIDIfOwner(ctx, groupID, sessionHash, accountID)
					} else if ok, reason := s.isAccountRequestCompatibleReason(ctx, account, req); !ok {
						resilience.StateFrom(ctx).NoteStickyBypassReason(reason)
					} else if !s.isAccountTransportCompatible(account, req.RequiredTransport) {
						resilience.StateFrom(ctx).NoteStickyBypassReason("transport_incompatible")
					} else if firstOutput {
						resilience.StateFrom(ctx).NoteStickyBypassReason("first_output_avoid")
					} else {
						if moved := s.selectSessionOwner(ctx, req, account, members); moved != nil {
							return moved, nil
						}
						result, err := s.acquireSelectionSlot(ctx, account, req.candidateConstraint)
						if err == nil && result != nil && result.Acquired {
							selection, selectErr := withOpenAISelectionSlotGuard(result.ReleaseFunc, func(release func()) (*AccountSelectionResult, error) {
								if req.candidateConstraint != nil {
									account = s.constrainedSlotAccount(ctx, req, account, result)
									if account == nil {
										return nil, nil
									}
								}
								selection, err := s.newAcquiredSelectionResult(ctx, account, release)
								if err != nil {
									return nil, err
								}
								_ = s.refreshStickySessionTTL(ctx, groupID, sessionHash, s.openAIStickyBindingTTL(groupID), stickyAccountID)
								return markStickySessionHit(selection, true), nil
							})
							if selectErr != nil {
								return nil, selectErr
							}
							if selection != nil {
								return selection, nil
							}
						} else {
							// Borrowing admits the snapshot using its original filters and
							// checks group privacy on the fresh row after acquiring.
							capacityReq := OpenAIAccountScheduleRequest{
								GroupID: groupID, Platform: platform, SessionHash: sessionHash, RequestedModel: requestedModel,
								ExcludedIDs: excludedIDs, RequireCompact: requireCompact, RequiredCapability: requiredCapability,
								UseUpstreamTokenCost: useUpstreamTokenCost, SkipStickyCapacityRetry: err != nil,
								candidateConstraint: req.candidateConstraint,
							}
							selection, capacityErr := s.selectOpenAIStickyCapacity(ctx, account, openAILegacyStickyCapacityRequest(ctx, capacityReq))
							if selection != nil && selection.StickyCapacitySpillover {
								resilience.StateFrom(ctx).NoteStickyBypassReason("capacity_overflow")
							} else {
								resilience.StateFrom(ctx).NoteStickyBypassReason("concurrency_full")
							}
							return selection, capacityErr
						}
					}
				}
			}
		}
	}

	accounts, err := members()
	if err != nil {
		if newSessionLogState.outcome != nil {
			newSessionLogState.outcome.noCandidateReason = "candidate_read_failed"
		}
		return nil, err
	}
	newSessionLogState.outcome.beginPool()
	candidates, stats := s.selectionCandidates(ctx, req, accounts)
	newSessionLogState.outcome.recordFilterStats(stats, candidates)
	if len(candidates) == 0 {
		return nil, noAvailableOpenAISelectionError(requestedModel, false, stats.summary(""), stats.capabilityOnly())
	}
	loadRequests := selectionLoadRequests(candidates)
	checked := make(map[int64]*Account)
	tryAcquire := func(loads map[int64]*AccountLoadInfo) (*AccountSelectionResult, bool, error) {
		available := s.selectionAvailable(ctx, candidates, loads)
		s.sortSelectionAccounts(ctx, available, req, loads)
		attempted := len(available) > 0
		for len(available) > 0 {
			a := available[0]
			available = available[1:]
			if ctx.Err() != nil {
				return nil, true, ctx.Err()
			}
			fresh := s.recheckSelectionAccount(ctx, req, a)
			if fresh == nil {
				continue
			}
			checked[fresh.ID] = fresh
			slot, err := s.acquireSelectionSlot(ctx, fresh, req.candidateConstraint)
			if err != nil || slot == nil || !slot.Acquired {
				newSessionLogState.outcome.markOrdinarySlotUnavailable(fresh.ID)
				continue
			}
			selected, retryTrial, err := s.finishSelectionSlot(ctx, req, fresh, slot, trial, loads)
			if err != nil {
				if newSessionLogState.outcome != nil {
					newSessionLogState.outcome.noCandidateReason = "selection_failed"
				}
				return nil, true, err
			}
			if selected == nil {
				if retryTrial == nil {
					delete(checked, fresh.ID) // a vetoed row cannot be reused for a wait plan
				} else {
					// The ordinary trial requeue must not reorder the original suffix.
					available = append(available[:len(available):len(available)], retryTrial)
					s.sortSelectionAccounts(ctx, available, req, loads)
				}
				continue
			}
			return selected, true, nil
		}
		return nil, attempted, nil
	}
	var loads map[int64]*AccountLoadInfo
	var loadErr error
	withLoads := s.concurrencyService != nil && cfg.LoadBatchEnabled
	if withLoads {
		if req.NoWait {
			loads, loadErr = s.concurrencyService.GetAccountsLoadBatchFresh(ctx, loadRequests)
		} else {
			loads, loadErr = s.concurrencyService.GetAccountsLoadBatch(ctx, loadRequests)
		}
	}
	if loadErr != nil {
		loads = nil
	}
	selected, attempted, err := tryAcquire(loads)
	if err != nil || selected != nil {
		return selected, err
	}
	if withLoads && loadErr == nil && attempted {
		if freshLoads, e := s.concurrencyService.GetAccountsLoadBatchFresh(ctx, loadRequests); e == nil {
			loads = freshLoads
			if selected, _, err = tryAcquire(loads); err != nil || selected != nil {
				return selected, err
			}
		}
	}
	if req.NoWait {
		return nil, noAvailableOpenAISelectionError(requestedModel, false, stats.summary("concurrency_full"))
	}
	if selected, err = openAIMonitorProbeFreeSlot(ctx, tryAcquire); err != nil || selected != nil {
		return selected, err
	}
	waitCtx := withoutCollabSelectionHint(ctx)
	s.sortSelectionAccounts(waitCtx, candidates, req, loads)
	for len(candidates) > 0 {
		a := candidates[0]
		candidates = candidates[1:]
		fresh := checked[a.ID]
		if fresh == nil {
			fresh = s.recheckSelectionAccount(ctx, req, a)
		}

		if fresh == nil {
			continue
		}
		full := buildSelectionKey(s.selectionView(), derefGroupID(groupID), requestedModel, fresh, s.selectionRequest(ctx, req, loads), s.selectionNow()).Tier >= 1
		reservation, accepted := trial.reserve(ctx, fresh, full)
		if !accepted {
			candidates = append(candidates, fresh)
			s.sortSelectionAccounts(waitCtx, candidates, req, loads)
			continue
		}
		trial.selected = reservation
		return s.newSelectionResult(ctx, fresh, false, nil, &AccountWaitPlan{AccountID: fresh.ID, MaxConcurrency: fresh.Concurrency, Timeout: cfg.FallbackWaitTimeout, MaxWaiting: cfg.FallbackMaxWaiting})
	}
	if requireCompact {
		return nil, ErrNoAvailableCompactAccounts
	}
	return nil, ErrNoAvailableAccounts
}

func (s *OpenAIGatewayService) listSchedulableAccounts(ctx context.Context, groupID *int64, platform string) ([]Account, error) {
	platform = NormalizeOpenAICompatiblePlatform(platform)
	if s.schedulerSnapshot != nil {
		accounts, _, err := s.schedulerSnapshot.ListSchedulableAccounts(ctx, groupID, platform, false)
		if err != nil {
			return accounts, err
		}
		accounts = s.filterOpenAIAccountsBySchedulingThreshold(ctx, accounts)
		if platform == PlatformGrok {
			accounts = s.filterGrokFreeQuotaAccountsForOpenAI(ctx, accounts)
		}
		return accounts, nil
	}
	var accounts []Account
	var err error
	if s.cfg != nil && s.cfg.RunMode == config.RunModeSimple {
		accounts, err = s.accountRepo.ListSchedulableByPlatform(ctx, platform)
	} else if groupID != nil {
		accounts, err = s.accountRepo.ListSchedulableByGroupIDAndPlatform(ctx, *groupID, platform)
	} else {
		accounts, err = s.accountRepo.ListSchedulableUngroupedByPlatform(ctx, platform)
	}
	if err != nil {
		return nil, fmt.Errorf("query accounts failed: %w", err)
	}
	accounts = s.filterOpenAIAccountsBySchedulingThreshold(ctx, accounts)
	if platform == PlatformGrok {
		accounts = s.filterGrokFreeQuotaAccountsForOpenAI(ctx, accounts)
	}
	return accounts, nil
}

// Use the account row already loaded by selection. Only constrained retries
// apply adaptive pressure here; ordinary acquisition retains its original limit.
func (s *OpenAIGatewayService) selectionSlotLimit(account *Account, constraint *openAIRequestCandidateConstraint) int {
	if constraint != nil && account.Concurrency > 0 && s.codexPressureEnabled(account.ID) {
		return min(account.Concurrency, codexPressureOf(account).Limit)
	}
	return account.Concurrency
}

func (s *OpenAIGatewayService) acquireSelectionSlot(ctx context.Context, account *Account, constraint *openAIRequestCandidateConstraint) (*AcquireResult, error) {
	return s.tryAcquireAccountSlot(ctx, account.ID, s.selectionSlotLimit(account, constraint))
}

func (s *OpenAIGatewayService) tryAcquireAccountSlot(ctx context.Context, accountID int64, maxConcurrency int) (*AcquireResult, error) {
	if s.concurrencyService == nil {
		return &AcquireResult{Acquired: true, accountLimit: maxConcurrency, ReleaseFunc: func() {}}, nil
	}
	result, err := s.concurrencyService.AcquireAccountSlot(ctx, accountID, maxConcurrency)
	guardAcquiredSelectionSlot(ctx, result)
	if result != nil && result.Acquired {
		result.accountLimit = maxConcurrency
	}
	if err != nil {
		observeSelectionFailure(ctx, accountID, string(SelectionReasonDependencyError), err)
	} else if result == nil || !result.Acquired {
		observeSelectionFailure(ctx, accountID, string(SelectionReasonConcurrencyFull), nil)
	} else {
		observeSelectionReady(ctx, accountID)
	}
	if err == nil && result != nil && !result.Acquired && resilience.CollabAttemptFrom(ctx).AccountEffectsAllowed() {
		s.selectionFullMarks.Mark(accountID, s.selectionNow())
	}
	return result, err
}

type openAISelectionSlotGuard struct {
	releaseOnce func()
	owned       bool
}

func newOpenAISelectionSlotGuard(release func()) *openAISelectionSlotGuard {
	if release == nil {
		release = func() {}
	}
	return &openAISelectionSlotGuard{releaseOnce: sync.OnceFunc(release), owned: true}
}

func (g *openAISelectionSlotGuard) releaseFunc() func() { return g.releaseOnce }

func (g *openAISelectionSlotGuard) releaseIfOwned() {
	if g != nil && g.owned {
		g.releaseOnce()
	}
}

func (g *openAISelectionSlotGuard) transfer() {
	g.owned = false
}

func withOpenAISelectionSlotGuard(release func(), finish func(func()) (*AccountSelectionResult, error)) (*AccountSelectionResult, error) {
	guard := newOpenAISelectionSlotGuard(release)
	defer guard.releaseIfOwned()
	selection, err := finish(guard.releaseFunc())
	if err == nil && selection != nil {
		guard.transfer()
	}
	return selection, err
}

// finishSelectionSlot owns an acquired slot until admission, trial reservation,
// and sticky binding have completed. A rejected trial row is returned to the
// ordinary selector so the next pass can consider it in the same order.
func (s *OpenAIGatewayService) finishSelectionSlot(ctx context.Context, req OpenAIAccountScheduleRequest, fresh *Account, slot *AcquireResult, trial *selectionTrial, loads map[int64]*AccountLoadInfo) (selected *AccountSelectionResult, retryTrial *Account, err error) {
	selected, err = withOpenAISelectionSlotGuard(slot.ReleaseFunc, func(release func()) (*AccountSelectionResult, error) {
		latest := s.admitSelectionSlot(ctx, req, fresh, slot)
		if latest == nil {
			return nil, nil
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		full := buildSelectionKey(s.selectionView(), derefGroupID(req.GroupID), req.RequestedModel, latest, s.selectionRequest(ctx, req, loads), s.selectionNow()).Tier >= 1
		reservation, accepted := trial.reserve(ctx, latest, full)
		if !accepted {
			retryTrial = latest
			return nil, nil
		}
		trial.selected = reservation
		selection, err := s.newAcquiredSelectionResult(ctx, latest, release)
		if err != nil {
			return nil, err
		}
		if req.SessionHash != "" && (!trial.isTrial(latest) || !trial.borrowing(ctx)) && !gatewayProfitControlGateActive(ctx) {
			_ = s.bindOpenAIStickySessionDuringSelection(ctx, req.GroupID, req.SessionHash, latest.ID)
		}
		return selection, nil
	})
	return selected, retryTrial, err
}

func (s *OpenAIGatewayService) resolveFreshSchedulableOpenAIAccount(ctx context.Context, account *Account, platform string, requestedModel string, requireCompact bool, requiredCapability OpenAIEndpointCapability) *Account {
	fresh := s.resolveFreshSchedulableOpenAIAccountBeforeProfit(ctx, account, platform, requestedModel, requireCompact, requiredCapability)
	if fresh == nil {
		return nil
	}
	if vetoed, reason := openAIProfitControlVetoReason(ctx, fresh); vetoed {
		observeSelectionFailure(ctx, fresh.ID, reason, nil)
		return nil
	}
	return fresh
}

func (s *OpenAIGatewayService) resolveFreshSchedulableOpenAIAccountBeforeProfit(ctx context.Context, account *Account, platform string, requestedModel string, requireCompact bool, requiredCapability OpenAIEndpointCapability) *Account {
	if account == nil {
		return nil
	}
	platform = NormalizeOpenAICompatiblePlatform(platform)

	fresh := account
	if s.schedulerSnapshot != nil {
		current, err := s.getSchedulableAccount(ctx, account.ID)
		if err != nil || current == nil {
			observeSelectionFailure(ctx, account.ID, string(SelectionReasonDependencyError), err)
			return nil
		}
		fresh = current
	}

	if !isOpenAICompatibleAccountEligibleForRequestBeforeProfit(ctx, fresh, platform, requestedModel, requireCompact, requiredCapability, s) {
		return nil
	}
	if !parentHealthyForShadow(fresh, s.parentAccountLookup(ctx)) {
		observeSelectionFailure(ctx, fresh.ID, "shadow_parent_unhealthy", nil)
		return nil
	}
	if s.isOpenAIAccountRequestRuntimeBlockedWithContext(ctx, fresh, requestedModel, requireCompact) {
		observeSelectionFailure(ctx, fresh.ID, "runtime_blocked", nil)
		return nil
	}
	if s.isOpenAIAccountBlockedBySchedulingThreshold(ctx, fresh) {
		observeSelectionFailure(ctx, fresh.ID, "account_scheduling_threshold", nil)
		return nil
	}
	return fresh
}

// parentAccountLookup 返回供 parentHealthyForShadow 使用的母账号解析闭包:经 accountRepo
// 按 ID 取当前 Account(repo 为空时 fail-closed 返回 nil)。统一调度/粘连各路径的母账号解析,
// 取代各调用点重复内联的同一闭包(历史上 recheck 等路径还漏写过 accountRepo==nil 守卫)。
// L2 候选循环改用带 per-pass 缓存的 parentLookupL2,不走此方法。
func (s *OpenAIGatewayService) parentAccountLookup(ctx context.Context) func(int64) *Account {
	return func(id int64) *Account {
		if s.accountRepo == nil {
			return nil
		}
		a, _ := s.accountRepo.GetByID(ctx, id)
		return a
	}
}

func (s *OpenAIGatewayService) recheckSelectedOpenAIAccountFromDB(ctx context.Context, account *Account, groupID *int64, platform string, requestedModel string, requireCompact bool, requiredCapability OpenAIEndpointCapability) *Account {
	latest := s.recheckSelectedOpenAIAccountFromDBBeforeProfit(ctx, account, groupID, platform, requestedModel, requireCompact, requiredCapability)
	if latest == nil {
		return nil
	}
	if vetoed, reason := openAIProfitControlVetoReason(ctx, latest); vetoed {
		observeSelectionFailure(ctx, latest.ID, reason, nil)
		return nil
	}
	return latest
}

func (s *OpenAIGatewayService) recheckSelectedOpenAIAccountFromDBBeforeProfit(ctx context.Context, account *Account, groupID *int64, platform string, requestedModel string, requireCompact bool, requiredCapability OpenAIEndpointCapability) *Account {
	if account == nil {
		return nil
	}
	platform = NormalizeOpenAICompatiblePlatform(platform)
	if s.schedulerSnapshot == nil || s.accountRepo == nil {
		if s.openAIGroupRequiresPrivacySet(ctx, groupID) && !account.IsPrivacySet() {
			observeSelectionFailure(ctx, account.ID, "privacy_not_set", nil)
			return nil
		}
		if !isOpenAICompatibleAccountEligibleForRequestBeforeProfit(ctx, account, platform, requestedModel, requireCompact, requiredCapability, s) {
			return nil
		}
		if s.isOpenAIAccountBlockedBySchedulingThreshold(ctx, account) {
			observeSelectionFailure(ctx, account.ID, "account_scheduling_threshold", nil)
			return nil
		}
		if !parentHealthyForShadow(account, s.parentAccountLookup(ctx)) {
			observeSelectionFailure(ctx, account.ID, "shadow_parent_unhealthy", nil)
			return nil
		}
		return account
	}

	latest, _ := s.readAndRecheckOpenAIAccountBeforeProfit(ctx, account.ID, groupID, platform, requestedModel, requireCompact, requiredCapability)
	return latest
}

// The caller has a scheduling snapshot. Return the underlying read error so
// a first-output borrower can distinguish it from a failed admission check.
func (s *OpenAIGatewayService) readAndRecheckOpenAIAccountBeforeProfit(ctx context.Context, accountID int64, groupID *int64, platform, requestedModel string, requireCompact bool, requiredCapability OpenAIEndpointCapability) (*Account, error) {
	latest, err := s.accountRepo.GetByID(ctx, accountID)
	if err != nil || latest == nil {
		observeSelectionFailure(ctx, accountID, string(SelectionReasonDependencyError), err)
		return nil, err
	}
	return s.recheckLatestOpenAIAccount(ctx, latest, groupID, platform, requestedModel, requireCompact, requiredCapability), nil
}

// recheckLatestOpenAIAccount applies the DB recheck to an account just read.
func (s *OpenAIGatewayService) recheckLatestOpenAIAccount(ctx context.Context, latest *Account, groupID *int64, platform string, requestedModel string, requireCompact bool, requiredCapability OpenAIEndpointCapability) *Account {
	if unknown, _ := ctx.Value(openAIAdmissionUnknownGroupKey{}).(bool); !unknown && !s.openAIAccountMatchesSchedulingGroup(latest, groupID) {
		observeSelectionFailure(ctx, latest.ID, "excluded", nil)
		return nil
	}
	if s.openAIGroupRequiresPrivacySet(ctx, groupID) && !latest.IsPrivacySet() {
		observeSelectionFailure(ctx, latest.ID, "privacy_not_set", nil)
		return nil
	}
	if reason := openAICompatibleAccountEligibilityFailureReasonBeforeProfit(ctx, latest, platform, requestedModel, requireCompact, requiredCapability, s); reason != "" {
		compactOutbound := ""
		if requireCompact {
			compactOutbound = s.openAICodexTicketOutboundModel(latest, requestedModel, true)
		}
		if reason != "model_rate_limited" || !lastResortModelLimitSoft(ctx, latest, requestedModel, requireCompact, compactOutbound) {
			return nil
		}
	}
	if !parentHealthyForShadow(latest, s.parentAccountLookup(ctx)) {
		observeSelectionFailure(ctx, latest.ID, "shadow_parent_unhealthy", nil)
		return nil
	}
	if !resilienceLastResortGate(ctx) && s.isOpenAIAccountRequestRuntimeBlockedWithContext(ctx, latest, requestedModel, requireCompact) {
		observeSelectionFailure(ctx, latest.ID, "runtime_blocked", nil)
		return nil
	}
	if s.isOpenAIAccountBlockedBySchedulingThreshold(ctx, latest) {
		observeSelectionFailure(ctx, latest.ID, "account_scheduling_threshold", nil)
		return nil
	}
	return latest
}

func (s *OpenAIGatewayService) openAIAccountMatchesSchedulingGroup(account *Account, groupID *int64) bool {
	if s != nil && s.cfg != nil && s.cfg.RunMode == config.RunModeSimple {
		return account != nil
	}
	return openAIStickyAccountMatchesGroup(account, groupID)
}

func (s *OpenAIGatewayService) getSchedulableAccount(ctx context.Context, accountID int64) (*Account, error) {
	var (
		account *Account
		err     error
	)
	if s.schedulerSnapshot != nil {
		account, err = s.schedulerSnapshot.GetAccount(ctx, accountID)
	} else {
		account, err = s.accountRepo.GetByID(ctx, accountID)
	}
	if err != nil || account == nil {
		return account, err
	}
	if change := pendingOpenAIStickyChange(ctx); change != nil && change.expected.AccountID == account.ID {
		if req, ok := ctx.Value(openAISelectionRequestKey{}).(OpenAIAccountScheduleRequest); ok {
			change.mu.Lock()
			change.fromModel = OpenAIAttemptModel(account, req.RequestedModel)
			change.mu.Unlock()
		}
	}
	state := resilience.StateFrom(ctx)
	if account.ID == state.StickyOwner() {
		if _, _, reason := resiliencePenaltyOf(account, "", time.Now()); reason == "balance_exhausted" {
			state.NoteStickyBypassReason(reason)
		}
	}
	if s.isOpenAIAccountBlockedBySchedulingThreshold(ctx, account) {
		observeSelectionFailure(ctx, account.ID, "account_scheduling_threshold", nil)
		return nil, nil
	}
	// Legacy sticky (advanced scheduler off) must still free-gate Grok OAuth.
	if account.IsGrok() {
		if gated := s.filterGrokFreeQuotaAccountsForOpenAI(ctx, []Account{*account}); len(gated) == 0 {
			return nil, nil
		}
	}
	return account, nil
}

// filterGrokFreeQuotaAccountsForOpenAI applies the same local free soft-gate as
// GatewayService / advanced scheduler, for OpenAI-compatible legacy selection.
func (s *OpenAIGatewayService) filterGrokFreeQuotaAccountsForOpenAI(ctx context.Context, accounts []Account) []Account {
	if s == nil {
		return accounts
	}
	return filterGrokFreeQuotaAccountsCore(ctx, s.cfg, s.usageLogRepo, &openaiGrokFreeQuotaGateCache, accounts)
}

func (s *OpenAIGatewayService) filterOpenAIAccountsBySchedulingThreshold(ctx context.Context, accounts []Account) []Account {
	if len(accounts) == 0 {
		return accounts
	}

	filtered := make([]Account, 0, len(accounts))
	for i := range accounts {
		if s.isOpenAIAccountBlockedBySchedulingThreshold(ctx, &accounts[i]) {
			continue
		}
		filtered = append(filtered, accounts[i])
	}
	return filtered
}

func (s *OpenAIGatewayService) isOpenAIAccountBlockedBySchedulingThreshold(ctx context.Context, account *Account) bool {
	if s == nil || s.rateLimitService == nil || account == nil {
		return false
	}
	return s.rateLimitService.ApplyAccountSchedulingThreshold(ctx, account)
}

func (s *OpenAIGatewayService) hydrateSelectedAccount(ctx context.Context, account *Account) (*Account, error) {
	// DB-backed selection already returns the full account used for admission
	// and slot acquisition. Rehydrating it from the cache can restore stale limits.
	if account == nil || s.schedulerSnapshot == nil || s.accountRepo != nil {
		return account, nil
	}
	hydrated, err := s.schedulerSnapshot.GetAccount(ctx, account.ID)
	if err != nil {
		return nil, err
	}
	if hydrated == nil {
		return nil, fmt.Errorf("selected openai account %d not found during hydration", account.ID)
	}
	return hydrated, nil
}

func (s *OpenAIGatewayService) newSelectionResult(ctx context.Context, account *Account, acquired bool, release func(), waitPlan *AccountWaitPlan) (*AccountSelectionResult, error) {
	hydrated, err := s.hydrateSelectedAccount(ctx, account)
	if err != nil {
		if account != nil {
			observeSelectionFailure(ctx, account.ID, "dependency_error", err)
		}
		return nil, err
	}
	return selectionResultForAccount(ctx, hydrated, acquired, release, waitPlan), nil
}

// Selection on a fully admitted account can construct the result without a
// second hydration that could replace the admitted row.
func selectionResultForAccount(ctx context.Context, account *Account, acquired bool, release func(), waitPlan *AccountWaitPlan) *AccountSelectionResult {
	return attachSelectionProfitGate(ctx, &AccountSelectionResult{
		Account:     account,
		Acquired:    acquired,
		ReleaseFunc: release,
		WaitPlan:    waitPlan,
	})
}

func (s *OpenAIGatewayService) newAcquiredSelectionResult(ctx context.Context, account *Account, release func()) (*AccountSelectionResult, error) {
	selection, err := s.newSelectionResult(ctx, account, true, release, nil)
	if err != nil && release != nil {
		release()
	}
	return selection, err
}

// markStickySessionHit 在选号结果上记录账号是否来自会话粘性命中。
func markStickySessionHit(selection *AccountSelectionResult, hit bool) *AccountSelectionResult {
	if selection != nil && hit {
		selection.stickySessionHit = true
	}
	return selection
}

func (s *OpenAIGatewayService) schedulingConfig() config.GatewaySchedulingConfig {
	if s.cfg != nil {
		return s.cfg.Gateway.Scheduling
	}
	return config.GatewaySchedulingConfig{
		StickySessionMaxWaiting:  3,
		StickySessionWaitTimeout: 45 * time.Second,
		FallbackWaitTimeout:      30 * time.Second,
		FallbackMaxWaiting:       100,
		LoadBatchEnabled:         true,
		SlotCleanupInterval:      30 * time.Second,
	}
}

// A constrained retry may only use the authoritative account row read after
// acquisition. Never replace that row with a scheduling-cache projection.
func (s *OpenAIGatewayService) constrainedSlotAccount(ctx context.Context, req OpenAIAccountScheduleRequest, candidate *Account, slot *AcquireResult) *Account {
	if s.accountRepo == nil || candidate == nil {
		return nil
	}
	latest, err := s.accountRepo.GetByID(ctx, candidate.ID)
	if err != nil || latest == nil || latest.ID != candidate.ID {
		observeSelectionFailure(ctx, candidate.ID, string(SelectionReasonDependencyError), err)
		return nil
	}
	if slot != nil && slot.accountLimit != s.selectionSlotLimit(latest, req.candidateConstraint) {
		if req.candidateConstraint.changedLimits == nil {
			req.candidateConstraint.changedLimits = make(map[int64]struct{})
		}
		req.candidateConstraint.changedLimits[candidate.ID] = struct{}{}
		return nil // This slot (possibly unlimited) was admitted under a different limit.
	}
	// Only the full row carries both the upstream URL and the account's FCO override.
	if state := openAIConversionRetryFrom(ctx); state != nil && state.used && state.fcoRewritten && !openAIFCOConversionReplayAllowed(ctx, latest) {
		state.wireRejected.Store(true)
		return nil
	}
	latest, reason := s.recheckSelectionAdmission(ctx, req, latest)
	if reason != "" {
		observeSelectionFailure(ctx, candidate.ID, reason, nil)
		return nil
	}
	return latest
}

func (s *OpenAIGatewayService) admitSelectionSlot(ctx context.Context, req OpenAIAccountScheduleRequest, candidate *Account, slot *AcquireResult) *Account {
	if req.candidateConstraint != nil {
		return s.constrainedSlotAccount(ctx, req, candidate, slot)
	}
	latest, veto, _ := s.SelectionAdmissionVeto(ctx, candidate)
	if veto {
		return nil
	}
	return latest
}

// SelectionAdmissionVeto evaluates the account just read by selection without
// repeating authoritative reads on an immediate slot acquisition.
func (s *OpenAIGatewayService) SelectionAdmissionVeto(ctx context.Context, account *Account) (*Account, bool, string) {
	return s.selectionAdmissionVeto(ctx, account, true)
}

// A post-wait database read already owns the newest membership projection.
// Only immediate admission refreshes its cost/account snapshot from cache.
func (s *OpenAIGatewayService) selectionAdmissionVeto(ctx context.Context, account *Account, refreshCache bool) (*Account, bool, string) {
	if account == nil {
		return nil, true, "account_nil"
	}
	// Preserve the existing profit-gate refresh from shared cache, without the
	// snapshot service's DB fallback. An immediate request must never repeat
	// its authoritative read just because a cache entry is missing.
	if refreshCache && s != nil && gatewayProfitControlGateActive(ctx) && s.schedulerSnapshot != nil && s.schedulerSnapshot.cache != nil {
		cached, err := s.schedulerSnapshot.cache.GetAccount(ctx, account.ID)
		if err == nil && cached != nil && !cached.UpdatedAt.Before(account.UpdatedAt) {
			account = cached
		}
	}
	req, known := ctx.Value(openAISelectionRequestKey{}).(OpenAIAccountScheduleRequest)
	if !known {
		req.Platform = account.Platform
		ctx = context.WithValue(ctx, openAIAdmissionUnknownGroupKey{}, true)
	}
	if known {
		if _, cached := ctx.Value(openAIGroupPrivacyRequirementContextKey{}).(openAIGroupPrivacyRequirement); !cached {
			ctx = context.WithValue(ctx, openAIGroupPrivacyRequirementContextKey{}, openAIGroupPrivacyRequirement{groupID: derefGroupID(req.GroupID), required: req.RequirePrivacySet})
		}
	}
	latest, reason := s.recheckSelectionAdmission(ctx, req, account)
	if reason != "" {
		observeSelectionFailure(ctx, account.ID, reason, nil)
	}
	return latest, reason != "", reason
}

// SelectionAdmissionVetoLatest is reserved for a slot reached after waiting or
// a subsequent WebSocket turn. Normal immediate selection uses its fresh row.
func (s *OpenAIGatewayService) SelectionAdmissionVetoLatest(ctx context.Context, account *Account) (*Account, bool, string) {
	if account == nil {
		return nil, true, "account_nil"
	}
	if req, known := ctx.Value(openAISelectionRequestKey{}).(OpenAIAccountScheduleRequest); known {
		req.RequirePrivacySet = s.loadOpenAIGroupRequiresPrivacySet(ctx, req.GroupID)
		ctx = context.WithValue(ctx, openAIGroupPrivacyRequirementContextKey{}, openAIGroupPrivacyRequirement{groupID: derefGroupID(req.GroupID), required: req.RequirePrivacySet})
		ctx = context.WithValue(ctx, openAISelectionRequestKey{}, req)
	}
	ctx = s.withOpenAIQuotaAutoPauseContext(ctx)
	latest := account
	if s != nil && s.accountRepo != nil {
		var err error
		latest, err = s.accountRepo.GetByID(ctx, account.ID)
		if err != nil || latest == nil {
			observeSelectionFailure(ctx, account.ID, string(SelectionReasonDependencyError), err)
			return account, true, string(SelectionReasonDependencyError)
		}
	} else if s != nil && s.schedulerSnapshot != nil {
		var err error
		latest, err = s.schedulerSnapshot.GetAccount(ctx, account.ID)
		if err != nil || latest == nil {
			return account, true, string(SelectionReasonDependencyError)
		}
	}
	latest, vetoed, reason := s.selectionAdmissionVeto(ctx, latest, false)
	if reason == openAIProfitFilterReasonFloor {
		if req, known := ctx.Value(openAISelectionRequestKey{}).(OpenAIAccountScheduleRequest); known && req.SessionHash != "" {
			resilience.StateFrom(ctx).NoteStickyBypassReason(reason)
			_ = s.deleteStickySessionAccountIDIfOwner(ctx, req.GroupID, req.SessionHash, account.ID)
		}
	}
	return latest, vetoed, reason
}

// SelectionAdmissionForResult refreshes only when this result has waited since
// its last account read, including a sticky retry before reaching the handler.
func (s *OpenAIGatewayService) SelectionAdmissionForResult(ctx context.Context, selection *AccountSelectionResult, waited bool) (*Account, bool, string) {
	if waited || selection.admissionWaited {
		return s.SelectionAdmissionVetoLatest(ctx, selection.Account)
	}
	if req, ok := ctx.Value(openAISelectionRequestKey{}).(OpenAIAccountScheduleRequest); ok && req.candidateConstraint != nil {
		latest, veto, reason := s.selectionAdmissionVeto(ctx, selection.Account, false)
		if veto && selection.constrainedImmediate() {
			selection.retireAdmissionVeto(ctx)
		}
		return latest, veto, reason
	}
	return s.SelectionAdmissionVeto(ctx, selection.Account)
}

type openAIAdmissionUnknownGroupKey struct{}

// OpenAIQualityTurnPinned uses the same chain ownership predicate as
// AdvanceOpenAIQualityTurn, before that method can update routing state.
func OpenAIQualityTurnPinned(payload []byte) bool {
	return gjson.GetBytes(payload, "previous_response_id").String() != "" || qualityIncompleteTools(payload)
}

// WithOpenAIQualityTurnExemption scopes the continuation exemption to one turn.
func WithOpenAIQualityTurnExemption(ctx context.Context, pinned bool) context.Context {
	gate, _ := ctx.Value(openAISelectionContextKey{}).(*openAISelectionContext)
	if gate != nil {
		copy := *gate
		copy.exempt = false
		ctx = context.WithValue(ctx, openAISelectionContextKey{}, &copy)
	}
	return context.WithValue(ctx, openAISelectionExemptContextKey{}, pinned)
}

var (
	openAIStickyCapacityRetryDuration = 2 * time.Second
	openAIStickyCapacityRetryInitial  = 50 * time.Millisecond
)

// selectOpenAIStickyCapacity is shared by all three sticky saturation paths.
// The short retry never joins a queue; only the returned final wait plan does.
func (s *OpenAIGatewayService) selectOpenAIStickyCapacity(ctx context.Context, account *Account, req OpenAIAccountScheduleRequest) (selection *AccountSelectionResult, selectionErr error) {
	waited := false
	defer func() {
		if selection != nil && selection.Account.ID == account.ID {
			selection.admissionWaited = waited
		}
	}()
	if req.NoWait || openAISelectionNoWait(ctx) {
		if req.DisableStickyEscape || req.PreviousResponseID != "" {
			return nil, ErrNoAvailableAccounts
		}
		selection, err := s.selectOpenAIStickyCapacityBorrow(ctx, account, req)
		if selection == nil && err == nil {
			err = ErrNoAvailableAccounts
		}
		return selection, err
	}
	cfg := s.schedulingConfig()
	wait := func() (*AccountSelectionResult, error) {
		if s.concurrencyService != nil {
			waitingCount, _ := s.concurrencyService.GetAccountWaitingCount(ctx, account.ID)
			if waitingCount >= cfg.StickySessionMaxWaiting {
				if cfg.LoadBatchEnabled && !openAISelectionExempt(ctx) && !req.DisableStickyEscape && req.PreviousResponseID == "" {
					// Non-OpenAI legacy selection reaches Layer 2 only after the
					// sticky queue fills; try its immediate slots before Layer 3.
					if NormalizeOpenAICompatiblePlatform(req.Platform) != PlatformOpenAI {
						selection, err := s.selectOpenAIStickyCapacityBorrow(ctx, account, req)
						if err != nil || selection != nil {
							return selection, err
						}
					}
					selection, err := s.selectOpenAIStickyCapacityFallbackWait(ctx, account, req)
					if err != nil || selection != nil {
						return selection, err
					}
				}
				selection, err := s.newSelectionResult(ctx, account, false, nil, &AccountWaitPlan{
					AccountID: account.ID, MaxConcurrency: account.Concurrency,
					Timeout: cfg.FallbackWaitTimeout, MaxWaiting: cfg.FallbackMaxWaiting,
				})
				return markStickySessionHit(selection, true), err
			}
		}
		selection, err := s.newSelectionResult(ctx, account, false, nil, &AccountWaitPlan{AccountID: account.ID, MaxConcurrency: account.Concurrency, Timeout: cfg.StickySessionWaitTimeout, MaxWaiting: cfg.StickySessionMaxWaiting})
		return markStickySessionHit(selection, true), err
	}
	if openAISelectionExempt(ctx) || req.DisableStickyEscape || req.PreviousResponseID != "" || req.SkipStickyCapacityRetry || NormalizeOpenAICompatiblePlatform(req.Platform) != PlatformOpenAI {
		return wait()
	}
	retryUntil := time.Now().Add(openAIStickyCapacityRetryDuration)
	retryDelay := openAIStickyCapacityRetryInitial
	for {
		delay := retryDelay
		if remaining := time.Until(retryUntil); remaining < delay {
			delay = remaining
		}
		if delay <= 0 {
			break
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, ctx.Err()
		case <-timer.C:
			waited = true
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			result, err := s.tryAcquireAccountSlot(ctx, account.ID, account.Concurrency)
			if err != nil {
				if ctx.Err() != nil {
					return nil, ctx.Err()
				}
				return wait()
			}
			if result != nil && result.Acquired {
				selection, err := withOpenAISelectionSlotGuard(result.ReleaseFunc, func(release func()) (*AccountSelectionResult, error) {
					return s.newAcquiredSelectionResult(ctx, account, release)
				})
				return markStickySessionHit(selection, true), err
			}
		}
		if retryDelay < 200*time.Millisecond {
			retryDelay *= 2
			if retryDelay > 200*time.Millisecond {
				retryDelay = 200 * time.Millisecond
			}
		}
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	borrowed, err := s.selectOpenAIStickyCapacityBorrow(ctx, account, req)
	if err != nil || borrowed != nil {
		return borrowed, err
	}
	return wait()
}

// selectOpenAIStickyCapacityBorrow tries only immediately available spillover
// accounts. It deliberately does not wait on the sticky owner or create a wait
// plan; callers that layer additional admission tiers can finish those tiers
// before deciding whether the owner should receive the final wait plan.
func (s *OpenAIGatewayService) selectOpenAIStickyCapacityBorrow(ctx context.Context, account *Account, req OpenAIAccountScheduleRequest) (*AccountSelectionResult, error) {
	return s.selectOpenAIStickyCapacityResult(ctx, account, req, false)
}

func (s *OpenAIGatewayService) selectOpenAIStickyCapacityFallbackWait(ctx context.Context, account *Account, req OpenAIAccountScheduleRequest) (*AccountSelectionResult, error) {
	return s.selectOpenAIStickyCapacityResult(ctx, account, req, true)
}

func (s *OpenAIGatewayService) selectOpenAIStickyCapacityResult(ctx context.Context, account *Account, req OpenAIAccountScheduleRequest, fallbackWait bool) (selection *AccountSelectionResult, selectionErr error) {
	ctx = context.WithValue(ctx, openAISelectionRequestKey{}, req)
	if req.NoWait || openAISelectionNoWait(ctx) {
		fallbackWait = false
	}
	if account == nil {
		return nil, nil
	}
	trial := s.newSelectionTrial(ctx, req, account.ID)
	ctx = context.WithValue(ctx, selectionTrialContextKey{}, trial)
	defer func() {
		if selection != nil && selection.Account != nil && selection.Account.ID != account.ID {
			trial.selected, _ = trial.reserve(ctx, selection.Account, true)
			trial.finish(ctx, selection)
		}
	}()
	cfg := s.schedulingConfig()
	accounts, err := s.listSchedulableAccounts(ctx, req.GroupID, req.Platform)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		// Like a slot error, a failed listing leaves the owner's wait plan.
		slog.Warn("openai_sticky_capacity_list_failed", "group_id", derefGroupID(req.GroupID), "account_id", account.ID, "error", err)
		return nil, nil
	}
	gate := s
	candidates := make([]accountWithLoad, 0, len(accounts))
	loadRequests := make([]AccountWithConcurrency, 0, len(accounts))
	for i := range accounts {
		acc := &accounts[i]
		if !fallbackWait && acc.ID == account.ID {
			continue
		}
		if _, excluded := req.ExcludedIDs[acc.ID]; excluded {
			continue
		}
		if !isOpenAICompatibleAccountEligibleForRequest(ctx, acc, req.Platform, req.RequestedModel, req.RequireCompact, req.RequiredCapability, s) || !s.openAIAccountMatchesSchedulingGroup(acc, req.GroupID) || !gate.isAccountRequestCompatible(ctx, acc, req) || !gate.isAccountTransportCompatible(acc, req.RequiredTransport) {
			continue
		}
		candidates = append(candidates, accountWithLoad{account: acc, loadInfo: &AccountLoadInfo{AccountID: acc.ID}})
		loadRequests = append(loadRequests, AccountWithConcurrency{ID: acc.ID, MaxConcurrency: acc.EffectiveLoadFactor()})
	}
	var loadMap map[int64]*AccountLoadInfo
	if !fallbackWait && cfg.LoadBatchEnabled && s.concurrencyService != nil && len(loadRequests) > 0 {
		if loads, err := s.concurrencyService.GetAccountsLoadBatch(ctx, loadRequests); err == nil {
			loadMap = loads
			for i := range candidates {
				if load := loads[candidates[i].account.ID]; load != nil {
					candidates[i].loadInfo = load
				}
			}
		}
	}

	ptrs := make([]*Account, 0, len(candidates))
	for _, item := range candidates {
		ptrs = append(ptrs, item.account)
	}
	s.selectionFullMarks.observe(ptrs, loadMap, s.selectionNow())
	sortCtx := ctx
	if fallbackWait {
		sortCtx = withoutCollabSelectionHint(ctx)
	}
	s.sortSelectionAccounts(sortCtx, ptrs, req, loadMap)
	candidates = candidates[:0]
	for _, a := range ptrs {
		load := loadMap[a.ID]
		if load == nil {
			load = &AccountLoadInfo{AccountID: a.ID}
		}
		candidates = append(candidates, accountWithLoad{account: a, loadInfo: load})
	}
	if fallbackWait {
		for _, item := range candidates {
			fresh := s.recheckSelectedOpenAIAccountFromDB(ctx, item.account, req.GroupID, req.Platform, req.RequestedModel, req.RequireCompact, req.RequiredCapability)
			if fresh == nil || !gate.isAccountRequestCompatible(ctx, fresh, req) || !gate.isAccountTransportCompatible(fresh, req.RequiredTransport) {
				continue
			}
			selection, err := s.newSelectionResult(ctx, fresh, false, nil, &AccountWaitPlan{
				AccountID: fresh.ID, MaxConcurrency: fresh.Concurrency,
				Timeout: cfg.FallbackWaitTimeout, MaxWaiting: cfg.FallbackMaxWaiting,
			})
			spillover := fresh.ID != account.ID
			return markStickySessionHit(markOpenAIStickySpillover(selection, spillover), !spillover), err
		}
		return nil, nil
	}
	// Borrowing acquires before the DB recheck and never changes the binding.
	acquires, rechecks := 0, 0
	stopProbes := false
	var admitSlot func(*AcquireResult, *Account, bool) (*AccountSelectionResult, error)
	admitSlot = func(slot *AcquireResult, candidate *Account, recheck bool) (*AccountSelectionResult, error) {
		return withOpenAISelectionSlotGuard(slot.ReleaseFunc, func(release func()) (*AccountSelectionResult, error) {
			fresh := candidate
			if req.candidateConstraint != nil {
				fresh = s.constrainedSlotAccount(ctx, req, candidate, slot)
			} else if recheck {
				if rechecks >= schedquality.BorrowMaxProbes {
					stopProbes = true
					return nil, nil
				}
				rechecks++
				fresh = s.recheckSelectedOpenAIAccountFromDB(ctx, candidate, req.GroupID, req.Platform, req.RequestedModel, req.RequireCompact, req.RequiredCapability)
			}
			if fresh != nil && req.candidateConstraint == nil && recheck && fresh.Concurrency != candidate.Concurrency {
				// The slot was taken under a stale limit; take it under the current one.
				release()
				if acquires >= schedquality.BorrowMaxProbes {
					stopProbes = true
					return nil, nil
				}
				acquires++
				replacement, err := s.tryAcquireAccountSlot(ctx, fresh.ID, fresh.Concurrency)
				if err != nil {
					stopProbes = true // a backend error ends borrowing; keep the owner wait decision
					return nil, ctx.Err()
				}
				if replacement == nil || !replacement.Acquired {
					return nil, nil
				}
				return admitSlot(replacement, fresh, false)
			}
			if fresh == nil || !gate.isAccountRequestCompatible(ctx, fresh, req) || !gate.isAccountTransportCompatible(fresh, req.RequiredTransport) {
				return nil, nil
			}
			latest := fresh
			if req.candidateConstraint == nil {
				var vetoed bool
				latest, vetoed, _ = s.SelectionAdmissionVeto(ctx, fresh)
				if vetoed || latest == nil {
					return nil, nil
				}
			}
			selection, err := s.newAcquiredSelectionResult(ctx, latest, release)
			return markOpenAIStickySpillover(selection, true), err
		})
	}
	for _, item := range candidates {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		// A known full or queued account is skipped without probing.
		if loadMap[item.account.ID] != nil && (item.loadInfo.LoadRate >= 100 || item.account.Concurrency > 0 && item.loadInfo.CurrentConcurrency >= item.account.Concurrency) {
			continue
		}
		// A slot error leaves the owner's wait plan.
		if acquires >= schedquality.BorrowMaxProbes {
			break
		}
		acquires++
		result, err := s.acquireSelectionSlot(ctx, item.account, req.candidateConstraint)
		if err != nil {
			return nil, ctx.Err()
		}
		if result == nil || !result.Acquired {
			continue
		}
		selection, err := admitSlot(result, item.account, true)
		if err != nil {
			return nil, err
		}
		if selection != nil {
			return selection, nil
		}
		if stopProbes {
			break
		}
	}
	return nil, nil
}

package service

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
)

// Keys and resource IDs come from the authenticated route and raw provider
// response respectively. A previous-response binding cannot authorize a task.
type BackgroundBinding struct {
	ID                         string
	Group, User, Key, Account  int64
	Product, Generation, Model string
	SourceModel                string `json:",omitempty"`
}
type BackgroundStore interface {
	BackgroundReady(context.Context) error
	CreateBackground(context.Context, BackgroundBinding, string) error
	ReadBackground(context.Context, string) (BackgroundBinding, string, error)
	AdvanceBackground(context.Context, BackgroundBinding, string) error
}

var (
	ErrBackgroundControl     = errors.New("background must be a unique boolean")
	ErrBackgroundMissing     = errors.New("background response not found")
	ErrBackgroundConflict    = errors.New("background response identity or state conflict")
	ErrBackgroundStale       = errors.New("background response observation is older than stored state")
	ErrBackgroundUnavailable = errors.New("background response store unavailable")
	ErrBackgroundUnsupported = errors.New("background creation requires an enabled native API-key route with unmetered Simple mode")
	ErrBackgroundProtocol    = errors.New("invalid response from background provider")
)

func validBGID(id string) bool {
	return strings.HasPrefix(id, "resp_") && len(id) > 5 && isSafeUpstreamPathSegment(id)
}
func validBGStatus(status string) bool {
	switch status {
	case "queued", "in_progress", "completed", "failed", "cancelled", "incomplete":
		return true
	}
	return false
}
func bgKeyOK(k *APIKey, user int64) bool {
	return k != nil && k.ID > 0 && user > 0 && k.UserID == user && k.User != nil && k.User.ID == user && k.User.IsActive() && k.IsActive() && !k.IsExpired() && k.GroupID != nil && *k.GroupID > 0 && k.Group != nil && k.Group.ID == *k.GroupID && k.Group.IsActive() && k.Group.Platform == PlatformOpenAI
}
func bgAccountOK(a *Account, g int64) bool {
	return a != nil && a.ID > 0 && a.Platform == PlatformOpenAI && a.Type == AccountTypeAPIKey && a.IsActive() && (!a.AutoPauseOnExpired || a.ExpiresAt == nil || time.Now().Before(*a.ExpiresAt)) && slices.Contains(a.GroupIDs, g) && a.GetOpenAIApiKey() != "" && (a.ProxyID == nil || a.Proxy != nil && a.Proxy.ID == *a.ProxyID && a.Proxy.IsActive())
}
func (s *OpenAIGatewayService) backgroundStore() (BackgroundStore, error) {
	if s != nil {
		if store, ok := s.cache.(BackgroundStore); ok {
			return store, nil
		}
	}
	return nil, ErrBackgroundUnavailable
}
func backgroundControl(body []byte) (bool, error) {
	p := apicompat.InspectJSONControlField(body, "background")
	if !p.Present || p.Null && p.Occurrences == 1 {
		return false, nil
	}
	if p.Occurrences != 1 {
		return false, ErrBackgroundControl
	}
	switch string(p.Raw) {
	case "true":
		return true, nil
	case "false":
		return false, nil
	}
	return false, ErrBackgroundControl
}

const bgRequestKey = "f15_native_background_request"

type backgroundRequest struct {
	model   string
	sent    bool
	binding BackgroundBinding
	status  string
}

func bgRequest(c *gin.Context) *backgroundRequest {
	if c == nil {
		return nil
	}
	v, _ := c.Get(bgRequestKey)
	r, _ := v.(*backgroundRequest)
	return r
}

// Called on ingress before compatibility rewrites. This controlled subset has
// no response-name restoration, hosted tools, conversation or deferred charge.
func (s *OpenAIGatewayService) AdmitBackground(c *gin.Context, k *APIKey, user int64, body []byte) error {
	requested, err := backgroundControl(body)
	if err != nil || !requested {
		return err
	}
	if !bgKeyOK(k, user) || s == nil || s.cfg == nil || s.cfg.RunMode != config.RunModeSimple || s.cfg.SimpleModeKeyRateLimitEnabled || c == nil || (c.Request.URL.Path != "/v1/responses" && c.Request.URL.Path != "/responses") || resilience.StateFrom(c.Request.Context()).OriginGroupID() != 0 {
		return ErrBackgroundUnsupported
	}
	root := gjson.ParseBytes(body)
	// Bind the same unique fields that a native JSON decoder will receive.
	// First-key inspection cannot authorize a different last-key model/input.
	modelField, inputField := backgroundField(body, "model"), backgroundField(body, "input")
	model := modelField.Str
	if modelField.Type != gjson.String || model == "" || inputField.Type != gjson.String || HasGroupSystemPrompts(k.Group.SystemPromptConfig) {
		return ErrBackgroundUnsupported
	}
	var invalid bool
	root.ForEach(func(k, v gjson.Result) bool {
		switch k.Str {
		case "model", "input", "stream", "background", "instructions", "max_output_tokens", "reasoning", "metadata", "temperature", "top_p":
		case "store":
			invalid = v.Type != gjson.True
		default:
			invalid = true
		}
		return !invalid
	})
	if invalid {
		return ErrBackgroundUnsupported
	}
	store, err := s.backgroundStore()
	if err != nil {
		return err
	}
	if err = store.BackgroundReady(c.Request.Context()); err != nil {
		return ErrBackgroundUnavailable
	}
	c.Set(bgRequestKey, &backgroundRequest{model: model})
	return nil
}
func (s *OpenAIGatewayService) CheckBackgroundAccount(c *gin.Context, a *Account) error {
	if bgRequest(c) == nil {
		return nil
	}
	k := getAPIKeyFromContext(c)
	if k == nil || k.GroupID == nil || !bgAccountOK(a, *k.GroupID) || a.Extra["openai_background_lifecycle"] != true || a.routesByModel() || a.IsAnthropicProtocol() || shouldForwardOpenAIResponsesViaRawChatCompletions(a) {
		return ErrBackgroundUnsupported
	}
	return nil
}
func backgroundFailure(err error) (int, string) {
	switch {
	case errors.Is(err, ErrBackgroundMissing):
		return 404, "background_not_found"
	case errors.Is(err, ErrBackgroundControl):
		return 400, "invalid_background"
	case errors.Is(err, ErrBackgroundUnsupported):
		return 400, "background_not_supported"
	case errors.Is(err, ErrBackgroundUnavailable):
		return 503, "background_store_unavailable"
	default:
		return 502, "background_upstream_error"
	}
}
func WriteBackgroundError(c *gin.Context, err error) {
	status, code := backgroundFailure(err)
	typ := "upstream_error"
	if status < 500 {
		typ = "invalid_request_error"
	}
	c.Header("Cache-Control", "no-store")
	protocol := PreOutputProtocolResponses
	if c != nil && c.Request != nil && strings.HasSuffix(c.Request.URL.Path, "/chat/completions") {
		protocol = PreOutputProtocolChat
	}
	message := http.StatusText(status) + ": " + err.Error()
	switch err {
	case ErrBackgroundMissing, ErrBackgroundControl, ErrBackgroundUnsupported, ErrBackgroundUnavailable, ErrBackgroundConflict, ErrBackgroundStale, ErrBackgroundProtocol:
		MarkOpsGatewayTerminalError(c, message)
	}
	WriteTargetProtocolError(c, protocol, status, typ, code, "", message)
}

// Use on each WebSocket turn and on Responses ingress for other products.
func UnsupportedBackground(body []byte) error {
	requested, err := backgroundControl(body)
	if err != nil {
		return err
	}
	if requested {
		return ErrBackgroundUnsupported
	}
	return nil
}
func IsManagedBackground(c *gin.Context) bool { return bgRequest(c) != nil }
func backgroundCanBindParent(c *gin.Context) bool {
	b := bgRequest(c)
	return b == nil || b.status == "completed"
}

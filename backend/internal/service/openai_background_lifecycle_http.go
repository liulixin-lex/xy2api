package service

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
)

// Run at the native HTTP dispatch boundary after the provider request was built.
// One ingress request may create at most one task, even on ambiguous disconnect.
func (s *OpenAIGatewayService) prepareBackgroundSend(c *gin.Context, a *Account, req *http.Request) error {
	b := bgRequest(c)
	if b == nil {
		return nil
	}
	if b.sent || req == nil || req.GetBody == nil || req.Method != http.MethodPost {
		return ErrBackgroundUnsupported
	}
	if err := s.CheckBackgroundAccount(c, a); err != nil {
		return err
	}
	endpoint, err := s.backgroundEndpoint(a)
	if err != nil || req.URL.String() != endpoint || req.Header.Get("Authorization") != "Bearer "+a.GetOpenAIApiKey() || backgroundHasHeader(req.Header, "OpenAI-Project") || backgroundHasHeader(req.Header, "OpenAI-Organization") {
		return ErrBackgroundUnsupported
	}
	rc, err := req.GetBody()
	if err != nil {
		return ErrBackgroundUnsupported
	}
	defer func() { _ = rc.Close() }()
	wire, err := readUpstreamResponseBodyLimited(rc, s.cfg.Gateway.MaxBodySize)
	if err != nil {
		return ErrBackgroundUnsupported
	}
	requested, err := backgroundControl(wire)
	modelField := backgroundField(wire, "model")
	inputField := apicompat.InspectJSONControlField(wire, "input")
	if err != nil || !requested || modelField.Type != gjson.String || modelField.Str != b.model || inputField.Occurrences != 1 || inputField.Null || gjson.GetBytes(wire, "store").Type == gjson.False || len(gjson.GetBytes(wire, "tools").Array()) > 0 {
		return ErrBackgroundUnsupported
	}
	k := getAPIKeyFromContext(c)
	identity, ok := c.Get(openAIHTTPResponseOwnerContextKey)
	owner, ok2 := identity.(openAIHTTPResponseOwner)
	if !ok || !ok2 || !bgKeyOK(k, owner.userID) || owner.apiKeyID != k.ID {
		return ErrBackgroundMissing
	}
	b.binding = BackgroundBinding{Group: *k.GroupID, User: k.UserID, Key: k.ID, Account: a.ID, Product: a.Platform, Generation: capabilityFingerprint(a), Model: b.model}
	if b.binding.Generation == "" {
		return ErrBackgroundUnsupported
	}
	b.sent = true
	*req = *req.WithContext(WithHTTPUpstreamSingleAttempt(WithHTTPUpstreamRedirectsDisabled(req.Context())))
	return nil
}
func backgroundHasHeader(headers http.Header, name string) bool {
	for key := range headers {
		if strings.EqualFold(key, name) {
			return true
		}
	}
	return false
}

func (s *OpenAIGatewayService) backgroundEndpoint(a *Account) (string, error) {
	base, err := s.validateUpstreamBaseURL(a.GetOpenAIBaseURL())
	if err != nil {
		return "", err
	}
	return buildOpenAIResponsesURL(base), nil
}

// Check exact, unique protocol fields before publishing raw bytes. Passthrough
// must not expose an alternative interpretation of id/status to the caller.
func backgroundField(raw []byte, name string) gjson.Result {
	p := apicompat.InspectJSONControlField(raw, name)
	if p.Occurrences != 1 {
		return gjson.Result{}
	}
	return gjson.GetBytes(raw, name)
}
func backgroundObservation(raw []byte, model string) (string, string, error) {
	if !gjson.ValidBytes(raw) || backgroundField(raw, "object").Str != "response" || backgroundField(raw, "background").Type != gjson.True || backgroundField(raw, "model").Type != gjson.String || strings.TrimSpace(backgroundField(raw, "model").Str) == "" || model != "" && backgroundField(raw, "model").Str != model {
		return "", "", ErrBackgroundProtocol
	}
	id, status := backgroundField(raw, "id").Str, backgroundField(raw, "status").Str
	if !validBGID(id) || !validBGStatus(status) {
		return "", "", ErrBackgroundProtocol
	}
	return id, status, nil
}

// Observe only documents from the native provider before writing them to the client.
func (s *OpenAIGatewayService) observeBackground(c *gin.Context, raw []byte, event string, stream bool) error {
	b := bgRequest(c)
	if b == nil {
		return nil
	}
	if !b.sent {
		return ErrBackgroundProtocol
	}
	if stream {
		kind := backgroundField(raw, "type").Str
		if event != "" && kind != event {
			return ErrBackgroundProtocol
		}
		switch kind {
		case "response.created", "response.queued", "response.in_progress", "response.completed", "response.failed", "response.cancelled", "response.incomplete":
			raw = []byte(backgroundField(raw, "response").Raw)
		default:
			if b.binding.ID == "" {
				return ErrBackgroundProtocol
			}
			return nil
		}
		if kind != "response.created" && kind != "response."+backgroundField(raw, "status").Str {
			return ErrBackgroundProtocol
		}
	}
	// Response.model is provider metadata: an alias may resolve to a versioned
	// snapshot. Authorization remains bound to the requested model and the
	// selected account/credential; freeze the first provider model for later reads.
	id, status, err := backgroundObservation(raw, b.binding.SourceModel)
	if err != nil {
		return err
	}
	if b.binding.ID != "" && b.binding.ID != id {
		return ErrBackgroundProtocol
	}
	store, err := s.backgroundStore()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), openAIWSStateStoreRedisTimeout)
	defer cancel()
	if b.binding.ID == "" {
		binding := b.binding
		binding.ID = id
		binding.SourceModel = backgroundField(raw, "model").Str
		if err = store.CreateBackground(ctx, binding, status); err == nil {
			b.binding = binding
			b.status = status
		}
	} else if status != b.status {
		if err = store.AdvanceBackground(ctx, b.binding, status); err == nil {
			b.status = status
		}
	}
	if errors.Is(err, ErrBackgroundStale) {
		return nil
	}
	if err != nil {
		return ErrBackgroundUnavailable
	}
	return nil
}

// QueryBackground never enters model selection, create forwarding or settlement.
func (s *OpenAIGatewayService) QueryBackground(ctx context.Context, k *APIKey, user int64, id string, cancelTask bool) ([]byte, error) {
	if !validBGID(id) || !bgKeyOK(k, user) || resilience.StateFrom(ctx).OriginGroupID() != 0 {
		return nil, ErrBackgroundMissing
	}
	store, err := s.backgroundStore()
	if err != nil {
		return nil, err
	}
	binding, _, err := store.ReadBackground(ctx, id)
	if errors.Is(err, ErrBackgroundMissing) {
		return nil, err
	}
	if err != nil {
		return nil, ErrBackgroundUnavailable
	}
	if binding.ID != id || binding.Product != PlatformOpenAI || binding.Group != *k.GroupID || binding.User != user || binding.Key <= 0 || binding.Account <= 0 || binding.Model == "" || !k.Group.ModelAllowlist.Allows(binding.Model) {
		return nil, ErrBackgroundMissing
	}
	if s.accountRepo == nil || s.httpUpstream == nil {
		return nil, ErrBackgroundUnavailable
	}
	a, err := s.accountRepo.GetByID(ctx, binding.Account)
	if errors.Is(err, ErrAccountNotFound) {
		return nil, ErrBackgroundMissing
	}
	if err != nil {
		return nil, ErrBackgroundUnavailable
	}
	if !bgAccountOK(a, binding.Group) || a.ID != binding.Account || capabilityFingerprint(a) != binding.Generation {
		return nil, ErrBackgroundMissing
	}
	endpoint, err := s.backgroundEndpoint(a)
	if err != nil {
		return nil, ErrBackgroundUnavailable
	}
	endpoint += "/" + id
	method := http.MethodGet
	if cancelTask {
		method = http.MethodPost
		endpoint += "/cancel"
	}
	ctx, stop := context.WithTimeout(ctx, 30*time.Second)
	defer stop()
	ctx = WithHTTPUpstreamSingleAttempt(WithHTTPUpstreamRedirectsDisabled(WithHTTPUpstreamProfile(ctx, HTTPUpstreamProfileOpenAI)))
	req, err := http.NewRequestWithContext(ctx, method, endpoint, nil)
	if err != nil {
		return nil, ErrBackgroundUnavailable
	}
	req.Header.Set("Authorization", "Bearer "+a.GetOpenAIApiKey())
	req.Header.Set("Accept", "application/json")
	resp, err := s.httpUpstream.Do(req, resolveAccountProxyURL(a), a.ID, a.Concurrency)
	if err != nil || resp == nil || resp.Body == nil {
		if resp != nil && resp.Body != nil {
			_ = resp.Body.Close()
		}
		return nil, ErrBackgroundProtocol
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode == 404 {
		return nil, ErrBackgroundMissing
	}
	if resp.StatusCode != 200 {
		return nil, ErrBackgroundProtocol
	}
	raw, err := readUpstreamResponseBodyLimited(resp.Body, resolveUpstreamResponseReadLimit(s.cfg))
	if err != nil {
		return nil, ErrBackgroundProtocol
	}
	expectedModel := binding.SourceModel
	if expectedModel == "" {
		expectedModel = binding.Model
	} // Read pre-upgrade task bindings.
	got, status, err := backgroundObservation(raw, expectedModel)
	if err != nil || got != id {
		return nil, ErrBackgroundProtocol
	}
	if err = store.AdvanceBackground(ctx, binding, status); err != nil {
		switch {
		case errors.Is(err, ErrBackgroundStale):
			// Return this authenticated provider observation unchanged. The shared
			// state stays newer; never fabricate a terminal body from a status label.
			return raw, nil
		case errors.Is(err, ErrBackgroundMissing):
			return nil, ErrBackgroundMissing
		case errors.Is(err, ErrBackgroundConflict):
			return nil, ErrBackgroundProtocol
		default:
			return nil, ErrBackgroundUnavailable
		}
	}
	return raw, nil
}

// After the binding is durable this event is the user's handle for polling or
// cancellation. Flush the handle independently of the first visible text token.
func backgroundIdentityEvent(c *gin.Context, raw []byte) bool {
	b := bgRequest(c)
	return b != nil && b.binding.ID != "" && gjson.GetBytes(raw, "type").Str == "response.created"
}

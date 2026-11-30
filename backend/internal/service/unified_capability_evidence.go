package service

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/tidwall/gjson"
)

// Evidence describes a capability observed on one server-configured route. It
// confers no permission to use the account, the parent, or a tool.
type capabilityDimension string

const (
	cumulativeAdd      capabilityDimension = "cumulative_add"
	definitionReplace  capabilityDimension = "definition_replace"
	explicitRevoke     capabilityDimension = "explicit_revoke"
	namespaceIdentity  capabilityDimension = "namespace_identity"
	selectorModes      capabilityDimension = "selector_modes"
	serialContract     capabilityDimension = "serial_contract"
	parentResume       capabilityDimension = "parent_resume"
	customRawRoundtrip capabilityDimension = "custom_raw_roundtrip"
	grammarRestoration capabilityDimension = "grammar_restoration_validation"
	grammarGeneration  capabilityDimension = "grammar_generation_constraint"
	schemaRestoration  capabilityDimension = "schema_restoration_validation"
	schemaGeneration   capabilityDimension = "schema_generation_constraint"
	streamTerminal     capabilityDimension = "stream_terminal_consistency"
)

func (d capabilityDimension) valid() bool {
	switch d {
	case cumulativeAdd, definitionReplace, explicitRevoke, namespaceIdentity, selectorModes, serialContract, parentResume, customRawRoundtrip, grammarRestoration, grammarGeneration, schemaRestoration, schemaGeneration, streamTerminal:
		return true
	}
	return false
}

type capabilityEvidenceState string

const (
	evidenceUnknown     capabilityEvidenceState = "unknown"
	evidenceUnsupported capabilityEvidenceState = "unsupported"
	evidenceTranslated  capabilityEvidenceState = "translated"
	evidenceNative      capabilityEvidenceState = "native"
)

type capabilityEvidenceRoute struct {
	Endpoint   string                     `json:"endpoint_identity"`
	Deployment string                     `json:"deployment_generation"`
	Product    string                     `json:"auth_product"`
	Model      string                     `json:"mapped_model"`
	Transport  string                     `json:"transport"`
	Adapter    string                     `json:"adapter_version"`
	Semantics  apicompat.CatalogSemantics `json:"catalog_semantics_version"`
	Template   string                     `json:"wire_template_version"`
	Policy     string                     `json:"account_policy_generation"`
}

type capabilityEvidenceRow struct {
	Route      capabilityEvidenceRoute `json:"route"`
	Dimension  capabilityDimension     `json:"dimension"`
	State      capabilityEvidenceState `json:"state"`
	ID         string                  `json:"evidence_id"`
	Stage      string                  `json:"evidence_stage"`
	VerifiedAt time.Time               `json:"verified_at"`
	ExpiresAt  time.Time               `json:"expires_at"`
}

// The existing account repository owns this manifest. Replacing an account's
// rows also removes the evidence for any withdrawn dimension. The producer
// writes a single current observation per complete key and dimension.
type capabilityEvidenceLedger []capabilityEvidenceRow

func (ledger capabilityEvidenceLedger) lookup(route capabilityEvidenceRoute, dimension capabilityDimension, now time.Time) capabilityEvidenceState {
	if !dimension.valid() {
		return evidenceUnknown
	}
	result := evidenceUnknown
	seen := false
	for _, row := range ledger {
		if row.Route != route || row.Dimension != dimension {
			continue
		}
		if seen || strings.TrimSpace(row.ID) == "" || row.VerifiedAt.IsZero() || now.Before(row.VerifiedAt) || !now.Before(row.ExpiresAt) {
			return evidenceUnknown
		}
		seen = true
		switch row.Stage {
		case "E2", "E3", "E4":
		default:
			return evidenceUnknown
		}
		switch row.State {
		case evidenceNative, evidenceTranslated, evidenceUnsupported:
			if row.State != evidenceUnsupported && (dimension == grammarGeneration || dimension == schemaGeneration) && row.Stage == "E2" {
				return evidenceUnknown
			}
			result = row.State
		default:
			return evidenceUnknown
		}
	}
	return result
}

const evidenceManifestKey = "unified_capability_evidence"

func (r capabilityEvidenceRoute) authorize(a *Account, required map[capabilityDimension]capabilityEvidenceState, now time.Time) error {
	raw, err := json.Marshal(a.Extra[evidenceManifestKey])
	if err != nil {
		return errCatalogEvidence
	}
	var ledger capabilityEvidenceLedger
	if err = json.Unmarshal(raw, &ledger); err != nil {
		return errCatalogEvidence
	}
	for dim, want := range required {
		if !dim.valid() || (want != evidenceNative && want != evidenceTranslated) {
			return errCatalogEvidence
		}
		if state := ledger.lookup(r, dim, now); !capabilityEvidenceSatisfies(state, want) {
			return fmt.Errorf("catalog capability %s is not verified for this route", dim)
		}
	}
	return nil
}

func capabilityEvidenceSatisfies(actual, required capabilityEvidenceState) bool {
	// Native endpoint support and preservation by a named adapter are separate
	// contracts. One observation cannot substitute for the other.
	return (required == evidenceNative || required == evidenceTranslated) && actual == required
}

var errCatalogEvidence = errors.New("verified route evidence for this catalog is unavailable")

// Only a trusted server connector may supply the authorized projection of
// this request, including extra generation/consumer contracts it promises.
// No HTTP field or production configuration installs this context value.
type trustedCatalogEvidence struct {
	AccountID int64
	Semantics apicompat.CatalogSemantics
	Required  map[capabilityDimension]capabilityEvidenceState
	Bind      func(*apicompat.ResponsesRequest) (apicompat.CatalogBinding, error)
}
type trustedCatalogEvidenceKey struct{}
type dispatchCatalogEvidenceKey struct{}
type dispatchCatalogEvidence struct {
	service     *OpenAIGatewayService
	route       capabilityEvidenceRoute
	accountID   int64
	fingerprint string
	required    map[capabilityDimension]capabilityEvidenceState
	compiled    bool
}

func (s *OpenAIGatewayService) catalogEvidenceRoute(a *Account, model, transport string, semantics apicompat.CatalogSemantics) (capabilityEvidenceRoute, error) {
	var r capabilityEvidenceRoute
	if a == nil || a.ID <= 0 || a.Type != AccountTypeAPIKey || a.Platform == PlatformGrok || !a.IsSchedulable() || model == "" {
		return r, errCatalogEvidence
	}
	if semantics != apicompat.CatalogCumulative && semantics != apicompat.CatalogSnapshot {
		return r, errCatalogEvidence
	}
	deployment, _ := a.Extra["unified_deployment_generation"].(string)
	policy, _ := a.Extra["unified_account_policy_generation"].(string)
	if strings.TrimSpace(deployment) == "" || strings.TrimSpace(policy) == "" {
		return r, errCatalogEvidence
	}
	endpoint, err := s.openAIChatCompletionsTargetURL(a)
	if err != nil {
		return r, errCatalogEvidence
	}
	endpoint, err = capabilityEndpointIdentity(endpoint)
	if err != nil || (transport != string(OpenAIClientTransportHTTP) && transport != string(OpenAIClientTransportWS)) {
		return r, errCatalogEvidence
	}
	return capabilityEvidenceRoute{Endpoint: endpoint, Deployment: deployment, Product: a.Platform + "/" + a.Type, Model: model, Transport: transport, Adapter: "responses-to-chat-v1", Semantics: semantics, Template: "chat-completions-v1", Policy: policy}, nil
}

func capabilityEndpointIdentity(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return "", errCatalogEvidence
	}
	u.User, u.Fragment = nil, ""
	sum := sha256.Sum256([]byte(u.String()))
	return fmt.Sprintf("%x", sum), nil
}

func (s *OpenAIGatewayService) bindUnifiedCatalogEvidence(ctx context.Context, c *gin.Context, a *Account, model string, bridge *apicompat.BridgeOptions) (context.Context, error) {
	claim, ok := ctx.Value(trustedCatalogEvidenceKey{}).(trustedCatalogEvidence)
	if !ok {
		if bridge != nil && bridge.Catalog != nil {
			return ctx, errCatalogEvidence
		}
		return ctx, nil
	}
	if s.accountRepo == nil || a == nil || claim.AccountID != a.ID || bridge == nil || !bridge.Enabled || claim.Bind == nil {
		return ctx, errCatalogEvidence
	}
	if c == nil {
		return ctx, errCatalogEvidence
	}
	transport := GetOpenAIClientTransport(c)
	if transport == OpenAIClientTransportUnknown {
		return ctx, errCatalogEvidence
	}
	route, err := s.catalogEvidenceRoute(a, model, string(transport), claim.Semantics)
	if err != nil {
		return ctx, err
	}
	guard := &dispatchCatalogEvidence{service: s, accountID: a.ID, route: route, fingerprint: capabilityFingerprint(a)}
	if guard.fingerprint == "" {
		return ctx, errCatalogEvidence
	}
	bridge.Catalog = func(request *apicompat.ResponsesRequest) (apicompat.CatalogBinding, error) {
		binding, err := claim.Bind(request)
		if err != nil {
			return binding, err
		}
		if binding.Semantics != route.Semantics || binding.Authorize == nil {
			return binding, errCatalogEvidence
		}
		frozen := freezeCatalogBinding(binding)
		state, err := apicompat.CompileCatalog(frozen)
		if err != nil {
			return binding, err
		}
		required, err := catalogEvidenceRequirements(frozen, state, request)
		if err != nil {
			return binding, err
		}
		// Connector requirements may narrow admission, but cannot replace any
		// requirement derived from the request and compiled parent state.
		for dimension, state := range claim.Required {
			if !dimension.valid() || (state != evidenceNative && state != evidenceTranslated) {
				return binding, errCatalogEvidence
			}
			if existing, ok := required[dimension]; ok && existing != state {
				return binding, errCatalogEvidence
			}
			required[dimension] = state
		}
		if err := route.authorize(a, required, time.Now()); err != nil {
			return binding, err
		}
		frozen.Authorize = catalogAuthorizeSnapshot(frozen.Authorize, state.Definitions())
		guard.required = required
		guard.compiled = true
		return frozen, nil
	}
	return context.WithValue(ctx, dispatchCatalogEvidenceKey{}, guard), nil
}

func freezeCatalogBinding(binding apicompat.CatalogBinding) apicompat.CatalogBinding {
	out := binding
	out.Events = make([]apicompat.CatalogEvent, len(binding.Events))
	for i, event := range binding.Events {
		out.Events[i] = event
		out.Events[i].Tools = append(json.RawMessage(nil), event.Tools...)
		out.Events[i].Namespace = append([]string(nil), event.Namespace...)
	}
	out.Authorize = binding.Authorize
	return out
}

func catalogAuthorizeSnapshot(authorize func([]string, string, string) bool, definitions []apicompat.CatalogEvidenceDefinition) func([]string, string, string) bool {
	allowed := make(map[string]bool, len(definitions))
	for _, definition := range definitions {
		if !definition.Active || len(definition.Path) == 0 {
			continue
		}
		key := catalogAuthorizationKey(definition.Path, definition.Kind)
		allowed[key] = authorize(append([]string(nil), definition.Path[:len(definition.Path)-1]...), definition.Path[len(definition.Path)-1], definition.Kind)
	}
	return func(namespace []string, name, kind string) bool {
		return allowed[catalogAuthorizationKey(append(append([]string(nil), namespace...), name), kind)]
	}
}

func catalogAuthorizationKey(path []string, kind string) string {
	raw, _ := json.Marshal(struct {
		Path []string
		Kind string
	}{path, kind})
	return string(raw)
}

func catalogEvidenceRequirements(binding apicompat.CatalogBinding, state *apicompat.CatalogState, request *apicompat.ResponsesRequest) (map[capabilityDimension]capabilityEvidenceState, error) {
	required := map[capabilityDimension]capabilityEvidenceState{}
	set := func(dim capabilityDimension) { required[dim] = evidenceTranslated }
	active := make(map[string]apicompat.CatalogEvidenceDefinition)
	if binding.Parent != nil {
		for _, definition := range binding.Parent.Definitions() {
			if definition.Active {
				active[catalogDefinitionKey(definition.Path)] = definition
			}
		}
	}
	for _, event := range binding.Events {
		if event.Action == apicompat.CatalogDeclare {
			next := make(map[string]apicompat.CatalogEvidenceDefinition)
			if err := collectCatalogDeclarations(event.Tools, nil, next); err != nil {
				return nil, errCatalogEvidence
			}
			for key, definition := range next {
				if previous, exists := active[key]; !exists {
					set(cumulativeAdd)
				} else if string(previous.Raw) != string(definition.Raw) {
					set(definitionReplace)
				}
				active[key] = definition
			}
		}
		if event.Action == apicompat.CatalogReplace {
			next := make(map[string]apicompat.CatalogEvidenceDefinition)
			if err := collectCatalogDeclarations(event.Tools, nil, next); err != nil {
				return nil, errCatalogEvidence
			}
			for key, previous := range active {
				if current, exists := next[key]; !exists {
					set(explicitRevoke)
				} else if string(previous.Raw) != string(current.Raw) {
					set(definitionReplace)
				}
			}
			active = next
		}
		if event.Action == apicompat.CatalogRevoke {
			set(explicitRevoke)
			prefix := append(append([]string(nil), event.Namespace...), event.Name)
			for key, definition := range active {
				if catalogPathHasPrefix(definition.Path, prefix) {
					delete(active, key)
				}
			}
		}
	}
	if binding.Parent != nil {
		set(parentResume)
	}
	if request.Stream {
		set(streamTerminal)
	}
	if len(request.ToolChoice) > 0 {
		set(selectorModes)
	}
	if request.ParallelToolCalls != nil && !*request.ParallelToolCalls {
		set(serialContract)
	}
	for _, definition := range state.Definitions() {
		if len(definition.Path) > 1 || definition.Kind == "namespace" {
			set(namespaceIdentity)
		}
		var tool apicompat.ResponsesTool
		if json.Unmarshal(definition.Raw, &tool) != nil {
			return nil, errCatalogEvidence
		}
		if definition.Kind == "custom" {
			set(customRawRoundtrip)
			if len(tool.Format) > 0 && gjson.GetBytes(tool.Format, "type").Str == "grammar" {
				if definition.Active {
					set(grammarGeneration)
				}
				set(grammarRestoration)
			}
		}
		if definition.Kind == "function" && len(tool.Parameters) > 0 {
			set(schemaRestoration)
			if definition.Active {
				set(schemaGeneration)
			}
		}
	}
	return required, nil
}

func catalogDefinitionKey(path []string) string {
	raw, _ := json.Marshal(path)
	return string(raw)
}

func catalogPathHasPrefix(path, prefix []string) bool {
	if len(path) < len(prefix) {
		return false
	}
	for i := range prefix {
		if path[i] != prefix[i] {
			return false
		}
	}
	return true
}

func collectCatalogDeclarations(raw json.RawMessage, parent []string, result map[string]apicompat.CatalogEvidenceDefinition) error {
	var declarations []json.RawMessage
	if err := json.Unmarshal(raw, &declarations); err != nil || declarations == nil {
		return errCatalogEvidence
	}
	for _, item := range declarations {
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(item, &fields); err != nil {
			return errCatalogEvidence
		}
		children, hasTools := fields["tools"]
		alternateChildren, hasAlternate := fields["children"]
		var kind, name string
		if json.Unmarshal(fields["type"], &kind) != nil || json.Unmarshal(fields["name"], &name) != nil || name == "" {
			return errCatalogEvidence
		}
		path := append(append([]string(nil), parent...), name)
		delete(fields, "tools")
		delete(fields, "children")
		canonical, err := json.Marshal(fields)
		if err != nil {
			return errCatalogEvidence
		}
		definition := apicompat.CatalogEvidenceDefinition{Path: path, Kind: kind, Raw: canonical, Active: true}
		result[catalogDefinitionKey(path)] = definition
		if kind == "namespace" {
			childTools := json.RawMessage("[]")
			if hasTools {
				childTools = children
			}
			if hasAlternate {
				childTools = alternateChildren
			}
			if err := collectCatalogDeclarations(childTools, path, result); err != nil {
				return err
			}
		}
	}
	return nil
}

func recheckUnifiedCatalogDispatch(ctx context.Context, a *Account, req *http.Request) error {
	guard, ok := ctx.Value(dispatchCatalogEvidenceKey{}).(*dispatchCatalogEvidence)
	if !ok {
		if _, explicit := ctx.Value(trustedCatalogEvidenceKey{}).(trustedCatalogEvidence); explicit {
			return errCatalogEvidence
		}
		return nil
	}
	endpoint, endpointErr := "", error(nil)
	if req != nil && req.URL != nil {
		endpoint, endpointErr = capabilityEndpointIdentity(req.URL.String())
	}
	if ctx.Err() != nil || !guard.compiled || a == nil || a.ID != guard.accountID || req == nil || req.Method != http.MethodPost || req.URL == nil || endpointErr != nil || endpoint != guard.route.Endpoint || req.GetBody == nil {
		return errCatalogEvidence
	}
	// Re-read policy, endpoint, credentials, route generation and current rows
	// after scheduling and serialization. Never consult a client-supplied hint.
	fresh, err := guard.service.accountRepo.GetByID(ctx, a.ID)
	if err != nil || fresh == nil || fresh.ID != a.ID || capabilityFingerprint(fresh) != guard.fingerprint || req.Header.Get("Authorization") != "Bearer "+strings.TrimSpace(fresh.GetOpenAIProtocolAPIKey()) {
		return errCatalogEvidence
	}
	reader, err := req.GetBody()
	if err != nil {
		return errCatalogEvidence
	}
	defer func() { _ = reader.Close() }()
	body, err := readUpstreamResponseBodyLimited(reader, req.ContentLength)
	if err != nil {
		return errCatalogEvidence
	}
	field := apicompat.InspectJSONControlField(body, "model")
	var model string
	if field.Occurrences != 1 || json.Unmarshal(field.Raw, &model) != nil {
		return errCatalogEvidence
	}
	route, err := guard.service.catalogEvidenceRoute(fresh, model, guard.route.Transport, guard.route.Semantics)
	if err != nil || route != guard.route {
		return errCatalogEvidence
	}
	if err := route.authorize(fresh, guard.required, time.Now()); err != nil {
		return err
	}
	*req = *req.WithContext(WithHTTPUpstreamSingleAttempt(WithHTTPUpstreamRedirectsDisabled(req.Context())))
	return nil
}

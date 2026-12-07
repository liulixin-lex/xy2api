package service

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/antigravity"
	"github.com/liulixin-lex/xy2api/internal/pkg/geminicli"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

type geminiBridgePolicy struct {
	provenance   bool
	legacyBridge bool
}

func geminiBridgePolicyFrom(ctx context.Context) geminiBridgePolicy {
	view := resilience.GeminiSignatureViewFrom(ctx)
	return geminiBridgePolicy{
		provenance:   view.GeminiBridgeProvenance,
		legacyBridge: view.GeminiBridgeSentinel == resilience.GeminiBridgeSentinelLegacy,
	}
}

type geminiBridgeChanges struct {
	sentinels    int
	legacyBlocks int
}

func (p geminiBridgePolicy) convert(body []byte, opts geminiContentOptions, changes *geminiBridgeChanges) ([]byte, error) {
	opts.noSentinel = p.provenance
	opts.changes = changes
	return convertClaudeMessagesToGeminiGenerateContentWithOptions(body, opts)
}

func (p geminiBridgePolicy) transformAntigravity(req *antigravity.ClaudeRequest, project, model string, opts antigravity.TransformOptions, changes *geminiBridgeChanges) ([]byte, error) {
	opts.PreserveMissingGeminiToolSignatures = p.provenance
	if changes != nil {
		opts.GeminiSentinels = &changes.sentinels
	}
	return antigravity.TransformClaudeToGeminiWithOptions(req, project, model, opts)
}

// finishCalls applies the same policy to each converted Gemini bridge body.
// Compatibility keeps the entry point's existing first-call pass.
func (p geminiBridgePolicy) finishCalls(body []byte, account *Account, model string, changes *geminiBridgeChanges) []byte {
	mode := fillGeminiFirstCallSignature
	if p.provenance {
		if !p.legacyBridge || !geminiLegacyBridgeEndpoint(account, model) {
			return body
		}
		mode = fillGeminiCurrentTurnFirstCall
	}
	out, _, count := rewriteGeminiPartSignatures(body, mode)
	if changes != nil {
		changes.sentinels += count
	}
	return out
}

func geminiLegacyBridgeEndpoint(account *Account, model string) bool {
	if account == nil || account.Platform != PlatformGemini || account.Type != AccountTypeAPIKey {
		return false
	}
	rawBase := account.GetGeminiBaseURL(geminicli.AIStudioBaseURL)
	base, err := url.Parse(rawBase)
	if err != nil || base.Scheme != "https" || base.User != nil ||
		!strings.EqualFold(strings.TrimSuffix(base.Hostname(), "."), strings.TrimPrefix(geminicli.AIStudioBaseURL, "https://")) ||
		!geminiDefaultHTTPSPort(base.Port()) ||
		strings.TrimRight(base.EscapedPath(), "/") != "" || base.RawQuery != "" || base.ForceQuery ||
		strings.Contains(rawBase, "#") {
		return false
	}
	switch strings.TrimSpace(model) {
	case "gemini-3-pro-preview", "gemini-3-flash-preview", "gemini-3.1-pro-preview":
		return true
	default:
		return false
	}
}

// geminiDefaultHTTPSPort compares the port by value, as the HTTP client
// does when it dials (":0443" is port 443).
func geminiDefaultHTTPSPort(port string) bool {
	if port == "" {
		return true
	}
	n, err := strconv.ParseUint(port, 10, 16)
	return err == nil && n == 443
}

func recordGeminiBridgeChanges(ctx context.Context, changes geminiBridgeChanges) {
	if changes == (geminiBridgeChanges{}) {
		return
	}
	defer opaqueGuard()
	recordGeminiSentinels(ctx, opaquestate.ActionGeminiSentinelBridge, opaquestate.PreGeminiSentinelBridge, changes.sentinels)
	if changes.legacyBlocks > 0 {
		rec := opaquestate.FromContext(ctx)
		resilience.DispatchSlotFrom(ctx).NoteApplied(rec.RecordAction(opaquestate.Action{
			Code: opaquestate.ActionGeminiUnknownBlockText, Scope: opaquestate.ScopeRequest, Count: changes.legacyBlocks,
		}))
	}
}

func recordGeminiSentinels(ctx context.Context, code opaquestate.ActionCode, step opaquestate.PreStep, count int) {
	if count == 0 {
		return
	}
	defer opaqueGuard()
	rec := opaquestate.FromContext(ctx)
	resilience.DispatchSlotFrom(ctx).NoteApplied(rec.RecordAction(opaquestate.Action{Code: code, Scope: opaquestate.ScopeRequest, Count: count}))
	noteOpaquePre(ctx, step, count)
}

func geminiMissingSignature(status int, body []byte) bool {
	if status != http.StatusBadRequest {
		return false
	}
	projection := opaquestate.ProjectUpstreamError(body, opaquestate.TenantDigester{})
	return projection.Message.Template == opaquestate.TemplateGeminiSignatureMissing
}

func recordGeminiMissingSignature(ctx context.Context, enabled bool, code opaquestate.ActionCode, status int, body []byte) {
	if !enabled {
		return
	}
	rec := opaquestate.FromContext(ctx)
	if rec == nil {
		return
	}
	defer opaqueGuard()
	if geminiMissingSignature(status, body) {
		plan := resilience.DispatchSlotFrom(ctx).Current()
		action := opaquestate.Action{Code: code, Scope: opaquestate.ScopeRequest, Count: 1}
		if plan != nil {
			action.TriggerSeq = opaquestate.SeqRef(plan.Seq())
		}
		rec.RecordAction(action)
	}
}

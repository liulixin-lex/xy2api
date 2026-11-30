//go:build unit

package service

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/stretchr/testify/require"
)

func TestUnifiedCapabilityEvidenceProviderGenerationStage(t *testing.T) {
	now := time.Now()
	for _, dim := range []capabilityDimension{grammarGeneration, schemaGeneration} {
		for _, state := range []capabilityEvidenceState{evidenceTranslated, evidenceNative} {
			row := capabilityEvidenceRow{Dimension: dim, State: state, ID: "fixture-only", Stage: "E2", VerifiedAt: now, ExpiresAt: now.Add(time.Hour)}
			require.Equal(t, evidenceUnknown, (capabilityEvidenceLedger{row}).lookup(row.Route, dim, now), "local converter evidence cannot promise provider generation")
			row.Stage = "E3"
			require.Equal(t, state, (capabilityEvidenceLedger{row}).lookup(row.Route, dim, now))
		}
	}
}

func TestUnifiedCapabilityEvidenceInheritedAndHistoricalRequirements(t *testing.T) {
	binding := apicompat.CatalogBinding{Scope: "fixture", Semantics: apicompat.CatalogCumulative,
		Events:    []apicompat.CatalogEvent{{ID: "initial", Sequence: 1, Action: apicompat.CatalogReplace, Tools: json.RawMessage(`[{"type":"namespace","name":"ns","tools":[{"type":"function","name":"lookup","parameters":{"type":"object"}},{"type":"custom","name":"raw","format":{"type":"grammar","syntax":"regex","definition":"a+"}}]}]`)}},
		Authorize: func([]string, string, string) bool { return true },
	}
	parent, err := apicompat.CompileCatalog(binding)
	require.NoError(t, err)
	child := apicompat.CatalogBinding{Scope: "fixture", Semantics: binding.Semantics, Parent: parent, ParentRevision: parent.Revision(), Authorize: binding.Authorize}
	state, err := apicompat.CompileCatalog(child)
	require.NoError(t, err)
	required, err := catalogEvidenceRequirements(child, state, &apicompat.ResponsesRequest{})
	require.NoError(t, err)
	for _, dim := range []capabilityDimension{parentResume, namespaceIdentity, schemaGeneration, schemaRestoration, grammarGeneration, grammarRestoration, customRawRoundtrip} {
		require.Equal(t, evidenceTranslated, required[dim], "inherited %s must be derived without a caller Required list", dim)
	}
	child.Events = []apicompat.CatalogEvent{{ID: "call", Sequence: 2, Action: apicompat.CatalogCall, Namespace: []string{"ns"}, Name: "raw", Kind: "custom", CallID: "call-A"}, {ID: "revoke", Sequence: 3, Action: apicompat.CatalogRevoke, Namespace: []string{"ns"}, Name: "raw", Kind: "custom"}}
	state, err = apicompat.CompileCatalog(child)
	require.NoError(t, err)
	required, err = catalogEvidenceRequirements(child, state, &apicompat.ResponsesRequest{})
	require.NoError(t, err)
	require.Equal(t, evidenceTranslated, required[grammarRestoration], "historical call retains original grammar")
	require.Equal(t, evidenceTranslated, required[explicitRevoke])
	_, generates := required[grammarGeneration]
	require.False(t, generates, "a revoked historical definition cannot generate a new call")
}

func TestUnifiedCapabilityEvidenceBoundEmptySnapshot(t *testing.T) {
	sends := 0
	upstream := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sends++
		_, _ = io.Copy(io.Discard, r.Body)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"id":"chat_fixture","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}`)
	}))
	defer upstream.Close()
	a := &Account{ID: 77, Platform: PlatformOpenAI, Type: AccountTypeAPIKey, Status: StatusActive, Schedulable: true, Credentials: map[string]any{"api_key": "fixture", "base_url": upstream.URL}, Extra: map[string]any{"unified_deployment_generation": "d1", "unified_account_policy_generation": "p1"}}
	repo := &unifiedEvidenceAccountReader{latest: a}
	svc := &OpenAIGatewayService{cfg: &config.Config{}, accountRepo: repo, httpUpstream: unifiedChatFileTransport{client: upstream.Client()}}
	const body = `{"model":"fixture","input":"hi"}`
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/responses", strings.NewReader(body))
	SetOpenAIClientTransport(c, OpenAIClientTransportHTTP)
	claim := trustedCatalogEvidence{AccountID: a.ID, Semantics: apicompat.CatalogSnapshot, Bind: func(*apicompat.ResponsesRequest) (apicompat.CatalogBinding, error) {
		return apicompat.CatalogBinding{Scope: "fixture", Semantics: apicompat.CatalogSnapshot, Events: []apicompat.CatalogEvent{{ID: "initial", Sequence: 1, Action: apicompat.CatalogReplace, Tools: json.RawMessage(`[]`)}}, Authorize: func([]string, string, string) bool { return true }}, nil
	}}
	ctx := context.WithValue(c.Request.Context(), trustedCatalogEvidenceKey{}, claim)
	c.Request = c.Request.WithContext(ctx)
	_, err := svc.forwardResponsesViaRawChatCompletions(ctx, c, a, []byte(body))
	require.NoError(t, err)
	require.Equal(t, 1, sends)
	require.Equal(t, 1, repo.reads)
}

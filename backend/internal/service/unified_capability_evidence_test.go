//go:build unit

package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestUnifiedCapabilityEvidenceDimensions(t *testing.T) {
	now := time.Now()
	route := capabilityEvidenceRoute{Endpoint: "provider/v1/chat/completions", Deployment: "d", Product: "openai/apikey", Model: "m", Transport: "http", Adapter: "a", Semantics: apicompat.CatalogCumulative, Template: "v1", Policy: "p"}
	dimensions := []capabilityDimension{cumulativeAdd, definitionReplace, explicitRevoke, namespaceIdentity, selectorModes, serialContract, parentResume, customRawRoundtrip, grammarRestoration, grammarGeneration, schemaRestoration, schemaGeneration, streamTerminal}
	for _, dim := range dimensions {
		for _, state := range []capabilityEvidenceState{evidenceUnsupported, evidenceTranslated, evidenceNative} {
			row := capabilityEvidenceRow{Route: route, Dimension: dim, State: state, ID: "receipt-1", Stage: "E3", VerifiedAt: now, ExpiresAt: now.Add(time.Hour)}
			ledger := capabilityEvidenceLedger{row}
			require.Equal(t, state, ledger.lookup(route, dim, now))
			require.Equal(t, evidenceUnknown, ledger.lookup(route, dim, row.ExpiresAt))
			require.Equal(t, evidenceUnknown, ledger.lookup(route, dim, now.Add(-time.Second)))
			variants := make([]capabilityEvidenceRoute, 9)
			for i := range variants {
				variants[i] = route
			}
			variants[0].Endpoint += "2"
			variants[1].Deployment += "2"
			variants[2].Product += "2"
			variants[3].Model += "2"
			variants[4].Transport = "ws"
			variants[5].Adapter += "2"
			variants[6].Semantics = apicompat.CatalogSnapshot
			variants[7].Template += "2"
			variants[8].Policy += "2"
			for _, other := range variants {
				require.Equal(t, evidenceUnknown, ledger.lookup(other, dim, now))
			}
			contrary := row
			contrary.State = evidenceUnsupported
			require.Equal(t, evidenceUnknown, append(ledger, contrary).lookup(route, dim, now))
		}
	}
}

type unifiedEvidenceAccountReader struct {
	AccountRepository
	latest *Account
	err    error
	reads  int
}

func (r *unifiedEvidenceAccountReader) GetByID(_ context.Context, id int64) (*Account, error) {
	r.reads++
	if r.latest.ID != id {
		return nil, errCatalogEvidence
	}
	return r.latest, r.err
}

func TestUnifiedCapabilityEvidenceDispatch(t *testing.T) {
	for _, tc := range []struct {
		name                 string
		wantSends, wantReads int
	}{
		{"verified", 1, 1}, {"absent", 0, 0}, {"unsupported", 0, 0}, {"expired", 0, 0}, {"native_only", 0, 0}, {"native_claim_cannot_replace_translation", 0, 0}, {"missing_schema_generation", 0, 0}, {"repository_failure", 0, 1}, {"generation_changed", 0, 1}, {"withdrawn_at_dispatch", 0, 1}, {"policy_changed", 0, 1}, {"legacy_forged_public_marker", 1, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var sends atomic.Int32
			wire := make(chan string, 2)
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				sends.Add(1)
				raw, err := io.ReadAll(r.Body)
				if err != nil {
					http.Error(w, "read error", 400)
					return
				}
				wire <- string(raw)
				w.Header().Set("Content-Type", "application/json")
				fmt.Fprint(w, `{"id":"chatcmpl_fixture","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":2}}`)
			}))
			defer server.Close()
			a := &Account{ID: 77, Platform: PlatformOpenAI, Type: AccountTypeAPIKey, Status: StatusActive, Schedulable: true, Credentials: map[string]any{"base_url": server.URL, "api_key": "local-fixture"}, Extra: map[string]any{"unified_deployment_generation": "d1", "unified_account_policy_generation": "p1"}}
			latest := *a
			latest.Extra = map[string]any{"unified_deployment_generation": "d1", "unified_account_policy_generation": "p1"}
			repo := &unifiedEvidenceAccountReader{latest: &latest}
			svc := &OpenAIGatewayService{cfg: &config.Config{}, accountRepo: repo, httpUpstream: unifiedChatFileTransport{client: server.Client()}}
			// This independent expected key is not derived from the gate under test.
			endpointHash := sha256.Sum256([]byte(server.URL + "/v1/chat/completions"))
			route := capabilityEvidenceRoute{Endpoint: hex.EncodeToString(endpointHash[:]), Deployment: "d1", Product: PlatformOpenAI + "/" + AccountTypeAPIKey, Model: "fixture", Transport: "http", Adapter: "responses-to-chat-v1", Semantics: apicompat.CatalogCumulative, Template: "chat-completions-v1", Policy: "p1"}
			now := time.Now()
			var ledger capabilityEvidenceLedger
			for _, dim := range []capabilityDimension{cumulativeAdd, definitionReplace, schemaRestoration, schemaGeneration} {
				ledger = append(ledger, capabilityEvidenceRow{Route: route, Dimension: dim, State: evidenceTranslated, ID: "local-fixture", Stage: "E3", VerifiedAt: now.Add(-time.Hour), ExpiresAt: now.Add(time.Hour)})
			}
			switch tc.name {
			case "absent", "legacy_forged_public_marker":
				ledger = nil
			case "unsupported":
				ledger[1].State = evidenceUnsupported
			case "expired":
				ledger[1].ExpiresAt = now
			case "native_only", "native_claim_cannot_replace_translation":
				ledger[1].State = evidenceNative
			case "missing_schema_generation":
				ledger = ledger[:3]
			case "generation_changed":
				latest.Extra["unified_deployment_generation"] = "d2"
			case "policy_changed":
				latest.Extra["unified_account_policy_generation"] = "p2"
			case "repository_failure":
				repo.err = errors.New("fixture read failed")
			}
			a.Extra[evidenceManifestKey] = ledger
			latest.Extra[evidenceManifestKey] = ledger
			if tc.name == "withdrawn_at_dispatch" {
				delete(latest.Extra, evidenceManifestKey)
			}
			const first = `[{"type":"function","name":"lookup","description":"old","parameters":{"type":"object","properties":{"id":{"type":"string"}}}}]`
			const next = `[{"type":"function","name":"lookup","description":"replacement","parameters":{"type":"object","properties":{"id":{"type":"string"}}}}]`
			var authorizerCalls atomic.Int32
			body := `{"model":"fixture","tools":` + first + `,"input":[{"type":"additional_tools","tools":` + next + `},{"role":"user","content":"hi"}]}`
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest("POST", "/v1/responses", strings.NewReader(body))
			SetOpenAIClientTransport(c, OpenAIClientTransportHTTP)
			ctx := c.Request.Context()
			if tc.name == "legacy_forged_public_marker" {
				c.Request.Header.Set("X-Catalog-Semantics", string(apicompat.CatalogCumulative))
			} else {
				claim := trustedCatalogEvidence{AccountID: a.ID, Semantics: apicompat.CatalogCumulative, Bind: func(req *apicompat.ResponsesRequest) (apicompat.CatalogBinding, error) {
					return apicompat.CatalogBinding{Semantics: apicompat.CatalogCumulative, Scope: "fixture/77/user", Authorize: func(_ []string, name, kind string) bool {
						authorizerCalls.Add(1)
						return name == "lookup" && kind == "function"
					}, Events: []apicompat.CatalogEvent{{ID: "snapshot", Sequence: 1, Action: apicompat.CatalogReplace, Tools: json.RawMessage(first)}, {ID: "replace", Sequence: 2, Action: apicompat.CatalogDeclare, Tools: json.RawMessage(next)}}}, nil
				}}
				if tc.name == "native_claim_cannot_replace_translation" {
					claim.Required = map[capabilityDimension]capabilityEvidenceState{definitionReplace: evidenceNative}
				}
				ctx = context.WithValue(ctx, trustedCatalogEvidenceKey{}, claim)
				c.Request = c.Request.WithContext(ctx)
			}
			_, err := svc.forwardResponsesViaRawChatCompletions(ctx, c, a, []byte(body))
			t.Logf("physical_receipts=%d fresh_reads=%d status=%d error=%v", sends.Load(), repo.reads, rec.Code, err)
			require.EqualValues(t, tc.wantSends, sends.Load())
			require.Equal(t, tc.wantReads, repo.reads)
			if tc.wantSends == 0 {
				require.Error(t, err)
				require.Equal(t, 400, rec.Code)
				return
			}
			require.NoError(t, err)
			require.Equal(t, 200, rec.Code)
			require.Contains(t, rec.Body.String(), "ok")
			wantAuthorizations := int32(1)
			if tc.name == "legacy_forged_public_marker" {
				wantAuthorizations = 0
			}
			require.EqualValues(t, wantAuthorizations, authorizerCalls.Load(), "the source authorization callback runs once per final active definition on the bound route")
			got := gjson.Get(<-wire, "tools.0.function.description").Str
			want := "replacement"
			if tc.name == "legacy_forged_public_marker" {
				want = "old"
			}
			require.Equal(t, want, got)
			t.Logf("received_definition=%q", got)
		})
	}
}

func TestUnifiedCapabilityEvidenceK02Receiver(t *testing.T) {
	paths := make(chan string, 4)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		paths <- r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "/responses") {
			w.WriteHeader(http.StatusNotFound)
			fmt.Fprint(w, `{"error":{"message":"not found"}}`)
			return
		}
		fmt.Fprint(w, `{"id":"chat_1","object":"chat.completion","model":"glm-4.5-air","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":3}}`)
	}))
	defer server.Close()
	account := rawChatCompletionsTestAccount()
	account.Credentials["base_url"] = server.URL + "/api/paas/v4"
	svc := &OpenAIGatewayService{cfg: rawChatCompletionsTestConfig(), httpUpstream: unifiedChatFileTransport{client: server.Client()}}
	const body = `{"model":"glm-4.5-air","messages":[{"role":"user","content":"hello"}],"stream":false}`
	c, rec := compatStreamContext("/v1/chat/completions", body)
	out, err := svc.ForwardAsChatCompletions(c.Request.Context(), c, account, []byte(body), "", "")
	require.NoError(t, err)
	require.Equal(t, 200, rec.Code)
	require.Len(t, paths, 2)
	got := []string{<-paths, <-paths}
	require.Equal(t, []string{"/api/paas/v4/responses", "/api/paas/v4/chat/completions"}, got)
	require.Equal(t, 1, out.Usage.InputTokens)
	require.Equal(t, 2, out.Usage.OutputTokens)
	require.Equal(t, "ok", gjson.Get(rec.Body.String(), "choices.0.message.content").Str)
	t.Logf("same_account=%d receiver_paths=%v status=%d tokens=1/2", account.ID, got, rec.Code)
}

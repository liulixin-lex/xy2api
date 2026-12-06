//go:build unit

package handler

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/ctxkey"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

type geminiSignatureRerouteUpstream struct {
	service.HTTPUpstream
	accounts []int64
	bodies   [][]byte
	reply    func(accountID int64, body []byte) (int, string)
}

func (u *geminiSignatureRerouteUpstream) Do(req *http.Request, _ string, accountID int64, _ int) (*http.Response, error) {
	body, err := io.ReadAll(req.Body)
	if err != nil {
		return nil, err
	}
	u.accounts = append(u.accounts, accountID)
	u.bodies = append(u.bodies, body)

	status, response := http.StatusOK, `{"candidates":[{"content":{"parts":[{"text":"ok"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":1,"candidatesTokenCount":1}}`
	if u.reply != nil {
		override, raw := u.reply(accountID, body)
		if override != http.StatusOK {
			status, response = override, raw
		}
	} else if len(u.accounts) == 1 {
		status, response = http.StatusServiceUnavailable, `{"error":{"message":"temporary upstream error","status":"UNAVAILABLE"}}`
	}
	header := http.Header{}
	if status == http.StatusOK && req.URL.Query().Get("alt") == "sse" {
		header.Set("Content-Type", "text/event-stream")
		if strings.Contains(req.URL.Path, "/v1internal:") {
			response = `{"response":` + response + `}`
		}
		response = "data: " + response + "\n\n"
	}
	return &http.Response{StatusCode: status, Header: header, Body: io.NopCloser(strings.NewReader(response))}, nil
}

func TestGeminiV1BetaSignaturePreservedAfterAdmissionRejection(t *testing.T) {
	withHandlerResilience(t, nil)
	f := newHandlerCompatFixture(t)
	f.group.Platform = service.PlatformGemini
	f.account.Platform = service.PlatformGemini
	f.account.Credentials["custom_error_codes_enabled"] = true
	f.account.Priority = 1
	other := *f.account
	other.ID++
	other.Priority++
	f.snapshot.accounts = append(f.snapshot.accounts, &other)
	repo, slots := installWaitAdmissionGateway(f, nil)
	freshOther := other
	repo.current = map[int64]*service.Account{other.ID: &freshOther}
	upstream := &geminiSignatureRerouteUpstream{}
	cfg := f.handler.cfg
	rates := service.NewRateLimitService(repo, nil, cfg, nil, nil)
	f.handler.geminiCompatService = service.NewGeminiMessagesCompatService(nil, nil, nil, nil, nil, rates, upstream, nil, cfg)
	f.handler.maxAccountSwitchesGemini = 2

	const body = `{"contents":[{"role":"user","parts":[{"text":"hello"}]},{"role":"model","parts":[{"text":"","thoughtSignature":"original"}]}]}`
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	const action = "gemini-2.5-flash:generateContent"
	c.Params = gin.Params{{Key: "modelAction", Value: "/" + action}}
	c.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/"+action, strings.NewReader(body))
	c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), ctxkey.Group, f.group))
	c.Set(string(middleware.ContextKeyAPIKey), f.key)
	c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: f.key.UserID, Concurrency: 10})

	f.handler.GeminiV1BetaModels(c)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, []int64{f.account.ID, other.ID, f.account.ID}, slots.released)
	require.Equal(t, 1, repo.reads, "the other candidate must fail its post-wait eligibility check")
	require.Equal(t, []int64{f.account.ID, f.account.ID}, upstream.accounts)
	require.Equal(t, [][]byte{[]byte(body), []byte(body)}, upstream.bodies)
}

func TestGeminiV1BetaSignatureFailover(t *testing.T) {
	for _, tc := range []struct {
		name, signature, diagnosis string
		modelError                 bool
		wantStatus                 int
	}{
		{"model error allows failover", `"skip_thought_signature_validator"`, "", true, http.StatusOK},
		{"cross-project original rejected", `"original"`, "Invalid thought signature from another project", false, http.StatusBadRequest},
		{"empty malformed with parameter error", `""`, "Invalid argument", false, http.StatusOK},
		{"blank malformed with signature error", `"   "`, "Invalid thought signature", false, http.StatusOK},
		{"null malformed with signature error", `null`, "Invalid thought signature", false, http.StatusOK},
		{"numeric malformed with parameter error", `42`, "Invalid argument", false, http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			testGeminiV1BetaSignatureFailover(t, tc.signature, tc.diagnosis, tc.modelError, tc.wantStatus)
		})
	}
}

type geminiSignatureFailoverRepo struct{ *waitAdmissionAccounts }

func (*geminiSignatureFailoverRepo) SetModelRateLimit(context.Context, int64, string, time.Time, ...string) error {
	return nil
}

func newGeminiSignatureFailoverFixture(t *testing.T, otherType string, assisted bool) (*handlerCompatFixture, *service.Account, *geminiSignatureFailoverRepo) {
	t.Helper()
	withHandlerResilience(t, nil)
	f := newHandlerCompatFixture(t)
	f.group.Platform = service.PlatformGemini
	f.account.Platform = service.PlatformGemini
	f.account.Priority = 1
	other := *f.account
	other.ID++
	other.Priority++
	other.Type = otherType
	if otherType != service.AccountTypeAPIKey {
		other.Credentials = map[string]any{"access_token": "fixture"}
	}
	if assisted || otherType == service.AccountTypeServiceAccount {
		other.Credentials["project_id"] = "fixture-project"
	}
	if otherType == service.AccountTypeServiceAccount {
		other.Credentials["service_account_json"] = map[string]any{
			"project_id": "fixture-project", "private_key": "fixture-unused", "client_email": "fixture@example.invalid",
		}
	}
	f.snapshot.accounts = append(f.snapshot.accounts, &other)
	repo, slots := installWaitAdmissionGateway(f, nil)
	slots.afterWait = nil
	repo.current[other.ID] = &other
	f.handler.maxAccountSwitchesGemini = 2
	return f, &other, &geminiSignatureFailoverRepo{repo}
}

func testGeminiV1BetaSignatureFailover(t *testing.T, signature, diagnosis string, modelError bool, wantStatus int) {
	t.Helper()
	f, other, repo := newGeminiSignatureFailoverFixture(t, service.AccountTypeAPIKey, false)

	const placeholder = `"skip_thought_signature_validator"`
	const signaturePath = "contents.1.parts.1.thoughtSignature"
	refusal := `{"error":{"code":400,"message":"` + diagnosis + `"}}`
	upstream := &geminiSignatureRerouteUpstream{
		reply: func(accountID int64, body []byte) (int, string) {
			if accountID == f.account.ID {
				if modelError {
					return http.StatusBadRequest, `{"error":{"code":"model_not_found","message":"Unsupported parameter: thoughtSignature"}}`
				}
				return http.StatusUnauthorized, `{"error":{"message":"Upstream fixture credentials rejected"}}`
			}
			if !modelError && gjson.GetBytes(body, signaturePath).Raw != placeholder {
				return http.StatusBadRequest, refusal
			}
			return http.StatusOK, ""
		},
	}
	cfg := f.handler.cfg
	rates := service.NewRateLimitService(repo, nil, cfg, nil, nil)
	f.handler.geminiCompatService = service.NewGeminiMessagesCompatService(nil, nil, nil, nil, nil, rates, upstream, nil, cfg)

	body := `{"contents":[{"role":"user","parts":[{"text":"hello"}]},{"role":"model","parts":[{"functionCall":{"name":"first"}},{"functionCall":{"name":"second"},"thoughtSignature":` + signature + `}]}]}`
	const action = "gemini-2.5-flash:generateContent"
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Params = gin.Params{{Key: "modelAction", Value: "/" + action}}
	c.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/"+action, strings.NewReader(body))
	c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), ctxkey.Group, f.group))
	c.Set(string(middleware.ContextKeyAPIKey), f.key)
	c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: f.key.UserID, Concurrency: 10})

	f.handler.GeminiV1BetaModels(c)

	require.Equal(t, []int64{f.account.ID, other.ID}, upstream.accounts)
	first := strings.Replace(body, `"name":"first"}`, `"name":"first"},"thoughtSignature":`+placeholder, 1)
	second := first
	if signature != `"original"` {
		second = strings.Replace(first, `"thoughtSignature":`+signature, `"thoughtSignature":`+placeholder, 1)
	}
	require.Equal(t, [][]byte{[]byte(first), []byte(second)}, upstream.bodies)
	require.Equal(t, wantStatus, rec.Code, rec.Body.String())
	if wantStatus == http.StatusBadRequest {
		require.Equal(t, refusal, rec.Body.String())
	}
}

type geminiSignatureTokenCache struct{ service.GeminiTokenCache }

func (geminiSignatureTokenCache) GetAccessToken(context.Context, string) (string, error) {
	return "fixture-token", nil
}

func TestGeminiV1BetaSignatureFailoverAfterEmptyPartsFiltering(t *testing.T) {
	const refusal = `{"error":{"code":400,"message":"Invalid thought signature"}}`
	const placeholder = "skip_thought_signature_validator"
	const emptyParts = `,{"role":"user","parts":[]}`
	for _, account := range []struct {
		name, typ string
		assisted  bool
	}{
		{"api-key", service.AccountTypeAPIKey, false},
		{"oauth", service.AccountTypeOAuth, false},
		{"code-assist", service.AccountTypeOAuth, true},
		{"vertex", service.AccountTypeServiceAccount, false},
	} {
		for _, action := range []string{"generateContent", "streamGenerateContent"} {
			for _, tc := range []struct {
				name, members, extra string
				firstOnB, retryOnB   string
			}{
				{"duplicate only", `null,"thoughtSignature":"last"`, "", placeholder, ""},
				{"empty parts only", `"last"`, emptyParts, "last", ""},
				{"null then signature", `null,"thoughtSignature":"last"`, emptyParts, "last", "last"},
				{"signature then signature", `"first","thoughtSignature":"last"`, emptyParts, "last", "last"},
				{"null then blank", `null,"thoughtSignature":"  "`, emptyParts, "  ", placeholder},
				{"null then number", `null,"thoughtSignature":42`, emptyParts, "42", placeholder},
			} {
				t.Run(account.name+"/"+action+"/"+tc.name, func(t *testing.T) {
					f, other, repo := newGeminiSignatureFailoverFixture(t, account.typ, account.assisted)
					upstream := &geminiSignatureRerouteUpstream{}
					upstream.reply = func(id int64, _ []byte) (int, string) {
						if id == f.account.ID {
							return http.StatusUnauthorized, `{"error":{"message":"Upstream fixture credentials rejected"}}`
						}
						if len(upstream.accounts) == 2 {
							return http.StatusBadRequest, refusal
						}
						return http.StatusOK, ""
					}
					cfg := f.handler.cfg
					tokens := service.NewGeminiTokenProvider(nil, geminiSignatureTokenCache{}, nil)
					rates := service.NewRateLimitService(repo, nil, cfg, nil, nil)
					f.handler.geminiCompatService = service.NewGeminiMessagesCompatService(nil, nil, nil, nil, tokens, rates, upstream, nil, cfg)

					body := `{"contents":[{"role":"user","parts":[{"text":"hello"}]},{"role":"model","parts":[{"functionCall":{"name":"first"}},{"functionCall":{"name":"second"},"thoughtSignature":` + tc.members + `}]}` + tc.extra + `]}`
					modelAction := "gemini-2.5-flash:" + action
					rec := httptest.NewRecorder()
					c, _ := gin.CreateTestContext(rec)
					c.Params = gin.Params{{Key: "modelAction", Value: "/" + modelAction}}
					c.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/"+modelAction, strings.NewReader(body))
					c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), ctxkey.Group, f.group))
					c.Set(string(middleware.ContextKeyAPIKey), f.key)
					c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: f.key.UserID, Concurrency: 10})
					f.handler.GeminiV1BetaModels(c)

					wantAccounts := []int64{f.account.ID, other.ID}
					wantSignatures := []string{tc.firstOnB}
					wantStatus := http.StatusBadRequest
					if tc.retryOnB != "" {
						wantAccounts = append(wantAccounts, other.ID)
						wantSignatures = append(wantSignatures, tc.retryOnB)
						wantStatus = http.StatusOK
					}
					require.Equal(t, wantAccounts, upstream.accounts, rec.Body.String())
					require.Equal(t, wantStatus, rec.Code, rec.Body.String())
					for i, wantSignature := range wantSignatures {
						partPath := "contents.1.parts.1.thoughtSignature"
						if account.assisted {
							partPath = "request." + partPath
						}
						require.Equal(t, wantSignature, gjson.GetBytes(upstream.bodies[i+1], partPath).String())
					}
				})
			}
		}
	}
}

package service_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/handler"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
)

// The account store and client authentication are test fixtures.
// A private fixture manifest supplies the peer and its independent provider counter.
type twoHopAccounts struct {
	service.AccountRepository
	account      service.Account
	healthWrites atomic.Int32
}

func (r *twoHopAccounts) GetByID(context.Context, int64) (*service.Account, error) {
	a := r.account
	return &a, nil
}
func (r *twoHopAccounts) ListByGroup(context.Context, int64) ([]service.Account, error) {
	return []service.Account{r.account}, nil
}
func (r *twoHopAccounts) ListSchedulableByPlatform(_ context.Context, platform string) ([]service.Account, error) {
	if platform != r.account.Platform {
		return nil, nil
	}
	return []service.Account{r.account}, nil
}
func (r *twoHopAccounts) ListSchedulableByGroupIDAndPlatform(context.Context, int64, string) ([]service.Account, error) {
	return []service.Account{r.account}, nil
}
func (r *twoHopAccounts) ListModelAvailabilityCandidates(context.Context, *int64, []string, bool) ([]service.Account, error) {
	return []service.Account{r.account}, nil
}
func (r *twoHopAccounts) UpdateExtra(context.Context, int64, map[string]any) error { return nil }
func (r *twoHopAccounts) SetRateLimited(context.Context, int64, time.Time) error {
	r.healthWrites.Add(1)
	return nil
}
func (r *twoHopAccounts) SetTempUnschedulable(context.Context, int64, time.Time, string) error {
	r.healthWrites.Add(1)
	return nil
}
func (r *twoHopAccounts) SetError(context.Context, int64, string) error {
	r.healthWrites.Add(1)
	return nil
}
func (r *twoHopAccounts) SetOverloaded(context.Context, int64, time.Time) error {
	r.healthWrites.Add(1)
	return nil
}

type twoHopTransport struct {
	service.HTTPUpstream
	peer   *url.URL
	client *http.Client
	sends  atomic.Int32
	t      *testing.T
}

func (u *twoHopTransport) Do(req *http.Request, proxy string, accountID int64, concurrency int) (*http.Response, error) {
	if req.URL.Host != u.peer.Host || req.URL.Scheme != u.peer.Scheme || req.URL.Path != "/v1/responses" || proxy != "" {
		return nil, fmt.Errorf("unexpected fixture destination %s", req.URL.Redacted())
	}
	b, err := io.ReadAll(req.Body)
	_ = req.Body.Close()
	if err != nil {
		return nil, err
	}
	req.Body = io.NopCloser(bytes.NewReader(b))
	u.t.Logf("xy dispatch=%d account=%d path=%s body_sha256=%x", u.sends.Add(1), accountID, req.URL.Path, sha256.Sum256(b))
	service.RecordOpsUpstreamSendBoundary(req.Context(), accountID)
	return u.client.Do(req)
}

func twoHopLoopback(t *testing.T, address, scheme string) *url.URL {
	t.Helper()
	u, err := url.Parse(address)
	require.NoError(t, err)
	require.Equal(t, scheme, u.Scheme)
	require.Equal(t, "127.0.0.1", u.Hostname())
	require.NotEmpty(t, u.Port())
	require.Nil(t, u.User)
	return u
}

// The frozen XCPA driver creates these three values after starting its private TLS provider.
func TestUnifiedTwoHopPinnedIngress(t *testing.T) {
	address := os.Getenv("M10_XCPA_URL")
	if address == "" {
		t.Skip("requires frozen XCPA pinned-catalog loopback fixture")
	}
	peer := twoHopLoopback(t, address, "http")
	counter := twoHopLoopback(t, os.Getenv("M10_PROVIDER_COUNTER"), "https")
	require.Equal(t, "/receipts", counter.Path)
	cert, err := os.ReadFile(os.Getenv("M10_FIXTURE_CA"))
	require.NoError(t, err)
	roots := x509.NewCertPool()
	require.True(t, roots.AppendCertsFromPEM(cert))
	transport := &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12}}
	t.Cleanup(transport.CloseIdleConnections)
	client := &http.Client{Timeout: 8 * time.Second, Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	count := func(t *testing.T) int {
		t.Helper()
		r, err := client.Get(counter.String())
		require.NoError(t, err)
		defer func() { _ = r.Body.Close() }()
		require.Equal(t, 200, r.StatusCode)
		b, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		n, err := strconv.Atoi(string(b))
		require.NoError(t, err)
		return n
	}
	account := service.Account{ID: 101, Name: "pinned-xcpa", Platform: service.PlatformOpenAI, Type: service.AccountTypeAPIKey,
		Status: service.StatusActive, Schedulable: true, Concurrency: 4,
		Credentials: map[string]any{"base_url": peer.String(), "api_key": "audit-caller-key"}, Extra: map[string]any{"openai_passthrough": true}}
	accounts := &twoHopAccounts{account: account}
	up := &twoHopTransport{peer: peer, client: client, t: t}
	cfg := &config.Config{RunMode: config.RunModeSimple}
	cfg.Default.RateMultiplier = 1
	cfg.Security.URLAllowlist.AllowInsecureHTTP = true
	cache := service.NewBillingCacheService(nil, nil, nil, nil, nil, nil, cfg, nil)
	t.Cleanup(cache.Stop)
	svc := service.NewOpenAIGatewayService(accounts, nil, nil, nil, nil, nil, nil, cfg, nil, nil, service.NewBillingService(cfg, nil),
		service.NewRateLimitService(accounts, nil, cfg, nil, nil), cache, up, &service.DeferredService{}, nil, nil, nil, nil, nil, nil, nil)
	svc.StopOpenAICodexTicketHarvester()
	h := handler.NewOpenAIGatewayHandler(svc, service.NewConcurrencyService(nil), cache, service.NewAPIKeyService(nil, nil, nil, nil, nil, nil, cfg), nil, nil, nil, nil, cfg)
	group := &service.Group{ID: 501, Platform: service.PlatformOpenAI, Status: service.StatusActive}
	key := &service.APIKey{ID: 601, UserID: 701, GroupID: &group.ID, Group: group, User: &service.User{ID: 701, Status: service.StatusActive}}
	router := gin.New()
	router.POST("/v1/responses", func(c *gin.Context) {
		if c.GetHeader("Authorization") != "Bearer xy-fixture" {
			c.AbortWithStatus(401)
			return
		}
		c.Set(string(middleware.ContextKeyAPIKey), key)
		c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: key.UserID})
		h.Responses(c)
	})
	xy := httptest.NewServer(router)
	t.Cleanup(xy.Close)

	for _, tc := range []struct {
		name     string
		batches  [][]string
		expected int
	}{
		{"single", [][]string{{"notify", "read"}}, 1}, {"split", [][]string{{"read"}, {"notify"}}, 1},
		{"reverse", [][]string{{"notify"}, {}, {"read"}}, 1}, {"missing", [][]string{{"notify"}}, 0},
		{"recovered", [][]string{{"read"}, {"notify"}}, 1},
		{"unbound_session", [][]string{{"notify", "read"}}, 0},
		// A transport failure may legitimately change this fixture account's health.
		{"disconnect", [][]string{{"read"}, {"notify"}}, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var input []any
			for _, names := range tc.batches {
				defs := make([]any, 0, len(names))
				for _, name := range names {
					defs = append(defs, map[string]any{"type": "function", "name": name, "description": name, "parameters": map[string]any{"type": "object"}})
				}
				input = append(input, map[string]any{"type": "additional_tools", "role": "developer", "tools": defs})
			}
			input = append(input, map[string]any{"role": "user", "content": "audit pinned catalog"})
			if tc.name == "disconnect" {
				input = append(input, map[string]string{"role": "user", "content": "m10 fixture disconnect after receipt"})
			}
			body, err := json.Marshal(map[string]any{"model": "gpt-5.4", "input": input, "stream": false})
			require.NoError(t, err)
			req, err := http.NewRequestWithContext(t.Context(), "POST", xy.URL+"/v1/responses", bytes.NewReader(body))
			require.NoError(t, err)
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer xy-fixture")
			req.Header.Set("User-Agent", "pi/1.5.2")
			session := tc.name
			if session == "recovered" {
				session = "missing"
			}
			if tc.name == "unbound_session" {
				req.Header.Set("Session-Id", "catalog-"+session)
			} else {
				req.Header.Set("session_id", "catalog-"+session)
			}
			start, outer, health := count(t), up.sends.Load(), accounts.healthWrites.Load()
			reply, err := client.Do(req)
			require.NoError(t, err)
			defer func() { _ = reply.Body.Close() }()
			out, err := io.ReadAll(reply.Body)
			require.NoError(t, err)
			provider := count(t) - start
			t.Logf("ingress_sha256=%x xy_dispatches=%d provider_receipts=%d health_repository_writes=%d http=%d response=%s",
				sha256.Sum256(body), up.sends.Load()-outer, provider, accounts.healthWrites.Load()-health, reply.StatusCode, out)
			require.Equal(t, tc.expected, provider)
			require.EqualValues(t, 1, up.sends.Load()-outer)
			switch tc.name {
			case "missing", "unbound_session":
				require.Zero(t, accounts.healthWrites.Load()-health)
				require.Equal(t, 502, reply.StatusCode)
				require.Equal(t, "tool_mapping_history_required", gjson.GetBytes(out, "error.code").String())
			case "disconnect":
				require.GreaterOrEqual(t, reply.StatusCode, 400)
			default:
				require.Equal(t, 200, reply.StatusCode)
				require.Equal(t, "read", gjson.GetBytes(out, "output.0.name").String())
				require.Equal(t, "{}", strings.TrimSpace(gjson.GetBytes(out, "output.0.arguments").String()))
			}
		})
	}
}

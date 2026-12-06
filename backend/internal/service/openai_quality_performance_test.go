package service

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sort"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

// RunOpenAIQualityHealthyPerformance exercises the scheduler and mock upstream
// with the repository's Redis implementation supplied by the external test.
func RunOpenAIQualityHealthyPerformance(t *testing.T, cache GatewayCache) {
	t.Helper()
	var calls atomic.Int64
	seed := fmt.Sprintf("perf-session-%d", time.Now().UnixNano())
	body := []byte(fmt.Sprintf(`{"model":"gpt-6-astra","prompt_cache_key":%q,"input":"healthy request"}`, seed))
	var wireMismatch atomic.Bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		wire, _ := io.ReadAll(r.Body)
		if string(wire) != string(body) {
			wireMismatch.Store(true)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"model":"gpt-6-astra","usage":{"input_tokens":1000,"input_tokens_details":{"cached_tokens":800}}}`)
	}))
	defer upstream.Close()
	a := qualityTestAccount(1, upstream.URL)
	s := &OpenAIGatewayService{cache: cache, accountRepo: stubOpenAIAccountRepo{accounts: []Account{a}}, cfg: &config.Config{}}
	s.cfg.Security.URLAllowlist.AllowInsecureHTTP = true
	s.cfg.Gateway.OpenAIWS.SessionHashReadOldFallback = true
	s.cfg.Gateway.OpenAIWS.SessionHashDualWriteOld = true
	var primary, legacy, qualityScope string
	request := func() time.Duration {
		start := time.Now()
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest("POST", "/v1/responses", nil)
		c.Request = c.Request.WithContext(withOpenAIQualityRouting(WithStickyBindingReads(c.Request.Context())))
		c.Set("api_key", &APIKey{ID: 909})
		hash := s.GenerateSessionHash(c, body)
		if q := qualityRequest(c.Request.Context()); q != nil {
			qualityScope = q.scope
		}
		if primary == "" {
			primary, legacy = s.openAISessionCacheKey(hash), s.openAILegacySessionCacheKey(c.Request.Context(), hash)
			t.Cleanup(func() {
				for _, key := range []string{primary, legacy} {
					if key != "" {
						require.NoError(t, cache.DeleteSessionAccountID(context.Background(), 0, key))
					}
				}
			})
		}
		selected, _, err := s.SelectAccountWithScheduler(c.Request.Context(), nil, "", hash, "gpt-6-astra", nil, OpenAIUpstreamTransportHTTPSSE, false)
		require.NoError(t, err)
		if selected.ReleaseFunc != nil {
			defer selected.ReleaseFunc()
		}
		beginUpstreamResponseModelObservation(c)
		req, err := s.buildUpstreamRequest(c.Request.Context(), c, selected.Account, body, "fixture", false, seed, false)
		require.NoError(t, err)
		resp, err := upstream.Client().Do(req)
		require.NoError(t, err)
		wire, err := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		require.NoError(t, err)
		upstreamResponseModelObserverFromContext(c).ObserveOpenAI(wire, "")
		return time.Since(start)
	}
	for i := 0; i < 30; i++ {
		request()
	}
	binding, err := cache.GetSessionBinding(context.Background(), 0, primary)
	require.NoError(t, err)
	require.Equal(t, a.ID, binding.AccountID)
	require.NotEmpty(t, binding.Generation)
	const count = 300
	for round := 1; round <= 5; round++ {
		results := make(map[string]time.Duration)
		modes := []string{"off", "enforce"}
		if round%2 == 0 {
			modes = []string{"enforce", "off"}
		}
		for _, mode := range modes {
			s.cfg.Gateway.OpenAIQualityRouting.Mode = mode
			timings := make([]time.Duration, count)
			for i := range timings {
				timings[i] = request()
			}
			sort.Slice(timings, func(i, j int) bool { return timings[i] < timings[j] })
			results[mode] = timings[(count*95)/100]
		}
		delta := results["enforce"] - results["off"]
		t.Logf("HEALTHY_PERF round=%d samples=%d off_p95_us=%d enforce_p95_us=%d added_p95_us=%d", round, count, results["off"].Microseconds(), results["enforce"].Microseconds(), delta.Microseconds())
		require.LessOrEqual(t, delta, 2*time.Millisecond)
	}
	require.NotEmpty(t, qualityScope)
	store, ok := cache.(OpenAIQualityRoutingStore)
	require.True(t, ok)
	quality, _, err := store.ReadOpenAIQualityRouting(context.Background(), qualityScope, 0, nil)
	require.NoError(t, err)
	require.Nil(t, quality, "healthy traffic must not record a downgrade")
	require.False(t, wireMismatch.Load(), "normal cache identity and body must remain byte-identical")
	require.Equal(t, int64(30+5*2*count), calls.Load(), "exactly one upstream call per request")
	t.Logf("HEALTHY_PERF upstream_calls=%d expected=%d normal_wire_identical=true synthetic_cached_tokens=800/1000", calls.Load(), 30+5*2*count)
}

func TestOpenAIQualityAbnormalCacheColdStart(t *testing.T) {
	seen := make(map[string]bool)
	var seenMu sync.Mutex
	var calls atomic.Int64
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		body, _ := io.ReadAll(r.Body)
		key := gjson.GetBytes(body, "prompt_cache_key").String()
		cached := 0
		seenMu.Lock()
		if seen[key] {
			cached = 800
		}
		seen[key] = true
		seenMu.Unlock()
		fmt.Fprintf(w, `{"model":"gpt-6-astra","usage":{"input_tokens":1000,"input_tokens_details":{"cached_tokens":%d}}}`, cached)
	}))
	defer upstream.Close()
	a := qualityTestAccount(1, upstream.URL)
	s := &OpenAIGatewayService{cfg: &config.Config{}, cache: &stubGatewayCache{}, accountRepo: stubOpenAIAccountRepo{accounts: []Account{a}}}
	s.cfg.Security.URLAllowlist.AllowInsecureHTTP = true
	request := func() (int64, *gin.Context) {
		c, body, hash := qualityTestContext(s, 1, 0, "gpt-6-astra", "")
		selection, _, err := s.SelectAccountWithScheduler(c.Request.Context(), nil, "", hash, "gpt-6-astra", nil, OpenAIUpstreamTransportHTTPSSE, false)
		require.NoError(t, err)
		if selection.ReleaseFunc != nil {
			defer selection.ReleaseFunc()
		}
		beginUpstreamResponseModelObservation(c)
		req, err := s.buildUpstreamRequest(c.Request.Context(), c, &a, body, "fixture", false, "same-session", false)
		require.NoError(t, err)
		resp, err := upstream.Client().Do(req)
		require.NoError(t, err)
		wire, err := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		require.NoError(t, err)
		return gjson.GetBytes(wire, "usage.input_tokens_details.cached_tokens").Int(), c
	}
	first, _ := request()
	warm, c := request()
	upstreamResponseModelObserverFromContext(c).ObserveOpenAI([]byte(`{"model":"gpt-5.6-luna"}`), "")
	cold, _ := request()
	rewarm, _ := request()
	require.Equal(t, []int64{0, 800, 0, 800}, []int64{first, warm, cold, rewarm})
	require.Equal(t, int64(4), calls.Load())
	seenMu.Lock()
	require.Len(t, seen, 2)
	seenMu.Unlock()
	t.Logf("ABNORMAL_CACHE synthetic_cached_tokens=%v rotation_cold_starts=1 lost_cached_tokens=800 upstream_calls=%d", []int64{first, warm, cold, rewarm}, calls.Load())
}

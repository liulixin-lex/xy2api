//go:build unit

package service

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/stretchr/testify/require"
)

type fingerprintAccounts []*Account

func (a fingerprintAccounts) GetByIDs(_ context.Context, ids []int64) ([]*Account, error) {
	var matched []*Account
	for _, id := range ids {
		for _, acc := range a {
			if id == acc.ID {
				matched = append(matched, acc)
			}
		}
	}
	return matched, nil
}

type fingerprintTestCache struct {
	mu        sync.Mutex
	now       time.Duration
	reserved  map[string]time.Duration
	values    map[string][]byte
	retention time.Duration
}

func (s *fingerprintTestCache) Reserve(_ context.Context, host string, interval time.Duration) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.reserved[host] > s.now {
		return false, nil
	}
	if s.reserved == nil {
		s.reserved = make(map[string]time.Duration)
	}
	s.reserved[host] = s.now + interval
	return true, nil
}

func (s *fingerprintTestCache) Read(_ context.Context, host string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.values[host], nil
}

func (s *fingerprintTestCache) Write(_ context.Context, host string, value []byte, ttl time.Duration) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.values == nil {
		s.values = make(map[string][]byte)
	}
	s.values[host] = value
	s.retention = ttl
	return nil
}

type fingerprintHTTP func(*http.Request) (*http.Response, error)

func (f fingerprintHTTP) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func fingerprintLocalClient(server *httptest.Server, lookup func(context.Context, string) ([]net.IPAddr, error), dial func(context.Context, string, string) (net.Conn, error)) *http.Client {
	client := newUpstreamFingerprintClient(lookup, dial)
	roots := x509.NewCertPool()
	roots.AddCert(server.Certificate())
	transport, _ := client.Transport.(upstreamFingerprintTransport)
	transport.transport.TLSClientConfig = &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12}
	return client
}

func fingerprintSettingsJSON(version string, features string) string {
	return fmt.Sprintf(`{"code":0,"data":{"site_name":"Test Relay","registration_enabled":false,"version":%q%s}}`, version, features)
}

func TestUpstreamFingerprintClassification(t *testing.T) {
	for _, tc := range []struct {
		version, fields, family, history string
	}{
		{"0.2.27+cpu.1", "", fingerprintWei, ""},
		{"0.2.112", `,"public_transit_enabled":true`, fingerprintOther, ""},
		{"2.21.2", `,"lottery_enabled":true`, fingerprintRanxi, "before_history_omit"},
		{"v2.21.3", `,"lottery_enabled":false`, fingerprintRanxi, "history_omit"},
		{"2.27.0", `,"excel_bps_enabled":false`, fingerprintRanxi, "history_omit_display_cleanup"},
		{"2.27.0-rc.1", `,"excel_bps_enabled":true`, fingerprintRanxi, "history_omit"},
		{"2.27.0", "", fingerprintOther, ""},
		{"3.3.0", "", fingerprintOther, ""},
		{"not a version", "", fingerprintUnknown, ""},
	} {
		got := parseUpstreamFingerprint([]byte(fingerprintSettingsJSON(tc.version, tc.fields)))
		require.True(t, got.Sub2API)
		require.Equal(t, tc.family, got.Family, tc.version)
		require.Equal(t, tc.history, got.HistoryRange, tc.version)
	}
	require.Equal(t, fingerprintUnknown, parseUpstreamFingerprint([]byte(`{"version":"2.27.0"}`)).Family)
	var calls int
	s := &UpstreamFingerprintService{client: &http.Client{Transport: fingerprintHTTP(func(*http.Request) (*http.Response, error) {
		calls++
		return nil, nil
	})}}
	// Use the provider table rather than repeat an official service address.
	got := s.probe(t.Context(), upstreamFingerprintTarget{host: upstreamBillingProbeOfficialAPIDomains[0]})
	require.Equal(t, fingerprintDirect, got.Family)
	require.Zero(t, calls)
}

func TestUpstreamFingerprintSharedDailyLimit(t *testing.T) {
	var requests atomic.Int64
	var version atomic.Pointer[string]
	first := "2.25.6"
	version.Store(&first)
	local := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		if r.Method != http.MethodGet || r.URL.RequestURI() != "/api/v1/settings/public" {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.RequestURI())
		}
		raw, err := io.ReadAll(r.Body)
		if err != nil || len(raw) != 0 {
			t.Errorf("expected an empty request body, got %d bytes and error %v", len(raw), err)
		}
		for _, key := range []string{"Authorization", "Proxy-Authorization", "X-API-Key", "Cookie", "X-Tenant-Secret", "ChatGPT-Account-Id"} {
			if r.Header.Get(key) != "" {
				t.Errorf("unexpected credential or override header %s", key)
			}
		}
		if r.Host != "relay.example.com" || r.TLS.ServerName != "relay.example.com" || r.Header.Get("Accept-Encoding") != "" {
			t.Errorf("unexpected Host, SNI or Accept-Encoding: %s %s %s", r.Host, r.TLS.ServerName, r.Header.Get("Accept-Encoding"))
		}
		if r.UserAgent() != "Mozilla/5.0" {
			t.Errorf("unexpected user agent: %s", r.UserAgent())
		}
		_, _ = io.WriteString(w, fingerprintSettingsJSON(*version.Load(), `,"excel_bps_enabled":true,"arbitrary_response_field":"must not be stored"`))
	}))
	t.Cleanup(local.Close)
	proxy := &Proxy{ID: 9, Protocol: "http", Host: "proxy.example.test", Port: 8080, Username: "fixture", Password: "fixture"}
	client := fingerprintLocalClient(local, func(ctx context.Context, host string) ([]net.IPAddr, error) {
		deadline, ok := ctx.Deadline()
		if host != "relay.example.com" || !ok || time.Until(deadline) > upstreamFingerprintTimeout {
			t.Errorf("unexpected lookup: host=%s deadline=%v", host, deadline)
		}
		return []net.IPAddr{{IP: net.ParseIP("11.22.33.44")}}, nil
	}, func(ctx context.Context, network, address string) (net.Conn, error) {
		if address != "11.22.33.44:443" {
			t.Errorf("unexpected destination %s", address)
		}
		return (&net.Dialer{}).DialContext(ctx, network, local.Listener.Addr().String())
	})
	cfg := &config.Config{UpstreamFingerprint: config.UpstreamFingerprintConfig{Enabled: true, AccountIDs: []int64{91, 40}}}
	accounts := fingerprintAccounts{
		{ID: 91, Status: StatusActive, Credentials: map[string]any{"base_url": "https://relay.example.com./v1"}},
		{ID: 40, Status: StatusActive, ProxyID: &proxy.ID, Proxy: proxy, Credentials: map[string]any{
			"base_url": "https://fixture:fixture@Relay.Example.Com:443/v1?api_key=fixture",
			"api_key":  "fixture",
		}},
	}
	cache := &fingerprintTestCache{}
	a := newUpstreamFingerprintService(cfg, accounts, client, cache)
	b := newUpstreamFingerprintService(cfg, accounts, client, cache)
	var wg sync.WaitGroup
	for _, runner := range []*UpstreamFingerprintService{a, b} {
		wg.Go(func() {
			if err := runner.runDue(t.Context()); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	require.NoError(t, a.runDue(t.Context()))
	require.EqualValues(t, 1, requests.Load())
	rows, err := b.List(t.Context())
	require.NoError(t, err)
	require.Len(t, rows, 1)
	require.Equal(t, []int64{40, 91}, rows[0].AccountIDs)
	require.Equal(t, fingerprintRanxi, rows[0].Snapshot.Family)
	require.Equal(t, "2.25.6", rows[0].Snapshot.Version)
	require.Equal(t, []string{"excel_bps_enabled"}, rows[0].Snapshot.Features)
	raw, err := cache.Read(t.Context(), rows[0].Host)
	require.NoError(t, err)
	require.NotContains(t, string(raw), "must not be stored")
	require.Equal(t, upstreamFingerprintTTL, cache.retention)

	second := "2.27.0"
	version.Store(&second)
	cache.now += upstreamFingerprintPeriod - time.Minute
	require.NoError(t, b.runDue(t.Context()))
	require.EqualValues(t, 1, requests.Load())
	cache.now += time.Minute
	require.NoError(t, b.runDue(t.Context()))
	require.EqualValues(t, 2, requests.Load())
	rows, err = a.List(t.Context())
	require.NoError(t, err)
	require.Equal(t, "2.27.0", rows[0].Snapshot.Version)
}

func TestUpstreamFingerprintFailedProbeIsUnknown(t *testing.T) {
	for _, mode := range []string{"redirect", "large", "404", "malformed", "gzip", "zstd", "multiple_encodings"} {
		t.Run(mode, func(t *testing.T) {
			var hits atomic.Int64
			local := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				hits.Add(1)
				switch mode {
				case "redirect":
					http.Redirect(w, r, "/api/v1/loop", http.StatusFound)
				case "large":
					if err := http.NewResponseController(w).Flush(); err != nil {
						t.Errorf("flush oversized fixture: %v", err)
						return
					}
					_, _ = io.WriteString(w, strings.Repeat("x", upstreamFingerprintSize+1))
				case "404":
					w.WriteHeader(http.StatusNotFound)
				case "malformed":
					_, _ = io.WriteString(w, "{}{}")
				case "gzip", "zstd", "multiple_encodings":
					if mode == "multiple_encodings" {
						w.Header().Add("Content-Encoding", "identity")
						w.Header().Add("Content-Encoding", "zstd")
					} else {
						w.Header().Set("Content-Encoding", mode)
					}
					_, _ = io.WriteString(w, fingerprintSettingsJSON("2.27.0", ""))

				}
			}))
			t.Cleanup(local.Close)
			client := fingerprintLocalClient(local, func(context.Context, string) ([]net.IPAddr, error) {
				return []net.IPAddr{{IP: net.ParseIP("11.22.33.44")}}, nil
			}, func(ctx context.Context, network, _ string) (net.Conn, error) {
				return (&net.Dialer{}).DialContext(ctx, network, local.Listener.Addr().String())
			})
			cache := &fingerprintTestCache{}
			s := newUpstreamFingerprintService(&config.Config{}, nil, client, cache)
			target := upstreamFingerprintTarget{host: "relay.example.com", probeURL: "https://relay.example.com/api/v1/settings/public"}

			require.NoError(t, s.refresh(t.Context(), target))
			require.NoError(t, s.refresh(t.Context(), target))
			require.EqualValues(t, 1, hits.Load())
			raw, err := cache.Read(t.Context(), target.host)
			require.NoError(t, err)
			var saved upstreamFingerprintSnapshot
			require.NoError(t, json.Unmarshal(raw, &saved))
			require.Equal(t, fingerprintUnknown, saved.Family)
			require.Empty(t, saved.Version)
		})
	}
}

func TestUpstreamFingerprintHostDigestUsesProcessScope(t *testing.T) {
	digester, err := opaquestate.NewDigester([]byte("fingerprint-test-secret"))
	require.NoError(t, err)
	previous := opaquestate.DefaultDigester()
	opaquestate.SetDefaultDigester(digester)
	t.Cleanup(func() { opaquestate.SetDefaultDigester(previous) })
	const host = "relay.example.test"
	got := fingerprintHostDigest(host)
	require.Regexp(t, "^[0-9a-f]{32}$", got)
	require.NotEqual(t, got, fingerprintHostDigest("second.example.test"))
	require.True(t, digester.ForTenant(1).Sum(opaquestate.DomainUpstreamHost, opaquestate.StringPart(host)).IsZero())
}

func TestUpstreamFingerprintPreservesLastSuccessThroughTransientFailures(t *testing.T) {
	sink := conversionDiagnosticSink(t)
	cache := &fingerprintTestCache{}
	version := "2.27.0"
	failing := false
	s := newUpstreamFingerprintService(&config.Config{}, nil, &http.Client{Transport: fingerprintHTTP(func(*http.Request) (*http.Response, error) {
		if failing {
			return nil, io.ErrUnexpectedEOF
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(strings.NewReader(fingerprintSettingsJSON(version, `,"excel_bps_enabled":true`))),
		}, nil
	})}, cache)
	target := upstreamFingerprintTarget{host: "relay.example.test", probeURL: "https://relay.example.test/api/v1/settings/public"}
	refresh := func(wantFamily string, wantFailures int, wantChanged bool) *upstreamFingerprintCacheEntry {
		t.Helper()
		require.NoError(t, s.refresh(t.Context(), target))
		cache.now += upstreamFingerprintPeriod
		entry, err := s.cached(t.Context(), target.host)
		require.NoError(t, err)
		require.NotNil(t, entry)
		require.Equal(t, wantFamily, entry.Family)
		require.Equal(t, wantFailures, entry.ConsecutiveFailures)
		select {
		case row := <-sink.queue:
			require.Equal(t, opaquestate.EventFingerprint, row.Message)
			require.Equal(t, wantChanged, row.Fields["changed"])
			level := "info"
			if wantChanged {
				level = "warn"
			}
			require.Equal(t, level, row.Level)
		default:
			t.Fatal("fingerprint sweep did not emit its result")
		}
		return entry
	}
	first := refresh(fingerprintRanxi, 0, false)
	failing = true
	transient := refresh(fingerprintRanxi, 1, false)
	require.Equal(t, first.upstreamFingerprintSnapshot, transient.upstreamFingerprintSnapshot)
	failing = false
	refresh(fingerprintRanxi, 0, false)

	failing = true
	refresh(fingerprintRanxi, 1, false)
	refresh(fingerprintRanxi, 2, false)
	unknown := refresh(fingerprintUnknown, upstreamFingerprintFailureLimit, false)
	require.Empty(t, unknown.Version)
	refresh(fingerprintUnknown, upstreamFingerprintFailureLimit, false)
	failing = false
	refresh(fingerprintRanxi, 0, false)
	version = "2.27.1"
	refresh(fingerprintRanxi, 0, true)
}

func TestUpstreamFingerprintMarkerQueueLimitsByAccountAndFamily(t *testing.T) {
	s := newUpstreamFingerprintService(&config.Config{}, nil, nil, &fingerprintTestCache{})
	sink := conversionDiagnosticSink(t)
	now := time.Now()
	makeAlert := func(id int64, family opaquestate.MarkerFamily) upstreamMarkerAlert {
		return upstreamMarkerAlert{key: upstreamMarkerKey{accountID: id, family: family}, host: "relay.example.test", requestID: "fixture-request"}
	}
	first := makeAlert(1, opaquestate.MarkerFamilyGatewayM3)
	s.queueMarker(first, now)
	duplicate := first
	duplicate.host = "different.example.test"
	s.queueMarker(duplicate, now.Add(time.Second))
	second := makeAlert(1, opaquestate.MarkerFamilyCPABPS)
	s.queueMarker(second, now.Add(time.Second))
	s.queueMarker(makeAlert(2, opaquestate.MarkerFamilyGatewayM3), now.Add(time.Second))
	require.Len(t, s.alerts, 3)
	require.Equal(t, first, <-s.alerts)
	s.queueMarker(first, now.Add(markerAlertWindow))
	require.Len(t, s.alerts, 3, "the same account/category becomes eligible after its own window")
	for i := len(s.alerts); i < markerAlertQueueCapacity; i++ {
		s.queueMarker(makeAlert(int64(3+i), opaquestate.MarkerFamilyRanxi), now.Add(markerAlertWindow))
	}
	dropped := makeAlert(10_000, opaquestate.MarkerFamilyGatewayM3)
	s.queueMarker(dropped, now.Add(markerAlertWindow))
	require.EqualValues(t, 1, s.alertQueueDropped.Load())
	require.Equal(t, second, <-s.alerts)
	s.emitMarker(t.Context(), second)
	select {
	case row := <-sink.queue:
		require.Equal(t, opaquestate.EventMarker, row.Message)
		require.Equal(t, "cpa_bps", row.Fields["marker_family"])
		require.EqualValues(t, 1, row.Fields["marker_alert_queue_dropped_total"])
		raw, err := json.Marshal(row.Fields)
		require.NoError(t, err)
		require.NotContains(t, string(raw), second.host)
	default:
		t.Fatal("queued marker event was not published")
	}
	s.queueMarker(dropped, now.Add(markerAlertWindow))
	require.Len(t, s.alerts, markerAlertQueueCapacity, "a queue drop does not consume the key's time window")
}

func TestUpstreamFingerprintPinsVettedAddress(t *testing.T) {
	for _, unsafeIP := range []string{"127.0.0.1", "10.0.0.1", "169.254.169.254", "100.64.0.1", "64:ff9b::a00:1", "192.0.2.1"} {
		t.Run(unsafeIP, func(t *testing.T) {
			for _, mixed := range []bool{false, true} {
				var lookups, dials atomic.Int32
				client := newUpstreamFingerprintClient(func(context.Context, string) ([]net.IPAddr, error) {
					if lookups.Add(1) > 1 {
						return []net.IPAddr{{IP: net.ParseIP(unsafeIP)}}, nil
					}
					initial := []net.IPAddr{{IP: net.ParseIP("11.22.33.45")}}
					if mixed {
						initial = append(initial, net.IPAddr{IP: net.ParseIP(unsafeIP)})
					}
					return initial, nil
				}, func(_ context.Context, _ string, address string) (net.Conn, error) {
					dials.Add(1)
					if address != "11.22.33.45:8443" {
						t.Errorf("dial used an unvalidated address: %s", address)
					}
					return nil, io.ErrUnexpectedEOF
				})
				s := newUpstreamFingerprintService(nil, nil, client, nil)
				got := s.probe(t.Context(), upstreamFingerprintTarget{host: "relay.example.test", probeURL: "https://relay.example.test:8443/api/v1/settings/public"})
				require.Equal(t, fingerprintUnknown, got.Family)
				require.EqualValues(t, 1, lookups.Load())
				if mixed {
					require.Zero(t, dials.Load())
				} else {
					require.EqualValues(t, 1, dials.Load())
				}
			}
		})
	}
}

func TestUpstreamFingerprintRejectsSpecialUseRanges(t *testing.T) {
	for _, address := range []string{"64:ff9b::a00:1", "64:ff9b:1::10", "192.31.196.1", "192.52.193.1", "192.175.48.1"} {
		t.Run(address, func(t *testing.T) {
			ip := net.ParseIP(address)
			require.NotNil(t, ip)
			var dials atomic.Int32
			client := newUpstreamFingerprintClient(func(context.Context, string) ([]net.IPAddr, error) {
				return []net.IPAddr{{IP: ip}}, nil
			}, func(context.Context, string, string) (net.Conn, error) {
				dials.Add(1)
				return nil, io.ErrUnexpectedEOF
			})
			req, err := http.NewRequest(http.MethodGet, "https://relay.example.test/api/v1/settings/public", nil)
			require.NoError(t, err)
			_, err = client.Do(req)
			require.Error(t, err)
			require.Zero(t, dials.Load(), "special-use addresses must be rejected before dialing")
		})
	}
}

func TestUpstreamFingerprintLookupUsesRequestCancellation(t *testing.T) {
	errDialed := errors.New("unexpected dial")
	started := make(chan struct{})
	client := newUpstreamFingerprintClient(func(ctx context.Context, _ string) ([]net.IPAddr, error) {
		close(started)
		<-ctx.Done()
		return nil, ctx.Err()
	}, func(context.Context, string, string) (net.Conn, error) {
		t.Error(errDialed)
		return nil, errDialed
	})
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	s := newUpstreamFingerprintService(nil, nil, client, nil)
	result := make(chan upstreamFingerprintSnapshot, 1)
	go func() {
		result <- s.probe(ctx, upstreamFingerprintTarget{host: "relay.example.test", probeURL: "https://relay.example.test/api/v1/settings/public"})
	}()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("lookup did not start")
	}
	cancel()
	select {
	case got := <-result:
		require.Equal(t, fingerprintUnknown, got.Family)
	case <-time.After(time.Second):
		t.Fatal("lookup outlived request cancellation")
	}
}

type fingerprintUnavailableCache struct {
	fingerprintTestCache
	failReservation bool
}

func (s *fingerprintUnavailableCache) Reserve(context.Context, string, time.Duration) (bool, error) {
	if s.failReservation {
		return false, io.ErrUnexpectedEOF
	}
	return true, nil
}

func (*fingerprintUnavailableCache) Read(context.Context, string) ([]byte, error) {
	return nil, io.ErrUnexpectedEOF
}

func TestUpstreamFingerprintSkipsUnauthorizedAndProxyRoutes(t *testing.T) {
	const host = "relay.example.test"
	var calls int
	client := &http.Client{Transport: fingerprintHTTP(func(*http.Request) (*http.Response, error) {
		calls++
		return nil, io.ErrUnexpectedEOF
	})}
	proxyID := int64(5)
	account := &Account{ID: 1, Status: StatusActive, Credentials: map[string]any{"base_url": "https://" + host}}
	accounts := fingerprintAccounts{account}
	cfg := &config.Config{UpstreamFingerprint: config.UpstreamFingerprintConfig{Enabled: true}}
	cache := &fingerprintTestCache{}
	s := newUpstreamFingerprintService(cfg, accounts, client, cache)
	require.NoError(t, s.runDue(t.Context()))
	require.Empty(t, cache.reserved)
	cfg.UpstreamFingerprint.AccountIDs = []int64{account.ID}
	cfg.UpstreamFingerprint.Enabled = false
	require.NoError(t, s.runDue(t.Context()))
	require.Empty(t, cache.reserved)
	cfg.UpstreamFingerprint.Enabled = true
	for _, failReservation := range []bool{false, true} {
		s.cache = &fingerprintUnavailableCache{failReservation: failReservation}
		require.NoError(t, s.runDue(t.Context()))
	}
	s.cache = cache
	account.ProxyID = &proxyID
	require.NoError(t, s.runDue(t.Context()))
	require.Zero(t, calls)
	row, err := s.cached(t.Context(), host)
	require.NoError(t, err)
	require.NotNil(t, row)
	require.Equal(t, fingerprintUnknown, row.Family)
	require.Equal(t, fingerprintProxyConfigured, row.ProbeStatus)
}

func TestUpstreamFingerprintNormalizesReservationKeys(t *testing.T) {
	cfg := &config.Config{UpstreamFingerprint: config.UpstreamFingerprintConfig{Enabled: true}}
	for _, group := range [][]string{
		{"https://RELAY.EXAMPLE.Test./v1", "https://relay.example.test:443", "http://relay.example.test:80"},
		{"https://bücher.example.test。", "https://XN--BCHER-KVA.EXAMPLE.TEST:443"},
		{"https://[2600:abcd::2]", "https://[2600:ABCD:0:0:0:0:0:2]:443"},
	} {
		var accounts fingerprintAccounts
		for i, base := range group {
			id := int64(i + 1)
			accounts = append(accounts, &Account{ID: id, Status: StatusActive, Credentials: map[string]any{"base_url": base}})
			cfg.UpstreamFingerprint.AccountIDs = append(cfg.UpstreamFingerprint.AccountIDs, id)
		}
		var calls int
		client := &http.Client{Transport: fingerprintHTTP(func(*http.Request) (*http.Response, error) {
			calls++
			return nil, io.ErrUnexpectedEOF
		})}
		cache := &fingerprintTestCache{}
		s := newUpstreamFingerprintService(cfg, accounts, client, cache)
		targets, err := s.targets(t.Context())
		require.NoError(t, err)
		require.Len(t, targets, 1)
		require.Equal(t, cfg.UpstreamFingerprint.AccountIDs, targets[0].accountIDs)
		require.NoError(t, s.runDue(t.Context()))
		require.NoError(t, s.runDue(t.Context()))
		require.Len(t, cache.reserved, 1)
		require.Equal(t, 1, calls)
		cfg.UpstreamFingerprint.AccountIDs = nil
	}
}

func TestUpstreamFingerprintCountsFullDedupTable(t *testing.T) {
	s := newUpstreamFingerprintService(nil, nil, nil, nil)
	now := time.Now()
	for i := range markerAlertMaxKeys {
		alert := upstreamMarkerAlert{key: upstreamMarkerKey{accountID: int64(i)}}
		s.queueMarker(alert, now)
		require.Equal(t, alert, <-s.alerts)
	}
	s.queueMarker(upstreamMarkerAlert{key: upstreamMarkerKey{accountID: markerAlertMaxKeys}}, now)
	require.Empty(t, s.alerts)
	require.Zero(t, s.alertQueueDropped.Load())
	require.EqualValues(t, 1, s.alertDedupDropped.Load())
	s.queueMarker(upstreamMarkerAlert{}, now)
	require.EqualValues(t, 1, s.alertDedupDropped.Load(), "deduplication is not a drop")
}

func TestUpstreamFingerprintVerifiesOriginalTLSName(t *testing.T) {
	var hits atomic.Int32
	local := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { hits.Add(1) }))
	t.Cleanup(local.Close)
	client := fingerprintLocalClient(local, func(context.Context, string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("11.22.33.44")}}, nil
	}, func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, local.Listener.Addr().String())
	})
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://bad-name.example.test", nil)
	require.NoError(t, err)
	_, err = client.Do(req)
	var hostnameErr x509.HostnameError
	require.ErrorAs(t, err, &hostnameErr)
	require.Equal(t, "bad-name.example.test", hostnameErr.Host)
	require.Zero(t, hits.Load())
}

func TestUpstreamFingerprintProbeCancelsAddressAttempts(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	deadline, _ := ctx.Deadline()
	calls := make(chan string, 3)
	dialCanceled := make(chan error, 1)
	client := newUpstreamFingerprintClient(func(ctx context.Context, _ string) ([]net.IPAddr, error) {
		got, ok := ctx.Deadline()
		if !ok || !got.Equal(deadline) {
			t.Errorf("DNS deadline = %v, want %v", got, deadline)
		}
		return []net.IPAddr{{IP: net.ParseIP("11.22.33.1")}, {IP: net.ParseIP("11.22.33.2")}, {IP: net.ParseIP("11.22.33.3")}}, nil
	}, func(ctx context.Context, _ string, addr string) (net.Conn, error) {
		calls <- addr
		got, ok := ctx.Deadline()
		if !ok || !got.Equal(deadline) {
			return nil, fmt.Errorf("dial deadline = %v, want %v", got, deadline)
		}
		switch addr {
		case "11.22.33.1:443":
			return nil, errors.New("fixture refused the first address")
		case "11.22.33.2:443":
			<-ctx.Done()
			dialCanceled <- ctx.Err()
			return nil, ctx.Err()
		default:
			return nil, errors.New("unexpected address attempt")
		}
	})
	s := newUpstreamFingerprintService(nil, nil, client, nil)
	out := s.probe(ctx, upstreamFingerprintTarget{host: "relay.example.test", probeURL: "https://relay.example.test/api/v1/settings/public"})
	require.Equal(t, fingerprintUnknown, out.Family)
	select {
	case err := <-dialCanceled:
		require.ErrorIs(t, err, context.DeadlineExceeded)
	case <-time.After(time.Second):
		t.Fatal("the dial did not stop when the probe expired")
	}
	require.Len(t, calls, 2)
	require.Equal(t, "11.22.33.1:443", <-calls)
	require.Equal(t, "11.22.33.2:443", <-calls)
}

func TestUpstreamFingerprintProbeCancelsTLS(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	clientConn, peer := net.Pipe()
	defer func() { _ = peer.Close() }()
	client := newUpstreamFingerprintClient(func(context.Context, string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("11.22.33.44")}}, nil
	}, func(context.Context, string, string) (net.Conn, error) {
		return clientConn, nil
	})
	s := newUpstreamFingerprintService(nil, nil, client, nil)
	result := make(chan upstreamFingerprintSnapshot, 1)
	go func() {
		result <- s.probe(ctx, upstreamFingerprintTarget{host: "relay.example.test", probeURL: "https://relay.example.test/api/v1/settings/public"})
	}()
	require.NoError(t, peer.SetDeadline(time.Now().Add(3*time.Second)))
	// A TLS ClientHello was sent. Leave the handshake without a response.
	var record [5]byte
	_, err := io.ReadFull(peer, record[:])
	require.NoError(t, err)
	require.Equal(t, byte(22), record[0])
	cancel()
	// Drain any remaining ClientHello bytes. The peer should see closure
	// immediately instead of the original five-second handshake deadline.
	_, err = io.Copy(io.Discard, peer)
	require.NoError(t, err)
	select {
	case snapshot := <-result:
		require.Equal(t, fingerprintUnknown, snapshot.Family)
	case <-time.After(time.Second):
		t.Fatal("the probe did not return after cancellation")
	}
}

func TestUpstreamFingerprintUnderscoreHostIsListedWithoutProbing(t *testing.T) {
	cfg := &config.Config{UpstreamFingerprint: config.UpstreamFingerprintConfig{Enabled: true, AccountIDs: []int64{7}}}
	accounts := fingerprintAccounts{{ID: 7, Status: StatusActive, Credentials: map[string]any{
		"base_url": "https://My_Relay.example.test./v1",
	}}}
	client := &http.Client{Transport: fingerprintHTTP(func(*http.Request) (*http.Response, error) {
		t.Error("underscore host must not be probed")
		return nil, errors.New("unexpected probe")
	})}
	cache := &fingerprintTestCache{}
	s := newUpstreamFingerprintService(cfg, accounts, client, cache)
	require.NoError(t, s.runDue(t.Context()))
	require.Empty(t, cache.reserved)
	rows, err := s.List(t.Context())
	require.NoError(t, err)
	require.Equal(t, []UpstreamFingerprintRow{{
		Host: "my_relay.example.test", AccountIDs: []int64{7}, ProbeStatus: fingerprintInvalidHostname,
	}}, rows)
	require.Equal(t, UpstreamFingerprintRow{}, rows[0].WithoutUpstreamAddress())
}

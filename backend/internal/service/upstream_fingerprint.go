package service

import (
	"cmp"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/util/urlvalidator"
	"go.uber.org/zap"
	"golang.org/x/mod/semver"
	"golang.org/x/net/idna"
)

const (
	upstreamFingerprintTimeout = 5 * time.Second
	upstreamFingerprintSize    = 64 << 10
	upstreamFingerprintPeriod  = 24 * time.Hour
	upstreamFingerprintTTL     = 7 * 24 * time.Hour
	// Two daily misses can be transient while the last snapshot is still useful.
	upstreamFingerprintFailureLimit = 3

	// A single account and marker family alert at most once per five minutes.
	// Bound both pending work and the per-process rate-limit state.
	markerAlertWindow        = 5 * time.Minute
	markerAlertQueueCapacity = 128
	markerAlertMaxKeys       = 1024
	markerAlertLookupTimeout = 500 * time.Millisecond

	fingerprintUnknown         = "unknown"
	fingerprintDirect          = "direct"
	fingerprintWei             = "wei"
	fingerprintRanxi           = "ranxi"
	fingerprintOther           = "other"
	fingerprintProxyConfigured = "proxy_configured"
	fingerprintInvalidHostname = "invalid_hostname"
)

var ranxiPublicSettingFields = [...]string{
	"api_key_multi_group_enabled",
	"excel_bps_enabled",
	"lottery_enabled",
	"pelican_showcase_enabled",
	"prism_browser_enabled",
	"usage_show_long_context_badge",
}

var otherPublicSettingFields = [...]string{
	"public_transit_enabled",
	"quality_showcase_public_enabled",
	"sora_client_enabled",
}

type upstreamFingerprintSnapshot struct {
	Family       string    `json:"family"`
	Sub2API      bool      `json:"sub2api,omitempty"`
	Version      string    `json:"version,omitempty"`
	Features     []string  `json:"features,omitempty"`
	HistoryRange string    `json:"history_range,omitempty"`
	ProbeStatus  string    `json:"probe_status,omitempty"`
	CheckedAt    time.Time `json:"checked_at"`
}

// The cache entry embeds the public snapshot to read entries written before
// failure tracking was introduced, without exposing bookkeeping in the API.
type upstreamFingerprintCacheEntry struct {
	upstreamFingerprintSnapshot
	ConsecutiveFailures int `json:"consecutive_failures,omitempty"`
}

type UpstreamFingerprintRow struct {
	Host        string                       `json:"host,omitempty"`
	AccountIDs  []int64                      `json:"account_ids,omitempty"`
	ProbeStatus string                       `json:"probe_status,omitempty"`
	Snapshot    *upstreamFingerprintSnapshot `json:"snapshot"`
}

// WithoutUpstreamAddress projects only fixed categories and the public major
// version, including for snapshots cached by earlier releases.
func (r UpstreamFingerprintRow) WithoutUpstreamAddress() UpstreamFingerprintRow {
	if r.Snapshot == nil {
		return UpstreamFingerprintRow{}
	}
	snapshot := upstreamFingerprintSnapshot{Family: fingerprintUnknown, CheckedAt: r.Snapshot.CheckedAt.Truncate(time.Minute)}
	switch r.Snapshot.Family {
	case fingerprintDirect, fingerprintWei, fingerprintRanxi, fingerprintOther:
		snapshot.Family = r.Snapshot.Family
	}
	if version := semver.Major("v" + r.Snapshot.Version); version != "" {
		snapshot.Version = version[1:]
	}
	if r.Snapshot.ProbeStatus == fingerprintProxyConfigured {
		snapshot.ProbeStatus = fingerprintProxyConfigured
	}
	return UpstreamFingerprintRow{Snapshot: &snapshot}
}

// UpstreamFingerprintCache stores snapshots and atomically reserves each host's
// next background attempt. A missing snapshot is returned as nil.
type UpstreamFingerprintCache interface {
	Reserve(ctx context.Context, host string, interval time.Duration) (bool, error)
	Read(ctx context.Context, host string) ([]byte, error)
	Write(ctx context.Context, host string, value []byte, ttl time.Duration) error
}

type upstreamFingerprintAccountReader interface {
	GetByIDs(context.Context, []int64) ([]*Account, error)
}

type upstreamFingerprintTarget struct {
	host            string
	probeURL        string
	proxyConfigured bool
	invalidHostname bool
	accountIDs      []int64
}

type upstreamMarkerKey struct {
	accountID int64
	family    opaquestate.MarkerFamily
}

type upstreamMarkerAlert struct {
	key       upstreamMarkerKey
	host      string
	requestID string
}

// UpstreamFingerprintService observes authorized account endpoints without
// holding a scheduler slot or using account credentials.
type UpstreamFingerprintService struct {
	cfg      *config.Config
	accounts upstreamFingerprintAccountReader
	client   *http.Client
	cache    UpstreamFingerprintCache
	trigger  chan struct{}
	alerts   chan upstreamMarkerAlert
	cancel   context.CancelFunc
	runners  sync.WaitGroup

	alertMu           sync.Mutex
	alertUntil        map[upstreamMarkerKey]time.Time
	alertPruneAt      time.Time
	alertQueueDropped atomic.Uint64
	alertDedupDropped atomic.Uint64
}

func newUpstreamFingerprintService(cfg *config.Config, accounts upstreamFingerprintAccountReader, client *http.Client, cache UpstreamFingerprintCache) *UpstreamFingerprintService {
	return &UpstreamFingerprintService{
		cfg: cfg, accounts: accounts, client: client, cache: cache,
		trigger: make(chan struct{}, 1), alerts: make(chan upstreamMarkerAlert, markerAlertQueueCapacity),
		alertUntil: make(map[upstreamMarkerKey]time.Time),
	}
}

func ProvideUpstreamFingerprintService(cfg *config.Config, accounts AccountRepository, cache UpstreamFingerprintCache, gateway *OpenAIGatewayService) *UpstreamFingerprintService {
	dialer := &net.Dialer{Timeout: upstreamFingerprintTimeout}
	client := newUpstreamFingerprintClient(net.DefaultResolver.LookupIPAddr, dialer.DialContext)
	s := newUpstreamFingerprintService(cfg, accounts, client, cache)
	gateway.upstreamFingerprint = s
	s.start()
	return s
}

// Enabled reports whether the deployment accepts software fingerprint probes.
func (s *UpstreamFingerprintService) Enabled() bool {
	return s != nil && s.cfg != nil && s.cfg.UpstreamFingerprint.Enabled
}

// Trigger asks the background runner to check the allowlist. Both paths use
// the same per-host reservation, including across deployment processes.
func (s *UpstreamFingerprintService) Trigger() bool {
	if !s.Enabled() {
		return false
	}
	select {
	case s.trigger <- struct{}{}:
	default:
	}
	return true
}

func (s *UpstreamFingerprintService) start() {
	ctx, cancel := context.WithCancel(context.Background())
	s.cancel = cancel

	s.runners.Go(func() {
		for ctx.Err() == nil {
			select {
			case <-ctx.Done():
				return
			case alert := <-s.alerts:
				s.emitMarker(ctx, alert)
			}
		}
	})
	if s.Enabled() {
		s.runners.Go(func() {
			// Check for a due host at startup and periodically. The shared
			// reservation controls cadence even when processes start together.
			ticker := time.NewTicker(15 * time.Minute)
			defer ticker.Stop()
			for ctx.Err() == nil {
				if err := s.runDue(ctx); err != nil && ctx.Err() == nil {
					logger.L().Warn("upstream fingerprint inventory unavailable")
				}
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
				case <-s.trigger:
				}
			}
		})
	}
}

func (s *UpstreamFingerprintService) Stop() {
	if s != nil && s.cancel != nil {
		s.cancel()
		s.runners.Wait()
	}
}

func fingerprintAccountBase(account *Account) string {
	if account.IsCustomBaseURLEnabled() {
		return account.GetCustomBaseURL()
	}
	return account.GetCredential("base_url")
}

func fingerprintAccountBases(account *Account) []string {
	base := fingerprintAccountBase(account)
	if account.IsCustomBaseURLEnabled() || !account.IsAdaptiveAPIProtocol() {
		return []string{base}
	}
	configured, _ := account.Credentials["api_base_urls"].(map[string]any)
	chat, _ := configured[APIProtocolChatCompletions].(string)
	if strings.TrimSpace(chat) == "" {
		chat = base
	}
	anthropic, _ := configured[APIProtocolAnthropic].(string)
	responses, _ := configured[APIProtocolResponses].(string)
	return []string{chat, anthropic, responses}
}

func fingerprintAccountName(raw string) (*url.URL, string) {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Host == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return nil, ""
	}
	host := parsed.Hostname()
	if addr, parseErr := netip.ParseAddr(host); parseErr == nil {
		if addr.Zone() != "" {
			return nil, ""
		}
		return parsed, addr.Unmap().String()
	}
	ascii, err := idna.Lookup.ToASCII(host)
	if err == nil {
		host = ascii
	} else if !strings.Contains(host, "_") {
		return nil, ""
	}
	host = strings.TrimSuffix(strings.ToLower(host), ".")
	if addr, parseErr := netip.ParseAddr(host); parseErr == nil {
		host = addr.Unmap().String()
	}

	return parsed, host
}

func (s *UpstreamFingerprintService) target(account *Account, base string) (upstreamFingerprintTarget, bool) {
	parsed, host := fingerprintAccountName(base)
	if host == "" {
		return upstreamFingerprintTarget{}, false
	}
	target := upstreamFingerprintTarget{
		host: host, accountIDs: []int64{account.ID},
		proxyConfigured: account.ProxyID != nil || account.Proxy != nil,
		invalidHostname: strings.Contains(host, "_"),
	}
	if parsed.Scheme == "https" && !target.invalidHostname {
		authority := host
		if port := parsed.Port(); port != "" {
			number, err := strconv.ParseUint(port, 10, 16)
			if err != nil || number == 0 {
				return target, true
			}
			authority = net.JoinHostPort(host, strconv.FormatUint(number, 10))
		} else if strings.Contains(host, ":") {
			authority = "[" + host + "]"
		}
		endpoint := url.URL{Scheme: "https", Host: authority, Path: "/api/v1/settings/public"}
		security := s.cfg.Security.URLAllowlist
		options := urlvalidator.ValidationOptions{
			RequireAllowlist: security.Enabled,
		}
		if security.Enabled {
			options.AllowedHosts = security.UpstreamHosts
		}
		if sanitized, err := urlvalidator.ValidateHTTPSURL(endpoint.String(), options); err == nil {
			target.probeURL = sanitized
		}
	}

	return target, true
}

func (s *UpstreamFingerprintService) targets(ctx context.Context) ([]upstreamFingerprintTarget, error) {
	if len(s.cfg.UpstreamFingerprint.AccountIDs) == 0 {
		return []upstreamFingerprintTarget{}, nil
	}
	accounts, err := s.accounts.GetByIDs(ctx, s.cfg.UpstreamFingerprint.AccountIDs)
	if err != nil {
		return nil, err
	}
	byHost := make(map[string]int)
	targets := make([]upstreamFingerprintTarget, 0, len(accounts))
	// Stable representative across instances, even if the DB returns a
	// different order. Prefer a representative with a usable configured route.
	accounts = slices.DeleteFunc(accounts, func(account *Account) bool { return account == nil || !account.IsActive() })
	slices.SortFunc(accounts, func(a, b *Account) int { return cmp.Compare(a.ID, b.ID) })
	for _, account := range accounts {
		for _, base := range fingerprintAccountBases(account) {
			target, ok := s.target(account, base)
			if !ok {
				continue
			}
			if i, exists := byHost[target.host]; exists {
				existing := &targets[i]
				if existing.accountIDs[len(existing.accountIDs)-1] != account.ID {
					existing.accountIDs = append(existing.accountIDs, account.ID)
				}
				if (existing.proxyConfigured || existing.probeURL == "") && !target.proxyConfigured && target.probeURL != "" {
					existing.proxyConfigured, existing.probeURL = false, target.probeURL
				}
				continue
			}
			byHost[target.host] = len(targets)
			targets = append(targets, target)
		}
	}
	return targets, nil
}

func (s *UpstreamFingerprintService) cached(ctx context.Context, host string) (*upstreamFingerprintCacheEntry, error) {
	value, err := s.cache.Read(ctx, host)
	if err != nil || value == nil {
		return nil, err
	}
	var entry upstreamFingerprintCacheEntry
	if err := json.Unmarshal(value, &entry); err != nil {
		return nil, err
	}
	return &entry, nil
}

func (s *UpstreamFingerprintService) List(ctx context.Context) ([]UpstreamFingerprintRow, error) {
	targets, err := s.targets(ctx)
	if err != nil {
		return nil, err
	}
	rows := make([]UpstreamFingerprintRow, 0, len(targets))
	for _, target := range targets {
		row := UpstreamFingerprintRow{Host: target.host, AccountIDs: target.accountIDs}
		if target.invalidHostname {
			row.ProbeStatus = fingerprintInvalidHostname
			rows = append(rows, row)
			continue
		}
		entry, err := s.cached(ctx, target.host)
		if err != nil {
			return nil, err
		}
		if entry != nil {
			row.Snapshot = &entry.upstreamFingerprintSnapshot
		}
		rows = append(rows, row)
	}
	return rows, nil
}

func (s *UpstreamFingerprintService) runDue(ctx context.Context) error {
	if !s.Enabled() {
		return nil
	}
	targets, err := s.targets(ctx)
	if err != nil {
		return err
	}
	for _, target := range targets {
		if err := ctx.Err(); err != nil {
			return err
		}
		if target.invalidHostname {
			continue
		}
		if err := s.refresh(ctx, target); err != nil {
			logger.L().Warn("upstream fingerprint store unavailable")
		}
	}
	return nil
}

func (s *UpstreamFingerprintService) refresh(ctx context.Context, target upstreamFingerprintTarget) error {
	due, err := s.cache.Reserve(ctx, target.host, upstreamFingerprintPeriod)
	if err != nil || !due {
		return err
	}
	// Keep the reservation after any failure: an unresponsive deployment
	// must receive the same limit as a deployment that returns settings.
	previous, err := s.cached(ctx, target.host)
	if err != nil {
		return err
	}
	snapshot := s.probe(ctx, target)
	if err := ctx.Err(); err != nil {
		return err
	}
	snapshot.CheckedAt = time.Now().UTC()
	entry := upstreamFingerprintCacheEntry{upstreamFingerprintSnapshot: snapshot}
	if snapshot.Family == fingerprintUnknown && snapshot.ProbeStatus == "" {
		entry.ConsecutiveFailures = 1
		if previous != nil {
			entry.ConsecutiveFailures = 1 + min(max(previous.ConsecutiveFailures, 0), upstreamFingerprintFailureLimit-1)
			if previous.Family != fingerprintUnknown && entry.ConsecutiveFailures < upstreamFingerprintFailureLimit {
				entry.upstreamFingerprintSnapshot = previous.upstreamFingerprintSnapshot
			}
		}
	}
	payload, err := json.Marshal(entry)
	if err != nil {
		return err
	}
	if err := s.cache.Write(ctx, target.host, payload, upstreamFingerprintTTL); err != nil {
		return err
	}
	level := zap.InfoLevel
	changed := snapshot.Family != fingerprintUnknown && previous != nil && previous.Family != fingerprintUnknown &&
		(previous.Family != snapshot.Family || previous.Version != snapshot.Version || !slices.Equal(previous.Features, snapshot.Features))
	if changed {
		level = zap.WarnLevel
	}
	logger.L().Log(level, opaquestate.EventFingerprint,
		zap.String("gateway_request_id", resilience.NewRequestState().GatewayRequestID()),
		zap.String("upstream_host_digest", fingerprintHostDigest(target.host)),
		zap.String("family", entry.Family), zap.String("probe_status", entry.ProbeStatus), zap.Bool("changed", changed),
		zap.Int("consecutive_failures", entry.ConsecutiveFailures))
	return nil
}

func (s *UpstreamFingerprintService) probe(ctx context.Context, target upstreamFingerprintTarget) upstreamFingerprintSnapshot {
	unknown := upstreamFingerprintSnapshot{Family: fingerprintUnknown}
	if officialAPIHostDomain(target.host) != "" {
		return upstreamFingerprintSnapshot{Family: fingerprintDirect}
	}
	if target.proxyConfigured {
		// Keep the account's egress policy. A proxy route cannot use this
		// client's direct, locally validated connection.
		unknown.ProbeStatus = fingerprintProxyConfigured
		return unknown
	}
	if target.probeURL == "" {
		return unknown
	}
	ctx, cancel := context.WithTimeout(ctx, upstreamFingerprintTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.probeURL, nil)
	if err != nil {
		return unknown
	}
	req.Close = true
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "Mozilla/5.0")
	resp, err := s.client.Do(req)
	if resp != nil && resp.Body != nil {
		defer func() { _ = resp.Body.Close() }()
	}
	if err != nil || resp == nil || resp.Body == nil || resp.StatusCode != http.StatusOK || resp.ContentLength > upstreamFingerprintSize || resp.Uncompressed {
		return unknown
	}
	for _, encoding := range resp.Header.Values("Content-Encoding") {
		if !strings.EqualFold(strings.TrimSpace(encoding), "identity") {
			return unknown
		}
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, upstreamFingerprintSize+1))
	if err != nil || len(raw) > upstreamFingerprintSize {
		return unknown
	}
	return parseUpstreamFingerprint(raw)
}

func parseUpstreamFingerprint(raw []byte) upstreamFingerprintSnapshot {
	snapshot := upstreamFingerprintSnapshot{Family: fingerprintUnknown}
	var envelope struct {
		Code *int                       `json:"code"`
		Data map[string]json.RawMessage `json:"data"`
	}
	if json.Unmarshal(raw, &envelope) != nil || envelope.Code == nil || *envelope.Code != 0 {
		return snapshot
	}
	var site string
	var registration *bool
	if json.Unmarshal(envelope.Data["site_name"], &site) != nil || strings.TrimSpace(site) == "" ||
		json.Unmarshal(envelope.Data["registration_enabled"], &registration) != nil || registration == nil {
		return snapshot
	}
	snapshot.Sub2API = true
	snapshot.Features = fingerprintPublicFields(envelope.Data, ranxiPublicSettingFields[:])
	ranxiTraits := len(snapshot.Features) > 0
	snapshot.Features = append(snapshot.Features, fingerprintPublicFields(envelope.Data, otherPublicSettingFields[:])...)
	slices.Sort(snapshot.Features)
	var rawVersion string
	if json.Unmarshal(envelope.Data["version"], &rawVersion) != nil || len(rawVersion) > 48 {
		return snapshot
	}
	version := "v" + strings.TrimPrefix(strings.TrimSpace(rawVersion), "v")
	if !semver.IsValid(version) || !strings.HasPrefix(version, semver.MajorMinor(version)+".") {
		return snapshot
	}
	snapshot.Version = version[1:]
	switch {
	case semver.Major(version) == "v2" && ranxiTraits:
		snapshot.Family = fingerprintRanxi
		switch {
		case semver.Compare(version, "v2.21.3") < 0:
			snapshot.HistoryRange = "before_history_omit"
		case semver.Compare(version, "v2.27.0") < 0:
			snapshot.HistoryRange = "history_omit"
		default:
			snapshot.HistoryRange = "history_omit_display_cleanup"
		}
	case semver.MajorMinor(version) == "v0.2" && len(snapshot.Features) == 0:
		snapshot.Family = fingerprintWei
	default:
		snapshot.Family = fingerprintOther
	}
	return snapshot
}

func fingerprintPublicFields(settings map[string]json.RawMessage, known []string) []string {
	var fields []string
	for _, field := range known {
		if _, ok := settings[field]; ok {
			fields = append(fields, field)
		}
	}
	return fields
}

func (s *OpenAIGatewayService) opaqueMarkerAlert(ctx context.Context, account *Account) func(opaquestate.MarkerFamily) {
	if s == nil || s.upstreamFingerprint == nil || account == nil {
		return nil
	}
	worker := s.upstreamFingerprint
	return func(family opaquestate.MarkerFamily) {
		state := resilience.StateFrom(ctx)
		base := fingerprintAccountBase(account)
		if actual := state.UpstreamAttemptTarget(); actual != nil && actual.AccountID == account.ID {
			base = actual.Origin
		}
		_, host := fingerprintAccountName(base)
		worker.queueMarker(upstreamMarkerAlert{
			key:  upstreamMarkerKey{accountID: account.ID, family: family},
			host: host, requestID: state.GatewayRequestID(),
		}, time.Now())
	}
}

func (s *UpstreamFingerprintService) queueMarker(alert upstreamMarkerAlert, now time.Time) {
	s.alertMu.Lock()
	defer s.alertMu.Unlock()
	if now.Before(s.alertUntil[alert.key]) {
		return
	}
	if !now.Before(s.alertPruneAt) {
		s.alertPruneAt = now.Add(markerAlertWindow)
		for key, until := range s.alertUntil {
			if !now.Before(until) {
				delete(s.alertUntil, key)
			}
		}
	}
	if _, tracked := s.alertUntil[alert.key]; !tracked && len(s.alertUntil) >= markerAlertMaxKeys {
		s.alertDedupDropped.Add(1)
		return
	}
	select {
	case s.alerts <- alert:
		s.alertUntil[alert.key] = now.Add(markerAlertWindow)
	default:
		s.alertQueueDropped.Add(1)
	}
}

func (s *UpstreamFingerprintService) emitMarker(parent context.Context, alert upstreamMarkerAlert) {
	ctx, cancel := context.WithTimeout(parent, markerAlertLookupTimeout)
	defer cancel()
	family, historyRange := fingerprintUnknown, ""
	if officialAPIHostDomain(alert.host) != "" {
		family = fingerprintDirect
	} else if alert.host != "" {
		if snapshot, err := s.cached(ctx, alert.host); err == nil && snapshot != nil {
			family, historyRange = snapshot.Family, snapshot.HistoryRange
		}
	}
	logger.L().Warn(opaquestate.EventMarker,
		zap.String("gateway_request_id", alert.requestID),
		zap.Int64("account_id", alert.key.accountID),
		zap.String("upstream_host_digest", fingerprintHostDigest(alert.host)),
		zap.String("fingerprint_family", family),
		zap.String("fingerprint_history_range", historyRange),
		zap.String("marker_family", alert.key.family.String()),
		zap.Int("marker_first_output", 1),
		zap.Uint64("marker_alert_queue_dropped_total", s.alertQueueDropped.Load()),
		zap.Uint64("marker_alert_dedup_dropped_total", s.alertDedupDropped.Load()))
}

func fingerprintHostDigest(host string) string {
	if host == "" {
		return ""
	}
	return opaquestate.Sum(opaquestate.DomainUpstreamHost, opaquestate.StringPart(host)).Hex()
}

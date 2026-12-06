package resilience

import (
	"context"
	"sort"
	"sync"
	"time"

	"github.com/liulixin-lex/xy2api/internal/pkg/ctxkey"
)

// EventFields correlates resilience events with access and operations logs.
// A separate gateway_request_id always retains the locally generated UUID.
// Missing observations are explicit zero values except for the optional event
// schema; no payloads or credentials are logged.
func EventFields(ctx context.Context) []any {
	return resilienceEventFields(ctx, false)
}

// PreOutputEventFields is safe while a heartbeat writer's mutex is held:
// no delivery probe is called, because it can acquire that same mutex.
func PreOutputEventFields(ctx context.Context) []any {
	return resilienceEventFields(ctx, true)
}

func resilienceEventFields(ctx context.Context, preOutput bool) []any {
	st := StateFrom(ctx)
	model := ""
	requestID := ""
	if ctx != nil {
		model, _ = ctx.Value(ctxkey.Model).(string)
		requestID, _ = ctx.Value(ctxkey.RequestID).(string)
	}
	if requestID == "" {
		requestID = st.GatewayRequestID()
	}
	if model == "" {
		model = st.Model()
	}
	var releaseEvent string
	var schema PreludeReleaseSchema
	var releaseMS, delivered, elapsed int64
	if st != nil {
		st.mu.Lock()
		releaseEvent, releaseMS = st.prelude.releaseEvent, st.prelude.releaseAfterCreatedMS
		schema = st.prelude.schema
		st.mu.Unlock()
	}
	if !preOutput {
		delivered, elapsed = st.DeliveredBytes(), st.MSSinceFirstOutput(time.Now())
	}
	fields := []any{
		"request_id", requestID, "gateway_request_id", st.GatewayRequestID(), "model", model,
		"delivered_bytes", delivered, "ms_since_first_output", elapsed,
		"prelude_release_event", releaseEvent, "prelude_release_ms", releaseMS,
		"prelude_release_item_type", schema.ItemType, "prelude_release_item_keys", schema.ItemKeys,
		"prelude_release_has_encrypted", schema.HasEncrypted,
	}
	if schema.EventKeys != "" {
		fields = append(fields, "prelude_release_event_keys", schema.EventKeys)
	}
	return fields
}

// Resilience metrics (design §12). Counters live in this process, in
// one-minute buckets for the last MetricsRetention; the stats endpoint sums
// them over a window. Multi-instance deployments report per instance.

// Metric names.
const (
	MetricCollabPlaintext    = "collab_plaintext"
	MetricCollabCall         = "collab_call"
	MetricCollabCallAction   = "collab_call_action"
	MetricKeepaliveCommitted = "keepalive_committed"
	MetricPreCreatedDelta    = "pre_created_delta"
	MetricFirstOutputTimeout = "first_output_timeout"
	MetricBudgetExhausted    = "budget_exhausted"
	MetricLastResort         = "last_resort"
	MetricFallbackGroup      = "fallback_group"
	MetricFallbackReturn     = "fallback_return"
	MetricSessionRebind      = "session_rebind"
	MetricUndelivered        = "undelivered"
	MetricCDNCut             = "cdn_cut"
	MetricFastFail           = "fast_fail"
	MetricTurnCap            = "turn_cap"
	MetricAbuseGuard         = "abuse_guard"
	MetricStall              = "stall"
	// MetricPostOutputFailure counts upstream failures after output reached
	// the client (design §7.6); the label is the failure kind.
	MetricPostOutputFailure = "post_output_failure"
	// MetricRelayKeepalive counts relay keep-alive frames dropped from
	// upstream streams (design §7.8), per account.
	MetricRelayKeepalive = "relay_keepalive"
	MetricStateRejection = "state_rejection"
	MetricFCOCompat      = "fco_compat"
)

// MetricsRetention bounds the history kept for the stats endpoint.
const MetricsRetention = time.Hour

const maxMetricKeysPerBucket = 4096

// MetricKey identifies one counter.
type MetricKey struct {
	Name      string `json:"name"`
	GroupID   int64  `json:"group_id,omitempty"`
	AccountID int64  `json:"account_id,omitempty"`
	Label     string `json:"label,omitempty"`
}

// MetricRow is a counter summed over a window.
type MetricRow struct {
	MetricKey
	Count int64 `json:"count"`
}

// EncryptedCompatibilityEvent identifies a legacy decision at its commit point.
// Each event has its own per-minute counter outside the bounded detail-key map.
type EncryptedCompatibilityEvent uint8

const (
	EncryptedCrossModeStrip EncryptedCompatibilityEvent = iota
	EncryptedMessagesOrdinaryStrip
	EncryptedTopLevelLearn
	EncryptedM3Learn
)

var encryptedCompatibilityKeys = [...]MetricKey{
	EncryptedCrossModeStrip:        {Name: "legacy_encrypted_strip", Label: "cross_mode"},
	EncryptedMessagesOrdinaryStrip: {Name: "legacy_encrypted_strip", Label: "messages_grok_ordinary_400"},
	EncryptedTopLevelLearn:         {Name: "legacy_encrypted_learning", Label: "top_level"},
	EncryptedM3Learn:               {Name: "legacy_encrypted_learning", Label: "m3_slot"},
}

func CountEncryptedCompatibility(event EncryptedCompatibilityEvent) {
	metrics.countEncrypted(event, time.Now())
}

func (m *metricStore) countEncrypted(event EncryptedCompatibilityEvent, now time.Time) {
	if int(event) >= len(encryptedCompatibilityKeys) {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.bucketLocked(now).encrypted[event]++
}

type metricBucket struct {
	encrypted [len(encryptedCompatibilityKeys)]int64
	minute    int64
	counts    map[MetricKey]int64
}

type metricStore struct {
	mu      sync.Mutex
	buckets []metricBucket
}

var metrics = &metricStore{}

// Count adds one to a counter.
func Count(name string, groupID, accountID int64, label string) {
	metrics.add(MetricKey{Name: name, GroupID: groupID, AccountID: accountID, Label: label}, time.Now())
}

func (m *metricStore) add(key MetricKey, now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b := m.bucketLocked(now)
	if _, ok := b.counts[key]; !ok && len(b.counts) >= maxMetricKeysPerBucket {
		// Bounded memory: fold high-cardinality IDs into an instance total.
		// G9 needs these four finite labels even if both Warn records are lost.
		label := "overflow"
		if key.Name == "late_attempt_start" {
			switch key.Label {
			case "false:arrival", "true:arrival", "false:body_eof", "true:body_eof":
				label = key.Label
			}
		}
		key = MetricKey{Name: key.Name, Label: label}
	}
	b.counts[key]++
}

func (m *metricStore) bucketLocked(now time.Time) *metricBucket {
	minute := now.Unix() / 60

	if n := len(m.buckets); n == 0 || m.buckets[n-1].minute != minute {
		m.buckets = append(m.buckets, metricBucket{minute: minute, counts: map[MetricKey]int64{}})
		cut := minute - int64(MetricsRetention/time.Minute)
		i := 0
		for i < len(m.buckets) && m.buckets[i].minute <= cut {
			i++
		}
		m.buckets = append([]metricBucket(nil), m.buckets[i:]...)
	}
	return &m.buckets[len(m.buckets)-1]
}

// Snapshot sums the counters of the last window (at most MetricsRetention).
func Snapshot(window time.Duration) []MetricRow {
	return metrics.snapshot(window, time.Now())
}

func (m *metricStore) snapshot(window time.Duration, now time.Time) []MetricRow {
	if window <= 0 || window > MetricsRetention {
		window = MetricsRetention
	}
	from := now.Add(-window).Unix() / 60
	sum := map[MetricKey]int64{}
	m.mu.Lock()
	for _, b := range m.buckets {
		if b.minute < from {
			continue
		}
		for event, count := range b.encrypted {
			if count != 0 {
				sum[encryptedCompatibilityKeys[event]] += count
			}
		}
		for k, v := range b.counts {
			sum[k] += v
		}
	}
	m.mu.Unlock()
	rows := make([]MetricRow, 0, len(sum))
	for k, v := range sum {
		rows = append(rows, MetricRow{MetricKey: k, Count: v})
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Name != rows[j].Name {
			return rows[i].Name < rows[j].Name
		}
		if rows[i].Count != rows[j].Count {
			return rows[i].Count > rows[j].Count
		}
		if rows[i].GroupID != rows[j].GroupID {
			return rows[i].GroupID < rows[j].GroupID
		}
		if rows[i].AccountID != rows[j].AccountID {
			return rows[i].AccountID < rows[j].AccountID
		}
		return rows[i].Label < rows[j].Label
	})
	return rows
}

// CDNCutBucket labels the duration of a disconnect before output with the
// CDN timeout it most likely hit (design §12: 90, 125 and 300 s), or
// "other".
func CDNCutBucket(elapsed time.Duration) string {
	sec := elapsed.Seconds()
	switch {
	case sec >= 85 && sec < 95:
		return "90s"
	case sec >= 120 && sec < 130:
		return "125s"
	case sec >= 290 && sec < 310:
		return "300s"
	}
	return "other"
}

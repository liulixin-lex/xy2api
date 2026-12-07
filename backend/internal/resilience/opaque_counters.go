package resilience

import (
	"sync"
	"sync/atomic"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"go.uber.org/zap"
)

// Opaque-state counters. Every counter here is a fixed enumeration backed
// by its own atomic integers: none of them uses the bounded metric store
// (Count), so they can never take a detail key from an existing metric.
// Once a minute, and when the server stops, the non-zero counts of the
// window are written as events (StartOpaqueStateCountWriter).
//
// Coverage (per platform, event opaque_state.entry_count): every admitted
// logical turn is counted at its admission, before anything can fail
// (entries); how the admission ended (turn_failed: no turn could be built;
// otherwise what the inbound census found: with_opaque, census_partial,
// census_unknown, census_none); and how the turn left (exported with a
// record, exported empty, export failed, dropped unclaimed). Coverage is the
// number of stored records over entries.
//
// Health (process-wide, event opaque_state.counters): recovered observation
// faults by site, waivers that arrived after an export, records the storage
// did not keep as given, writes dropped after a seal.

type opaqueCounter int

const (
	countEntry opaqueCounter = iota
	countTurnFailed
	countCensusOpaque
	countCensusPartial
	countCensusUnknown
	countCensusNone
	countExported
	countExportEmpty
	countExportFailed
	countDropped
	countPlaintextDeclared
	countPlaintextUndeclaredEvidence
	countPlaintextNoEvidence
	countPlaintextApplied
	numOpaqueCounters
)

var opaqueCounterNames = [numOpaqueCounters]string{"entries", "turn_failed", "with_opaque", "census_partial", "census_unknown",
	"census_none", "exported", "export_empty", "export_failed", "dropped", "plaintext_declared", "plaintext_undeclared_evidence", "plaintext_no_evidence", "plaintext_applied"}

const opaqueCountWindow = time.Minute

var (
	opaqueCountPlatforms = append([]opaquestate.Platform{{}}, opaquestate.Platforms()...)
	opaqueCounts         = make([][numOpaqueCounters]atomic.Int64, len(opaqueCountPlatforms))
	opaqueCountOnce      sync.Once
	opaqueCountWindowAt  atomic.Int64
)

func opaquePlatformIndex(p opaquestate.Platform) int {
	for i, q := range opaqueCountPlatforms {
		if q == p {
			return i
		}
	}
	return 0
}

func countOpaqueTurn(p opaquestate.Platform, c opaqueCounter) {
	opaqueCounts[opaquePlatformIndex(p)][c].Add(1)
}

// CountCollabPlaintextEntry counts each classified admission and the first
// rewritten send separately, without allocating metric detail keys.
func CountCollabPlaintextEntry(platform opaquestate.Platform, p opaquestate.PlaintextEntry) {
	switch {
	case p.Applied && p.Class == opaquestate.PlaintextDeclared:
		countOpaqueTurn(platform, countPlaintextApplied)
	case p.Class == opaquestate.PlaintextDeclared:
		countOpaqueTurn(platform, countPlaintextDeclared)
	case p.Class == opaquestate.PlaintextUndeclaredEvidence:
		countOpaqueTurn(platform, countPlaintextUndeclaredEvidence)
	case p.Class == opaquestate.PlaintextNoEvidence:
		countOpaqueTurn(platform, countPlaintextNoEvidence)
	}
}

// OpaqueStateCounter is a process-wide health counter of the observation.
type OpaqueStateCounter int

const (
	opaqueFaultPlan OpaqueStateCounter = iota
	opaqueFaultTransport
	opaqueFaultFrame
	opaqueFaultIngress
	opaqueFaultTurn
	opaqueFaultExport
	opaqueFaultSettle
	opaqueFaultConversion
	opaqueFaultCountWriter
	// OpaqueFaultService counts recovered faults of the service-side
	// observation (forwarders, readers, repairs).
	OpaqueFaultService
	// OpaqueCountLateWaiver counts undelivered waivers that arrived after
	// the turn's record was exported (expected zero).
	OpaqueCountLateWaiver
	// Storage: a record the schema refused (stored NULL), by reason, and a
	// row the database refused with the record (stored again with NULL, or
	// failed without it too).
	OpaqueCountStorageRefusedSize
	OpaqueCountStorageRefusedInvalid
	OpaqueCountStorageRefusedDecode
	OpaqueCountStorageNullRetry
	OpaqueCountStorageNullRetryFailed
	// WebSocket frame writes: a write still pending at its turn's
	// settlement, left sent but unconfirmed; a writer that returned after
	// such a claim (its facts were not recorded).
	OpaqueCountFrameWriteUnconfirmed
	OpaqueCountFrameWriteClaimedLate
	OpaqueCountCollabOriginalEntered
	OpaqueCountCollabOriginalSent
	OpaqueCountCollabOriginalDelivered
	OpaqueCountCollabRecordRouted
	numOpaqueStateCounters
)

var opaqueStateCounterNames = [numOpaqueStateCounters]string{"fault_plan", "fault_transport", "fault_frame",
	"fault_ingress", "fault_turn", "fault_export", "fault_settle", "fault_conversion", "fault_count_writer",
	"fault_service", "late_waiver", "storage_refused_size", "storage_refused_invalid", "storage_refused_decode",
	"storage_null_retry", "storage_null_retry_failed", "frame_write_unconfirmed", "frame_write_claimed_late",
	"collab_lossless_entered", "collab_lossless_send", "collab_lossless_delivered", "collab_record_routed"}

var opaqueStateCounters [numOpaqueStateCounters]atomic.Int64

// NoteOpaqueStateCounter adds one to a health counter.
func NoteOpaqueStateCounter(c OpaqueStateCounter) { noteOpaqueCounter(c) }

func noteOpaqueCounter(c OpaqueStateCounter) {
	if c >= 0 && c < numOpaqueStateCounters {
		opaqueStateCounters[c].Add(1)
	}
}

// OpaqueStateHealthCount reads a health counter's current window without
// resetting it.
func OpaqueStateHealthCount(c OpaqueStateCounter) int64 {
	if c < 0 || c >= numOpaqueStateCounters {
		return 0
	}
	return opaqueStateCounters[c].Load()
}

// noteOpaqueObservationFault counts a recovered panic of observation code;
// the request continues.
func noteOpaqueObservationFault(site OpaqueStateCounter) { noteOpaqueCounter(site) }

// OpaqueStateCount is one platform's coverage counts in one window.
type OpaqueStateCount struct {
	Platform string
	Counts   map[string]int64
}

// FlushOpaqueStateCounts returns and resets the coverage counts since the
// previous flush (platforms without counts are left out).
func FlushOpaqueStateCounts() []OpaqueStateCount {
	var out []OpaqueStateCount
	for i, p := range opaqueCountPlatforms {
		counts := map[string]int64{}
		for c := range numOpaqueCounters {
			if n := opaqueCounts[i][c].Swap(0); n != 0 {
				counts[opaqueCounterNames[c]] = n
			}
		}
		if len(counts) == 0 {
			continue
		}
		name := p.String()
		if name == "" {
			name = "unknown"
		}
		out = append(out, OpaqueStateCount{Platform: name, Counts: counts})
	}
	return out
}

// FlushOpaqueStateHealth returns and resets the health counts since the
// previous flush (zero counts left out).
func FlushOpaqueStateHealth() map[string]int64 {
	out := map[string]int64{}
	for c := range numOpaqueStateCounters {
		if n := opaqueStateCounters[c].Swap(0); n != 0 {
			out[opaqueStateCounterNames[c]] = n
		}
	}
	return out
}

// EventOpaqueCounters is the per-window event of the health counters.
const EventOpaqueCounters = "opaque_state.counters"

// StartOpaqueStateCountWriter starts the per-minute writer of the counts,
// once per process, and returns the function that stops it. The server
// starts it at startup (a request never starts a background goroutine of
// its own for it); the server's shutdown writes the last partial window
// (WriteOpaqueStateCounts). Counts accumulate without it and are written by
// the next window.
func StartOpaqueStateCountWriter() (stop func()) {
	done := make(chan struct{})
	started := false
	opaqueCountOnce.Do(func() {
		started = true
		opaqueCountWindowAt.Store(time.Now().Unix())
		go func() {
			defer RecoverCollabWorker()
			ticker := time.NewTicker(opaqueCountWindow)
			defer ticker.Stop()
			for {
				select {
				case now := <-ticker.C:
					WriteOpaqueStateCounts(now)
				case <-done:
					return
				}
			}
		}()
	})
	if !started {
		return func() {}
	}
	var once sync.Once
	return func() { once.Do(func() { close(done) }) }
}

// WriteOpaqueStateCounts writes the window's counts as events. The server
// calls it once more when it stops, so the last partial window is kept. A
// failure loses that window's events (counted), never the writer.
func WriteOpaqueStateCounts(now time.Time) {
	defer func() {
		if recover() != nil {
			noteOpaqueObservationFault(opaqueFaultCountWriter)
		}
	}()
	start := opaqueCountWindowAt.Swap(now.Unix())
	if start == 0 {
		start = now.Unix()
	}
	window := func() []zap.Field {
		return []zap.Field{zap.String("component", OpaqueStateLogComponent),
			zap.Int64("window_start_unix", start), zap.Int64("window_end_unix", now.Unix())}
	}
	for _, c := range FlushOpaqueStateCounts() {
		fields := append(window(), zap.String("platform", c.Platform))
		for _, name := range opaqueCounterNames {
			if n, ok := c.Counts[name]; ok {
				fields = append(fields, zap.Int64(name, n))
			}
		}
		logger.L().Info(opaquestate.EventEntryCount, fields...)
	}
	if health := FlushOpaqueStateHealth(); len(health) > 0 {
		fields := window()
		for _, name := range opaqueStateCounterNames {
			if n, ok := health[name]; ok {
				fields = append(fields, zap.Int64(name, n))
			}
		}
		logger.L().Info(EventOpaqueCounters, fields...)
	}
	if n, total := takeOpaqueWritesAfterSeal(); n > 0 {
		logger.L().Info(EventOpaqueWritesAfterSeal, append(window(),
			zap.Uint64("writes_after_seal", n), zap.Uint64("writes_after_seal_total", total))...)
	}
}

// EventOpaqueWritesAfterSeal is the per-window count of writes that reached
// a turn's recorder after its export sealed it and were dropped
// (opaquestate.WritesAfterSeal, process-wide). Non-zero means some path
// records later than the turn's owner exports; the stored records are
// unaffected.
const EventOpaqueWritesAfterSeal = "opaque_state.writes_after_seal"

var opaqueWritesAfterSealSeen atomic.Uint64

// takeOpaqueWritesAfterSeal returns the writes dropped after a seal since
// the previous call, and the process total.
func takeOpaqueWritesAfterSeal() (delta, total uint64) {
	total = opaquestate.WritesAfterSeal()
	prev := opaqueWritesAfterSealSeen.Swap(total)
	if total < prev {
		return 0, total
	}
	return total - prev, total
}

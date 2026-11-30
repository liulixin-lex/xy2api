package resilience

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"os"
	"strconv"
	"sync/atomic"

	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"go.uber.org/zap"
)

// DiagnosticReceipt is the entire queue payload. Numeric attempts refer to physical
// dispatches within one gateway turn. A plan precedes dispatch and has attempt zero.
type DiagnosticReceipt struct {
	KeyVersion uint32 `json:"key_version"`
	Trace      string `json:"trace_hmac"`
	Attempt    int64  `json:"attempt"`
	Stage      string `json:"stage"`
	Path       string `json:"field_path,omitempty"`
	Rule       string `json:"rule"`
	Source     string `json:"source"`
	Sequence   string `json:"sequence_hmac,omitempty"`
	Set        string `json:"set_hmac,omitempty"`
}

type diagnosticObserver struct {
	version uint32
	master  [32]byte
	queue   chan<- DiagnosticReceipt
}

var receiptObserver atomic.Pointer[diagnosticObserver]

// StartDiagnosticReceipts installs the service-owned key generation and queue.
// Invalid configuration disables observation. The owner keeps the channel open
// until producers are done. A slow consumer drops receipts at the queue boundary.
func StartDiagnosticReceipts(version uint32, master []byte, queue chan<- DiagnosticReceipt) func() {
	var next *diagnosticObserver
	if version != 0 && len(master) == sha256.Size && queue != nil {
		next = &diagnosticObserver{version: version, master: [32]byte(master), queue: queue}
	}
	receiptObserver.Store(next)
	return func() { receiptObserver.CompareAndSwap(next, nil) }
}

// StartDiagnosticReceiptLoggerFromEnv is called once by the server bootstrap.
// Queued values have already been reduced to the allowlisted receipt schema.
func StartDiagnosticReceiptLoggerFromEnv() func() {
	// Bootstrap owns one observer generation. Missing or malformed key material
	// explicitly leaves diagnostics disabled instead of retaining a stale key.
	receiptObserver.Store(nil)
	v := os.Getenv("XY2API_DIAGNOSTIC_RECEIPT_KEY_VERSION")
	version, err := strconv.ParseUint(v, 10, 32)
	if err != nil || version == 0 || strconv.FormatUint(version, 10) != v {
		return func() {}
	}
	encoded := os.Getenv("XY2API_DIAGNOSTIC_RECEIPT_KEY")
	if len(encoded) != base64.StdEncoding.EncodedLen(sha256.Size) {
		return func() {}
	}
	master, err := base64.StdEncoding.Strict().DecodeString(encoded)
	if err != nil || len(master) != sha256.Size {
		return func() {}
	}
	queue := make(chan DiagnosticReceipt, 128)
	stop := StartDiagnosticReceipts(uint32(version), master, queue)
	clear(master)
	done, cancel := context.WithCancel(context.Background())
	go func() {
		// If the configured logging backend panics, disable this observer only.
		defer func() {
			defer stop()
			// Panic reporting uses the same backend; contain a second sink panic.
			defer func() { _ = recover() }()
			if panicValue := recover(); panicValue != nil {
				NoteCollabWorkerPanic(panicValue)
			}
		}()
		for {
			select {
			case <-done.Done():
				return
			case r, ok := <-queue:
				if !ok {
					return
				}
				logger.L().Info("gateway.diagnostic_receipt", zap.Reflect("receipt", r))
			}
		}
	}()
	return func() { stop(); cancel() }
}

func diagnosticMAC(key [32]byte, domain string, value []byte) (out [32]byte) {
	h := hmac.New(sha256.New, key[:])
	_, _ = h.Write([]byte("xy2api/diagnostic-receipt/v1/" + domain + "\x00"))
	_, _ = h.Write(value)
	h.Sum(out[:0])
	return out
}

func diagnosticTag(key [32]byte, domain string, value []byte) string {
	sum := diagnosticMAC(key, domain, value)
	return hex.EncodeToString(sum[:])
}

type diagnosticRequest struct {
	observer  *diagnosticObserver
	tenant    int64
	key       [32]byte
	trace     string
	attempt   int64
	catalog   diagnosticCatalog
	lastFacts DiagnosticReceipt
}

// BindDiagnosticTenant is called on admission with the authenticated API key's
// owner. Account selection, group fallback and client correlation headers do not
// participate in the tenant binding. Repeated admission cannot replace it.
func (s *RequestState) BindDiagnosticTenant(tenant int64) {
	observer := receiptObserver.Load()
	if s == nil || tenant <= 0 || observer == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.diagnostic == nil && s.requestID != "" {
		s.diagnostic = newDiagnosticRequest(observer, tenant, s.requestID)
	}
}

func newDiagnosticRequest(o *diagnosticObserver, tenant int64, id string) *diagnosticRequest {
	var identity [12]byte
	binary.BigEndian.PutUint32(identity[:4], o.version)
	binary.BigEndian.PutUint64(identity[4:], uint64(tenant))
	key := diagnosticMAC(o.master, "tenant-key", identity[:])
	return &diagnosticRequest{observer: o, tenant: tenant, key: key, trace: diagnosticTag(key, "trace", []byte(id))}
}

func (s *RequestState) resetDiagnosticTurnLocked() {
	if d := s.diagnostic; d != nil {
		s.diagnostic = nil
		if o := receiptObserver.Load(); o != nil {
			s.diagnostic = newDiagnosticRequest(o, d.tenant, s.requestID)
		}
	}
}

type diagnosticCatalog struct{ trace, sequence, set string }
type diagnosticCatalogKey struct{}

// WithDiagnosticCatalog observes a successful conversion plan and passes only
// protected fingerprints to the outgoing request. A retry gets the plan actually
// attached to its transport context, even if another route was planned earlier.
func WithDiagnosticCatalog(ctx context.Context, catalog *apicompat.CatalogState) context.Context {
	s := StateFrom(ctx)
	if s == nil || receiptObserver.Load() == nil {
		return ctx
	}
	s.mu.Lock()
	d := s.diagnostic
	s.mu.Unlock()
	if d == nil || d.observer != receiptObserver.Load() {
		return ctx
	}
	p := diagnosticCatalog{trace: d.trace}
	rule := "no_compiled_catalog"
	if catalog != nil {
		seq, set := catalog.Revision(), catalog.SetDigest()
		p.sequence = diagnosticTag(d.key, "catalog-sequence", seq[:])
		p.set = diagnosticTag(d.key, "catalog-set", set[:])
		rule = "compiled_catalog"
	}
	r := DiagnosticReceipt{Stage: "plan", Path: "tools", Rule: rule, Source: "responses_to_chat", Sequence: p.sequence, Set: p.set}
	s.mu.Lock()
	if s.diagnostic == d {
		d.catalog = p
	}
	s.mu.Unlock()
	d.emit(r)
	return context.WithValue(ctx, diagnosticCatalogKey{}, p)
}

func (d *diagnosticRequest) emit(r DiagnosticReceipt) {
	if d.observer != receiptObserver.Load() {
		return
	}
	r.Trace, r.KeyVersion = d.trace, d.observer.version
	// Diagnostic loss cannot block dispatch, settle usage, or propagate a panic
	// from a queue closed incorrectly by an external bootstrap owner.
	defer func() {
		if recover() != nil {
			receiptObserver.CompareAndSwap(d.observer, nil)
		}
	}()
	select {
	case d.observer.queue <- r:
	default:
	}
}

func (s *RequestState) noteDiagnosticDispatchLocked(ctx context.Context, path string) {
	d := s.diagnostic
	if d == nil {
		return
	}
	d.attempt = s.timing.dispatchCount
	// Catalog fingerprints belong to one physical send. In particular the
	// legacy NoteDispatch wrapper has no request context and must clear them.
	d.catalog = diagnosticCatalog{}
	d.lastFacts = DiagnosticReceipt{}
	// Public strings such as model names and custom transport labels must never
	// become output fields. Unknown paths collapse to a fixed transport class.
	switch path {
	case "direct", "plugin", "websocket", "agent_identity", "codex_ticket", "codex_proxy", "image_asset", "codex_models":
	default:
		path = "other_transport"
	}
	if ctx != nil {
		if p, ok := ctx.Value(diagnosticCatalogKey{}).(diagnosticCatalog); ok && p.trace == d.trace {
			d.catalog = p
		}
	}
	d.emit(DiagnosticReceipt{Attempt: d.attempt, Stage: "dispatch", Path: "transport", Rule: "physical_send", Source: path, Sequence: d.catalog.sequence, Set: d.catalog.set})
}

func (s *RequestState) noteDiagnosticFactsLocked(source string, seen, valid bool, body string) {
	d := s.diagnostic
	if d == nil || d.attempt == 0 {
		return
	}
	switch source {
	case "missing", "upstream_json", "upstream_sse_terminal", "upstream_sse_progressive":
	default:
		return
	}
	path := "usage"
	switch body {
	case "json":
		path = "response.usage"
	case "sse":
		path = "event.usage"
	case "":
	default:
		return
	}
	terminal := "terminal_unseen"
	if valid {
		terminal = "terminal_valid"
	} else if seen {
		terminal = "terminal_invalid"
	}
	usage := "usage_observed"
	if source == "missing" {
		usage = "usage_unknown"
	}
	rule := usage + "_" + terminal
	r := DiagnosticReceipt{Attempt: d.attempt, Stage: "facts", Path: path, Rule: rule, Source: source, Sequence: d.catalog.sequence, Set: d.catalog.set}
	// Both the reader and handler publish the final facts. Preserve changes
	// on one attempt while coalescing the identical handoff.
	if r != d.lastFacts {
		d.lastFacts = r
		d.emit(r)
	}
}

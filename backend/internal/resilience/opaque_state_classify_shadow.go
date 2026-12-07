package resilience

import (
	"bytes"
	"context"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

const (
	opaqueClassifierPolicyVersion = 5
	opaqueClassifierQueueSize     = 8
	// A quarter MiB retains common text requests while bounding worst-case
	// copies to 2 MiB across the eight in-flight samples.
	MaxOpaqueShadowDispatchBytes = 256 << 10
	// Any rolling second admits at most two fixed windows (8 MiB), and
	// can process at most a further eight already admitted samples.
	opaqueClassifierBytesPerWindow = 4 << 20
	maxOpaqueMetadataBytes         = 512
)

type opaqueClassifierQueue struct {
	once  sync.Once
	jobs  chan opaqueClassifierJob
	slots chan struct{}
	start time.Time
	bytes atomic.Uint64 // monotonic second in the high bits, bytes in the low bits

	submitted, enqueued, queueFull, byteLimit, turnLimit, admissionPanic, late atomic.Uint64
}

var (
	opaqueClassifierPanics atomic.Uint64
	shadowClassifier       opaqueClassifierQueue
)

// OpaqueClassifierStats reports cumulative process counters. Concurrent
// submissions can be in progress between the individual counter reads.
type OpaqueClassifierStats struct {
	Submitted, Enqueued, QueueFull, ByteLimit, TurnLimit, AdmissionPanics, Late, Panics uint64
}

func OpaqueClassifierMetrics() OpaqueClassifierStats {
	return shadowClassifier.metrics()
}

func (q *opaqueClassifierQueue) metrics() OpaqueClassifierStats {
	return OpaqueClassifierStats{
		Submitted: q.submitted.Load(), Enqueued: q.enqueued.Load(),
		QueueFull: q.queueFull.Load(), ByteLimit: q.byteLimit.Load(),
		TurnLimit: q.turnLimit.Load(), AdmissionPanics: q.admissionPanic.Load(),
		Late: q.late.Load(), Panics: opaqueClassifierPanics.Load(),
	}
}

type opaqueClassifierJob struct {
	in            OpaqueStateRejectionInput
	rec           *opaquestate.Recorder
	seq           opaquestate.SeqRef
	legacyVersion int
	legacy        bool
	arrived       time.Time
	retryAfter    string
	host          string
}

func (j *opaqueClassifierJob) OpaqueRecorder() *opaquestate.Recorder      { return j.rec }
func (j *opaqueClassifierJob) OpaqueDigester() opaquestate.TenantDigester { return j.in.Digester }

// CountOpaqueClassifierPanic counts failures without serializing panic values.
func CountOpaqueClassifierPanic() { opaqueClassifierPanics.Add(1) }

func (q *opaqueClassifierQueue) startWorker() {
	q.start = time.Now()
	q.slots = make(chan struct{}, opaqueClassifierQueueSize)
	q.jobs = make(chan opaqueClassifierJob, opaqueClassifierQueueSize)
	// The process owns this worker and can exit without waiting for the queue.
	go func() {
		// Each job handles its own payload panics. Guard the worker bookkeeping too.
		defer RecoverCollabWorker()
		for job := range q.jobs {
			job.run(q, classifyOpaqueStateRejection)
			job.rec.FinishClassifierObservation()
			<-q.slots
		}
	}()
}

func (q *opaqueClassifierQueue) allowBytes(now time.Time, n int) bool {
	const shift = 32
	second := uint64(now.Sub(q.start) / time.Second)
	for {
		state := q.bytes.Load()
		used := uint64(uint32(state))
		if previous := state >> shift; second > previous {
			used = 0
		} else {
			second = previous
		}
		used += uint64(n)
		if used > opaqueClassifierBytesPerWindow {
			return false
		}
		if q.bytes.CompareAndSwap(state, second<<shift|used) {
			return true
		}
	}
}

// ClassifierShadow returns the turn's recorder-bearing shadow handle, or nil.
// The decision is cached on the turn when its configuration group changes.
func (t *OpaqueTurn) ClassifierShadow() *OpaqueTurn {
	if t != nil && t.recorder != nil && t.classifierEnabled.Load() {
		return t
	}
	return nil
}

// OpaqueClassifierTurnFrom selects the shadow handle once at a request boundary.
func OpaqueClassifierTurnFrom(ctx context.Context) *OpaqueTurn {
	defer func() {
		if recover() != nil {
			CountOpaqueClassifierPanic()
		}
	}()
	return OpaqueTurnFrom(ctx).ClassifierShadow()
}

// ObserveOpaqueStateRejection offers an already-decided error for background
// comparison. A nonzero seq identifies a dispatch registered by the transport.
// Callers may reuse both buffers once this function returns.
func ObserveOpaqueStateRejection(ctx context.Context, in OpaqueStateRejectionInput, seq opaquestate.SeqRef, legacyVersion int, legacyTakeover bool, host, retryAfter string) {
	if turn := OpaqueClassifierTurnFrom(ctx); turn != nil {
		turn.ObserveOpaqueStateRejection(in, seq, legacyVersion, legacyTakeover, host, retryAfter)
	}
}

// ObserveOpaqueStateRejection submits to the shadow handle selected for the
// dispatch. The worker never reads request state or registers a dispatch.
func (t *OpaqueTurn) ObserveOpaqueStateRejection(in OpaqueStateRejectionInput, seq opaquestate.SeqRef, legacyVersion int, legacyTakeover bool, host, retryAfter string) {
	shadowClassifier.once.Do(shadowClassifier.startWorker)
	shadowClassifier.offer(t, in, seq, legacyVersion, legacyTakeover, host, retryAfter)
}

// ObserveHTTPDispatchRejection uses the plan on the request that elicited
// this response. Registered request bytes are immutable under the constructor's contract.
func (t *OpaqueTurn) ObserveHTTPDispatchRejection(ctx context.Context, in OpaqueStateRejectionInput, legacyVersion int, legacy bool, host, retryAfter string) {
	var seq int
	if p := dispatchPlanFrom(ctx); p != nil && p.rec == t.recorder {
		p.mu.Lock()
		if !p.ambiguous {
			seq = p.seq
			if seq > 0 && !p.plugin && len(p.start.Body) <= MaxOpaqueShadowDispatchBytes {
				in.DispatchBody, in.DispatchRoot = p.start.Body, p.root
			}
		}
		p.mu.Unlock()
		if len(in.DispatchBody) > 0 {
			in.registeredDispatch = opaquestate.DispatchedIn(ctx, seq, in.DispatchBody, in.DispatchRoot)
			if in.registeredDispatch.IsZero() {
				in.DispatchBody = nil
			}
		}
	}
	t.ObserveOpaqueStateRejection(in, opaquestate.SeqRef(seq), legacyVersion, legacy, host, retryAfter)
}

// ObserveFrameDispatchRejection uses the exact frame handle owned by the reader.
func (t *OpaqueTurn) ObserveFrameDispatchRejection(frame *FrameDispatch, in OpaqueStateRejectionInput, legacyVersion int, legacy bool) {
	var seq int
	if frame != nil && frame.rec == t.recorder {
		seq = frame.Seq()
		if len(frame.body) <= MaxOpaqueShadowDispatchBytes {
			in.registeredDispatch = frame.Sent()
			if !in.registeredDispatch.IsZero() {
				in.DispatchBody, in.DispatchRoot = frame.body, in.registeredDispatch.Root()
			}
		}
	}
	t.ObserveOpaqueStateRejection(in, opaquestate.SeqRef(seq), legacyVersion, legacy, "", "")
}

func (q *opaqueClassifierQueue) offer(turn *OpaqueTurn, in OpaqueStateRejectionInput, seq opaquestate.SeqRef, legacyVersion int, legacy bool, host, retryAfter string) {
	rec := turn.recorder
	q.submitted.Add(1)
	pending, reserved := false, false
	defer func() {
		if recover() != nil {
			CountOpaqueClassifierPanic()
			q.admissionPanic.Add(1)
			rec.DropClassifierObservation()
		}
		if pending {
			rec.FinishClassifierObservation()
		}
		if reserved {
			<-q.slots
		}
	}()
	select {
	case q.slots <- struct{}{}:
		reserved = true
	default:
		q.queueFull.Add(1)
		rec.DropClassifierObservation()
		return
	}
	if len(in.DispatchBody) > MaxOpaqueShadowDispatchBytes {
		in.DispatchBody = nil
		in.registeredDispatch = opaquestate.DispatchBody{}
	}
	arrived := time.Now()
	errorBytes := min(len(in.ErrorBody), opaquestate.MaxProjectedInput)
	if !q.allowBytes(arrived, max(1, errorBytes+len(in.DispatchBody)+opaqueMetadataBytes(in.RawSSEEvent)+opaqueMetadataBytes(host)+opaqueMetadataBytes(retryAfter))) {
		q.byteLimit.Add(1)
		rec.DropClassifierObservation()
		return
	}
	// Reserve pending before copying so a concurrent export sees the job.
	if !rec.BeginClassifierObservation() {
		q.turnLimit.Add(1)
		rec.DropClassifierObservation()
		return
	}
	pending = true
	in.Digester = turn.digester
	in.RawSSEEvent = boundedOpaqueMetadata(in.RawSSEEvent)
	in.errorBodyLength = len(in.ErrorBody)
	in.ErrorBody = bytes.Clone(in.ErrorBody[:errorBytes])
	if in.registeredDispatch.IsZero() {
		in.DispatchBody = bytes.Clone(in.DispatchBody)
	}
	job := opaqueClassifierJob{
		in: in, rec: rec, seq: seq, legacyVersion: legacyVersion, legacy: legacy, arrived: arrived,
		host: boundedOpaqueMetadata(host), retryAfter: boundedOpaqueMetadata(retryAfter),
	}
	// A held slot guarantees capacity including concurrent producers.
	q.jobs <- job
	q.enqueued.Add(1)
	pending, reserved = false, false
}

func opaqueMetadataBytes(value string) int {
	if len(value) > maxOpaqueMetadataBytes {
		return 0
	}
	return len(value)
}

func boundedOpaqueMetadata(value string) string {
	if len(value) > maxOpaqueMetadataBytes {
		return ""
	}
	return strings.Clone(value)
}

func (j *opaqueClassifierJob) run(q *opaqueClassifierQueue, classify func(OpaqueStateRejectionInput, opaquestate.DispatchBody) (OpaqueStateRejection, opaquestate.ErrorProjection, opaquestate.CategoryCounts)) {
	defer func() {
		if recover() != nil {
			CountOpaqueClassifierPanic()
			j.rec.DropClassifierObservation()
		}
	}()
	in := j.in
	if j.retryAfter != "" {
		header := http.Header{"Retry-After": []string{j.retryAfter}}
		if hint, ok := ParseUpstreamRecoveryHint(header, nil, j.arrived); ok {
			in.RetryAfterSeconds = min(86400, int((hint.Delay-1)/time.Second+1))
		}
	}
	sent := in.registeredDispatch
	if sent.IsZero() && len(in.DispatchBody) > 0 && j.seq > 0 {
		ctx := opaquestate.WithBinding(context.Background(), j)
		sent = opaquestate.DispatchedIn(ctx, int(j.seq), in.DispatchBody, in.root())
	}
	got, p, items := classify(in, sent)
	comparison := opaquestate.ClassifyDiff{
		Seq: j.seq, Platform: in.Platform, Carrier: in.Carrier, LegacyVersion: j.legacyVersion,
		PolicyVersion: opaqueClassifierPolicyVersion, LegacyTakeover: j.legacy,
		Takeover: got.Takeover, Kind: got.Kind, Family: got.Family, Form: got.Form,
		ClientRetry: got.ClientRetry, RetryAfterSeconds: got.RetryAfterSeconds,
	}
	var unknown *opaquestate.UnknownRejection
	if !got.Takeover && got.Kind == opaquestate.KindNone && opaqueUnknownKeywords(p.Keywords) {
		length, digest := p.Message.Length, p.Message.Digest
		if p.Message.Reason.IsZero() || p.Message.Reason == opaquestate.TextEmpty {
			length, digest = max(p.Length, in.errorBodyLength), p.Digest
		}
		unknown = &opaquestate.UnknownRejection{
			Seq: j.seq, Platform: in.Platform, Carrier: in.Carrier, HTTPStatus: in.HTTPStatus,
			StreamStatus: in.StreamStatus, Code: p.Code, CodeLength: p.CodeLength, CodeDigest: p.CodeDigest,
			Keywords: p.Keywords, MessageLen: length, MessageHash: digest,
			BodyPrefix:   p.Message.Reason.IsZero() || p.Message.Reason == opaquestate.TextEmpty,
			UpstreamHost: opaqueClassifierHost(j.host), Items: items,
		}
	}
	if !j.rec.RecordClassifierObservation(comparison, unknown) {
		q.late.Add(1)
	}
}

func opaqueClassifierHost(host string) opaquestate.Digest {
	if host == "" {
		return opaquestate.Digest{}
	}
	return opaquestate.Sum(opaquestate.DomainUpstreamHost, opaquestate.StringPart(host))
}

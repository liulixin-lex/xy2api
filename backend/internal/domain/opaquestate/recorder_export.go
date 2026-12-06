package opaquestate

import "encoding/json"

// Export makes the record final and returns it, in one critical section:
// the caps and checks below are applied, the recorder is sealed (every
// later write is dropped and counted, WritesAfterSeal), and the sealed
// snapshot and its JSON are taken, all under the recorder's lock, so no
// write can land between the check and the seal. An empty record is sealed
// and returns a zero Snapshot and nil JSON. Exporting again returns the same
// record. Persistence, logs and metrics read the returned value.
//
// Applied at the first export (or Seal) of a non-empty record:
//
//   - The request-level terminal is held to the delivery evidence of the
//     last dispatch (the highest sequence number issued, which must have its
//     entry): an outcome of completed needs that dispatch's delivery to be
//     completed, failed_after_output needs it to show at least semantic
//     output; otherwise the outcome is unknown. A request-level delivery
//     stronger than that dispatch's delivery is lowered to it, or to
//     unknown when there is no such dispatch or it established no delivery
//     (none or not recorded). Every
//     other field of the terminal (its action, behavior, rule version, the
//     statuses, child) is kept: only what the dispatches do not back is
//     lowered. A terminal recorded first by any writer is capped the same
//     way.
//   - Every action must point at a dispatch that recorded a classified
//     rejection (a repair always has the refusal that triggered it);
//     otherwise the whole record is unknown.
//   - A record without a session source says unknown: its entry did not
//     report which branch chose the session key.
func (r *Recorder) Export() (Snapshot, []byte, error) {
	return r.ExportWithShadows(nil)
}

// ExportWithShadows derives shadows from the final, capped snapshot while
// holding the recorder's export lock. The callback can only return shadows
// to append; every other field it observes has already been finalized. It
// must not call methods on this recorder.
func (r *Recorder) ExportWithShadows(derive func(Snapshot) []Shadow) (Snapshot, []byte, error) {
	if r == nil {
		return Snapshot{}, nil, nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	wasSealed := r.sealed
	if r.finalizeLocked() {
		return Snapshot{}, nil, nil
	}
	if !wasSealed && derive != nil {
		for _, shadow := range derive(r.snapshotLocked()) {
			r.recordShadowLocked(shadow)
		}
	}
	snap := r.snapshotLocked()
	raw, err := json.Marshal(snap)
	if err != nil {
		return Snapshot{}, nil, err
	}
	return snap, raw, nil
}

// finalizeLocked applies the export's caps and checks to a record not yet
// sealed and seals it; it reports whether the record is empty (nothing to
// export). The caller holds r.mu.
func (r *Recorder) finalizeLocked() (empty bool) {
	r.closeClassifierObservationsLocked()
	empty = r.emptyLocked()
	if r.sealed {
		return empty
	}
	r.sealed = true
	if empty {
		return true
	}
	if r.session.IsZero() {
		r.session = SessionUnknown
	}
	if !r.repairsHaveTriggersLocked() {
		r.unknown = true
	}
	r.capFinalLocked()
	return false
}

// repairsHaveTriggersLocked reports whether every action points at a
// dispatch that recorded a classified rejection.
func (r *Recorder) repairsHaveTriggersLocked() bool {
	for _, a := range r.actions {
		if a.TriggerSeq <= 0 {
			return false
		}
		found := false
		for _, rej := range r.rejections {
			if rej.Seq == a.TriggerSeq && !rej.Kind.IsZero() && rej.Kind != KindNone {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}

// deliveryRank orders deliveries by how much they claim reached the client;
// zero (not established) ranks with none.
func deliveryRank(d Delivery) int {
	switch d {
	case DeliveryHeadersCommitted:
		return 1
	case DeliverySemanticOutput:
		return 2
	case DeliveryCompleted:
		return 3
	}
	return 0
}

// capFinalLocked holds the request-level terminal to the last dispatch's
// delivery evidence (see Export).
func (r *Recorder) capFinalLocked() {
	f := r.final
	if f == nil {
		return
	}
	var evidence Delivery
	if last := r.dispatchLocked(r.nextSeq); last != nil {
		evidence = last.Delivery
	}
	switch f.Outcome {
	case FinalCompleted:
		if evidence != DeliveryCompleted {
			f.Outcome = FinalUnknown
		}
	case FinalFailedAfterOutput:
		if deliveryRank(evidence) < deliveryRank(DeliverySemanticOutput) {
			f.Outcome = FinalUnknown
		}
	}
	if !f.Delivery.IsZero() && deliveryRank(f.Delivery) > deliveryRank(evidence) {
		// What the dispatch did establish is kept; nothing established is
		// unknown.
		if deliveryRank(evidence) > 0 {
			f.Delivery = evidence
		} else {
			f.Delivery = Delivery{}
		}
	}
}

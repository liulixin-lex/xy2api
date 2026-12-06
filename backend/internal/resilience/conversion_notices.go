package resilience

import (
	"context"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
)

// RecordConversionNotices records ordered, unique field/action pairs. A
// conversion of the request is also noted on the body the current account
// attempt is preparing (the dispatch that will carry it); response fields
// stay request-level. Callers record a request conversion before that body
// is built; one learned only after the send uses RecordSentConversionNotices.
func RecordConversionNotices(ctx context.Context, notices ...apicompat.ConversionNotice) {
	noteDispatchConversions(ctx, notices)
	RecordSentConversionNotices(ctx, notices...)
}

// RecordSentConversionNotices records request-level notices only: for a
// conversion confirmed after its body was sent, whose dispatch noted it
// when the body was rewritten (DispatchPlan.Rewritten).
func RecordSentConversionNotices(ctx context.Context, notices ...apicompat.ConversionNotice) {
	s := StateFrom(ctx)
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gatewayRecord != nil && s.gatewayRecord.final != nil {
		return
	}
	for _, n := range notices {
		if strings.TrimSpace(n.Field) == "" {
			continue
		}
		switch n.Action {
		case "omit", "map", "default":
		default:
			continue
		}
		duplicate := false
		for _, old := range s.conversionNotices {
			if old == n {
				duplicate = true
				break
			}
		}
		if !duplicate {
			s.conversionNotices = append(s.conversionNotices, n)
		}
	}
}

func SnapshotConversionNotices(ctx context.Context) []apicompat.ConversionNotice {
	s := StateFrom(ctx)
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]apicompat.ConversionNotice(nil), s.conversionNotices...)
}

// responseConvFields are the conversion fields of a response (what the
// client received); they never belong to a dispatch body.
var responseConvFields = []opaquestate.ConvField{opaquestate.ConvFieldFinishReason, opaquestate.ConvFieldStopReason,
	opaquestate.ConvFieldStatus, opaquestate.ConvFieldIncompleteReason, opaquestate.ConvFieldChoiceMessageContent,
	opaquestate.ConvFieldChoiceDeltaContent, opaquestate.ConvFieldCandidateFinishReason}

// noteDispatchConversions notes the request conversions on the next body
// of the attempt running with ctx (none outside an attempt).
func noteDispatchConversions(ctx context.Context, notices []apicompat.ConversionNotice) {
	defer func() {
		if recover() != nil {
			noteOpaqueObservationFault(opaqueFaultConversion)
		}
	}()
	slot := DispatchSlotFrom(ctx)
	if slot == nil {
		return
	}
	for _, n := range notices {
		field := strings.TrimSpace(n.Field)
		if field == "" || n.Action != "omit" && n.Action != "map" && n.Action != "default" {
			continue // the request-level list refuses these too
		}
		c, ok := opaquestate.ConversionFromNotice(field, n.Action)
		if !ok || isResponseConvField(c.Field()) {
			continue
		}
		slot.NoteConversion(c)
	}
}

func isResponseConvField(f opaquestate.ConvField) bool {
	for _, r := range responseConvFields {
		if f == r {
			return true
		}
	}
	return false
}

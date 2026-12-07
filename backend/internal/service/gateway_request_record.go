package service

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"net/http"
	"time"

	"github.com/liulixin-lex/xy2api/internal/pkg/usagestats"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// GatewayUnbilledRequest belongs here only when no billing task was arranged.
// RequestID is the gateway UUID, never a billing or client correlation key.
type GatewayUnbilledRequest struct {
	// CollabObservation is internal accounting metadata; only the admin DTO exposes it.
	CollabObservation  json.RawMessage `json:"collab_observation,omitempty"`
	OpaqueState        json.RawMessage `json:"opaque_state,omitempty"`
	ProfitBasis        json.RawMessage
	DispatchPhases     json.RawMessage
	RequestScope       resilience.GatewayRequestScope
	ConversionNotices  []apicompat.ConversionNotice `json:"degradations,omitempty"`
	UsageObserved      *bool
	UsageSource        *string
	TerminalEventSeen  *bool
	TerminalEventValid *bool
	ResponseBodyType   *string

	ID                  int64
	RequestID           string
	CreatedAt           time.Time
	UserID              int64
	APIKeyID            int64
	GroupID             *int64
	AccountID           *int64
	Platform            string
	Model               string
	Stream              bool
	RequestType         *int16
	Result              int16
	ErrorClass          string
	HTTPStatus          *int
	Switches            int16
	Fallback            bool
	Takeover            bool
	FirstOutputMs       *int
	DurationMs          int
	InputTokens         *int
	CacheReadTokens     *int
	CacheCreationTokens *int
}

// GatewayRequestRepository extends the existing usage repository without
// changing the financial/user-side repository contract.
type GatewayRequestRepository interface {
	CreateUnbilledRequest(context.Context, *GatewayUnbilledRequest) error
	GroupLast60(context.Context, []int64, time.Time) (map[int64]usagestats.GroupLast60, error)
}

func (s *UsageService) GroupLast60(ctx context.Context, groupIDs []int64, at time.Time) (map[int64]usagestats.GroupLast60, error) {
	repo, ok := s.usageRepo.(GatewayRequestRepository)
	if !ok {
		return nil, fmt.Errorf("gateway request repository unavailable")
	}
	return repo.GroupLast60(ctx, groupIDs, at)
}

func applyGatewayRequestMetadata(ctx context.Context, row *UsageLog) {
	meta := resilience.GatewayRequestMetadataFromContext(ctx)
	if meta == nil || row == nil {
		return
	}
	row.GatewayRequestID, row.Result, row.Switches = &meta.RequestID, &meta.Result, &meta.Switches
	row.Fallback, row.Takeover = &meta.Fallback, &meta.Takeover
	row.EndToEndFirstOutputMs = meta.FirstOutputMs
	row.RequestScope = meta.RequestScope
	row.UsageObserved = cloneUsageFactValue(meta.UsageObserved)
	row.UsageSource = cloneUsageFactValue(meta.UsageSource)
	row.TerminalEventSeen = cloneUsageFactValue(meta.TerminalEventSeen)
	row.TerminalEventValid = cloneUsageFactValue(meta.TerminalEventValid)
	row.ResponseBodyType = cloneUsageFactValue(meta.ResponseBodyType)
	row.ProfitBasis = marshalProfitBasis(meta.ProfitBasis)
	row.CollabObservation = resilience.NormalizeCollabObservationJSON(meta.CollabObservation)
	row.ConversionNotices = copyConversionNotices(meta.ConversionNotices)
}

// applyGatewayOpaqueState puts the turn's opaque-state record on the usage
// row billing is about to write. Billing owns the turn's export: it calls
// this once its row is decided (after the undelivered waiver, which may
// still hand the row to the unbilled tail), so the record is exported, and
// its recorder sealed, with the row's own terminal facts.
func applyGatewayOpaqueState(ctx context.Context, row *UsageLog) {
	meta := resilience.GatewayRequestMetadataFromContext(ctx)
	if meta == nil || row == nil {
		return
	}
	row.OpaqueState = meta.ExportOpaqueState()
}

func createUnbilledGatewayRequest(ctx context.Context, repo UsageLogRepository, row *GatewayUnbilledRequest) error {
	store, ok := repo.(GatewayRequestRepository)
	if !ok {
		return fmt.Errorf("gateway request repository unavailable")
	}
	return store.CreateUnbilledRequest(ctx, row)
}

func (s *GatewayService) RecordUnbilledGatewayRequest(ctx context.Context, row *GatewayUnbilledRequest) error {
	return createUnbilledGatewayRequest(ctx, s.usageLogRepo, row)
}

func (s *OpenAIGatewayService) RecordUnbilledGatewayRequest(ctx context.Context, row *GatewayUnbilledRequest) error {
	return createUnbilledGatewayRequest(ctx, s.usageLogRepo, row)
}

// RecordGatewayRequestWriteFailure is exposed by the existing operations metric window.
func RecordGatewayRequestWriteFailure() { resilience.Count("gateway_unbilled_write_failure", 0, 0, "") }

// RecordGatewayHTTPAttemptResult records an actual failed send, never merely a
// second send. Body/stream failures are recorded by forwarding terminal hooks.
func RecordGatewayHTTPAttemptResult(ctx context.Context, response *http.Response, err error) {
	if err == nil && response != nil && response.StatusCode < 400 {
		return
	}
	status := 0
	if response != nil {
		status = response.StatusCode
	}
	detail := string(classifyUpstreamOutcome(resilience.Outcome{StatusCode: status, Err: err}).Category)
	resilience.StateFrom(ctx).NoteGatewayAttempt(false, detail, nil, nil, nil)
}

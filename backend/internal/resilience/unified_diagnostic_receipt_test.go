//go:build unit

package resilience

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/stretchr/testify/require"
)

type diagnosticReceiptRoundTripper func(*http.Request) (*http.Response, error)

func (f diagnosticReceiptRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func diagnosticReceiptCatalog(t *testing.T, tools string) *apicompat.CatalogState {
	t.Helper()
	catalog, err := apicompat.CompileCatalog(apicompat.CatalogBinding{
		Scope:     "synthetic/group/route",
		Semantics: apicompat.CatalogSnapshot,
		Events: []apicompat.CatalogEvent{{
			ID: "snapshot", Sequence: 1, Action: apicompat.CatalogReplace,
			Tools: json.RawMessage(tools),
		}},
		Authorize: func([]string, string, string) bool { return true },
	})
	require.NoError(t, err)
	return catalog
}

func diagnosticReceiptToolOrder(reverse bool) string {
	alpha := `{"type":"function","name":"alpha","description":"PRIVATE_ARGUMENT_SECRET","parameters":{"type":"object"}}`
	beta := `{"type":"custom","name":"beta","format":{"type":"grammar","definition":"PRIVATE_GRAMMAR_SECRET"}}`
	if reverse {
		return "[" + beta + "," + alpha + "]"
	}
	return "[" + alpha + "," + beta + "]"
}

func diagnosticReceiptContext(t *testing.T, version uint32, tenant int64) (*RequestState, context.Context, chan DiagnosticReceipt, func()) {
	t.Helper()
	queue := make(chan DiagnosticReceipt, 32)
	stop := StartDiagnosticReceipts(version, []byte(strings.Repeat("K", 32)), queue)
	state := NewRequestState()
	state.EnableGatewayRequest(time.Now())
	state.BindDiagnosticTenant(tenant)
	return state, WithRequestState(context.Background(), state), queue, stop
}

func diagnosticReceiptAttempt(t *testing.T, state *RequestState, ctx context.Context, transport http.RoundTripper, accountID int64) {
	t.Helper()
	state.NoteGatewaySend(accountID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://fixture.invalid/v1/chat/completions", strings.NewReader("PRIVATE_REQUEST_BODY"))
	require.NoError(t, err)
	response, err := (&http.Client{Transport: transport}).Do(req)
	require.NoError(t, err)
	require.NoError(t, response.Body.Close())
	require.True(t, state.SetGatewayResponseFacts(accountID, true, true, "upstream_sse_progressive", true, true, "sse"))
}

func TestDiagnosticReceiptRealAttemptsTenantIsolationRotationAndRedaction(t *testing.T) {
	firstCatalog := diagnosticReceiptCatalog(t, diagnosticReceiptToolOrder(false))
	reorderedCatalog := diagnosticReceiptCatalog(t, diagnosticReceiptToolOrder(true))
	require.Equal(t, firstCatalog.SetDigest(), reorderedCatalog.SetDigest())
	require.NotEqual(t, firstCatalog.Revision(), reorderedCatalog.Revision())

	state, ctx, firstQueue, stopFirst := diagnosticReceiptContext(t, 3, 41)
	defer stopFirst()
	ctx = WithDiagnosticCatalog(ctx, firstCatalog)
	var physicalSends int
	transport := ObserveDispatchTransport(diagnosticReceiptRoundTripper(func(req *http.Request) (*http.Response, error) {
		physicalSends++
		return &http.Response{StatusCode: http.StatusOK, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("ok")), Request: req}, nil
	}), "direct")
	diagnosticReceiptAttempt(t, state, ctx, transport, 71)

	ctx = WithDiagnosticCatalog(ctx, reorderedCatalog)
	diagnosticReceiptAttempt(t, state, ctx, transport, 71)
	require.Equal(t, 2, physicalSends)

	firstReceipts := drainDiagnosticReceipts(firstQueue)
	var dispatches, facts []DiagnosticReceipt
	for _, receipt := range firstReceipts {
		switch receipt.Stage {
		case "dispatch":
			dispatches = append(dispatches, receipt)
		case "facts":
			facts = append(facts, receipt)
		}
	}
	require.Len(t, dispatches, 2)
	require.Len(t, facts, 2)
	require.EqualValues(t, 1, dispatches[0].Attempt)
	require.EqualValues(t, 2, dispatches[1].Attempt)
	require.NotEqual(t, dispatches[0].Sequence, dispatches[1].Sequence, "ordering changes the sequence HMAC")
	require.Equal(t, dispatches[0].Set, dispatches[1].Set, "the final semantic set is order-independent")
	require.Equal(t, "usage_observed_terminal_valid", facts[0].Rule)
	require.Equal(t, "upstream_sse_progressive", facts[0].Source)
	require.Equal(t, dispatches[0].Trace, dispatches[1].Trace)

	otherState, otherCtx, otherQueue, stopOther := diagnosticReceiptContext(t, 3, 42)
	defer stopOther()
	otherCtx = WithDiagnosticCatalog(otherCtx, firstCatalog)
	otherTransport := ObserveDispatchTransport(diagnosticReceiptRoundTripper(func(req *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusOK, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("ok")), Request: req}, nil
	}), "direct")
	diagnosticReceiptAttempt(t, otherState, otherCtx, otherTransport, 71)
	otherDispatches := receiptsForStage(drainDiagnosticReceipts(otherQueue), "dispatch")
	require.Len(t, otherDispatches, 1)
	require.NotEqual(t, dispatches[0].Trace, otherDispatches[0].Trace)
	require.NotEqual(t, dispatches[0].Sequence, otherDispatches[0].Sequence)
	require.NotEqual(t, dispatches[0].Set, otherDispatches[0].Set)

	stopFirst()
	rotatedQueue := make(chan DiagnosticReceipt, 8)
	stopRotated := StartDiagnosticReceipts(4, []byte(strings.Repeat("R", 32)), rotatedQueue)
	defer stopRotated()
	rotatedState := NewRequestState()
	rotatedState.EnableGatewayRequest(time.Now())
	rotatedState.BindDiagnosticTenant(41)
	rotatedCtx := WithRequestState(context.Background(), rotatedState)
	rotatedCtx = WithDiagnosticCatalog(rotatedCtx, firstCatalog)
	rotatedTransport := ObserveDispatchTransport(diagnosticReceiptRoundTripper(func(req *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusOK, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("ok")), Request: req}, nil
	}), "direct")
	diagnosticReceiptAttempt(t, rotatedState, rotatedCtx, rotatedTransport, 71)
	rotated := receiptsForStage(drainDiagnosticReceipts(rotatedQueue), "dispatch")
	require.Len(t, rotated, 1)
	require.EqualValues(t, 4, rotated[0].KeyVersion)
	require.NotEqual(t, dispatches[0].Sequence, rotated[0].Sequence)
	require.NotEqual(t, dispatches[0].Set, rotated[0].Set)

	encoded, err := json.Marshal(firstReceipts)
	require.NoError(t, err)
	for _, private := range []string{"PRIVATE_ARGUMENT_SECRET", "PRIVATE_GRAMMAR_SECRET", "PRIVATE_REQUEST_BODY", "tenant=41", "alpha", "beta"} {
		require.NotContains(t, string(encoded), private)
	}
}

func drainDiagnosticReceipts(queue <-chan DiagnosticReceipt) []DiagnosticReceipt {
	var receipts []DiagnosticReceipt
	for {
		select {
		case receipt := <-queue:
			receipts = append(receipts, receipt)
		default:
			return receipts
		}
	}
}

func receiptsForStage(receipts []DiagnosticReceipt, stage string) []DiagnosticReceipt {
	var matching []DiagnosticReceipt
	for _, receipt := range receipts {
		if receipt.Stage == stage {
			matching = append(matching, receipt)
		}
	}
	return matching
}

func TestDiagnosticReceiptUnavailableOrBrokenSinkDoesNotBlockFacts(t *testing.T) {
	t.Run("missing_key", func(t *testing.T) {
		StartDiagnosticReceipts(0, nil, nil)
		state := NewRequestState()
		state.EnableGatewayRequest(time.Now())
		state.BindDiagnosticTenant(41)
		state.NoteGatewaySend(71)
		state.NoteDispatch(time.Now(), "direct")
		require.True(t, state.SetGatewayResponseFacts(71, true, true, "upstream_json", false, false, "json"))
		require.EqualValues(t, 1, *state.Timing().DispatchCount)
	})

	t.Run("closed_sink", func(t *testing.T) {
		queue := make(chan DiagnosticReceipt, 1)
		close(queue)
		stop := StartDiagnosticReceipts(3, []byte(strings.Repeat("K", 32)), queue)
		defer stop()
		state := NewRequestState()
		state.EnableGatewayRequest(time.Now())
		state.BindDiagnosticTenant(41)
		state.NoteGatewaySend(71)
		state.NoteDispatch(time.Now(), "direct")
		require.True(t, state.SetGatewayResponseFacts(71, true, true, "upstream_json", false, false, "json"))
		require.EqualValues(t, 1, *state.Timing().DispatchCount)
	})
}

func TestDiagnosticReceiptCatalogIsScopedToEachPhysicalAttempt(t *testing.T) {
	catalog := diagnosticReceiptCatalog(t, diagnosticReceiptToolOrder(false))

	t.Run("missing_context_clears_previous_catalog", func(t *testing.T) {
		state, bareContext, queue, stop := diagnosticReceiptContext(t, 8, 90)
		defer stop()
		withCatalog := WithDiagnosticCatalog(bareContext, catalog)
		transport := ObserveDispatchTransport(diagnosticReceiptRoundTripper(func(req *http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: http.StatusOK, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("ok")), Request: req}, nil
		}), "direct")

		diagnosticReceiptAttempt(t, state, withCatalog, transport, 72)
		// The second physical send has no plan-bearing request context. Its
		// receipt must not inherit the first attempt's catalog fingerprint.
		diagnosticReceiptAttempt(t, state, bareContext, transport, 72)

		dispatches := receiptsForStage(drainDiagnosticReceipts(queue), "dispatch")
		require.Len(t, dispatches, 2)
		require.EqualValues(t, 1, dispatches[0].Attempt)
		require.EqualValues(t, 2, dispatches[1].Attempt)
		require.NotEmpty(t, dispatches[0].Sequence)
		require.NotEmpty(t, dispatches[0].Set)
		require.Empty(t, dispatches[1].Sequence)
		require.Empty(t, dispatches[1].Set)
	})

	t.Run("same_context_reuses_only_its_fingerprints", func(t *testing.T) {
		state, ctx, queue, stop := diagnosticReceiptContext(t, 8, 91)
		defer stop()
		ctx = WithDiagnosticCatalog(ctx, catalog)
		transport := ObserveDispatchTransport(diagnosticReceiptRoundTripper(func(req *http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: http.StatusOK, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("ok")), Request: req}, nil
		}), "direct")
		diagnosticReceiptAttempt(t, state, ctx, transport, 73)
		diagnosticReceiptAttempt(t, state, ctx, transport, 73)

		dispatches := receiptsForStage(drainDiagnosticReceipts(queue), "dispatch")
		require.Len(t, dispatches, 2)
		require.EqualValues(t, 1, dispatches[0].Attempt)
		require.EqualValues(t, 2, dispatches[1].Attempt)
		require.Equal(t, dispatches[0].Sequence, dispatches[1].Sequence)
		require.Equal(t, dispatches[0].Set, dispatches[1].Set)
	})
}

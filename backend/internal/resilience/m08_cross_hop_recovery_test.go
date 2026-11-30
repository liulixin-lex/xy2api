package resilience

import (
	"context"
	"github.com/stretchr/testify/require"
	"net/http/httptest"
	"testing"
	"time"
)

func TestM08NoPublicReplayProof(t *testing.T) {
	scope := CrossHopReplayScope{AccountID: 17, Owner: "xcpa", AttemptID: "test", RequestDigest: [32]byte{1}, Deadline: time.Now().Add(time.Second)}
	req := httptest.NewRequest("POST", "/v1/responses", nil)
	req.Header.Set("X-XCPA-Phase", "not_accepted")
	require.False(t, ReserveCrossHopReplay(req.Context(), nil, scope, false))
	ctx, cancel := context.WithCancel(req.Context())
	cancel()
	require.False(t, ReserveCrossHopReplay(ctx, nil, scope, false))
	require.False(t, ReserveCrossHopReplay(req.Context(), nil, scope, true))
}

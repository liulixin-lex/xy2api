//go:build unit

package handler

import (
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestChildTaskResponses(t *testing.T) {
	collabSafetyReplay(t)
	mode := resilience.CurrentTaskFail
	cfg := resilience.Defaults()
	cfg.EncryptedState.GroupOverrides = map[int64]resilience.EncryptedStateOverride{1: {CurrentTaskOnReject: &mode}}
	c := collabSafetyCase(t, "single_attempt_task/pass_false/stream_false/attempts_4")
	c.Identity = "child"
	c.PreOutputSeconds, c.FirstOutputSeconds = 240, 90
	for _, pass := range []bool{false, true} {
		c.Passthrough = pass
		for _, form := range []string{"http", "sse"} {
			c.Form = form
			got := runCollaborationReplay(t, c, cfg).Turns[0]
			require.Equal(t, http.StatusBadRequest, got.Status, "%+v", got)
			require.Equal(t, "encrypted_content_rejected", got.Code)
			require.Len(t, got.Sends, 1)
			require.Empty(t, got.Avoidance)
			require.Empty(t, got.TerminalEffects)
			require.Empty(t, got.RateLimited)
			require.Empty(t, got.Learning)
		}
	}
	observeOriginalReplay(t, nil)
	cfg.EncryptedState.CollabLosslessSend = resilience.CollabLosslessSendOn
	c.Passthrough, c.Stream, c.Form, c.Second = false, false, "http", nil
	got := runCollaborationReplay(t, c, cfg).Turns[0]
	require.True(t, got.Success, "%+v", got)
	require.Len(t, got.Sends, 2)
	require.True(t, got.Sends[1].Optional)
	require.Equal(t, got.Sends[0].Items, got.Sends[1].Items)
	require.Equal(t, []string{"second"}, got.UsageAccounts)
}
func TestChildTaskHeartbeatTerminalOnce(t *testing.T) {
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	ctx := budgetCtx(t, resilience.KindText, 1)
	st := resilience.StateFrom(ctx)
	turn := st.StartOpaqueTurn(1, resilience.OpaqueIngress{Platform: opaquestate.PlatformOpenAI})
	ctx = resilience.WithOpaqueTurn(ctx, turn)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(ctx)
	service.InstallDeliveryTracking(c, time.Now())
	c.Header("Content-Type", "text/event-stream")
	n, err := c.Writer.WriteString(": heartbeat\n\n")
	require.NoError(t, err)
	service.NoteDeliveryHeartbeat(c, n)
	c.Writer.Flush()
	end := &service.OpenAIM3TaskRejection{}
	require.True(t, finishOpenAIM3TaskRejection(c, nil, end, nil))
	require.False(t, end.Write(c))
	require.Equal(t, 1, strings.Count(rec.Body.String(), "event: response.failed"))
	require.Contains(t, rec.Body.String(), "encrypted_content_rejected")
	require.Contains(t, rec.Body.String(), "重新派发")
	snap := turn.OpaqueRecorder().Snapshot()
	require.True(t, snap.Final.Child)
	require.Equal(t, opaquestate.ActionCurrentTaskRefused, snap.Final.Action)
	require.Len(t, snap.Actions, 1)
}

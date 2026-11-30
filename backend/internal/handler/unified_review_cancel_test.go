//go:build unit

package handler

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const (
	unifiedReviewCreated = "data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_review\",\"status\":\"in_progress\"}}\n\n"
	unifiedReviewUsage   = "data: {\"type\":\"response.usage\",\"usage\":{\"input_tokens\":11,\"output_tokens\":2}}\n\n"
	unifiedReviewDelta   = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"hello\"}\n\n"
)

type unifiedReviewGatedBody struct {
	frames      [][]byte
	index       int
	ready       chan struct{}
	release     chan struct{}
	readyOnce   sync.Once
	releaseOnce sync.Once
}

func newUnifiedReviewGatedBody(frames ...string) *unifiedReviewGatedBody {
	body := &unifiedReviewGatedBody{ready: make(chan struct{}), release: make(chan struct{})}
	for _, frame := range frames {
		body.frames = append(body.frames, []byte(frame))
	}
	return body
}

func (b *unifiedReviewGatedBody) Read(p []byte) (int, error) {
	if b.index < len(b.frames) {
		frame := b.frames[b.index]
		n := copy(p, frame)
		b.frames[b.index] = frame[n:]
		if len(b.frames[b.index]) == 0 {
			b.index++
		}
		return n, nil
	}
	b.readyOnce.Do(func() { close(b.ready) })
	<-b.release
	return 0, io.ErrClosedPipe
}

func (b *unifiedReviewGatedBody) Close() error {
	b.releaseOnce.Do(func() { close(b.release) })
	return nil
}

type unifiedReviewHTTPUpstream struct {
	ptUsageUpstream
	calls int
}

func (u *unifiedReviewHTTPUpstream) Do(req *http.Request, proxy string, accountID int64, concurrency int) (*http.Response, error) {
	u.calls++
	resilience.StateFrom(req.Context()).NoteDispatch(time.Now(), "direct")
	service.RecordOpsUpstreamSendBoundary(req.Context(), accountID)
	resp, err := u.ptUsageUpstream.Do(req, proxy, accountID, concurrency)
	service.RecordGatewayHTTPAttemptResult(req.Context(), resp, err)
	return resp, err
}

type unifiedReviewFailWriter struct {
	*httptest.ResponseRecorder
	failed bool
}

func (w *unifiedReviewFailWriter) Write(p []byte) (int, error) {
	w.failed = true
	return 0, io.ErrClosedPipe
}

func (w *unifiedReviewFailWriter) WriteString(s string) (int, error) {
	return w.Write([]byte(s))
}

func unifiedReviewServeResponses(h *OpenAIGatewayHandler, ctx context.Context, writer http.ResponseWriter) (*resilience.RequestState, bool) {
	groupID := int64(911)
	key := &service.APIKey{ID: 912, UserID: 913, GroupID: &groupID,
		User:  &service.User{ID: 913, Status: service.StatusActive},
		Group: &service.Group{ID: groupID, Platform: service.PlatformOpenAI, Status: service.StatusActive},
	}
	router := gin.New()
	router.Use(middleware.ClientRequestID())
	var state *resilience.RequestState
	var deliveryFailed bool
	router.POST("/v1/responses", func(c *gin.Context) {
		state = resilience.StateFrom(c.Request.Context())
		c.Set(string(middleware.ContextKeyAPIKey), key)
		c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: key.User.ID, Concurrency: 1})
		h.Responses(c)
		deliveryFailed = service.GatewayDeliveryFailed(c)
	})
	req := httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(`{"model":"gpt-5.4","input":"hi","stream":true}`)).WithContext(ctx)
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(writer, req)
	return state, deliveryFailed
}

func TestUnifiedReviewNativeProgressiveUsageSurvivesCancelBeforeSemanticOutput(t *testing.T) {
	gin.SetMode(gin.TestMode)
	withHandlerResilience(t, nil)
	for _, tc := range []struct {
		name   string
		cancel bool
	}{
		{name: "client_cancel", cancel: true},
		{name: "downstream_write_error", cancel: false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo := &requestRecordRepo{}
			frames := []string{unifiedReviewCreated, unifiedReviewUsage}
			if !tc.cancel {
				frames = append(frames, unifiedReviewDelta)
			}
			body := newUnifiedReviewGatedBody(frames...)
			upstream := &unifiedReviewHTTPUpstream{ptUsageUpstream: ptUsageUpstream{body: func() io.ReadCloser { return body }}}
			h := newResponsesUsageHandler(t, repo, upstream, 0, false)
			clientCtx, cancel := context.WithCancel(context.Background())
			defer cancel()
			writer := &unifiedReviewFailWriter{ResponseRecorder: httptest.NewRecorder()}
			type result struct {
				state          *resilience.RequestState
				deliveryFailed bool
			}
			finished := make(chan result, 1)
			go func() {
				state, deliveryFailed := unifiedReviewServeResponses(h, clientCtx, writer)
				finished <- result{state: state, deliveryFailed: deliveryFailed}
			}()
			select {
			case <-body.ready:
			case <-time.After(3 * time.Second):
				t.Fatal("Responses reader did not reach the post-usage read boundary")
			}
			if tc.cancel {
				cancel()
			} else {
				// The delta has been parsed and the writer has failed before the
				// gated reader reaches this boundary. End the upstream drain.
				require.NoError(t, body.Close())
			}
			var got result
			select {
			case got = <-finished:
			case <-time.After(3 * time.Second):
				t.Fatal("Responses handler did not return after cancellation/write failure")
			}
			require.Equal(t, 1, upstream.calls, "the failed response is never resent")
			require.Empty(t, repo.bills, "zero semantic bytes produce no customer usage row")
			require.Len(t, repo.unbilled, 1)
			t.Logf("unbilled=%+v", *repo.unbilled[0])
			u, cost, billed := got.state.UndeliveredUsage()
			t.Logf("undelivered=%s cost=%g billed=%v", u, cost, billed)
			require.EqualValues(t, 11, gjson.GetBytes(u, "input_tokens").Int())
			require.EqualValues(t, 2, gjson.GetBytes(u, "output_tokens").Int())
			require.Positive(t, cost, "observed provider usage retains its cost estimate")
			require.False(t, billed)
			require.NotNil(t, repo.unbilled[0].UsageObserved)
			require.True(t, *repo.unbilled[0].UsageObserved)
			require.NotNil(t, repo.unbilled[0].UsageSource)
			require.Equal(t, "upstream_sse_progressive", *repo.unbilled[0].UsageSource)
			require.Zero(t, got.state.DeliveredBytes())
			if tc.cancel {
				require.ErrorIs(t, clientCtx.Err(), context.Canceled)
			} else {
				require.NoError(t, clientCtx.Err(), "write error does not require a canceled request context")
				require.True(t, writer.failed, "downstream writer returned io.ErrClosedPipe")
				require.True(t, got.deliveryFailed, "the handler's delivery wrapper observes the write error")
			}
		})
	}
}

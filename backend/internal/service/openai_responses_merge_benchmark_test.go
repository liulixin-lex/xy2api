//go:build unit

package service

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func BenchmarkBufferedResponsesLargeSSE(b *testing.B) {
	gin.SetMode(gin.TestMode)
	const messages, deltas, fixtureBytes = 400, 29, 2_922_671
	shortText, longText := strings.Repeat("a", 109), strings.Repeat("a", 110)
	var stream, items strings.Builder
	for i := range messages {
		id := fmt.Sprintf("msg_%03d", i)
		for j := range deltas {
			payload := shortText
			if i*deltas+j < 607 {
				payload = longText
			}
			fmt.Fprintf(&stream, "data: {\"type\":\"response.output_text.delta\",\"item_id\":%q,\"output_index\":%d,\"content_index\":0,\"sequence_number\":%d,\"delta\":%q}\n\n",
				id, i, j, payload)
		}
		item := fmt.Sprintf(`{"type":"message","id":%q,"role":"assistant","content":[{"type":"output_text","text":"final"}]}`, id)
		fmt.Fprintf(&stream, "data: {\"type\":\"response.output_item.done\",\"output_index\":%d,\"item\":%s}\n\n", i, item)
		if i > 0 {
			_ = items.WriteByte(',')
		}
		_, _ = items.WriteString(item)
	}
	fmt.Fprintf(&stream, "data: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_fixture\",\"status\":\"completed\",\"output\":[%s],\"usage\":{\"input_tokens\":2,\"output_tokens\":1,\"total_tokens\":3}}}\n\n", items.String())
	streamBody := stream.String()
	if len(streamBody) != fixtureBytes {
		b.Fatalf("fixture has %d bytes, want %d", len(streamBody), fixtureBytes)
	}
	svc := newCompactBridgeTestService()
	account := &Account{ID: 1, Type: AccountTypeAPIKey, Platform: PlatformOpenAI}
	b.SetBytes(int64(len(streamBody)))
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		resp := &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": {"text/event-stream"}},
			Body:       io.NopCloser(strings.NewReader(streamBody)),
		}
		if _, err := svc.handleNonStreamingResponse(context.Background(), resp, c, account, "fixture", "fixture"); err != nil {
			b.Fatal(err)
		}
	}
	b.StopTimer()
	b.ReportMetric(float64(len(streamBody)), "fixture-B")
}

package service

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestUnifiedNativeSignatureRejectionRecovery(t *testing.T) {
	body := []byte(`{"contents":[{"role":"model","parts":[{"functionCall":{"name":"f","args":{"serial":9007199254740993,"thoughtSignature":"business"}},"thoughtSignature":"original"}]},{"role":"user","parts":[{"functionResponse":{"name":"f","response":{"result":"already executed"}}}]}]}`)
	for _, tc := range []struct {
		name, refusal string
		repair        bool
	}{
		{"thought rejection", `{"error":{"message":"Corrupted thought signature."}}`, true},
		{"other parameter", `{"error":{"message":"unknown parameter topP"}}`, false},
		{"authentication signature", `{"error":{"message":"invalid authentication signature"}}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			upstream := &queuedHTTPUpstreamStub{responses: []*http.Response{
				{StatusCode: 400, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(tc.refusal))},
				{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(`{"candidates":[{"content":{"parts":[{"text":"ok"}]},"finishReason":"STOP"}]}`))},
			}}
			svc := &GeminiMessagesCompatService{cfg: &config.Config{}, httpUpstream: upstream}
			c, rec := newAntigravityCompatContext(http.MethodPost, "/v1beta/models/gemini-3.1-pro:generateContent", body)
			_, err := svc.ForwardNative(context.Background(), c, &Account{ID: 1, Platform: PlatformGemini, Type: AccountTypeAPIKey, Credentials: map[string]any{"api_key": "fixture"}}, "gemini-3.1-pro", "generateContent", false, body)
			if tc.repair {
				require.NoError(t, err)
				require.Equal(t, 200, rec.Code)
				require.Len(t, upstream.requestBodies, 2)
				require.Equal(t, geminiDummyThoughtSignature, gjson.GetBytes(upstream.requestBodies[1], "contents.0.parts.0.thoughtSignature").String())
			} else {
				require.Error(t, err)
				require.Equal(t, 400, rec.Code)
				require.Len(t, upstream.requestBodies, 1)
			}
			require.Equal(t, "original", gjson.GetBytes(upstream.requestBodies[0], "contents.0.parts.0.thoughtSignature").String())
			for _, sent := range upstream.requestBodies {
				require.Equal(t, "9007199254740993", gjson.GetBytes(sent, "contents.0.parts.0.functionCall.args.serial").Raw)
				require.Equal(t, "business", gjson.GetBytes(sent, "contents.0.parts.0.functionCall.args.thoughtSignature").String())
			}
		})
	}
}

func TestUnifiedNativeSignatureRepairIsIdempotent(t *testing.T) {
	body := []byte(`{"contents":[{"parts":[{"thoughtSignature":"original","text":""}]}]}`)
	rejection := []byte(`{"error":{"message":"Corrupted thought signature."}}`)
	got, changed := rejectedGeminiNativeSignatureRepair(body, rejection)
	require.True(t, changed)
	next, changed := rejectedGeminiNativeSignatureRepair(got, rejection)
	require.False(t, changed)
	require.Equal(t, got, next)
}

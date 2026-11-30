package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func imageUnifiedRequestContext(body []byte) (*gin.Context, *httptest.ResponseRecorder) {
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", bytes.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	return c, rec
}

func TestImageUnifiedEncodingMatrix(t *testing.T) {
	old, added := 0, 0
	for n := 1; n <= 12; n++ {
		plain := strings.Repeat("x", n)
		std := base64.StdEncoding.EncodeToString([]byte(plain))
		raw := strings.TrimRight(std, "=")
		for _, prefix := range []string{"", "data:image/png;base64,"} {
			for _, encoded := range []string{std, raw} {
				got := normalizeOpenAIImageBase64(prefix + encoded)
				require.Equal(t, std, got)
				if strings.HasSuffix(encoded, "=") {
					added++
				} else {
					old++
				}
			}
		}
	}
	require.Equal(t, 32, old)
	require.Equal(t, 16, added)
	for _, v := range []string{"!bad%base64", "A", "data:image/png;base64,!@#$", "eA=", "eA===", "eA==eA==", "===="} {
		require.Empty(t, normalizeOpenAIImageBase64(v))
	}
	t.Logf("encoding cases=48 legacy=%d newly accepted=%d unchanged canonical values", old, added)
}

func imageUnifiedPNGs(t *testing.T) map[int][]byte {
	t.Helper()
	out := map[int][]byte{}
	for width := 1; width <= 256 && len(out) < 3; width++ {
		pic := image.NewRGBA(image.Rect(0, 0, width, 2))
		pic.Set(0, 0, color.RGBA{R: 0x2c, G: 0x4a, B: 0xfe, A: 0xff})
		var buf bytes.Buffer
		require.NoError(t, png.Encode(&buf, pic))
		_, err := png.Decode(bytes.NewReader(buf.Bytes()))
		require.NoError(t, err)
		mod := buf.Len() % 3
		if _, ok := out[mod]; !ok {
			out[mod] = buf.Bytes()
		}
	}
	require.Len(t, out, 3)
	return out
}

func TestImageUnifiedForwardAndStore(t *testing.T) {
	for mod, data := range imageUnifiedPNGs(t) {
		for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding} {
			t.Run(fmt.Sprintf("mod%d_len%d", mod, enc.EncodedLen(len(data))), func(t *testing.T) {
				encoded := enc.EncodeToString(data)
				inline := "data:image/png;base64," + encoded
				resp, err := json.Marshal(map[string]any{"data": []map[string]string{{"url": inline}}})
				require.NoError(t, err)
				body := []byte("{\"model\":\"gpt-image-2\",\"prompt\":\"blue dot\",\"response_format\":\"b64_json\"}")
				c, rec := imageUnifiedRequestContext(body)
				up := &httpUpstreamRecorder{resp: b64BackfillImageResponse(200, "application/json", resp)}
				svc := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: up}
				parsed, err := svc.ParseOpenAIImagesRequest(c, body)
				require.NoError(t, err)
				result, err := svc.ForwardImages(t.Context(), c, b64BackfillAccount(true), body, parsed, "")
				require.NoError(t, err)
				require.Equal(t, 1, result.ImageCount)
				require.Len(t, up.requests, 1)
				got := gjson.Get(rec.Body.String(), "data.0.b64_json").String()
				want := base64.StdEncoding.EncodeToString(data)
				require.Equal(t, want, got)
				decoded, err := base64.StdEncoding.DecodeString(got)
				require.NoError(t, err)
				require.Equal(t, data, decoded)
				require.Equal(t, inline, gjson.Get(rec.Body.String(), "data.0.url").String())
				for _, field := range []string{"b64_json", "url"} {
					value := encoded
					if field == "url" {
						value = inline
					}
					item := map[string]json.RawMessage{field: json.RawMessage(fmt.Sprintf("%q", value))}
					u := NewImageResultUploader(&fakeImageStorage{}, "", int64(len(data)), nil)
					stored, ct, err := u.fetchImageBytes(t.Context(), item)
					require.NoError(t, err)
					require.Equal(t, data, stored)
					require.Equal(t, "image/png", ct)
					u.maxDownloadBytes--
					_, _, err = u.fetchImageBytes(t.Context(), item)
					require.ErrorContains(t, err, "exceeds")
				}
				t.Logf("PNG_bytes=%d mod3=%d b64_json=%s generation_calls=%d", len(data), mod, got, len(up.requests))
			})
		}
	}
}

func TestImageUnifiedAsyncAssetOutcome(t *testing.T) {
	for _, tc := range []struct {
		name, header string
		data         []byte
		ok           bool
	}{
		{"correct", "image/png", pngBytes, true}, {"missing", "", pngBytes, true}, {"conflict", "image/jpeg", pngBytes, true},
		{"nonimage", "image/jpeg", []byte("ordinary text"), false}, {"signature only", "image/png", pngBytes[:8], false}, {"truncated", "", pngBytes[:len(pngBytes)-6], false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			count := 0
			httpClient := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				require.Equal(t, http.MethodGet, r.Method)
				count++
				return b64BackfillImageResponse(200, tc.header, tc.data), nil
			})}
			store := &fakeImageStorage{}
			svc, _, _, _, _, _ := newV2ImageTaskService(t, NewImageResultUploader(store, "images/", 0, httpClient))
			owner := ImageTaskOwner{UserID: 1, APIKeyID: 2}
			task, err := svc.Create(t.Context(), owner)
			require.NoError(t, err)
			require.NoError(t, svc.Complete(t.Context(), task.ID, 200, json.RawMessage("{\"data\":[{\"url\":\"https://cdn.example/asset\"}]}")))
			got, err := svc.Get(t.Context(), owner, task.ID)
			require.NoError(t, err)
			if tc.ok {
				require.Equal(t, ImageTaskStatusCompleted, got.Status)
				require.Equal(t, 1, count)
				require.Len(t, store.saved, 1)
				s := store.saved[0]
				require.Equal(t, tc.data, s.data)
				require.Equal(t, "image/png", s.contentType)
				require.Equal(t, ".png", filepath.Ext(s.key))
				t.Logf("status=%s bytes=%d mime=%s key=%s", got.Status, len(s.data), s.contentType, s.key)
			} else {
				require.Equal(t, ImageTaskStatusFailed, got.Status)
				require.Empty(t, store.saved)
				require.Empty(t, got.Result)
			}
		})
	}
}

func TestImageUnifiedOnlyRetryFailedAssetStep(t *testing.T) {
	// ForwardImages produces exactly once. The expiring URL is unavailable on
	// the first GET and must never be requested again after a successful GET.
	body := []byte("{\"model\":\"gpt-image-2\",\"prompt\":\"blue dot\",\"response_format\":\"url\"}")
	c, rec := imageUnifiedRequestContext(body)
	up := &httpUpstreamRecorder{resp: b64BackfillImageResponse(200, "application/json", []byte("{\"data\":[{\"url\":\"https://cdn.example/asset\"}]}"))}
	gateway := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: up}
	parsed, err := gateway.ParseOpenAIImagesRequest(c, body)
	require.NoError(t, err)
	_, err = gateway.ForwardImages(t.Context(), c, b64BackfillAccount(true), body, parsed, "")
	require.NoError(t, err)
	gets := 0
	client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		require.Equal(t, http.MethodGet, r.Method)
		gets++
		if gets == 1 {
			return b64BackfillImageResponse(503, "", nil), nil
		}
		require.Equal(t, 2, gets)
		return b64BackfillImageResponse(200, "", pngBytes), nil
	})}
	store := &fakeImageStorage{failures: 1}
	tasks, _, _, _, _, _ := newV2ImageTaskService(t, NewImageResultUploader(store, "", 0, client))
	var waits int
	tasks.sleep = func(context.Context, time.Duration) error { waits++; return nil }
	owner := ImageTaskOwner{UserID: 1, APIKeyID: 2}
	task, err := tasks.Create(t.Context(), owner)
	require.NoError(t, err)
	require.NoError(t, tasks.Complete(t.Context(), task.ID, 200, rec.Body.Bytes()))
	got, err := tasks.Get(t.Context(), owner, task.ID)
	require.NoError(t, err)
	require.Equal(t, ImageTaskStatusCompleted, got.Status)
	require.Equal(t, 2, waits)
	require.Len(t, up.requests, 1)
	require.Len(t, store.saved, 1)
	require.Equal(t, 2, gets)
	t.Logf("generation_POST=1 asset_GET=%d save_attempts=2 status=%s", gets, got.Status)
}

func TestImageUnifiedBilling(t *testing.T) {
	for _, usage := range []OpenAIUsage{{}, {InputTokens: 1110, OutputTokens: 1756, ImageOutputTokens: 1756}} {
		logs := &openAIRecordUsageLogRepoStub{inserted: true}
		users := &openAIRecordUsageUserRepoStub{}
		svc := newOpenAIRecordUsageServiceForTest(logs, users, &openAIRecordUsageSubRepoStub{}, nil)
		price := 0.02
		group := int64(12)
		err := svc.RecordUsage(t.Context(), &OpenAIRecordUsageInput{Result: &OpenAIForwardResult{RequestID: "m06", Model: "gpt-image-2", Usage: usage, ImageCount: 2, ImageSize: "1K"}, APIKey: &APIKey{ID: 10, GroupID: &group, Group: &Group{ID: group, RateMultiplier: 1, ImagePrice1K: &price}}, User: &User{ID: 20}, Account: &Account{ID: 30}})
		require.NoError(t, err)
		require.Equal(t, string(BillingModeImage), *logs.lastLog.BillingMode)
		require.Equal(t, group, *logs.lastLog.GroupID)
		require.Equal(t, 1, users.deductCalls)
		require.InDelta(t, 0.04, users.lastAmount, 1e-12)
		t.Logf("tokens_in=%d tokens_out=%d group=%d images=2 debits=%d amount=%.2f", usage.InputTokens, usage.OutputTokens, group, users.deductCalls, users.lastAmount)
	}
}

func TestImageUnifiedDownloadControls(t *testing.T) {
	svc := &OpenAIGatewayService{cfg: &config.Config{}}
	svc.cfg.Security.URLAllowlist.Enabled = true
	svc.cfg.Security.URLAllowlist.UpstreamHosts = []string{"first.example", "second.example"}
	for _, dest := range []string{"https://other.example/asset", "https://localhost/asset", "http://second.example/asset", "https://user@second.example/asset"} {
		calls := 0
		client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			calls++
			resp := b64BackfillImageResponse(302, "", nil)
			resp.Header.Set("Location", dest)
			return resp, nil
		})}
		_, err := svc.fetchOpenAIImageURLBase64(t.Context(), client, "https://first.example/asset", 1000)
		require.Error(t, err)
		require.Equal(t, 1, calls)
	}
	calls := 0
	client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		if calls == 1 {
			require.Equal(t, "fixture", r.Header.Get("X-Asset-Key"))
			resp := b64BackfillImageResponse(307, "", nil)
			resp.Header.Set("Location", "https://sub.first.example/p%2Fn?sig=keep")
			return resp, nil
		}
		require.Empty(t, r.Header.Get("Authorization"))
		require.Empty(t, r.Header.Get("Cookie"))
		require.Empty(t, r.Header.Get("X-Asset-Key"))
		require.Empty(t, r.Header.Get("Referer"))
		require.Equal(t, "/p%2Fn?sig=keep", r.URL.RequestURI())
		return b64BackfillImageResponse(200, "image/jpeg", pngBytes), nil
	})}
	resp, err := imageAssetGET(t.Context(), client, "https://first.example/a", http.Header{"Authorization": {"Bearer fixture"}, "Cookie": {"fixture=1"}, "X-Asset-Key": {"fixture"}}, nil)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, 2, calls)
	dialCalls := 0
	dial := func(_ context.Context, _, addr string) (net.Conn, error) {
		dialCalls++
		require.Equal(t, "192.0.2.1:443", addr)
		return nil, errors.New("synthetic dial")
	}
	_, err = dialPublicImageAsset(t.Context(), "tcp", "localhost:443", dial)
	require.Error(t, err)
	require.Zero(t, dialCalls)
	_, err = dialPublicImageAsset(t.Context(), "tcp", "192.0.2.1:443", dial)
	require.ErrorContains(t, err, "synthetic dial")
	require.Equal(t, 1, dialCalls)
}

func TestImageUnifiedFallbackAndBudgets(t *testing.T) {
	get := &httpUpstreamRecorder{resp: b64BackfillImageResponse(200, "image/jpeg", pngBytes)}
	pointer := openAIImagePointerInfo{B64JSON: "malformed!", DownloadURL: "https://cdn.example/asset"}
	data, err := resolveOpenAIImageBytes(t.Context(), recorderImageClient(get), nil, "", pointer, 1024)
	require.NoError(t, err)
	require.Equal(t, pngBytes, data)
	require.Len(t, get.requests, 1)
	gateway := &OpenAIGatewayService{cfg: &config.Config{}}
	std := base64.StdEncoding.EncodeToString(pngBytes)
	inline := "data:image/png;base64," + std
	for _, tc := range []struct {
		raw   string
		limit int64
		ok    bool
	}{{inline, int64(len(pngBytes)), true}, {inline, int64(len(pngBytes)) - 1, false}, {"data:image/png;base64,aGVsbG8=", 1024, false}, {"data:text/plain;base64," + std, 1024, false}, {"data:image/png;base64,AAA===", 1024, false}, {"https://cdn.example/data", int64(len(pngBytes)) - 1, false}} {
		result, err := gateway.fetchOpenAIImageURLBase64(t.Context(), recorderImageClient(&httpUpstreamRecorder{resp: b64BackfillImageResponse(200, "", pngBytes)}), tc.raw, tc.limit)
		if tc.ok {
			require.NoError(t, err)
			require.Equal(t, std, result)
		} else {
			require.Error(t, err)
			require.Empty(t, result)
		}
	}
	for _, body := range []string{"{}", "{\"data\":[]}", "{\"data\":[{}]}"} {
		u := NewImageResultUploader(&fakeImageStorage{}, "", 0, nil)
		_, err := u.Rewrite(t.Context(), "id", json.RawMessage(body))
		require.Error(t, err)
	}
}

// A configured callback may tighten redirects, but cannot undo the final
// destination and credential checks performed immediately before transport.
func TestImageUnifiedRedirectCallbackCannotBypassControls(t *testing.T) {
	for _, tc := range []struct{ name, rewrite string }{
		{"private destination", "https://127.0.0.1/asset"},
		{"downgrade", "http://second.example/asset"},
		{"userinfo", "https://fixture:secret@second.example/asset"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sends, callbacks := 0, 0
			client := &http.Client{
				Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
					sends++
					response := b64BackfillImageResponse(http.StatusFound, "", nil)
					response.Header.Set("Location", "https://second.example/asset")
					return response, nil
				}),
				CheckRedirect: func(next *http.Request, _ []*http.Request) error {
					callbacks++
					u, err := url.Parse(tc.rewrite)
					if err != nil {
						return err
					}
					next.URL = u
					return nil
				},
			}
			response, err := imageAssetGET(t.Context(), client, "https://first.example/asset", nil, nil)
			require.Error(t, err)
			require.Nil(t, response)
			require.Equal(t, 1, callbacks)
			require.Equal(t, 1, sends)
		})
	}
	t.Run("credentials cannot return after crossing origin", func(t *testing.T) {
		sends, callbacks := 0, 0
		client := &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				sends++
				if sends == 1 {
					require.Equal(t, "Bearer original-fixture", r.Header.Get("Authorization"))
				} else {
					for _, header := range []string{"Authorization", "Cookie", "X-Asset-Key", "Referer"} {
						require.Empty(t, r.Header.Get(header), header)
					}
					require.Empty(t, r.Host)
					require.Equal(t, "image/*", r.Header.Get("Accept"))
				}
				if sends < 3 {
					response := b64BackfillImageResponse(http.StatusTemporaryRedirect, "", nil)
					destination := "https://second.example/p%2Fn?sig=fixture"
					if sends == 2 {
						destination = "https://first.example/back"
					}
					response.Header.Set("Location", destination)
					return response, nil
				}
				return b64BackfillImageResponse(http.StatusOK, "image/png", pngBytes), nil
			}),
			CheckRedirect: func(next *http.Request, _ []*http.Request) error {
				callbacks++
				next.Host = "credential-origin.example"
				next.Header.Set("Authorization", "Bearer callback-fixture")
				next.Header.Set("Cookie", "fixture=1")
				next.Header.Set("X-Asset-Key", "fixture")
				next.Header.Set("Referer", "https://first.example/secret")
				return nil
			},
		}
		response, err := imageAssetGET(t.Context(), client, "https://first.example/asset", http.Header{"Authorization": {"Bearer original-fixture"}}, nil)
		require.NoError(t, err)
		require.NoError(t, response.Body.Close())
		require.Equal(t, 3, sends)
		require.Equal(t, 2, callbacks)
	})
	t.Run("stricter caller policy stays effective", func(t *testing.T) {
		sends := 0
		rejected := errors.New("fixture redirect policy")
		client := &http.Client{
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				sends++
				response := b64BackfillImageResponse(http.StatusFound, "", nil)
				response.Header.Set("Location", "https://first.example/next")
				return response, nil
			}),
			CheckRedirect: func(*http.Request, []*http.Request) error { return rejected },
		}
		_, err := imageAssetGET(t.Context(), client, "https://first.example/asset", nil, nil)
		require.ErrorIs(t, err, rejected)
		require.Equal(t, 1, sends)
	})
}

func TestImageUnifiedGIFWebPAssetOutcome(t *testing.T) {
	fixture := func(s string) []byte {
		t.Helper()
		b, err := base64.StdEncoding.DecodeString(s)
		require.NoError(t, err)
		return b
	}
	gif := fixture("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAkQBADs=")
	// The image descriptor follows the two-entry global palette at byte 19.
	gifFrame := gif[19 : len(gif)-1]
	gifAnimation := append(bytes.Clone(gif[:len(gif)-1]), gif[19:]...)
	badGIFPixels := bytes.Clone(gifAnimation)
	badGIFPixels[len(badGIFPixels)-4] = 0xff
	tooManyGIFFrames := append(bytes.Clone(gif[:19]), bytes.Repeat(gifFrame, maxAssetFrames+1)...)
	tooManyGIFFrames = append(tooManyGIFFrames, 0x3b)

	// Two 2x2 solid-color PNGs, encoded by cwebp and img2webp. The
	// animation contains two ANMF chunks with independently coded images.
	lossy := fixture("UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAIAAgA0JaACdLoB+AADsAD+8MQL/yC5YXXI1/8gP+QH/ID/+PIAAAA=")
	lossless := fixture("UklGRhwAAABXRUJQVlA4TA8AAAAvAUAAAAcQ/Y/+ByKi/wEA")
	alpha := fixture("UklGRlgAAABXRUJQVlA4WAoAAAAQAAAAAQAAAQAAQUxQSAUAAAAAf39/fwBWUDggLAAAAJABAJ0BKgIAAgACADQloAJ0ugADmAD++ZNv/5Af/5Af/5Af/yA/4hd7IDAA")
	animation := fixture("UklGRoQAAABXRUJQVlA4WAoAAAASAAAAAQAAAQAAQU5JTQYAAAD/////AABBTk1GKAAAAAAAAAAAAAEAAAEAAGQAAAJWUDhMDwAAAC8BQAAABxD9j/4HIqL/AQBBTk1GKAAAAAAAAAAAAAEAAAEAAGQAAAJWUDhMDwAAAC8BQAAQBxDR//4FIqL/AQA=")

	// Repair the outer RIFF length when isolating a malformed inner chunk.
	riff := func(b []byte) []byte {
		out := bytes.Clone(b)
		binary.LittleEndian.PutUint32(out[4:8], uint32(len(out)-8))
		return out
	}
	shortVP8 := riff(lossy[:30])
	binary.LittleEndian.PutUint32(shortVP8[16:20], 10)
	shortVP8L := riff(lossless[:26])
	binary.LittleEndian.PutUint32(shortVP8L[16:20], 6)
	lastFrame := bytes.LastIndex(animation, []byte("ANMF"))
	require.Positive(t, lastFrame)
	emptyLastFrame := riff(animation[:lastFrame+24])
	binary.LittleEndian.PutUint32(emptyLastFrame[lastFrame+4:], 16)
	badInnerSize := bytes.Clone(animation)
	binary.LittleEndian.PutUint32(badInnerSize[lastFrame+24+4:], 1000)
	badOffset := bytes.Clone(animation)
	badOffset[lastFrame+8] = 1
	badDimensions := bytes.Clone(alpha)
	badDimensions[24]++
	badAlpha := bytes.Clone(alpha)
	badAlpha[38] = 1 // Interpret the raw alpha bytes as a compressed alpha plane.
	hugeVP8L := bytes.Clone(lossless)
	binary.LittleEndian.PutUint32(hugeVP8L[21:], (1<<28)-1)
	const gifMIME, webpMIME = "image/gif", "image/webp"
	for _, tc := range []struct {
		name string
		data []byte
		mime string // empty for rejected assets
	}{
		{"gif", gif, gifMIME},
		{"animated GIF", gifAnimation, gifMIME},
		{"GIF separator only", gif[:20], ""},
		{"GIF separator in comment", append(bytes.Clone(gif[:19]), 0x21, 0xfe, 1, 0x2c, 0, 0x3b), ""},
		{"GIF truncated data block", gif[:len(gif)-3], ""},
		{"GIF missing trailer", gif[:len(gif)-1], ""},
		{"GIF damaged second frame", badGIFPixels, ""},
		{"GIF frame count budget", tooManyGIFFrames, ""},
		{"VP8", lossy, webpMIME},
		{"VP8L", lossless, webpMIME},
		{"VP8X with alpha and VP8", alpha, webpMIME},
		{"animated WebP", animation, webpMIME},
		{"VP8X only", riff(alpha[:30]), ""},
		{"VP8X and alpha only", riff(alpha[:44]), ""},
		{"VP8 header only", shortVP8, ""},
		{"truncated VP8L bitstream", shortVP8L, ""},
		{"VP8L missing RIFF pad", riff(lossless[:len(lossless)-1]), ""},
		{"incomplete chunk after valid VP8", riff(append(bytes.Clone(lossy), 'X', 'M')), ""},
		{"WebP canvas mismatch", badDimensions, ""},
		{"WebP damaged alpha", badAlpha, ""},
		{"WebP frame pixel budget", hugeVP8L, ""},
		{"ANIM without frames", riff(animation[:bytes.Index(animation, []byte("ANMF"))]), ""},
		{"ANMF with empty second frame", emptyLastFrame, ""},
		{"ANMF truncated second frame", animation[:len(animation)-5], ""},
		{"ANMF nested chunk overrun", badInnerSize, ""},
		{"ANMF outside canvas", badOffset, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &fakeImageStorage{}
			svc, _, _, _, _, _ := newV2ImageTaskService(t, NewImageResultUploader(store, "images/", 0, nil))
			owner := ImageTaskOwner{UserID: 1, APIKeyID: 2}
			task, err := svc.Create(t.Context(), owner)
			require.NoError(t, err)
			body, err := json.Marshal(map[string]any{"data": []map[string][]byte{{"b64_json": tc.data}}})
			require.NoError(t, err)
			require.NoError(t, svc.Complete(t.Context(), task.ID, 200, body))
			got, err := svc.Get(t.Context(), owner, task.ID)
			require.NoError(t, err)
			if tc.mime == "" {
				require.Equal(t, ImageTaskStatusFailed, got.Status)
				require.Empty(t, got.Result)
				require.Empty(t, store.saved)
				return
			}
			require.Equal(t, ImageTaskStatusCompleted, got.Status)
			require.Len(t, store.saved, 1)
			saved := store.saved[0]
			require.Equal(t, tc.data, saved.data)
			require.Equal(t, tc.mime, saved.contentType)
			require.Equal(t, "."+strings.TrimPrefix(tc.mime, "image/"), filepath.Ext(saved.key))
		})
	}
}

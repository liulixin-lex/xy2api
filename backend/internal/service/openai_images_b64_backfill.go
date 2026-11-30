package service

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/pkg/proxyurl"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

// AccountExtraImagesURLToB64JSON 是账户 extra 中的开关键。开启后，Images 端点的非流式响应里
// b64_json 缺失或为空但 url 非空的图片项，由网关下载 url 内容并以 base64 回填到 b64_json。
const AccountExtraImagesURLToB64JSON = "images_url_to_b64_json"

// openAIImageURLDownloadTimeout 是单张图片 url 下载的超时上限。
const openAIImageURLDownloadTimeout = 60 * time.Second

// ImagesURLToB64JSONEnabled 返回账户是否开启了 url 转 b64_json 回填。
func ImagesURLToB64JSONEnabled(account *Account) bool {
	return account != nil && account.getExtraBool(AccountExtraImagesURLToB64JSON)
}

// backfillOpenAIImagesB64JSON 对 Images 端点的非流式响应做 url 转 b64_json 回填。
//
// 只处理 data[i].b64_json 缺失或为空且 url 非空的项；url 字段原样保留。
// 单项失败仅记日志并保留该项原样，响应整体照常返回。
// 客户端显式要求 response_format=url 时不做回填。
func (s *OpenAIGatewayService) backfillOpenAIImagesB64JSON(
	ctx context.Context,
	account *Account,
	parsed *OpenAIImagesRequest,
	body []byte,
) []byte {
	var proxyURL *url.URL
	if account != nil && account.ProxyID != nil {
		if account.Proxy == nil {
			return body
		}
		var err error
		_, proxyURL, err = proxyurl.Parse(account.Proxy.URL())
		if err != nil {
			return body
		}
	}
	client := &http.Client{Transport: imageAssetProxySelector(http.ProxyURL(proxyURL))}
	return s.backfillImagesWithClient(ctx, account, parsed, body, client)
}

func (s *OpenAIGatewayService) backfillImagesWithClient(ctx context.Context, account *Account, parsed *OpenAIImagesRequest, body []byte, client *http.Client) []byte {
	if !ImagesURLToB64JSONEnabled(account) {
		return body
	}
	if parsed != nil && parsed.ResponseFormat == "url" {
		return body
	}
	if len(body) == 0 || !gjson.ValidBytes(body) {
		return body
	}
	items := gjson.GetBytes(body, "data")
	if !items.IsArray() {
		return body
	}
	ctx, cancel := context.WithTimeout(ctx, openAIImageURLDownloadTimeout)
	defer cancel()
	maxBody := resolveUpstreamResponseReadLimit(s.cfg)
	for index, item := range items.Array() {
		if ctx.Err() != nil {
			break
		}
		if !item.IsObject() {
			continue
		}
		if strings.TrimSpace(item.Get("b64_json").String()) != "" {
			continue
		}
		rawURL := strings.TrimSpace(item.Get("url").String())
		if rawURL == "" {
			continue
		}
		// Reserve space for the JSON field and its canonical encoding.
		remaining := maxBody - int64(len(body)) - int64(len(`,"b64_json":""`))
		limit := min(int64(openAIImageMaxDownloadBytes), remaining/4*3)
		if limit <= 0 {
			break
		}
		encoded, err := s.fetchOpenAIImageURLBase64(ctx, client, rawURL, limit)
		if err != nil {
			logger.LegacyPrintf(
				"service.openai_gateway",
				"[OpenAI] Images b64_json backfill skipped account_id=%d index=%d err=%s",
				account.ID,
				index,
				sanitizeUpstreamErrorMessage(err.Error()),
			)
			continue
		}
		updated, err := sjson.SetBytes(body, fmt.Sprintf("data.%d.b64_json", index), encoded)
		if err != nil {
			logger.LegacyPrintf(
				"service.openai_gateway",
				"[OpenAI] Images b64_json backfill skipped account_id=%d index=%d err=%s",
				account.ID,
				index,
				sanitizeUpstreamErrorMessage(err.Error()),
			)
			continue
		}
		body = updated
	}
	return body
}

// Inline assets and downloaded assets share byte limits and image validation.
func (s *OpenAIGatewayService) fetchOpenAIImageURLBase64(ctx context.Context, client *http.Client, rawURL string, limit int64) (string, error) {
	var data []byte
	var err error
	if strings.HasPrefix(strings.ToLower(rawURL), "data:") {
		data, _, err = decodeImageDataURL(rawURL, limit)
	} else {
		check := func(raw string) error { _, err := s.validateOutboundURL(raw); return err }
		resp, err := imageAssetGET(ctx, client, rawURL, http.Header{"Accept": {"image/*,*/*;q=0.8"}}, check)
		if err != nil {
			return "", err
		}
		defer func() { _ = resp.Body.Close() }()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return "", fmt.Errorf("unexpected image download status %d", resp.StatusCode)
		}
		data, err = readUpstreamResponseBodyLimited(resp.Body, limit)
		if err != nil {
			return "", err
		}
		if !isBackfillImageContent(data) {
			return "", errors.New("download is not a supported image")
		}
	}
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(data), nil
}

func isBackfillImageContent(data []byte) bool { _, _, err := imageAssetBytes(data); return err == nil }

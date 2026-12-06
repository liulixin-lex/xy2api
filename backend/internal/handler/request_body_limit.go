package handler

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/config"
	pkghttputil "github.com/liulixin-lex/xy2api/internal/pkg/httputil"
)

func extractMaxBytesError(err error) (*http.MaxBytesError, bool) {
	var maxErr *http.MaxBytesError
	if errors.As(err, &maxErr) {
		return maxErr, true
	}
	return nil, false
}

func formatBodyLimit(limit int64) string {
	const mb = 1024 * 1024
	if limit >= mb {
		return fmt.Sprintf("%dMB", limit/mb)
	}
	return fmt.Sprintf("%dB", limit)
}

func buildBodyTooLargeMessage(limit int64) string {
	return fmt.Sprintf("Request body too large, limit is %s", formatBodyLimit(limit))
}

func readLenientJSONRequestBodyWithPrealloc(req *http.Request, cfg *config.Config) ([]byte, error) {
	body, err := pkghttputil.ReadRequestBodyWithPrealloc(req)
	if err != nil {
		return nil, err
	}
	return normalizeLenientJSONRequestBodyForRequest(req, cfg, body)
}

func normalizeLenientJSONRequestBodyForRequest(req *http.Request, cfg *config.Config, body []byte) ([]byte, error) {
	body, err := pkghttputil.NormalizeLenientJSONRequestBody(body, gatewayMaxBodySize(cfg))
	if err != nil || req == nil || req.URL == nil {
		return body, err
	}
	path := strings.TrimSuffix(req.URL.Path, "/")
	if strings.HasSuffix(path, "/messages") || strings.HasSuffix(path, "/responses") || strings.HasSuffix(path, "/chat/completions") || strings.HasSuffix(path, "/responses/compact") {
		return pkghttputil.NormalizeInferenceStream(body)
	}
	return body, nil
}

func gatewayMaxBodySize(cfg *config.Config) int64 {
	if cfg == nil {
		return 0
	}
	return cfg.Gateway.MaxBodySize
}

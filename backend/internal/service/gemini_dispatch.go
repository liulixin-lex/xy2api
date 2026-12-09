package service

import (
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"
	infraerrors "github.com/liulixin-lex/xy2api/internal/pkg/errors"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"go.uber.org/zap"
)

// GeminiResponsesUsesAnthropic opts a custom API-key relay into the legacy
// Responses transport. Both the protocol and a third-party host are required.
func (a *Account) GeminiResponsesUsesAnthropic() bool {
	if a == nil || a.Platform != PlatformGemini || a.Type != AccountTypeAPIKey || a.GetCredential("gemini_responses_protocol") != "anthropic" {
		return false
	}
	u, err := url.Parse(strings.TrimSpace(a.GetCredential("base_url")))
	if err != nil || u.Scheme != "https" || u.User != nil {
		return false
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	return host != "" && host != "anthropic.com" && !strings.HasSuffix(host, ".anthropic.com") && host != "googleapis.com" && !strings.HasSuffix(host, ".googleapis.com")
}

type GeminiDispatch struct {
	AccountID int64  `json:"account_id"`
	Protocol  string `json:"protocol"`
	Method    string `json:"method"`
	Path      string `json:"path"`
	Attempt   int    `json:"attempt"`
}

const geminiDispatchKey = "gemini_upstream_dispatch"

func CurrentGeminiDispatch(c *gin.Context, accountID int64) *GeminiDispatch {
	if c == nil {
		return nil
	}
	value, _ := c.Get(geminiDispatchKey)
	d, _ := value.(*GeminiDispatch)
	if d != nil && accountID != 0 && accountID != d.AccountID {
		return nil
	}
	return d
}

func recordGeminiDispatch(c *gin.Context, account *Account, req *http.Request) {
	if account.Platform != PlatformGemini || c == nil {
		return
	}
	d := &GeminiDispatch{AccountID: account.ID, Protocol: "gemini", Method: req.Method, Attempt: 1}
	if previous := CurrentGeminiDispatch(c, 0); previous != nil {
		d.Attempt += previous.Attempt
	}
	path := req.URL.Path
	if strings.HasSuffix(path, "/messages") {
		d.Protocol, d.Path = "anthropic", "/v1/messages"
	} else {
		_, action, ok := strings.Cut(path[strings.LastIndex(path, "/")+1:], ":")
		if !ok {
			return
		}
		switch action {
		case "generateContent", "streamGenerateContent", "countTokens":
		default:
			return
		}
		switch {
		case strings.Contains(path, "/publishers/google/models/"):
			d.Path = "/v1/projects/{project}/locations/{location}/publishers/google/models/{model}:" + action
		case strings.Contains(path, "/v1internal:"):
			d.Path = "/v1internal:" + action
		default:
			d.Path = "/v1beta/models:" + action
		}
	}
	c.Set(geminiDispatchKey, d)
	logger.FromContext(req.Context()).Info("gemini_upstream_dispatch", zap.Int64("account_id", d.AccountID), zap.String("upstream_protocol", d.Protocol), zap.String("upstream_method", d.Method), zap.String("upstream_path", d.Path), zap.Int("attempt", d.Attempt))
}

func validateGeminiResponsesProtocol(account *Account) error {
	if account == nil || account.Platform != PlatformGemini {
		return nil
	}
	value, exists := account.Credentials["gemini_responses_protocol"]
	if !exists {
		return nil
	}
	protocol, ok := value.(string)
	if ok && (protocol == "" || protocol == "gemini") {
		return nil
	}
	if ok && protocol == "anthropic" && account.GeminiResponsesUsesAnthropic() {
		return nil
	}
	return infraerrors.BadRequest("INVALID_GEMINI_RESPONSES_PROTOCOL", "Gemini Responses protocol requires gemini or an explicit third-party HTTPS Anthropic relay")
}

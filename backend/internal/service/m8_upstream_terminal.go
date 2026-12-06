package service

import (
	"context"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
)

// Consume an explicit terminal contract only. Repair eligibility and raw
// encrypted-content rejections remain owned by the existing M10 repair path.
func upstreamEncryptedTerminalRejection(ctx context.Context, body []byte) *openAIEncryptedContentRejectionError {
	code := openAIStreamErrorField(body, "code")
	if code.String() != "encrypted_content_rejected" {
		return nil
	}
	_, _, param, message := upstreamClientErrorFields(400, body,
		SanitizeUpstreamErrorMessage(strings.TrimSpace(openAIStreamErrorField(body, "message").String())))
	return &openAIEncryptedContentRejectionError{Param: param, upstreamError: upstreamErrorWithProjection(
		"", message, logredact.OpaqueErrorBody(body, opaquestate.DigesterFromContext(ctx)),
	)}
}

package service

import (
	"encoding/json"

	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/pkg/openai_compat"
)

func chatBodyRequiresNativeChoices(body []byte) bool {
	var request apicompat.ChatCompletionsRequest
	return json.Unmarshal(body, &request) == nil && request.RequiresNativeChatChoices()
}

// Preserve explicit protocol routing and the authorized product. Unknown
// generic API-key endpoints already have a same-account raw Chat fallback.
func canUseNativeChatChoices(account *Account, selectedProtocol string) bool {
	if selectedProtocol == APIProtocolChatCompletions {
		return true
	}
	if account == nil || account.Type != AccountTypeAPIKey || account.routesByModel() || account.RoutesProtocolByInbound() {
		return false
	}
	return openai_compat.ResolveResponsesSupport(account.Extra) == openai_compat.ResponsesSupportUnknown
}

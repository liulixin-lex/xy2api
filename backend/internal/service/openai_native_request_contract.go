package service

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/tidwall/gjson"
)

// OpenAIResponsesNativeRequirement identifies protocol state the existing Chat
// and Messages bridges cannot preserve. It is a routing requirement, never an
// authorization or a positive capability observation. Business JSON is opaque.
func OpenAIResponsesNativeRequirement(body []byte) string {
	if !gjson.ValidBytes(body) {
		return "" // The endpoint owns malformed JSON classification.
	}
	root := gjson.ParseBytes(body)
	// Match typed decoders for duplicate/case-folded protocol controls.
	fieldValue := func(object gjson.Result, name string) gjson.Result {
		return gjson.ParseBytes(apicompat.InspectJSONControlField([]byte(object.Raw), name).Raw)
	}
	if value := fieldValue(root, "previous_response_id"); value.Type == gjson.String && strings.TrimSpace(value.Str) != "" {
		return "previous_response_id"
	}
	if fieldValue(root, "background").Type == gjson.True {
		return "background"
	}
	if value := fieldValue(root, "conversation"); (value.Type == gjson.String && value.Str != "") || value.IsObject() {
		return "conversation"
	}
	var nativeTool func(gjson.Result, string) string
	nativeTool = func(tool gjson.Result, field string) string {
		switch fieldValue(tool, "type").String() {
		case "namespace":
			for _, key := range []string{"tools", "children"} {
				for index, child := range fieldValue(tool, key).Array() {
					if reason := nativeTool(child, fmt.Sprintf("%s.%s[%d]", field, key, index)); reason != "" {
						return reason
					}
				}
			}
		case "shell", "local_shell", "apply_patch", "mcp", "computer", "computer_use_preview", "code_interpreter":
			return field
		}
		return ""
	}
	if !responsesToolsExplicitlyDisabledForText(body) {
		for index, tool := range fieldValue(root, "tools").Array() {
			if reason := nativeTool(tool, fmt.Sprintf("tools[%d]", index)); reason != "" {
				return reason
			}
		}
	}
	for index, item := range fieldValue(root, "input").Array() {
		field := fmt.Sprintf("input[%d]", index)
		switch fieldValue(item, "type").String() {
		case "shell_call", "shell_call_output", "local_shell_call", "local_shell_call_output",
			"apply_patch_call", "apply_patch_call_output", "computer_call", "computer_call_output",
			"code_interpreter_call", "file_search_call", "mcp_call", "mcp_list_tools", "mcp_approval_request", "mcp_approval_response":
			return field
		case "additional_tools", "tool_search_output":
			for toolIndex, tool := range fieldValue(item, "tools").Array() {
				if reason := nativeTool(tool, fmt.Sprintf("%s.tools[%d]", field, toolIndex)); reason != "" {
					return reason
				}
			}
		}
	}
	return ""
}

// A passive declaration does not need a native executor when an unambiguous
// selector disables calls and the request contains only text. Resource/history
// gates remain separate; this does not grant any tool or resource authority.
func responsesToolsExplicitlyDisabledForText(body []byte) bool {
	choice := apicompat.InspectJSONControlField(body, "tool_choice")
	input := apicompat.InspectJSONControlField(body, "input")
	if choice.Occurrences != 1 || string(choice.Raw) != `"none"` || input.Occurrences != 1 || ProviderResourceBridgeField(body) != "" {
		return false
	}
	v := gjson.ParseBytes(input.Raw)
	if v.Type == gjson.String {
		return true
	}
	if !v.IsArray() {
		return false
	}
	for _, item := range v.Array() {
		if typ := item.Get("type").Str; typ != "" && typ != "message" {
			return false
		}
		if role := item.Get("role").Str; role != "user" && role != "assistant" && role != "system" && role != "developer" {
			return false
		}
		content := item.Get("content")
		if content.Type == gjson.String {
			continue
		}
		if !content.IsArray() {
			return false
		}
		for _, part := range content.Array() {
			if part.Get("type").Str != "input_text" || part.Get("text").Type != gjson.String {
				return false
			}
		}
	}
	return true
}

func validateOpenAIResponsesBridgeState(c *gin.Context, body []byte, target ...string) error {
	field := OpenAIResponsesNativeRequirement(body)
	if field == "" {
		return nil
	}
	err := fmt.Errorf("%s requires a native Responses route; the selected protocol cannot preserve this state or tool history", field)
	protocol := PreOutputProtocolResponses
	if len(target) > 0 {
		protocol = target[0]
	}
	WriteTargetProtocolError(c, protocol, http.StatusBadRequest, "invalid_request_error", "native_responses_required", field, err.Error())
	return err
}

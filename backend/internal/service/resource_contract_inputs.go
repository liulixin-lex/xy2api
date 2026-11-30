package service

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/tidwall/gjson"
)

// Inspect protocol-owned slots only. Client metadata, tool arguments, schemas,
// and free text are opaque. Inspect every occurrence so raw passthrough and
// case-insensitive typed decoders reach the same authorization decision.
func resourceFields(obj gjson.Result, name string, visit func(gjson.Result) string) string {
	var reason string
	obj.ForEach(func(k, v gjson.Result) bool {
		if strings.EqualFold(k.String(), name) {
			reason = visit(v)
		}
		return reason == ""
	})
	return reason
}
func resourceItems(value gjson.Result, path string, visit func(gjson.Result, string) string) string {
	if !value.IsArray() {
		return ""
	}
	for i, item := range value.Array() {
		if reason := visit(item, fmt.Sprintf("%s[%d]", path, i)); reason != "" {
			return reason
		}
	}
	return ""
}
func resourceSlot(obj gjson.Result, path string, names ...string) string {
	if !obj.IsObject() {
		return ""
	}
	for _, name := range names {
		if field := resourceFields(obj, name, func(v gjson.Result) string {
			if v.Type != gjson.Null && (v.Type != gjson.String || v.Str != "") {
				return path + "." + name
			}
			return ""
		}); field != "" {
			return field
		}
	}
	return ""
}

type resourceBridgePolicy struct {
	chatFiles bool
}

func (policy resourceBridgePolicy) opaquePart(part gjson.Result, path string) string {
	fields := []string{"file_id", "container_id"}
	if policy.chatFiles {
		kind := apicompat.InspectJSONControlField([]byte(part.Raw), "type")
		file := apicompat.InspectJSONControlField([]byte(part.Raw), "file_id")
		// The same-account raw Chat bridge preserves this exact protocol slot.
		// Other file/container references still require their native resource API.
		if kind.Occurrences == 1 && part.Get("type").Str == "input_file" && file.Occurrences == 1 && part.Get("file_id").Type == gjson.String {
			fields = []string{"container_id"}
		}
	}
	if field := resourceSlot(part, path, fields...); field != "" {
		return field
	}
	for _, key := range []string{"file", "source", "image_url", "audio"} {
		if field := resourceFields(part, key, func(v gjson.Result) string { return resourceSlot(v, path+"."+key, "file_id", "container_id") }); field != "" {
			return field
		}
	}
	if field := resourceFields(part, "type", func(v gjson.Result) string {
		switch v.String() {
		case "container_reference":
			return path + ".id"
		case "code_interpreter_call", "container_file_citation":
			return resourceSlot(part, path, "container_id", "file_id")
		case "tool_result":
			return resourceFields(part, "content", func(v gjson.Result) string { return resourceItems(v, path+".content", policy.opaquePart) })
		case "input_audio":
			return resourceFields(part, "input_audio", func(a gjson.Result) string { return resourceSlot(a, path+".input_audio", "id", "file_id") })
		}
		return ""
	}); field != "" {
		return field
	}
	return ""
}
func (policy resourceBridgePolicy) opaqueContent(item gjson.Result, path string) string {
	for _, key := range []string{"content", "output"} {
		if key == "output" && resourceFields(item, "type", func(v gjson.Result) string {
			if v.Str == "function_call_output" || v.Str == "computer_call_output" {
				return "media"
			}
			return ""
		}) == "" {
			continue
		}
		if field := resourceFields(item, key, func(v gjson.Result) string {
			if v.IsObject() {
				return policy.opaquePart(v, path+"."+key)
			}
			return resourceItems(v, path+"."+key, policy.opaquePart)
		}); field != "" {
			return field
		}
	}
	return ""
}
func opaqueTool(tool gjson.Result, path string) string {
	return resourceFields(tool, "type", func(kind gjson.Result) string {
		switch kind.String() {
		case "namespace":
			for _, key := range []string{"tools", "children"} {
				if field := resourceFields(tool, key, func(v gjson.Result) string { return resourceItems(v, path+"."+key, opaqueTool) }); field != "" {
					return field
				}
			}
		case "file_search":
			return resourceFields(tool, "vector_store_ids", func(v gjson.Result) string {
				if len(v.Array()) > 0 {
					return path + ".vector_store_ids"
				}
				return ""
			})
		case "code_interpreter", "shell":
			for _, key := range []string{"container", "environment"} {
				if field := resourceFields(tool, key, func(v gjson.Result) string {
					if v.Type == gjson.String || v.Get("type").Str == "container_auto" || v.Get("type").Str == "container_reference" {
						return path + "." + key
					}
					return resourceSlot(v, path+"."+key, "id", "container_id", "file_ids", "skills", "mounts")
				}); field != "" {
					return field
				}
			}
		}
		return ""
	})
}
func (policy resourceBridgePolicy) opaqueMessage(item gjson.Result, path string) string {
	if field := policy.opaquePart(item, path); field != "" {
		return field
	}
	if field := resourceFields(item, "audio", func(v gjson.Result) string { return resourceSlot(v, path+".audio", "id") }); field != "" {
		return field
	}
	if field := resourceFields(item, "type", func(kind gjson.Result) string {
		if kind.Str == "tool_search_output" || kind.Str == "additional_tools" {
			return resourceFields(item, "tools", func(v gjson.Result) string { return resourceItems(v, path+".tools", opaqueTool) })
		}
		return ""
	}); field != "" {
		return field
	}
	return policy.opaqueContent(item, path)
}

// ProviderResourceBridgeField identifies references that require the original
// provider's namespace. Call only where the selected route changes provider
// protocol without a verified equivalence. Native authorization stays upstream.
func ProviderResourceBridgeField(body []byte) string {
	return (resourceBridgePolicy{}).field(body)
}

func (policy resourceBridgePolicy) field(body []byte) string {
	root := gjson.ParseBytes(body)
	if field := resourceFields(root, "input", func(v gjson.Result) string { return resourceItems(v, "input", policy.opaqueMessage) }); field != "" {
		return field
	}
	return resourceFields(root, "tools", func(v gjson.Result) string { return resourceItems(v, "tools", opaqueTool) })
}
func validateProviderResourceBridge(c *gin.Context, body []byte) error {
	return validateResourceBridgeField(c, ProviderResourceBridgeField(body))
}

func validateSameAccountChatResources(c *gin.Context, body []byte) error {
	return validateResourceBridgeField(c, (resourceBridgePolicy{chatFiles: true}).field(body))
}

func validateResourceBridgeField(c *gin.Context, field string) error {
	if field == "" {
		return nil
	}
	err := fmt.Errorf("%s requires the originating provider resource scope", field)
	WriteTargetProtocolError(c, PreOutputProtocolResponses, http.StatusBadRequest, "invalid_request_error", "provider_resource_scope_required", field, err.Error())
	return err
}

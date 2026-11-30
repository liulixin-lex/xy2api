package service

import (
	"encoding/base64"
	"fmt"
	"net/url"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/tidwall/gjson"
)

func geminiContentError(field, reason string) error {
	return &apicompat.UnsupportedConversionError{Field: field, Reason: reason}
}

// Anthropic URL documents are PDFs (including URLs with no file extension).
// Forward the URI itself to an enabled target. A provider file_id has no
// corresponding cross-account URI.
func geminiDocumentPart(block map[string]any, opts geminiContentOptions, field string) (map[string]any, error) {
	if citations, ok := block["citations"].(map[string]any); ok && citations["enabled"] == true {
		return nil, geminiContentError(field+".citations", "document citations have no Messages-compatible representation on this route")
	}
	source, _ := block["source"].(map[string]any)
	mime, _ := source["media_type"].(string)
	data, hasData := source["data"].(string)
	switch source["type"] {
	case "base64":
		if mime == "application/pdf" && hasData && data != "" {
			return geminiInlineMedia(mime, data), nil
		}
	case "text":
		if mime == "text/plain" && hasData {
			return geminiInlineMedia(mime, base64.StdEncoding.EncodeToString([]byte(data))), nil
		}
	case "content":
		// Anthropic also accepts a string or a list of text blocks as document content.
		var text strings.Builder
		switch content := source["content"].(type) {
		case string:
			_, _ = text.WriteString(content)
		case []any:
			for _, item := range content {
				b, _ := item.(map[string]any)
				s, ok := b["text"].(string)
				if b["type"] != "text" || !ok {
					return nil, geminiContentError(field+".source.content", "expected a plain text document")
				}
				_, _ = text.WriteString(s)
			}
		default:
			return nil, geminiContentError(field+".source.content", "expected a plain text document")
		}
		return geminiInlineMedia("text/plain", base64.StdEncoding.EncodeToString([]byte(text.String()))), nil
	case "url":
		uri, _ := source["url"].(string)
		if opts.URLImages && validGeminiMediaURL(uri) && (mime == "" || mime == "application/pdf") {
			return map[string]any{"fileData": map[string]any{"fileUri": uri, "mimeType": "application/pdf"}}, nil
		}
	}
	return nil, geminiContentError(field+".source", "expected inline PDF, plain text, or a supported PDF URL")
}

func validGeminiMediaURL(uri string) bool {
	u, err := url.Parse(uri)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Hostname() != "" && u.User == nil
}

func geminiInlineMedia(mime, data string) map[string]any {
	return map[string]any{"inlineData": map[string]any{"mimeType": mime, "data": data}}
}

func geminiToolResultPart(block map[string]any, name string, opts geminiContentOptions, field string) (map[string]any, error) {
	id, _ := block["tool_use_id"].(string)
	response := map[string]any{}
	result := map[string]any{"name": name, "response": response}
	if opts.ToolResponseMedia && id != "" && name != "" {
		result["id"] = id
	}
	var text strings.Builder
	var attachments []any
	switch c := block["content"].(type) {
	case nil:
	case string:
		_, _ = text.WriteString(c)
	case []any:
		for i, item := range c {
			b, _ := item.(map[string]any)
			partField := fmt.Sprintf("%s.content[%d]", field, i)
			if b["type"] == "text" {
				s, ok := b["text"].(string)
				if !ok {
					return nil, geminiContentError(partField, "expected tool result text")
				}
				_, _ = text.WriteString(s)
				continue
			}
			if !opts.ToolResponseMedia {
				return nil, geminiContentError(partField, "this target cannot associate this tool result attachment with its call")
			}
			if name == "" {
				return nil, geminiContentError(field+".tool_use_id", "tool result attachment has no matching call")
			}
			switch b["type"] {
			case "image":
				part, err := geminiToolImagePart(b, partField)
				if err != nil {
					return nil, err
				}
				attachments = append(attachments, part)
			case "document":
				part, err := geminiDocumentPart(b, opts, partField)
				if err != nil {
					return nil, err
				}
				attachments = append(attachments, part)
				for _, key := range []string{"title", "context"} {
					if s, ok := b[key].(string); ok && s != "" {
						_, _ = text.WriteString(s + "\n")
					}
				}
			default:
				return nil, geminiContentError(partField, "unsupported tool result block")
			}
		}
	default:
		return nil, geminiContentError(field+".content", "expected a string or array of content blocks")
	}
	if len(attachments) > 0 {
		result["parts"] = attachments
	}
	key := "content"
	if block["is_error"] == true {
		key = "error"
	}
	response[key] = text.String()
	// Retain legacy handling of orphan text-only results.
	if name == "" {
		result["name"] = "tool"
	}
	return map[string]any{"functionResponse": result}, nil
}

func geminiToolImagePart(block map[string]any, field string) (map[string]any, error) {
	src, _ := block["source"].(map[string]any)
	mime, _ := src["media_type"].(string)
	uri, _ := src["url"].(string)
	if src["type"] == "url" {
		mime = geminiURLImageMIME(src, uri)
	}
	switch mime {
	case "image/png", "image/jpeg", "image/webp":
	default:
		return nil, geminiContentError(field, "expected a PNG, JPEG, or WebP tool result image")
	}
	switch src["type"] {
	case "base64":
		if data, _ := src["data"].(string); data != "" {
			return geminiInlineMedia(mime, data), nil
		}
	case "url":
		if validGeminiMediaURL(uri) {
			return map[string]any{"fileData": map[string]any{"fileUri": uri, "mimeType": mime}}, nil
		}
	}
	return nil, geminiContentError(field, "expected inline data or an image URL")
}

func geminiHasToolResponseParts(body []byte) bool {
	for _, content := range gjson.GetBytes(body, "contents").Array() {
		for _, part := range content.Get("parts").Array() {
			if part.Get("functionResponse.parts").IsArray() {
				return true
			}
		}
	}
	return false
}

func geminiToolUseBlock(call map[string]any, name string, args any) map[string]any {
	id, _ := call["id"].(string)
	if id == "" {
		id = "toolu_" + randomHex(8)
	}
	return map[string]any{"type": "tool_use", "id": id, "name": name, "input": args}
}

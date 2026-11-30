package service

import "github.com/tidwall/gjson"

// Some compatible providers finish plain text with output_text.done or a Chat
// finish_reason and then [DONE]. Retain those explicit legacy endings, while
// a transport sentinel alone never completes partial text or a tool call.
type openAIStreamTailEvidence struct {
	text     map[openAITextPart]bool
	toolSeen bool
	chat     map[int64]bool
	overflow bool
}

type openAITextPart struct {
	item, output, content string
}

func openAITextIndex(data []byte, name string) string {
	value := gjson.GetBytes(data, name)
	if !value.Exists() {
		return "0" // Legacy providers omit the only part's zero index.
	}
	return value.Raw
}

func (e *openAIStreamTailEvidence) observe(data []byte, event string) {
	if !gjson.ValidBytes(data) {
		return
	}
	if event == "response.output_text.delta" || event == "response.output_text.done" {
		part := openAITextPart{item: gjson.GetBytes(data, "item_id").String(), content: openAITextIndex(data, "content_index")}
		if part.item == "" {
			part.output = openAITextIndex(data, "output_index")
		}
		if e.text == nil {
			e.text = make(map[openAITextPart]bool)
		}
		if _, exists := e.text[part]; !exists && len(e.text) >= 4096 {
			e.overflow = true
			return
		}
		e.text[part] = event == "response.output_text.done"
	}
	itemType := gjson.GetBytes(data, "item.type").String()
	if itemType != "" && itemType != "message" && itemType != "reasoning" {
		e.toolSeen = true
	}
	if gjson.GetBytes(data, "call_id").String() != "" {
		e.toolSeen = true
	}
	for _, choice := range gjson.GetBytes(data, "choices").Array() {
		if e.chat == nil {
			e.chat = make(map[int64]bool)
		}
		index := choice.Get("index").Int()
		if _, exists := e.chat[index]; !exists && len(e.chat) >= 4096 {
			e.overflow = true
			return
		}
		e.chat[index] = choice.Get("finish_reason").Type == gjson.String && choice.Get("finish_reason").String() != ""
	}
}

func (e *openAIStreamTailEvidence) complete() bool {
	if e.overflow || e.toolSeen {
		return false
	}
	for _, done := range e.text {
		if !done {
			return false
		}
	}
	if len(e.chat) > 0 {
		for _, done := range e.chat {
			if !done {
				return false
			}
		}
		return true
	}
	return len(e.text) > 0
}

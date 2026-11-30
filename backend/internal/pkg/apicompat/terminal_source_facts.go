package apicompat

import "github.com/tidwall/gjson"

// ResponsesSourceFacts records the upstream response independently of its legacy
// Chat display. One instance belongs to one physical response, before projection.
// It retains labels and response identity only, never generated text or arguments.
type ResponsesSourceFacts struct {
	ResponseID     string
	SourceTerminal string
	ReasonPresence string
	AnswerOrigin   string
}

// Observe accepts a decoded SSE data field (or a Responses JSON body when
// event is empty). terminal is supplied by the protocol reader after validation.
func (f *ResponsesSourceFacts) Observe(data []byte, event, terminal string) {
	root := gjson.ParseBytes(data)
	response := root
	if event != "" {
		response = root.Get("response")
	}
	id := response.Get("id").String()
	if id == "" {
		id = root.Get("response_id").String()
	}
	if id != "" {
		if f.ResponseID != "" && f.ResponseID != id {
			return
		}
		f.ResponseID = id
	}
	switch event {
	case "response.output_text.delta":
		if root.Get("delta").String() != "" {
			f.AnswerOrigin = "output_text"
		}
	case "response.output_text.done":
		if root.Get("text").String() != "" {
			f.AnswerOrigin = "output_text"
		}
	case "response.reasoning_summary_text.delta", "response.reasoning_summary_text.done":
		if root.Get("delta").String() != "" || root.Get("text").String() != "" {
			f.noteReasoning("reasoning_summary")
		}
	case "response.reasoning_text.delta", "response.reasoning_text.done":
		if root.Get("delta").String() != "" || root.Get("text").String() != "" {
			f.noteReasoning("reasoning_text")
		}
	case "response.content_part.added", "response.content_part.done", "response.reasoning_summary_part.added", "response.reasoning_summary_part.done":
		f.notePart(root.Get("part"))
	case "response.output_item.done", "response.output_item.added":
		f.noteItem(root.Get("item"))
	}
	switch terminal {
	case "completed", "failed", "incomplete", "cancelled", "canceled":
	default:
		return // queued/in_progress are lifecycle observations, not terminals.
	}
	f.SourceTerminal = terminal
	reason := response.Get("incomplete_details.reason")
	switch {
	case !reason.Exists():
		f.ReasonPresence = "absent"
	case reason.Type == gjson.Null:
		f.ReasonPresence = "null"
	default:
		f.ReasonPresence = "present"
	}
	response.Get("output").ForEach(func(_, item gjson.Result) bool { f.noteItem(item); return true })
	if f.AnswerOrigin == "" {
		f.AnswerOrigin = "none"
	}
}
func (f *ResponsesSourceFacts) notePart(part gjson.Result) {
	if part.Get("text").String() == "" {
		return
	}
	switch part.Get("type").String() {
	case "output_text":
		f.AnswerOrigin = "output_text"
	case "summary_text":
		f.noteReasoning("reasoning_summary")
	case "reasoning_text":
		f.noteReasoning("reasoning_text")
	}
}
func (f *ResponsesSourceFacts) noteItem(item gjson.Result) {
	switch item.Get("type").String() {
	case "reasoning":
		item.Get("summary").ForEach(func(_, part gjson.Result) bool { f.notePart(part); return true })
	case "message":
	default:
		return
	}
	item.Get("content").ForEach(func(_, part gjson.Result) bool { f.notePart(part); return true })
}
func (f *ResponsesSourceFacts) noteReasoning(origin string) {
	if f.AnswerOrigin != "output_text" && f.AnswerOrigin != "reasoning_summary" {
		f.AnswerOrigin = origin
	}
}

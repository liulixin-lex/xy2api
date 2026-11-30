package service

import (
	"strconv"
	"sync"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/tidwall/gjson"
)

const responsesSourcesContextKey = "xy_responses_source_history"

var responsesSourceInit sync.Mutex

type responsesSourceHistory struct {
	mu      sync.Mutex
	ids     []string
	byID    map[string]apicompat.ResponsesSourceFacts
	current string
	attempt uint64
}

func responsesHistory(c *gin.Context) *responsesSourceHistory {
	if c == nil {
		return nil
	}
	responsesSourceInit.Lock()
	defer responsesSourceInit.Unlock()
	v, found := c.Get(responsesSourcesContextKey)
	if !found {
		v = &responsesSourceHistory{byID: make(map[string]apicompat.ResponsesSourceFacts)}
		c.Set(responsesSourcesContextKey, v)
	}
	history, _ := v.(*responsesSourceHistory)
	return history
}

// Reset only the current attempt cursor; earlier response facts stay bounded.
func beginResponsesSourceObservation(c *gin.Context) {
	h := responsesHistory(c)
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	h.attempt++
	h.current = ""
	c.Set(responsesSourceFactsKey, apicompat.ResponsesSourceFacts{})
}

func recordResponsesSourceObservation(c *gin.Context, payload []byte, event string) {
	if c == nil || !gjson.ValidBytes(payload) {
		return
	}
	history := responsesHistory(c)
	if history == nil {
		return
	}
	history.mu.Lock()
	defer history.mu.Unlock()
	t := ClassifyOpenAIResponsesTerminal(event, payload)
	if event == "" {
		event = gjson.GetBytes(payload, "type").String()
		if event == "response" {
			event = ""
		}
	}
	id := gjson.GetBytes(payload, "response.id").String()
	if id == "" {
		id = gjson.GetBytes(payload, "response_id").String()
	}
	if id == "" && event == "" {
		id = gjson.GetBytes(payload, "id").String()
	}
	if id == "" {
		id = history.current
	}
	key := strconv.FormatUint(history.attempt, 10) + ":" + id
	if _, exists := history.byID[key]; !exists {
		if len(history.ids) == 16 {
			delete(history.byID, history.ids[0])
			history.ids = history.ids[1:]
		}
		history.ids = append(history.ids, key)
	}
	facts := history.byID[key]
	terminal := ""
	if t.Seen && t.Valid {
		terminal = t.Status
	}
	if event == "" {
		terminal = gjson.GetBytes(payload, "status").String()
	}
	facts.Observe(payload, event, terminal)
	history.byID[key], history.current = facts, id
	c.Set(responsesSourceFactsKey, facts)
}

// ResponsesSourceHistoryFrom returns bounded per-response facts. A steered
// successor cannot replace its predecessor's terminal or answer origin.
func ResponsesSourceHistoryFrom(c *gin.Context) []apicompat.ResponsesSourceFacts {
	if c == nil {
		return nil
	}
	v, ok := c.Get(responsesSourcesContextKey)
	if !ok {
		return nil
	}
	h, ok := v.(*responsesSourceHistory)
	if !ok || h == nil {
		return nil
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	out := make([]apicompat.ResponsesSourceFacts, 0, len(h.ids))
	for _, id := range h.ids {
		out = append(out, h.byID[id])
	}
	return out
}

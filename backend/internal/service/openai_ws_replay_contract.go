package service

import (
	"container/list"
	"context"
	"crypto/sha256"
	"encoding/json"
	"strings"
	"sync"
	"time"
	"weak"

	ws "github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

const openAIWSReplayMaxBytes = 8 << 20

// A live invocation supplies its own account and authenticated client. Reconnecting
// also needs an explicit execution scope, the same credential and a live account
// binding. A caller-supplied transcript or session name cannot mint an entry.
type openAIWSReplayLane struct {
	group, user, key, account                                int64
	execution, stream, model, product, credential, transport string
}

func (s *OpenAIGatewayService) replayLane(c *gin.Context, account *Account, credential string, wire, client []byte, transport string) openAIWSReplayLane {
	key := getAPIKeyIDFromContext(c)
	execution, _ := resolveOpenAIWSExecutionScope(c, client, key)
	var user int64
	if k := getAPIKeyFromContext(c); k != nil {
		user = k.UserID
	}
	return openAIWSReplayLane{
		group: getOpenAIGroupIDFromContext(c), user: user, key: key, account: account.ID,
		execution: execution, stream: gjson.GetBytes(client, "stream_id").Raw, model: gjson.GetBytes(wire, "model").String(),
		product: account.Platform + ":" + account.Type, credential: credential, transport: transport,
	}
}

type openAIWSReplayHistory struct {
	id    string
	token [32]byte
	lane  openAIWSReplayLane
	items []json.RawMessage // nil means the parent may continue natively only
}

// A live connection already owns its most recent execution scope. A delta may
// omit its identity metadata; reconnects and explicit identity changes still
// need their own exact lane match. No other route dimension is inherited.
func (h openAIWSReplayHistory) inheritLiveExecution(lane openAIWSReplayLane, client []byte) openAIWSReplayLane {
	id := gjson.GetBytes(client, "previous_response_id").Str
	if h.id == "" || id != "" && id != h.id {
		return lane
	}
	if metadata := gjson.GetBytes(client, "client_metadata"); metadata.Exists() && !metadata.IsObject() {
		return lane
	}
	for _, field := range gjson.GetManyBytes(client,
		"prompt_cache_key", "client_metadata.thread_id",
		"client_metadata."+openAIWSTurnMetadataHeader,
		"client_metadata."+openAISubagentHeader,
	) {
		if field.Exists() {
			return lane
		}
	}
	lane.execution = h.lane.execution
	return lane
}

func (h *openAIWSReplayHistory) bindTurnState(state string) { h.token = sha256.Sum256([]byte(state)) }

func openAIWSParentUnavailable() error {
	return NewOpenAIWSClientCloseError(ws.StatusPolicyViolation, "websocket continuation is unavailable", nil)
}

func openAIWSHasReferencedToolResult(body []byte) bool {
	input := gjson.Get(openAIWSPayloadStringView(body), "input")
	referencesCall := func(item gjson.Result) bool {
		return isCodexToolCallOutputItemType(item.Get("type").Str) && item.Get("call_id").Str != ""
	}
	if input.IsObject() {
		return referencesCall(input)
	}
	for _, item := range input.Array() {
		if referencesCall(item) {
			return true
		}
	}
	return false
}

// Retain recent completed turns for local reconnects. Eviction and restart are
// misses. The store contains no bearer values and is isolated by service instance.
type openAIWSReplayKey struct {
	service weak.Pointer[OpenAIGatewayService]
	lane    openAIWSReplayLane
	id      string
}
type openAIWSReplayEntry struct {
	key     openAIWSReplayKey
	history openAIWSReplayHistory
	expires time.Time
	bytes   int
}

var openAIWSReplayCache = struct {
	sync.Mutex
	entries map[openAIWSReplayKey]*list.Element
	order   list.List
	bytes   int
}{entries: make(map[openAIWSReplayKey]*list.Element)}

func (s *OpenAIGatewayService) saveWSReplay(h openAIWSReplayHistory) {
	if h.id == "" || h.lane.key <= 0 || h.lane.execution == "" || h.lane.credential == "" {
		return
	}
	key := openAIWSReplayKey{weak.Make(s), h.lane, h.id}
	c := &openAIWSReplayCache
	c.Lock()
	defer c.Unlock()
	if old := c.entries[key]; old != nil {
		prior, _ := old.Value.(openAIWSReplayEntry)
		c.bytes -= prior.bytes
		c.order.Remove(old)
	}
	e := openAIWSReplayEntry{key: key, history: h, expires: time.Now().Add(s.openAIWSResponseStickyTTL())}
	for _, v := range h.items {
		e.bytes += len(v) + 24
	}
	c.entries[key] = c.order.PushBack(e)
	c.bytes += e.bytes
	for c.order.Len() > 1024 || c.bytes > 64<<20 {
		v := c.order.Front()
		old, _ := v.Value.(openAIWSReplayEntry)
		delete(c.entries, old.key)
		c.bytes -= old.bytes
		c.order.Remove(v)
	}
}

// Persist native issuance for stored responses. The shared key commits to the
// dispatch lane, original response ID and turn token without storing their bytes.
func (s *OpenAIGatewayService) wsNativeBindingKey(lane openAIWSReplayLane, id string, state [32]byte) string {
	fields, _ := json.Marshal([]any{lane.group, lane.user, lane.key, lane.account, lane.execution, lane.stream, lane.model, lane.product, lane.credential, lane.transport, id, state})
	return "openai:ws-native:v1:" + s.cacheIdentityDigest("ws-native-parent-v1", string(fields))
}

func (s *OpenAIGatewayService) rememberWSNativeParent(ctx context.Context, h openAIWSReplayHistory, stored bool) {
	s.saveWSReplay(h)
	if !stored || h.id == "" || h.lane.key <= 0 || h.lane.execution == "" || h.lane.credential == "" || s.cache == nil {
		return
	}
	bounded, cancel := withOpenAIWSStateStoreRedisTimeout(ctx)
	defer cancel()
	bare := sha256.Sum256(nil)
	write := func(state [32]byte) {
		key := s.wsNativeBindingKey(h.lane, h.id, state)
		err := s.cache.SetSessionAccountID(bounded, h.lane.group, key, h.lane.account, s.openAIWSResponseStickyTTL())
		logOpenAIWSBindResponseAccountWarn(ctx, h.lane.group, h.lane.account, h.id, err)
	}
	write(bare)
	if h.token != bare {
		write(h.token)
	}
}

func (s *OpenAIGatewayService) wsReplayParent(ctx context.Context, c *gin.Context, local openAIWSReplayHistory, lane openAIWSReplayLane, id string) (openAIWSReplayHistory, error) {
	if id == "" {
		return openAIWSReplayHistory{}, nil
	}
	var parent openAIWSReplayHistory
	if local.id == id && local.lane == lane {
		parent = local
	} else {
		key := openAIWSReplayKey{weak.Make(s), lane, id}
		cache := &openAIWSReplayCache
		cache.Lock()
		var entry openAIWSReplayEntry
		if v := cache.entries[key]; v != nil {
			entry, _ = v.Value.(openAIWSReplayEntry)
		}
		cache.Unlock()
		store := s.getOpenAIWSStateStore()
		account, err := store.GetResponseAccount(ctx, lane.group, id)
		if err != nil || account != lane.account {
			return openAIWSReplayHistory{}, openAIWSParentUnavailable()
		}
		if time.Now().Before(entry.expires) {
			parent = entry.history
		} else {
			if s.cache == nil || lane.key <= 0 || lane.execution == "" || lane.credential == "" {
				return openAIWSReplayHistory{}, openAIWSParentUnavailable()
			}
			state := sha256.Sum256([]byte(c.GetHeader(openAIWSTurnStateHeader)))
			bounded, cancel := withOpenAIWSStateStoreRedisTimeout(ctx)
			defer cancel()
			issuer, err := s.cache.GetSessionAccountID(bounded, lane.group, s.wsNativeBindingKey(lane, id, state))
			if err != nil || issuer != lane.account {
				return openAIWSReplayHistory{}, openAIWSParentUnavailable()
			}
			parent = openAIWSReplayHistory{id: id, lane: lane, token: state}
		}
	}
	if state := c.GetHeader(openAIWSTurnStateHeader); state != "" && parent.token != sha256.Sum256([]byte(state)) {
		return openAIWSReplayHistory{}, openAIWSParentUnavailable()
	}
	return parent, nil
}

func wsReplayCompletedID(event []byte, firstID string) string {
	root := gjson.Parse(openAIWSPayloadStringView(event))
	r := root.Get("response")
	kind := root.Get("type").Str
	status := r.Get("status")
	if kind != "response.completed" && kind != "response.done" || status.Exists() && status.Str != "completed" || kind == "response.done" && status.Str != "completed" {
		return ""
	}
	id := r.Get("id").Str
	if id == "" || firstID != id || !json.Valid(event) || hasDuplicateJSONObjectKeys(root) || hasDuplicateJSONObjectKeys(r) {
		return ""
	}
	return id
}

// Return an independent, bounded copy of the authoritative terminal output in
// protocol order. Empty output is evidence only when the upstream sent [].
func openAIWSCompletedOutput(message []byte, responseID string, observed []json.RawMessage) ([]json.RawMessage, bool) {
	root := gjson.Parse(openAIWSPayloadStringView(message))
	r := root.Get("response")
	if wsReplayCompletedID(message, responseID) == "" {
		return nil, false
	}
	out := r.Get("output")
	if !out.IsArray() || len(out.Raw) > openAIWSReplayMaxBytes {
		return nil, false
	}
	items := make([]json.RawMessage, 0)
	seen := make(map[[32]byte]bool)
	for _, v := range out.Array() {
		if !v.IsObject() || v.Get("type").Str == "" || hasDuplicateJSONObjectKeys(v) {
			return nil, false
		}
		raw := json.RawMessage(v.Raw)
		items = append(items, raw)
		if len(observed) > 0 {
			seen[sha256.Sum256(normalizeOpenAIWSJSONForCompareOrRaw(raw))] = true
		}
	}
	for _, v := range observed {
		if !seen[sha256.Sum256(normalizeOpenAIWSJSONForCompareOrRaw(v))] {
			return nil, false
		}
	}
	return items, true
}

func openAIWSReplayInput(payload []byte) ([]json.RawMessage, bool) {
	root := gjson.Parse(openAIWSPayloadStringView(payload))
	input := root.Get("input")
	if len(input.Raw) > openAIWSReplayMaxBytes || hasDuplicateJSONObjectKeys(root) || root.Get("conversation").Exists() {
		return nil, false
	}
	if input.Type == gjson.String {
		msg, _ := json.Marshal(map[string]string{"role": "user", "content": input.Str})
		return []json.RawMessage{msg}, true
	}
	if input.IsObject() {
		return []json.RawMessage{json.RawMessage(input.Raw)}, true
	}
	if !input.IsArray() {
		return nil, false
	}
	items := make([]json.RawMessage, 0)
	for _, v := range input.Array() {
		items = append(items, json.RawMessage(v.Raw))
	}
	return items, true
}

// Replay only materialized messages, opaque replayable reasoning, and paired
// client-tool history. Disallow provider handles, unresolved calls, duplicate
// results and calls of an incompatible kind. A completed turn can end in calls
// which are paired by the next turn's results before a replay is sent.
func openAIWSHistoryReplayable(items []json.RawMessage, allowPending bool) bool {
	size := 0
	calls := make(map[string]string)
	pending := 0
	for _, raw := range items {
		size += len(raw) + 24
		if size > openAIWSReplayMaxBytes {
			return false
		}
		v := gjson.Parse(openAIWSPayloadStringView(raw))
		if !v.IsObject() || hasDuplicateJSONObjectKeys(v) {
			return false
		}
		kind := v.Get("type").Str
		switch kind {
		case "message", "":
			role := v.Get("role").Str
			if role != "user" && role != "assistant" && role != "developer" && role != "system" {
				return false
			}
			content := v.Get("content")
			if content.Type == gjson.String {
				continue
			}
			if !content.IsArray() {
				return false
			}
			for _, part := range content.Array() {
				switch part.Get("type").Str {
				case "input_text", "output_text", "refusal":
				default:
					return false
				}
			}
		case "reasoning":
			if v.Get("encrypted_content").Str == "" {
				return false
			}
		case "function_call", "custom_tool_call":
			id := v.Get("call_id").Str
			if id == "" || calls[id] != "" || v.Get("name").Str == "" {
				return false
			}
			if kind == "function_call" && v.Get("arguments").Type != gjson.String || kind == "custom_tool_call" && v.Get("input").Type != gjson.String {
				return false
			}
			calls[id] = kind + "_output"
			pending++
		case "function_call_output", "custom_tool_call_output":
			id := v.Get("call_id").Str
			if calls[id] != kind || v.Get("output").Type != gjson.String {
				return false
			}
			calls[id] = "done"
			pending--
		default:
			return false
		}
	}
	return allowPending || pending == 0
}

func (h openAIWSReplayHistory) fullInput(payload []byte) ([]json.RawMessage, bool) {
	current, ok := openAIWSReplayInput(payload)
	if !ok {
		return nil, false
	}
	parent := gjson.GetBytes(payload, "previous_response_id")
	if parent.Type != gjson.Null && parent.Str != "" {
		if parent.Str != h.id || h.items == nil {
			return nil, false
		}
		current = combineOpenAIWSReplayItems(h.items, current)
	}
	return current, openAIWSHistoryReplayable(current, false)
}

func (h openAIWSReplayHistory) rebuild(payload []byte) ([]byte, bool) {
	if h.id == "" || h.items == nil || gjson.GetBytes(payload, "previous_response_id").Str != h.id {
		return nil, false
	}
	items, ok := h.fullInput(payload)
	if !ok {
		return nil, false
	}
	rebuilt, err := setOpenAIWSPayloadInputSequence(payload, items, true)
	if err != nil {
		return nil, false
	}
	rebuilt, removed, err := dropPreviousResponseIDFromRawPayload(rebuilt)
	return rebuilt, removed && err == nil
}

func (h openAIWSReplayHistory) completed(lane openAIWSReplayLane, payload []byte, id string, output []json.RawMessage) openAIWSReplayHistory {
	next := openAIWSReplayHistory{id: id, lane: lane}
	if output == nil {
		return next
	}
	input, ok := h.fullInput(payload)
	if !ok {
		return next
	}
	items := combineOpenAIWSReplayItems(input, output)
	if openAIWSHistoryReplayable(items, true) {
		next.items = items
	}
	return next
}

func validateWSParentField(payload []byte) error {
	root := gjson.Parse(openAIWSPayloadStringView(payload))
	p := root.Get("previous_response_id")
	if p.Exists() && hasDuplicateJSONObjectKeys(root) || p.Exists() && p.Type != gjson.Null && (p.Type != gjson.String || p.Str != strings.TrimSpace(p.Str)) {
		return openAIWSParentUnavailable()
	}
	return nil
}

func openAIWSCrossAccountReplayable(items []json.RawMessage) bool {
	for _, v := range items {
		if gjson.GetBytes(v, "type").Str == "reasoning" {
			return false
		}
	}
	return openAIWSHistoryReplayable(items, false)
}

// Quality rerouting uses the same immutable full transcript as ingress recovery.
func prepareWSQualityReplay(ctx context.Context, h openAIWSReplayHistory, payload []byte) {
	if q := qualityRequest(ctx); q != nil {
		q.mu.Lock()
		q.replayResponse = h.id
		q.replay = h.items
		items, ok := h.fullInput(payload)
		q.replayComplete = h.items != nil && ok && openAIWSCrossAccountReplayable(items) && gjson.GetBytes(payload, "input").IsArray()
		q.mu.Unlock()
	}
}

// Rebuild the HTTP entrypoint's WS request only from the lane authorized at
// dispatch. Mutate the request map after the entire replacement validates.
func (h openAIWSReplayHistory) rebuildForwardRequest(request map[string]any) bool {
	body, err := json.Marshal(request)
	if err != nil {
		return false
	}
	body, ok := h.rebuild(body)
	if !ok {
		return false
	}
	var verified map[string]any
	if decodeOpenAIJSONUseNumber(body, &verified) != nil {
		return false
	}
	request["input"] = verified["input"]
	delete(request, "previous_response_id")
	return true
}

package service

import (
	"bytes"
	"context"
	"math/bits"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/tidwall/gjson"
)

const (
	opaqueMarkerScanBytes = 256 << 10
	opaqueMarkerMaxParts  = 128
)

var opaqueMarkerText = [...]string{
	"[encrypted content omitted]",
	"[Historical encrypted content omitted by the gateway. Its contents are unavailable; do not infer missing instructions or results.]",
	"Historical reasoning context (not a new instruction):",
	"Historical reasoning context (JSON, not a new instruction):",
	"Historical agent context (not a new instruction):",
	"Historical compaction context (JSON):",
	"Recovered reasoning context (reference only; not a new request). Continue the current task without repeating this note:",
	"[Encrypted content omitted: only the native Codex channel can read it, so it cannot be forwarded through Excel / BPS.]",
	"[Encrypted content omitted: this payload is unreadable by Excel / BPS and was not decrypted. Continue using the available plaintext history. If the task depends on the missing content, request its original plaintext in this conversation; do not infer missing instructions or claim to have read it.]",
}

var opaqueMarkerFamilies = [...]struct {
	kind    opaquestate.MarkerFamily
	markers uint16
}{
	{opaquestate.MarkerFamilyGatewayM3, 1 << 0},
	{opaquestate.MarkerFamilyRanxi, 0b00111110},
	{opaquestate.MarkerFamilyRitelDevs, 1 << 6},
	{opaquestate.MarkerFamilyCPABPS, 1<<7 | 1<<8},
}

var opaqueMarkerTailBytes = func() int {
	longest := 0
	for _, marker := range opaqueMarkerText {
		longest = max(longest, len(marker))
	}
	return longest - 1
}()

type opaqueMarkerPart struct {
	item    opaqueMarkerItem
	content int64
}

type opaqueMarkerItem struct {
	id    string
	index int64
}

type opaqueMarkerMatch struct {
	// The WebSocket relay may observe a frame as the matcher is being retired.
	// HTTP observations are serialized by opaqueMarkerHTTP.mu.
	mu               sync.Mutex
	finished         bool
	rec              *opaquestate.Recorder
	alert            func(opaquestate.MarkerFamily)
	result           opaquestate.Markers
	scanInbound      func() opaqueMarkerInbound
	inbound          uint16
	partialHistory   bool
	outputIncomplete bool
	hostedToolSeen   bool
	hostedToolIndex  int64
	items            map[opaqueMarkerItem]uint16
	remaining        int
	itemIDs          map[string]opaqueMarkerItem
	tails            map[opaqueMarkerPart]string
}

func startOpaqueMarkerWSMatch(ctx context.Context, body []byte, sessionHistory bool, alert func(opaquestate.MarkerFamily)) *opaqueMarkerMatch {
	return newOpaqueMarkerMatch(ctx, func() opaqueMarkerInbound {
		inbound := scanOpaqueMarkerInbound(body)
		inbound.partialHistory = inbound.partialHistory || inbound.ambiguousContinuation || sessionHistory
		return inbound
	}, alert)
}

func newOpaqueMarkerMatch(ctx context.Context, inbound func() opaqueMarkerInbound, alert func(opaquestate.MarkerFamily)) (m *opaqueMarkerMatch) {
	defer func() {
		if recover() != nil {
			m = nil
		}
	}()
	rec := opaquestate.FromContext(ctx)
	if rec == nil {
		return nil
	}
	if !resilience.EncryptedStateFrom(ctx).MarkerDetection {
		rec.RecordMarkers(opaquestate.Markers{})
		return nil
	}
	return &opaqueMarkerMatch{
		rec: rec, alert: alert, remaining: opaqueMarkerScanBytes,
		scanInbound: inbound,
	}
}

// Load ingress history once at settlement, after delivery of a matching output.
func (m *opaqueMarkerMatch) loadInbound() {
	if m.scanInbound == nil {
		return
	}
	scan := m.scanInbound
	m.scanInbound = nil
	input := opaqueMarkerInbound{partialHistory: true, counts: opaquestate.Markers{InboundRolesUnscannable: true}}
	func() {
		defer func() { _ = recover() }()
		input = scan()
	}()
	m.inbound = input.found
	m.partialHistory = m.partialHistory || input.partialHistory
	m.result.InHistory = input.counts.InHistory
	m.result.UserQuoted = input.counts.UserQuoted
	m.result.InboundRolesUnscannable = input.counts.InboundRolesUnscannable
}

func opaqueMarkersIn(text string) uint16 {
	var found uint16
	for i, marker := range opaqueMarkerText {
		if strings.Contains(text, marker) {
			found |= 1 << i
		}
	}
	return found
}

func (m *opaqueMarkerMatch) outputText(item opaqueMarkerItem, text string) {
	if text != "" {
		m.result.OutputScannable = true
		m.addOutput(item, opaqueMarkersIn(text))
	}
}

func (m *opaqueMarkerMatch) outputContent(item opaqueMarkerItem, content gjson.Result) {
	if content.Type == gjson.String {
		m.outputText(item, content.Str)
	} else if content.IsArray() {
		content.ForEach(func(_, part gjson.Result) bool {
			switch part.Get("type").Str {
			case "text", "input_text", "output_text":
				m.outputText(item, part.Get("text").Str)
			}
			return true
		})
	}
}

// Responses frames usually carry both the item ID and output index. Prefer
// the index so an item with its ID omitted in one representation still dedupes.
func (m *opaqueMarkerMatch) item(id gjson.Result, index gjson.Result, fallback int64) opaqueMarkerItem {
	key := opaqueMarkerItem{index: fallback}
	if index.Exists() {
		key.index = index.Int()
	}
	value := id.String()
	if value == "" || len(value) > 128 {
		return key
	}
	if previous, ok := m.itemIDs[value]; ok {
		return previous
	}
	if key.index < 0 {
		key.id = strings.Clone(value)
	}
	if len(m.itemIDs) < opaqueMarkerMaxParts {
		if m.itemIDs == nil {
			m.itemIDs = make(map[string]opaqueMarkerItem)
		}
		m.itemIDs[strings.Clone(value)] = key
	} else {
		m.outputIncomplete = true
	}
	return key
}

func (m *opaqueMarkerMatch) addOutput(item opaqueMarkerItem, found uint16) {
	if found == 0 {
		return
	}
	previous, exists := m.items[item]
	if !exists && len(m.items) >= opaqueMarkerMaxParts {
		m.outputIncomplete = true
		return
	}
	if m.items == nil {
		m.items = make(map[opaqueMarkerItem]uint16)
	}
	m.items[item] = previous | found
}

func (m *opaqueMarkerMatch) classifyOutput() {
	m.loadInbound()
	var first uint16
	for item, found := range m.items {
		if m.partialHistory || (m.hostedToolSeen && (item.index < 0 || m.hostedToolIndex < 0 || item.index > m.hostedToolIndex)) {
			m.result.Indeterminate += bits.OnesCount16(found)
			continue
		}
		newHits := found &^ m.inbound
		m.result.FirstOutput += bits.OnesCount16(newHits)
		first |= newHits
	}
	if m.alert != nil {
		for _, family := range opaqueMarkerFamilies {
			if first&family.markers != 0 {
				m.alert(family.kind)
			}
		}
	}
}

func (m *opaqueMarkerMatch) delta(part opaqueMarkerPart, text string) {
	if text == "" {
		return
	}
	m.result.OutputScannable = true
	tail := m.tails[part]
	found := opaqueMarkersIn(text)
	if tail != "" {
		found |= opaqueMarkersIn(tail + text[:min(len(text), opaqueMarkerTailBytes)])
	}
	m.addOutput(part.item, found)
	if len(text) >= opaqueMarkerTailBytes {
		tail = text[len(text)-opaqueMarkerTailBytes:]
	} else {
		tail += text
		tail = tail[max(0, len(tail)-opaqueMarkerTailBytes):]
	}
	if _, exists := m.tails[part]; exists || len(m.tails) < opaqueMarkerMaxParts {
		if m.tails == nil {
			m.tails = make(map[opaqueMarkerPart]string)
		}
		// Avoid retaining the frame backing a small suffix.
		m.tails[part] = strings.Clone(tail)
	} else {
		m.outputIncomplete = true
	}
}

func opaqueMarkerHostedTool(typ string, carrier gjson.Result) bool {
	switch typ {
	case "web_search_call", "file_search_call", "mcp_call", "mcp_list_tools", "code_interpreter_call",
		"computer_call", "image_generation_call", "x_search_call", "server_tool_use", "mcp_tool_use", "mcp_tool_result",
		"web_search_tool_result", "web_fetch_tool_result", "code_execution_tool_result",
		"bash_code_execution_tool_result", "text_editor_code_execution_tool_result":
		return true
	case "tool_search_call":
		return carrier.Get("execution").Str != "client"
	}
	return false
}

func opaqueMarkerHostedItem(item gjson.Result) bool {
	return opaqueMarkerHostedTool(item.Get("type").Str, item)
}

func opaqueMarkerHostedEvent(typ string, carrier gjson.Result) bool {
	event, ok := strings.CutPrefix(typ, "response.")
	tool, _, hasSuffix := strings.Cut(event, ".")
	return ok && hasSuffix && opaqueMarkerHostedTool(tool, carrier)
}

func (m *opaqueMarkerMatch) noteHostedTool(index int64) {
	if !m.hostedToolSeen || index < m.hostedToolIndex {
		m.hostedToolIndex = index
	}
	m.hostedToolSeen = true
}

func opaqueMarkerOutputIndex(index gjson.Result) int64 {
	if index.Type == gjson.Number {
		return index.Int()
	}
	return -1
}

// Compatibility conversion can drop hosted tool items and merge text across
// them, losing the original item indices. Keep that ambiguity for settlement.
func noteConvertedOpaqueMarkerTool(c *gin.Context, eventType, payload string) {
	w := deliveryWriterFrom(c)
	if w == nil {
		return
	}
	scan := w.markers.Load()
	if scan == nil {
		return
	}
	root := gjson.Parse(payload)
	if opaqueMarkerHostedEvent(eventType, root) || opaqueMarkerHostedItem(root.Get("item")) {
		scan.match.markPartialHistory()
		return
	}
	root.Get("response.output").ForEach(func(_, item gjson.Result) bool {
		if opaqueMarkerHostedItem(item) {
			scan.match.markPartialHistory()
			return false
		}
		return true
	})
}

func (m *opaqueMarkerMatch) outputItems(items gjson.Result) {
	var index int64
	items.ForEach(func(_, item gjson.Result) bool {
		typ := item.Get("type").String()
		if opaqueMarkerHostedTool(typ, item) {
			m.noteHostedTool(index)
		} else if typ == "message" {
			m.outputContent(m.item(item.Get("id"), gjson.Result{}, index), item.Get("content"))
		}
		index++
		return true
	})
}

func (m *opaqueMarkerMatch) payload(data []byte, event string) {
	if len(data) == 0 || !gjson.ValidBytes(data) {
		return
	}
	root := gjson.ParseBytes(data)
	typ := root.Get("type").String()
	if typ == "" {
		typ = event
	}
	if opaqueMarkerHostedEvent(typ, root) {
		m.noteHostedTool(opaqueMarkerOutputIndex(root.Get("output_index")))
		return
	}
	switch typ {
	case "response.output_text.delta", "response.output_text.done":
		part := opaqueMarkerPart{
			item:    m.item(root.Get("item_id"), root.Get("output_index"), -1),
			content: root.Get("content_index").Int(),
		}
		if typ == "response.output_text.delta" {
			m.delta(part, root.Get("delta").Str)
		} else {
			m.outputText(part.item, root.Get("text").Str)
			delete(m.tails, part)
		}
	case "response.output_item.added", "response.output_item.done":
		item := root.Get("item")
		itemType := item.Get("type").String()
		if opaqueMarkerHostedTool(itemType, item) {
			m.noteHostedTool(opaqueMarkerOutputIndex(root.Get("output_index")))
		} else if typ == "response.output_item.done" && itemType == "message" {
			m.outputContent(m.item(item.Get("id"), root.Get("output_index"), -1), item.Get("content"))
		}
	case "response.completed", "response.incomplete", "response.done":
		m.outputItems(root.Get("response.output"))
	case "content_block_start", "content_block_delta":
		content := root.Get("delta")
		if typ == "content_block_start" {
			content = root.Get("content_block")
		}
		index := root.Get("index").Int()
		switch want := content.Get("type").String(); {
		case opaqueMarkerHostedTool(want, content):
			m.noteHostedTool(index)
		case want == "text" || want == "text_delta":
			m.delta(opaqueMarkerPart{item: opaqueMarkerItem{index: index}}, content.Get("text").Str)
		}
	default:
		m.jsonOutput(root)
	}
}

func (m *opaqueMarkerMatch) jsonOutput(root gjson.Result) {
	if choices := root.Get("choices"); choices.IsArray() {
		choices.ForEach(func(_, choice gjson.Result) bool {
			item := opaqueMarkerItem{index: choice.Get("index").Int()}
			m.delta(opaqueMarkerPart{item: item}, choice.Get("delta.content").Str)
			m.outputContent(item, choice.Get("message.content"))
			return true
		})
	}
	if output := root.Get("output"); output.IsArray() {
		m.outputItems(output)
	}
	if content := root.Get("content"); content.IsArray() && root.Get("role").String() == "assistant" {
		content.ForEach(func(_, part gjson.Result) bool {
			if opaqueMarkerHostedItem(part) {
				m.noteHostedTool(-1)
			}
			return true
		})
		m.outputContent(opaqueMarkerItem{}, content)
	}
}

func (m *opaqueMarkerMatch) markPartialHistory() {
	if m != nil {
		m.mu.Lock()
		m.partialHistory = true
		m.mu.Unlock()
	}
}

func (m *opaqueMarkerMatch) finish(incompleteDelivery bool) {
	if m == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.finished {
		return
	}
	m.finished = true
	defer func() {
		if recover() != nil {
			m.result.OutputScannable = false
		}
		m.scanInbound = nil
		m.rec.RecordMarkers(m.result)
	}()
	m.result.OutputScannable = m.result.OutputScannable && !m.outputIncomplete
	if len(m.items) != 0 {
		if incompleteDelivery {
			m.scanInbound = nil
			m.partialHistory = true
			m.result.InboundRolesUnscannable = true
		}
		m.classifyOutput()
	} else if m.result.OutputScannable {
		m.result.InboundRolesUnscannable = true
	}
}

type opaqueMarkerHTTP struct {
	mu                 sync.Mutex
	match              *opaqueMarkerMatch
	pending            []byte
	offset             int
	parser             openAICompatSSEFrameParser
	left               int
	closed             bool
	failed             bool
	incompleteDelivery bool
}

// RememberOpaqueMarkerIngress retains the immutable client input for HTTP
// attempts, including internal repairs and failover. The scan is lazy and
// shared by all attempts, so a disabled detector never reads the body.
func RememberOpaqueMarkerIngress(c *gin.Context, body []byte) {
	if w := deliveryWriterFrom(c); w != nil {
		w.markerInbound = sync.OnceValue(func() opaqueMarkerInbound { return scanOpaqueMarkerInbound(body) })
	}
}

func startOpaqueMarkerHTTP(ctx context.Context, c *gin.Context, body []byte, alert func(opaquestate.MarkerFamily)) func(*error) {
	w := deliveryWriterFrom(c)
	if w == nil || w.markers.Load() != nil {
		// Recursive Messages retries deliver to the same response; its outer
		// observer owns both the bytes and the final record.
		return func(*error) {}
	}
	inbound := w.markerInbound
	if inbound == nil {
		inbound = func() opaqueMarkerInbound { return scanOpaqueMarkerInbound(body) }
	}
	match := newOpaqueMarkerMatch(ctx, inbound, alert)
	if match == nil {
		return func(*error) {}
	}
	scan := &opaqueMarkerHTTP{match: match, left: opaqueMarkerScanBytes}
	if !w.markers.CompareAndSwap(nil, scan) {
		return func(*error) {}
	}
	return func(forwardErr *error) {
		w.markers.CompareAndSwap(scan, nil)
		// On an incomplete stream the handler can still owe the client a
		// terminal error frame. Do not keep it waiting for the inbound scan.
		scan.incompleteDelivery = forwardErr != nil && *forwardErr != nil &&
			!ProtocolTerminalClaimed(c) && !IsResponseCommitted(c)
		scan.drain(w.Header().Get("Content-Type"), true)
	}
}

// Copy only bytes the original writer accepted. Stream parsing runs after the
// underlying Flush so no event waits for another event or for the scanner.
func appendOpaqueMarkerHTTP[T ~string | ~[]byte](s *opaqueMarkerHTTP, p T) {
	if s == nil || len(p) == 0 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	defer s.recoverScan()
	if s.closed || s.failed {
		return
	}
	n := min(len(p), s.left)
	s.match.outputIncomplete = s.match.outputIncomplete || n < len(p)
	s.pending = append(s.pending, p[:n]...)
	s.left -= n
}

func (s *opaqueMarkerHTTP) recoverScan() {
	if recover() != nil {
		s.failed = true
		s.pending = nil
		s.match.outputIncomplete = true
	}
}

func (s *opaqueMarkerHTTP) drain(mediaType string, final bool) {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	if final {
		s.closed = true
		defer s.finish()
	}
	defer s.mu.Unlock()
	defer s.recoverScan()
	if !s.failed {
		if strings.HasPrefix(mediaType, "text/event-stream") {
			s.drainSSE(final)
		} else if final && !s.match.outputIncomplete {
			s.match.payload(s.pending, "")
		}
	}
}

func (s *opaqueMarkerHTTP) finish() {
	s.pending = nil
	s.match.finish(s.incompleteDelivery)
}

func (s *opaqueMarkerHTTP) drainSSE(final bool) {
	for len(s.pending) > 0 {
		end := bytes.IndexAny(s.pending[s.offset:], "\r\n")
		if end < 0 {
			s.offset = len(s.pending)
			if final && !s.match.outputIncomplete {
				s.addSSELine(s.pending)
			}
			break
		}
		end += s.offset
		// A CR at the buffer edge could be the first half of CRLF.
		if s.pending[end] == '\r' && end+1 == len(s.pending) && !final {
			s.offset = end
			break
		}
		s.addSSELine(s.pending[:end])
		if s.pending[end] == '\r' && end+1 < len(s.pending) && s.pending[end+1] == '\n' {
			end++
		}
		s.pending = s.pending[end+1:]
		s.offset = 0
	}
	if final && !s.match.outputIncomplete {
		if frame, ok := s.parser.Finish(); ok {
			s.match.payload([]byte(frame.Data), frame.EventType)
		}
	}
	if len(s.pending) == 0 {
		s.pending = nil
	}
}

func (s *opaqueMarkerHTTP) addSSELine(line []byte) {
	if frame, ok := s.parser.AddLine(string(line)); ok {
		s.match.payload([]byte(frame.Data), frame.EventType)
	}
}

func (m *opaqueMarkerMatch) observeWS(frame []byte) {
	if m == nil || len(frame) == 0 {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.finished || m.outputIncomplete {
		return
	}
	defer func() {
		if recover() != nil {
			m.outputIncomplete = true
		}
	}()
	if len(frame) > m.remaining {
		m.outputIncomplete = true
		return
	}
	m.remaining -= len(frame)
	m.payload(frame, "")
}

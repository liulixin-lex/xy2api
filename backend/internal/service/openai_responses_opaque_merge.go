package service

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/tidwall/gjson"
	"github.com/tidwall/sjson"
)

type responsesOpaquePatch struct {
	terminalFrame int
	responseID    string
	rec           *opaquestate.Recorder
}

type responsesOpaqueSlot struct {
	fields           map[string]json.RawMessage
	terminalPosition int
	outputPosition   int
}

type responsesOpaqueMergeObservation struct {
	slots               []responsesOpaqueSlot
	compact             bool
	checkpointCandidate bool
	conflict            bool
}

func mergeBufferedResponsesOutput(c *gin.Context, response []byte, stream string, terminalFrame int) []byte {
	observation := responsesOpaqueMergeObservation{compact: isOpenAIResponsesCompactPath(c)}
	baseline := response
	output, ok := mergeResponsesOutputObserved(response, stream, false, &observation)
	if ok {
		if merged, err := sjson.SetRawBytes(response, "output", output); err == nil {
			baseline = merged
		} else {
			observation.slots = nil
		}
	}
	baseline = supplementCompactionItemFromSSE(c, baseline, stream)

	patch := responsesOpaquePatch{
		terminalFrame: terminalFrame,
		responseID:    responsesOpaqueString(gjson.GetBytes(response, "id")),
		rec:           opaquestate.FromContext(c.Request.Context()),
	}
	if observation.conflict {
		patch.rec.AddMergeIdentityConflict(1)
		return baseline
	}
	needsCompaction := observation.checkpointCandidate && !responsesOutputHasCompactionItem(baseline)
	if len(observation.slots) == 0 && !needsCompaction {
		return baseline
	}
	terminal := gjson.GetBytes(response, "output")
	if terminal.Exists() && !terminal.IsArray() {
		return baseline
	}
	return patch.apply(baseline, stream, terminal.Array(), observation.slots, needsCompaction)
}

func isResponsesCheckpointType(kind string) bool {
	return kind == "context_compaction" || isResponsesCompactionItemType(kind)
}

func responsesOpaqueCallType(kind string) bool {
	return kind == "function_call" || kind == "custom_tool_call"
}

func responsesOpaqueNeedsFields(fields map[string]json.RawMessage, kind string) bool {
	switch {
	case responsesOpaqueCallType(kind):
		return responsesOpaqueMissing(fields["encrypted_function_args"]) || responsesOpaqueMissing(fields["namespace"])
	case kind == "reasoning" || isResponsesCheckpointType(kind):
		return responsesOpaqueMissing(fields["encrypted_content"])
	default:
		return false
	}
}

func responsesOpaqueMissing(value json.RawMessage) bool {
	return len(value) == 0 || string(value) == "null"
}

type responsesOpaqueIdentity struct {
	id      string
	kind    string
	index   int
	indexed bool
	invalid bool
}

func responsesOpaqueString(value gjson.Result) string {
	if value.Type == gjson.String {
		return value.Str
	}
	return ""
}

func responsesOpaqueIndex(value gjson.Result) (int, bool) {
	if value.Type != gjson.Number {
		return 0, false
	}
	index, err := strconv.Atoi(value.Raw)
	return index, err == nil && index >= 0
}

func responsesOpaqueItemIdentity(item, frame gjson.Result) responsesOpaqueIdentity {
	inner, outer := item.Get("output_index"), frame.Get("output_index")
	index, indexed := responsesOpaqueIndex(inner)
	outerIndex, outerIndexed := responsesOpaqueIndex(outer)
	invalid := inner.Exists() && !indexed || outer.Exists() && !outerIndexed ||
		indexed && outerIndexed && index != outerIndex
	if !indexed {
		index, indexed = outerIndex, outerIndexed
	}
	id := item.Get("id")
	outerID := frame.Get("item_id")
	invalid = invalid || id.Exists() && id.Type != gjson.String && id.Type != gjson.Null ||
		outerID.Exists() && (outerID.Type != gjson.String || outerID.Str != id.Str)
	return responsesOpaqueIdentity{
		id: responsesOpaqueString(id), kind: responsesOpaqueString(item.Get("type")),
		index: index, indexed: indexed, invalid: invalid,
	}
}

type responsesOpaqueSource struct {
	responsesOpaqueIdentity
	added, done gjson.Result
	doneIndexed bool
	checkpoint  bool
	afterEnd    bool
}

type responsesOpaqueEvidence struct {
	byID       map[string]*responsesOpaqueSource
	byIndex    map[int]*responsesOpaqueSource
	checkpoint *responsesOpaqueSource
	conflict   bool
	compact    bool
}

func (e *responsesOpaqueEvidence) observe(item, frame gjson.Result, added, beforeEnd bool) {
	identity := responsesOpaqueItemIdentity(item, frame)
	checkpoint := isResponsesCompactionItemType(identity.kind)
	if !beforeEnd && !e.compact {
		return
	}
	if identity.id == "" && !identity.indexed {
		if checkpoint {
			e.conflict = true
		}
		return
	}
	source := e.byID[identity.id]
	if source == nil && identity.id == "" {
		source = e.byIndex[identity.index]
		if source != nil && source.id != "" {
			source = nil
		}
	}
	if source == nil {
		source = &responsesOpaqueSource{responsesOpaqueIdentity: identity}
		if identity.id != "" {
			e.byID[identity.id] = source
		}
	}
	if identity.indexed {
		if owner := e.byIndex[identity.index]; owner != nil && owner != source {
			owner.invalid, source.invalid = true, true
		}
		e.byIndex[identity.index] = source
	}
	source.invalid = source.invalid || identity.invalid || identity.kind != source.kind ||
		identity.indexed && source.indexed && identity.index != source.index
	if identity.indexed && !source.indexed {
		source.index, source.indexed = identity.index, true
	}
	source.checkpoint = source.checkpoint || checkpoint
	if e.compact && source.checkpoint {
		e.conflict = e.conflict || e.checkpoint != nil && e.checkpoint != source
		e.checkpoint = source
	}
	if !beforeEnd {
		source.afterEnd = true
		return
	}
	if added {
		source.invalid = source.invalid || source.added.Exists()
		source.added = item
	} else {
		source.invalid = source.invalid || source.done.Exists()
		source.done, source.doneIndexed = item, identity.indexed
	}
}

// Inspect only the lifecycle of the terminal selected by the response
// handler. A stream with missing or conflicting lifecycle boundaries cannot
// prove which response owns its item frames.
func (p *responsesOpaquePatch) evidence(stream string, compact bool) (*responsesOpaqueEvidence, bool) {
	e := &responsesOpaqueEvidence{
		byID:    make(map[string]*responsesOpaqueSource),
		byIndex: make(map[int]*responsesOpaqueSource),
		compact: compact,
	}
	frame, created, terminal := 0, 0, 0
	activeResponseID := ""
	valid := true
	forEachOpenAIResponsesFrame(stream, func(event string, data []byte) {
		frame++
		if strings.TrimSpace(string(data)) == "[DONE]" {
			return
		}
		if !valid || !gjson.ValidBytes(data) {
			valid = false
			return
		}
		root := gjson.ParseBytes(data)
		kind := effectiveOpenAISSEEventType(data, event)
		explicitResponseID, hasExplicitResponseID, idValid := responsesOpaqueResponseID(root)
		if !idValid || explicitResponseID != "" && explicitResponseID != p.responseID {
			valid = false
			return
		}
		switch kind {
		case "response.created":
			created++
			valid = created == 1 && frame < p.terminalFrame && !responsesOpaqueDuplicateKey(root) && !responsesOpaqueDuplicateKey(root.Get("response"))
			if responseID := root.Get("response.id"); responseID.Type == gjson.String && responseID.Str != "" {
				activeResponseID = responseID.Str
			}
		case "response.completed", "response.incomplete", "response.failed", "response.done", "response.cancelled", "response.canceled":
			terminal++
			valid = terminal == 1 && frame == p.terminalFrame
			responseID := root.Get("response.id")
			if responseID.Type != gjson.String || responseID.Str == "" || responsesOpaqueDuplicateKey(root) || responsesOpaqueDuplicateKey(root.Get("response")) {
				valid = false
				return
			}
			activeResponseID = ""
		case "response.output_item.added", "response.output_item.done":
			item := root.Get("item")
			if item.IsObject() && (frame < p.terminalFrame || compact) {
				if !hasExplicitResponseID && activeResponseID == "" {
					valid = false
					return
				}
				valid = !responsesOpaqueDuplicateKey(root) && !responsesOpaqueDuplicateKey(item)
				if valid {
					e.observe(item, root, kind == "response.output_item.added", frame < p.terminalFrame)
				}
			}
		}
	})
	return e, valid && terminal == 1 && p.responseID != ""
}

func responsesOpaqueResponseID(root gjson.Result) (string, bool, bool) {
	var responseID string
	for _, value := range [2]gjson.Result{root.Get("response_id"), root.Get("response.id")} {
		if !value.Exists() {
			continue
		}
		if value.Type != gjson.String || value.Str == "" || responseID != "" && responseID != value.Str {
			return "", false, false
		}
		responseID = value.Str
	}
	return responseID, responseID != "", true
}

func responsesOpaqueDuplicateKey(object gjson.Result) bool {
	seen := make(map[string]struct{})
	duplicate := false
	object.ForEach(func(key, _ gjson.Result) bool {
		_, duplicate = seen[key.Str]
		seen[key.Str] = struct{}{}
		return !duplicate
	})
	return duplicate
}

func (p *responsesOpaquePatch) apply(baseline []byte, stream string, terminal []gjson.Result, slots []responsesOpaqueSlot, compact bool) []byte {
	e, valid := p.evidence(stream, compact)
	if !valid {
		return baseline
	}
	ids := make(map[string]int)
	reordered := false
	lastIndex := -1
	for position, item := range terminal {
		identity := responsesOpaqueItemIdentity(item, gjson.Result{})
		ids[identity.id]++
		if responsesOpaqueDuplicateKey(item) || identity.id != "" && ids[identity.id] > 1 {
			p.rec.AddMergeIdentityConflict(1)
			return baseline
		}
		if identity.indexed && identity.index != position {
			reordered = true
		}
		if source := e.byID[identity.id]; source != nil && source.indexed {
			reordered = reordered || lastIndex >= source.index
			lastIndex = source.index
		}
	}
	merged := baseline
	restored := 0
	for _, slot := range slots {
		item := terminal[slot.terminalPosition]
		identity := responsesOpaqueItemIdentity(item, gjson.Result{})
		source := e.byID[identity.id]
		if source == nil {
			if identity.indexed {
				source = e.byIndex[identity.index]
			} else {
				// An implied position can identify a conflict for metrics, but
				// can never be used to prove a match.
				source = e.byIndex[slot.terminalPosition]
			}
		}
		if source == nil || !source.done.Exists() {
			continue
		}
		matched := !reordered && !identity.invalid && !source.invalid && !responsesOpaqueDuplicateKey(item) &&
			identity.kind != "" && identity.kind == source.kind && identity.kind == gjson.ParseBytes(slot.fields["type"]).Str &&
			responsesOpaqueSameItem(source, identity, ids)
		deliveredID := gjson.ParseBytes(slot.fields["id"]).Str
		matched = matched && (source.id == "" || deliveredID == "" || deliveredID == source.id)
		for _, key := range responsesOpaqueKeys(identity.kind) {
			before := slot.fields[key]
			p.restoreField(slot.fields, item, source.done, matched, key)
			if !bytes.Equal(before, slot.fields[key]) {
				path := fmt.Sprintf("output.%d.%s", slot.outputPosition, key)
				updated, err := sjson.SetRawBytes(merged, path, slot.fields[key])
				if err != nil {
					return baseline
				}
				merged = updated
				restored++
			}
		}
	}
	if compact {
		e.conflict = e.conflict || reordered && e.checkpoint != nil
		checkpoint, addedOnly := p.checkpoint(e, terminal, ids)
		if checkpoint.Exists() {
			updated, err := sjson.SetRawBytes(merged, "output.-1", []byte(checkpoint.Raw))
			if err != nil {
				return baseline
			}
			merged = updated
			if addedOnly {
				p.rec.RecordAction(opaquestate.Action{Code: opaquestate.ActionCompactAddedOnlySupplemented, Scope: opaquestate.ScopeItem, Count: 1})
			}
		}
	}
	if restored > 0 {
		p.rec.AddMergeRestored(restored)
	}
	return merged
}

func responsesOpaqueSameItem(source *responsesOpaqueSource, terminal responsesOpaqueIdentity, ids map[string]int) bool {
	if source.indexed && terminal.indexed && source.index != terminal.index ||
		source.id != "" && terminal.id != "" && source.id != terminal.id {
		return false
	}
	if source.id != "" && source.id == terminal.id && ids[terminal.id] == 1 {
		return true
	}
	if terminal.id != "" && ids[terminal.id] != 1 {
		return false
	}
	// An index supplied by added cannot prove identity for a done without one.
	return terminal.indexed && source.indexed && source.index == terminal.index && source.doneIndexed
}

func responsesOpaqueKeys(kind string) []string {
	if responsesOpaqueCallType(kind) {
		return []string{"encrypted_function_args", "namespace"}
	}
	return []string{"encrypted_content"}
}

func (p *responsesOpaquePatch) restoreField(fields map[string]json.RawMessage, terminal, done gjson.Result, matched bool, key string) {
	if !responsesOpaqueMissing(fields[key]) {
		return
	}
	value := done.Get(key)
	if key == "encrypted_function_args" {
		if !value.IsArray() {
			return
		}
	} else if value.Type != gjson.String || strings.TrimSpace(value.Str) == "" {
		return
	}
	if !matched || responsesOpaqueCallType(terminal.Get("type").Str) && !responsesOpaqueCallMatches(fields, terminal, done) {
		p.rec.AddMergeIdentityConflict(1)
		return
	}
	fields[key] = json.RawMessage(value.Raw)
}

func responsesOpaqueCallMatches(fields map[string]json.RawMessage, terminal, done gjson.Result) bool {
	for _, key := range []string{"call_id", "name"} {
		source := done.Get(key)
		if source.Type != gjson.String || source.Str == "" ||
			source.Str != gjson.ParseBytes(fields[key]).Str ||
			(key == "call_id" && source.Str != terminal.Get(key).Str) {
			return false
		}
	}
	namespace := gjson.ParseBytes(fields["namespace"])
	if namespace.Exists() && namespace.Type != gjson.Null {
		if prior := done.Get("namespace"); prior.Type != namespace.Type || prior.Str != namespace.Str {
			return false
		}
	}
	sourceMarkers := done.Get("encrypted_function_args")
	markers := gjson.ParseBytes(fields["encrypted_function_args"])
	if markers.IsArray() && sourceMarkers.IsArray() && markers.Raw != sourceMarkers.Raw {
		return false
	}
	for _, marks := range [2]gjson.Result{sourceMarkers, markers} {
		if !marks.Exists() || marks.Type == gjson.Null {
			continue
		}
		if !marks.IsArray() {
			return false
		}
		if !responsesOpaqueMarkedArgumentsEqual(marks, done.Get("arguments"), gjson.ParseBytes(fields["arguments"])) {
			return false
		}
	}
	return true
}

func responsesOpaqueMarkedArgumentsEqual(markers, before, after gjson.Result) bool {
	keys := markers.Array()
	if len(keys) == 0 {
		return true
	}
	if !gjson.Valid(before.Str) || !gjson.Valid(after.Str) {
		return false
	}
	left, right := gjson.Parse(before.Str), gjson.Parse(after.Str)
	if !left.IsObject() || !right.IsObject() || responsesOpaqueDuplicateKey(left) || responsesOpaqueDuplicateKey(right) {
		return false
	}
	for _, key := range keys {
		if key.Type != gjson.String || key.Str == "" {
			return false
		}
		// Protocol marker strings name literal keys, including any punctuation.
		var a, b gjson.Result
		left.ForEach(func(name, value gjson.Result) bool {
			if name.Str == key.Str {
				a = value
			}
			return !a.Exists()
		})
		right.ForEach(func(name, value gjson.Result) bool {
			if name.Str == key.Str {
				b = value
			}
			return !b.Exists()
		})
		if !a.Exists() || !b.Exists() || a.Type != b.Type || (a.Type == gjson.String && a.Str != b.Str) ||
			(a.Type != gjson.String && a.Raw != b.Raw) {
			return false
		}
	}
	return true
}

func (p *responsesOpaquePatch) checkpoint(e *responsesOpaqueEvidence, terminal []gjson.Result, ids map[string]int) (gjson.Result, bool) {
	source := e.checkpoint
	switch {
	case e.conflict:
		p.refuseCheckpoint(opaquestate.ReasonMultipleCandidates)
	case source == nil:
	case source.invalid || source.afterEnd || source.id != "" && ids[source.id] != 0:
		p.refuseCheckpoint(opaquestate.ReasonMultipleCandidates)
	default:
		for _, item := range terminal {
			if index, ok := responsesOpaqueIndex(item.Get("output_index")); ok && source.indexed && index == source.index {
				p.refuseCheckpoint(opaquestate.ReasonMultipleCandidates)
				return gjson.Result{}, false
			}
		}
		item := source.done
		addedOnly := !item.Exists()
		if addedOnly {
			item = source.added
		}
		if strings.TrimSpace(responsesOpaqueString(item.Get("encrypted_content"))) == "" {
			p.refuseCheckpoint(opaquestate.ReasonNoCiphertext)
		} else {
			return item, addedOnly
		}
	}
	return gjson.Result{}, false
}

func (p *responsesOpaquePatch) refuseCheckpoint(reason opaquestate.ActionReason) {
	p.rec.RecordAction(opaquestate.Action{Code: opaquestate.ActionCompactSupplementRefused, Scope: opaquestate.ScopeItem, Count: 1, Reason: reason})
}

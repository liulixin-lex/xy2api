package resilience

import (
	"encoding/json"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/jsonutil"
	"github.com/tidwall/gjson"
)

// MaxOpaqueDispatchBytes bounds dispatch inspection. Larger dispatches
// still classify but have no verified items.
const MaxOpaqueDispatchBytes = 4 << 20

var (
	opaqueInputMessagePath = regexp.MustCompile(`(?i)^input\[\d+\](?:(?:\.content|\.output)\[\d+\])?(?:\.[a-z_]+)*(?:\s*:)`)
	opaqueInputPath        = regexp.MustCompile(`(?i)^input\[\d+\](?:(?:\.content|\.output)\[\d+\])?(?:\.[a-z_]+)*$`)
	opaqueMessagePath      = regexp.MustCompile(`(?i)\bmessages\.\d+\.content\.\d+\b(?:\.[a-z_]+)*`)
	opaqueGeminiPath       = regexp.MustCompile(`(?i)\bcontents\[\d+\]\.parts\[\d+\](?:\.[a-z_]+)*`)
	opaqueBlockNumber      = regexp.MustCompile(`(?i)^(\d{1,7})\. content block\b`)
)

type opaqueCandidate struct {
	family    opaquestate.Family
	position  opaquestate.Position
	indices   [2]int
	depth     int
	ordinal   int
	id        string
	partField string
}

type opaqueCandidates struct {
	sole, named, indexed                 opaqueCandidate
	count, names, namedCount, indexCount int
	mixedFamilies, valid                 bool
	ambiguous, hasName, hasPosition      bool
}

func (c opaqueCandidates) selectLocation() (opaqueCandidate, opaquestate.Form, opaquestate.LocatorSource) {
	switch {
	case c.ambiguous || (c.hasPosition && c.indexCount != 1):
		return opaqueCandidate{}, opaquestate.FormMultiUnlocated, opaquestate.LocatorNone
	case c.hasName:
		if c.names == 1 && c.namedCount == 1 &&
			(!c.hasPosition || (c.named.position == c.indexed.position && c.named.indices == c.indexed.indices && c.named.depth == c.indexed.depth)) {
			return c.named, opaquestate.FormNamedID, opaquestate.LocatorNamedID
		}
		return opaqueCandidate{}, opaquestate.FormMultiUnlocated, opaquestate.LocatorUnmatchedName
	case c.hasPosition:
		return c.indexed, opaquestate.FormNamedIndex, opaquestate.LocatorNamedIndex
	case c.count == 1:
		return c.sole, opaquestate.FormSoleCandidate, opaquestate.LocatorSoleCandidate
	default:
		return opaqueCandidate{}, opaquestate.FormMultiUnlocated, opaquestate.LocatorNone
	}
}

func inspectOpaqueDispatch(in OpaqueStateRejectionInput, family opaquestate.Family, kind opaquestate.Kind, e opaquestate.ErrorEvidence) (opaqueCandidates, opaquestate.CategoryCounts) {
	param, ordinal, conflicting := opaqueEvidenceLocation(e)
	indices := param.Indices()
	candidates := opaqueCandidates{
		ambiguous:   e.ConflictingItemID || e.AmbiguousLocation || e.AmbiguousEnvelope || conflicting,
		hasName:     e.ItemID != "",
		hasPosition: strings.TrimSpace(e.Param) != "" || !param.IsZero() || ordinal != 0,
	}
	var items opaquestate.CategoryCounts
	body := in.DispatchBody
	if len(body) == 0 || len(body) > MaxOpaqueDispatchBytes || !json.Valid(body) {
		return candidates, items
	}
	if !jsonutil.HasUniqueJSONMembersWithin(body, 32768) {
		candidates.ambiguous = true
		return candidates, items
	}
	root, ok := opaqueDispatchRoot(gjson.ParseBytes(body), in.root())
	if !ok {
		return candidates, items
	}
	candidates.valid = true
	add := func(candidate opaqueCandidate, category opaquestate.Category) {
		if !category.IsZero() {
			items.Add(category, 1)
		}
		if kind == opaquestate.KindNone || !opaqueFamilyCompatible(family, candidate.family) || candidate.indices[0] > 1_000_000 || candidate.indices[1] > 1_000_000 {
			return
		}
		if candidate.position != opaquestate.PositionInputItem || candidate.depth == 1 {
			candidates.count++
			if candidates.count == 1 {
				candidates.sole = candidate
			}
			candidates.mixedFamilies = candidates.mixedFamilies || candidate.family != candidates.sole.family
		}
		if candidate.depth == 1 && e.ItemID != "" && e.ItemID == candidate.id {
			candidates.named = candidate
			candidates.namedCount++
		}
		if candidates.hasPosition && (param.IsZero() || opaqueLocationMatches(param.Position(), indices, e.Param, candidate)) &&
			(ordinal == 0 || candidate.position == opaquestate.PositionMessageContent && candidate.ordinal == ordinal) &&
			(!param.IsZero() || ordinal > 0) {
			candidates.indexed = candidate
			candidates.indexCount++
		}
	}
	i := 0
	forEachOpaqueArray(root.Get("input"), func(item gjson.Result) {
		c := opaqueCandidate{position: opaquestate.PositionInputItem, indices: [2]int{i}, depth: 1, id: item.Get("id").String()}
		i++
		if c.id != "" && c.id == e.ItemID {
			candidates.names++
		}
		addOpaqueInputItem(item, in.Platform, c, add)
	})

	var blockOrdinal int
	i = 0
	forEachOpaqueArray(root.Get("messages"), func(msg gjson.Result) {
		j := 0
		forEachOpaqueArray(msg.Get("content"), func(block gjson.Result) {
			blockOrdinal++
			c := opaqueCandidate{position: opaquestate.PositionMessageContent, indices: [2]int{i, j}, depth: 2, ordinal: blockOrdinal}
			j++
			addOpaqueMessageBlock(block, c, kind, add)
		})
		i++
	})

	i = 0
	forEachOpaqueArray(root.Get("contents"), func(content gjson.Result) {
		j := 0
		forEachOpaqueArray(content.Get("parts"), func(part gjson.Result) {
			c := opaqueCandidate{position: opaquestate.PositionGeminiPart, indices: [2]int{i, j}, depth: 2, family: opaquestate.FamilyGeminiSignature}
			j++
			if opaqueHasString(part, "thoughtSignature") || opaqueHasString(part, "thought_signature") {
				add(c, opaquestate.CategoryGeminiSignature)
			} else if (kind == opaquestate.KindThinkingMissing || kind == opaquestate.KindFieldMisplaced) &&
				(part.Get("functionCall").IsObject() || part.Get("function_call").IsObject()) {
				add(c, opaquestate.Category{})
			}
		})
		i++
	})
	return candidates, items
}

// opaqueDispatchRoot selects the request declared by the sender for the
// candidate census. Location and permission are verified by opaquestate.
func opaqueDispatchRoot(frame gjson.Result, root opaquestate.DispatchRoot) (gjson.Result, bool) {
	request := frame.Get("request")
	response := frame.Get("response")
	switch root {
	case opaquestate.DispatchRootRequest:
		return frame, frame.IsObject() && !opaqueHasLogicalContainer(request) && !opaqueHasLogicalContainer(response)
	case opaquestate.DispatchRootWSResponseCreate:
		if frame.Get("type").Str != "response.create" || opaqueHasLogicalContainer(request) {
			return gjson.Result{}, false
		}
		if !response.Exists() {
			return frame, true
		}
		return response, response.IsObject() && !opaqueHasLogicalContainer(frame)
	case opaquestate.DispatchRootGeminiRequest:
		return request, request.IsObject() && !opaqueHasLogicalContainer(frame) && !opaqueHasLogicalContainer(response)
	default:
		return gjson.Result{}, false
	}
}

func opaqueHasLogicalContainer(value gjson.Result) bool {
	return value.Get("input").Exists() || value.Get("messages").Exists() || value.Get("contents").Exists()
}

func forEachOpaqueArray(array gjson.Result, fn func(gjson.Result)) {
	if array.IsArray() {
		array.ForEach(func(_, item gjson.Result) bool {
			fn(item)
			return true
		})
	}
}

func opaqueFamilyCompatible(want, got opaquestate.Family) bool {
	switch {
	case want.IsZero() || want == opaquestate.FamilyOtherEncrypted || want == opaquestate.FamilyConversationInvalid:
		return true
	case want == opaquestate.FamilyGrokReasoning:
		return got == want || got == opaquestate.FamilyCompaction
	default:
		return want == got
	}
}

func opaqueHasString(item gjson.Result, key string) bool {
	field := item.Get(key)
	return field.Type == gjson.String && field.Str != ""
}

func addOpaqueInputItem(item gjson.Result, platform opaquestate.Platform, c opaqueCandidate, add func(opaqueCandidate, opaquestate.Category)) {
	encrypted := opaqueHasString(item, "encrypted_content")
	var partsField string
	var category opaquestate.Category
	switch item.Get("type").String() {
	case "reasoning":
		if encrypted {
			c.family, category = opaquestate.FamilyReasoning, opaquestate.CategoryReasoning
			if platform == opaquestate.PlatformGrok {
				c.family, category = opaquestate.FamilyGrokReasoning, opaquestate.CategoryGrokReasoning
			}
			add(c, category)
		}
	case "compaction", "compaction_summary", "context_compaction":
		if encrypted {
			category = opaquestate.CategoryCompaction
			if item.Get("type").String() == "context_compaction" {
				category = opaquestate.CategoryContextCompaction
			}
			c.family = opaquestate.FamilyCompaction
			add(c, category)
		}
	case "function_call", "custom_tool_call":
		args := item.Get("encrypted_function_args")
		if args.Exists() && args.Type != gjson.Null && (args.Str != "" || args.Type != gjson.String) && (!args.IsArray() || args.Get("#").Int() > 0) {
			c.family = opaquestate.FamilyCollabCall
			add(c, opaquestate.CategoryCollabCall)
			return
		}
		fallthrough
	default:
		c.family, category = opaquestate.FamilyOtherEncrypted, opaquestate.CategoryOtherEncrypted
	case "agent_message":
		c.family, category, partsField = opaquestate.FamilyAgentMessage, opaquestate.CategoryAgentMessage, "content"
	case "function_call_output":
		c.family, category, partsField = opaquestate.FamilyFunctionOutput, opaquestate.CategoryFunctionOutput, "output"
	}
	if partsField == "" {
		partsField = "content"
	}
	hasEncryptedPart := false
	forEachOpaqueArray(item.Get(partsField), func(part gjson.Result) {
		hasEncryptedPart = hasEncryptedPart || (part.Get("type").String() == "encrypted_content" && opaqueHasString(part, "encrypted_content"))
	})
	if c.family == opaquestate.FamilyOtherEncrypted {
		forEachOpaqueArray(item.Get("output"), func(part gjson.Result) {
			hasEncryptedPart = hasEncryptedPart || (part.Get("type").String() == "encrypted_content" && opaqueHasString(part, "encrypted_content"))
		})
	}
	if hasEncryptedPart || (c.family == opaquestate.FamilyOtherEncrypted && encrypted) {
		add(c, category)
	}
	if partsField != "content" {
		return
	}
	c.depth, c.partField = 2, partsField
	j := 0
	forEachOpaqueArray(item.Get(partsField), func(part gjson.Result) {
		c.indices[1] = j
		j++
		if part.Get("type").String() == "encrypted_content" && opaqueHasString(part, "encrypted_content") {
			add(c, opaquestate.Category{})
		}
	})
}

func addOpaqueMessageBlock(block gjson.Result, c opaqueCandidate, kind opaquestate.Kind, add func(opaqueCandidate, opaquestate.Category)) {
	switch block.Get("type").String() {
	case "thinking":
		c.family = opaquestate.FamilyClaudeThinking
		if opaqueHasString(block, "signature") {
			add(c, opaquestate.CategoryClaudeThinking)
		} else if kind == opaquestate.KindThinkingMissing {
			add(c, opaquestate.Category{})
		}
	case "redacted_thinking":
		if opaqueHasString(block, "data") {
			c.family = opaquestate.FamilyClaudeThinking
			add(c, opaquestate.CategoryClaudeRedacted)
		}
	case "web_search_tool_result":
		c.family = opaquestate.FamilyClaudeSearch
		if opaqueHasString(block, "encrypted_content") {
			add(c, opaquestate.CategoryClaudeSearch)
			return
		}
		forEachOpaqueArray(block.Get("content"), func(part gjson.Result) {
			if opaqueHasString(part, "encrypted_content") {
				add(c, opaquestate.CategoryClaudeSearch)
			}
		})
	}
}

func opaqueEvidenceLocation(e opaquestate.ErrorEvidence) (opaquestate.LocationCandidate, int, bool) {
	ordinal := 0
	msg := strings.TrimLeft(strings.TrimSpace(e.Message), "`")
	if match := opaqueBlockNumber.FindStringSubmatch(msg); len(match) == 2 {
		ordinal, _ = strconv.Atoi(match[1])
	}
	var fromMessage opaquestate.LocationCandidate
	for _, pattern := range []*regexp.Regexp{opaqueInputMessagePath, opaqueMessagePath, opaqueGeminiPath} {
		if path := pattern.FindString(msg); path != "" && strings.HasPrefix(msg, path) {
			path = strings.TrimSpace(strings.TrimSuffix(path, ":"))
			fromMessage = opaquestate.ProjectParam(path).Candidate()
			if fromMessage.IsZero() {
				return fromMessage, ordinal, true
			}
			break
		}
	}
	if e.Param == "" {
		return fromMessage, ordinal, false
	}
	param := strings.TrimSpace(e.Param)
	if !opaqueInputPath.MatchString(param) && opaqueMessagePath.FindString(param) != param && opaqueGeminiPath.FindString(param) != param {
		return opaquestate.LocationCandidate{}, 0, true
	}
	explicit := opaquestate.ProjectParam(param).Candidate()
	conflicting := explicit.IsZero() || (!fromMessage.IsZero() && fromMessage != explicit)
	return explicit, ordinal, conflicting
}

func opaqueLocationMatches(position opaquestate.Position, indices []int, rawParam string, c opaqueCandidate) bool {
	if position != c.position || len(indices) == 0 || len(indices) != c.depth {
		return false
	}
	if position == opaquestate.PositionInputItem && len(indices) == 2 &&
		!strings.Contains(strings.ToLower(rawParam), "."+c.partField+"[") {
		return false
	}
	return slices.Equal(indices, c.indices[:len(indices)])
}

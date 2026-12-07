package opaquestate

import (
	"encoding/json"
	"strings"
)

// ConvField is a registered protocol field of a lossy conversion: a path
// template where "[]" stands for an array index. The concrete indices are
// recorded separately as validated numbers, so a conversion never carries a
// string the caller chose. Paths outside the vocabulary are ConvFieldOther.
//
// The vocabulary covers every field the gateway's conversion notices name
// (apicompat.ConversionNotice and resilience.RecordConversionNotices callers).
// A "subtree" field also stands for any path below it whose remainder is not
// a registered field, for example a JSON Schema below a tool's parameters,
// whose property names are request content.
type ConvField struct {
	_ tag[ConvField]
	enum
}

var (
	// Request fields (sent upstream).
	ConvFieldInputEncryptedContent         = ConvField{enum: enum{"input[].encrypted_content"}}
	ConvFieldInputFunctionCallOutput       = ConvField{enum: enum{"input[].function_call_output"}}
	ConvFieldInputToolSearchArguments      = ConvField{enum: enum{"input.tool_search_call.arguments"}}
	ConvFieldInputContentDetail            = ConvField{enum: enum{"input[].content[].detail"}}
	ConvFieldInputOutputDetail             = ConvField{enum: enum{"input[].output[].detail"}}
	ConvFieldInputTools                    = ConvField{enum: enum{"input[].tools[]"}} // subtree
	ConvFieldInputToolParameters           = ConvField{enum: enum{"input[].tools[].parameters"}}
	ConvFieldInputToolStrict               = ConvField{enum: enum{"input[].tools[].strict"}}
	ConvFieldInputToolFormat               = ConvField{enum: enum{"input[].tools[].format"}}
	ConvFieldContentsPartsThoughtSignature = ConvField{enum: enum{"contents.parts.thoughtSignature"}}
	ConvFieldReasoning                     = ConvField{enum: enum{"reasoning"}}
	ConvFieldReasoningEffort               = ConvField{enum: enum{"reasoning.effort"}}
	ConvFieldReasoningEffortChat           = ConvField{enum: enum{"reasoning_effort"}}
	ConvFieldOutputConfigEffort            = ConvField{enum: enum{"output_config.effort"}}
	ConvFieldOutputConfigFormat            = ConvField{enum: enum{"output_config.format"}}
	ConvFieldOutputConfigFormatSchema      = ConvField{enum: enum{"output_config.format.schema"}}
	ConvFieldThinking                      = ConvField{enum: enum{"thinking"}}
	ConvFieldThinkingType                  = ConvField{enum: enum{"thinking.type"}}
	ConvFieldThinkingBudgetTokens          = ConvField{enum: enum{"thinking.budget_tokens"}}
	ConvFieldMaxOutputTokens               = ConvField{enum: enum{"max_output_tokens"}}
	ConvFieldMaxCompletionTokens           = ConvField{enum: enum{"max_completion_tokens"}}
	ConvFieldMaxTokens                     = ConvField{enum: enum{"max_tokens"}}
	ConvFieldStop                          = ConvField{enum: enum{"stop"}}
	ConvFieldStreamOptions                 = ConvField{enum: enum{"stream_options"}}
	ConvFieldMetadata                      = ConvField{enum: enum{"metadata"}}
	ConvFieldUser                          = ConvField{enum: enum{"user"}}
	ConvFieldInclude                       = ConvField{enum: enum{"include"}}
	ConvFieldTextFormat                    = ConvField{enum: enum{"text.format"}}
	ConvFieldVerbosity                     = ConvField{enum: enum{"verbosity"}}
	ConvFieldToolChoice                    = ConvField{enum: enum{"tool_choice"}}
	ConvFieldToolChoiceDisableParallel     = ConvField{enum: enum{"tool_choice.disable_parallel_tool_use"}}
	ConvFieldToolChoiceTools               = ConvField{enum: enum{"tool_choice.tools[]"}}
	ConvFieldTools                         = ConvField{enum: enum{"tools[]"}} // subtree (namespaced tools)
	ConvFieldToolsParameters               = ConvField{enum: enum{"tools.parameters"}}
	ConvFieldToolParameters                = ConvField{enum: enum{"tools[].parameters"}}
	ConvFieldToolStrict                    = ConvField{enum: enum{"tools[].strict"}}
	ConvFieldToolFormat                    = ConvField{enum: enum{"tools[].format"}}
	ConvFieldToolAllowedCallers            = ConvField{enum: enum{"tools[].allowed_callers"}}
	ConvFieldToolFunctionParameters        = ConvField{enum: enum{"tools[].functionDeclarations[].parameters"}} // subtree (schema)

	// Response fields (returned to the client).
	ConvFieldFinishReason          = ConvField{enum: enum{"finish_reason"}}
	ConvFieldStopReason            = ConvField{enum: enum{"stop_reason"}}
	ConvFieldStatus                = ConvField{enum: enum{"status"}}
	ConvFieldIncompleteReason      = ConvField{enum: enum{"incomplete_details.reason"}}
	ConvFieldChoiceMessageContent  = ConvField{enum: enum{"choices[].message.content[]"}}
	ConvFieldChoiceDeltaContent    = ConvField{enum: enum{"choices[].delta.content[]"}}
	ConvFieldCandidateFinishReason = ConvField{enum: enum{"candidates[].finishReason"}}

	// ConvFieldOther is any field outside the vocabulary.
	ConvFieldOther = ConvField{enum: enum{"other"}}
)

var convFields = newRegistry(
	ConvFieldInputEncryptedContent, ConvFieldInputFunctionCallOutput, ConvFieldInputToolSearchArguments,
	ConvFieldInputContentDetail, ConvFieldInputOutputDetail, ConvFieldInputTools, ConvFieldInputToolParameters,
	ConvFieldInputToolStrict, ConvFieldInputToolFormat, ConvFieldContentsPartsThoughtSignature,
	ConvFieldReasoning, ConvFieldReasoningEffort, ConvFieldReasoningEffortChat, ConvFieldOutputConfigEffort,
	ConvFieldOutputConfigFormat, ConvFieldOutputConfigFormatSchema, ConvFieldThinking, ConvFieldThinkingType,
	ConvFieldThinkingBudgetTokens, ConvFieldMaxOutputTokens, ConvFieldMaxCompletionTokens, ConvFieldMaxTokens,
	ConvFieldStop, ConvFieldStreamOptions, ConvFieldMetadata, ConvFieldUser, ConvFieldInclude,
	ConvFieldTextFormat, ConvFieldVerbosity, ConvFieldToolChoice, ConvFieldToolChoiceDisableParallel,
	ConvFieldToolChoiceTools, ConvFieldTools, ConvFieldToolsParameters, ConvFieldToolParameters,
	ConvFieldToolStrict, ConvFieldToolFormat, ConvFieldToolAllowedCallers, ConvFieldToolFunctionParameters,
	ConvFieldFinishReason, ConvFieldStopReason, ConvFieldStatus, ConvFieldIncompleteReason,
	ConvFieldChoiceMessageContent, ConvFieldChoiceDeltaContent, ConvFieldCandidateFinishReason,
	ConvFieldOther,
)

func ConvFields() []ConvField                   { return convFields.list() }
func ParseConvField(s string) (ConvField, bool) { return convFields.parse(s) }

// Subtree reports whether the field also stands for paths below it.
func (f ConvField) Subtree() bool {
	return f == ConvFieldTools || f == ConvFieldInputTools || f == ConvFieldToolFunctionParameters
}

// Slots returns the number of "[]" index positions of the field's template.
func (f ConvField) Slots() int { return strings.Count(f.name, "[]") }

// Conversion is a lossy protocol conversion on one dispatch: a registered
// field, the indices of its template (validated numbers, or none when the
// source did not name them) and an action. It is built by NewConversion or
// ConversionFromNotice only.
type Conversion struct {
	field  ConvField
	action ConvAction
	idx    [maxConvIndices]int
	n      int
}

const (
	maxConvIndices  = 3
	maxConvPathSize = 256
)

// NewConversion validates a conversion: a registered field, a registered
// action, and either no indices or exactly one per "[]" of the field's
// template, each 0-1000000.
func NewConversion(field ConvField, action ConvAction, indices ...int) (Conversion, bool) {
	if !convFields.valid(field) || !convActions.valid(action) {
		return Conversion{}, false
	}
	if n := len(indices); n != 0 && (n != field.Slots() || n > maxConvIndices) {
		return Conversion{}, false
	}
	c := Conversion{field: field, action: action, n: len(indices)}
	for i, v := range indices {
		if v < 0 || v > maxLocatorIndex {
			return Conversion{}, false
		}
		c.idx[i] = v
	}
	return c, true
}

// ConversionFromNotice maps a conversion notice's concrete field path and
// action ("omit", "map", "default", "legacy_projection_unvalidated") into the
// vocabulary: "tools[3].strict"
// becomes field tools[].strict with index 3. A path outside the vocabulary
// maps to the deepest registered subtree it lies under, or to ConvFieldOther
// without indices. Nothing of path except registered names and validated
// numbers is kept. An unregistered action is refused.
func ConversionFromNotice(path, action string) (Conversion, bool) {
	act, ok := convActions.parse(action)
	if !ok {
		return Conversion{}, false
	}
	field, indices := matchConvPath(path)
	c := Conversion{field: field, action: act, n: len(indices)}
	copy(c.idx[:], indices)
	return c, true
}

// matchConvPath walks path segment by segment, building its template. It
// returns the exact registered field when the whole path matches one, else
// the deepest registered subtree prefix, else ConvFieldOther.
func matchConvPath(path string) (ConvField, []int) {
	other := func() (ConvField, []int) { return ConvFieldOther, nil }
	if path == "" || len(path) > maxConvPathSize {
		return other()
	}
	var (
		tmpl    strings.Builder
		indices []int
		best    ConvField
		bestIdx []int
	)
	note := func() {
		if f, ok := convFields.parse(tmpl.String()); ok && f.Subtree() {
			best, bestIdx = f, append([]int(nil), indices...)
		}
	}
	complete := true
	i := 0
	for i < len(path) && complete {
		if tmpl.Len() > 0 {
			if path[i] != '.' {
				complete = false
				break
			}
			_ = tmpl.WriteByte('.')
			i++
		}
		start := i
		for i < len(path) && isParamNameByte(path[i], i == start) {
			i++
		}
		if i == start {
			complete = false
			break
		}
		_, _ = tmpl.WriteString(path[start:i])
		note()
		for i < len(path) && path[i] == '[' {
			closeAt := strings.IndexByte(path[i:], ']')
			if closeAt < 0 {
				complete = false
				break
			}
			digits := path[i+1 : i+closeAt]
			if digits != "" {
				v, ok := paramIndex(digits)
				if !ok || len(indices) >= maxConvIndices {
					complete = false
					break
				}
				indices = append(indices, v)
			}
			_, _ = tmpl.WriteString("[]")
			i += closeAt + 1
			note()
		}
	}
	if complete {
		if f, ok := convFields.parse(tmpl.String()); ok && f != ConvFieldOther {
			if len(indices) == 0 || len(indices) == f.Slots() {
				return f, indices
			}
		}
	}
	if !best.IsZero() {
		if len(bestIdx) != best.Slots() {
			bestIdx = nil
		}
		return best, bestIdx
	}
	return other()
}

// Field returns the registered field.
func (c Conversion) Field() ConvField { return c.field }

// Action returns the conversion action.
func (c Conversion) Action() ConvAction { return c.action }

// Indices returns a copy of the template indices (empty when unnamed).
func (c Conversion) Indices() []int { return append([]int(nil), c.idx[:c.n]...) }

// IsZero reports whether c was not built by NewConversion or
// ConversionFromNotice.
func (c Conversion) IsZero() bool { return c.field.IsZero() }

// MarshalJSON writes {"field":...,"idx":[...],"action":...}; idx is left out
// when the source named no index.
func (c Conversion) MarshalJSON() ([]byte, error) {
	var idx []int
	if c.n > 0 {
		idx = c.idx[:c.n]
	}
	return json.Marshal(struct {
		Field  ConvField  `json:"field"`
		Idx    []int      `json:"idx,omitempty"`
		Action ConvAction `json:"action"`
	}{c.field, idx, c.action})
}

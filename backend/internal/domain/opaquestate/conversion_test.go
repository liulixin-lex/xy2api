//go:build unit

package opaquestate

import (
	"encoding/json"
	"math"
	"reflect"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// Every field path the gateway's conversion notices produce today maps to a
// registered field (never other), with its array positions as numbers. The
// paths are the shapes each producer formats; schema paths carry property
// names, which are request content and must not survive.
func TestOpaqueStateConversionVocabularyCoversSources(t *testing.T) {
	// The action each producer reports, when it is not omit.
	actions := map[string]string{"tools.parameters": "legacy_projection_unvalidated"} // the Anthropic bridge's unvalidated projection
	cases := []struct {
		path    string
		field   ConvField
		indices []int
	}{
		// service: Gemini compatibility, thought signatures, forwarding, retries.
		{"contents.parts.thoughtSignature", ConvFieldContentsPartsThoughtSignature, nil},
		{"tools[0].functionDeclarations[2].parameters.properties.city.enum", ConvFieldToolFunctionParameters, []int{0, 2}},
		{"tools[1].functionDeclarations[0].parameters.oneOf", ConvFieldToolFunctionParameters, []int{1, 0}},
		{"tools[0].functionDeclarations[0].parameters.properties.my field-name.items.enum", ConvFieldToolFunctionParameters, []int{0, 0}},
		{"tools[0].functionDeclarations[0].parameters.$defs.x.not", ConvFieldToolFunctionParameters, []int{0, 0}},
		{"thinking", ConvFieldThinking, nil},
		{"thinking.budget_tokens", ConvFieldThinkingBudgetTokens, nil},
		{"thinking.type", ConvFieldThinkingType, nil},
		{"output_config.effort", ConvFieldOutputConfigEffort, nil},
		{"output_config.format", ConvFieldOutputConfigFormat, nil},
		{"output_config.format.schema", ConvFieldOutputConfigFormatSchema, nil},
		{"candidates[0].finishReason", ConvFieldCandidateFinishReason, []int{0}},
		{"tool_choice", ConvFieldToolChoice, nil},
		{"tool_choice.disable_parallel_tool_use", ConvFieldToolChoiceDisableParallel, nil},
		{"input.tool_search_call.arguments", ConvFieldInputToolSearchArguments, nil},
		{"input[].encrypted_content", ConvFieldInputEncryptedContent, nil},
		{"input[].function_call_output", ConvFieldInputFunctionCallOutput, nil},
		{"reasoning", ConvFieldReasoning, nil},
		{"reasoning.effort", ConvFieldReasoningEffort, nil},
		{"reasoning_effort", ConvFieldReasoningEffortChat, nil},
		{"stream_options", ConvFieldStreamOptions, nil},
		{"finish_reason", ConvFieldFinishReason, nil},
		{"stop_reason", ConvFieldStopReason, nil},
		{"status", ConvFieldStatus, nil},
		{"incomplete_details.reason", ConvFieldIncompleteReason, nil},
		// pkg/apicompat: bridges and request conversions.
		{"max_output_tokens", ConvFieldMaxOutputTokens, nil},
		{"max_completion_tokens", ConvFieldMaxCompletionTokens, nil},
		{"max_tokens", ConvFieldMaxTokens, nil},
		{"stop", ConvFieldStop, nil},
		{"metadata", ConvFieldMetadata, nil},
		{"user", ConvFieldUser, nil},
		{"include", ConvFieldInclude, nil},
		{"text.format", ConvFieldTextFormat, nil},
		{"verbosity", ConvFieldVerbosity, nil},
		{"tool_choice.tools[3]", ConvFieldToolChoiceTools, []int{3}},
		{"tools[4].allowed_callers", ConvFieldToolAllowedCallers, []int{4}},
		{"tools[0].strict", ConvFieldToolStrict, []int{0}},
		{"tools[2].parameters", ConvFieldToolParameters, []int{2}},
		{"tools[1].format", ConvFieldToolFormat, []int{1}},
		{"tools.parameters", ConvFieldToolsParameters, nil},
		{"input[3].tools[0].parameters", ConvFieldInputToolParameters, []int{3, 0}},
		{"input[0].tools[1].strict", ConvFieldInputToolStrict, []int{0, 1}},
		{"input[0].tools[2].format", ConvFieldInputToolFormat, []int{0, 2}},
		{"tools[1].tools[0].parameters", ConvFieldTools, []int{1}},                          // namespaced tool
		{"input[2].tools[0].children[1].tools[0].strict", ConvFieldInputTools, []int{2, 0}}, // nested namespace
		{"tools[0].unknown_field", ConvFieldTools, []int{0}},                                // below a tool
		{"input[1].content[2].detail", ConvFieldInputContentDetail, []int{1, 2}},
		{"input[0].output[1].detail", ConvFieldInputOutputDetail, []int{0, 1}},
		{"choices[0].message.content[3]", ConvFieldChoiceMessageContent, []int{0, 3}},
		{"choices[1].delta.content[0]", ConvFieldChoiceDeltaContent, []int{1, 0}},
	}
	for _, c := range cases {
		action := actions[c.path]
		if action == "" {
			action = "omit"
		}
		conv, ok := ConversionFromNotice(c.path, action)
		require.True(t, ok, c.path)
		require.Equal(t, action, conv.Action().String(), c.path)
		require.Equal(t, c.field, conv.Field(), c.path)
		require.Equal(t, c.indices, conv.Indices(), c.path)
		require.NotEqual(t, ConvFieldOther, conv.Field(), c.path)
	}
	for _, action := range []string{"omit", "map", "default", "legacy_projection_unvalidated"} {
		conv, ok := ConversionFromNotice("stop", action)
		require.True(t, ok)
		require.Equal(t, action, conv.Action().String())
		require.True(t, conv.Action().Lossy(), action)
	}
	// The unvalidated projection is its own action, never recorded as omit.
	conv, ok := ConversionFromNotice("tools.parameters", "legacy_projection_unvalidated")
	require.True(t, ok)
	require.Equal(t, ConvLegacyProjectionUnvalidated, conv.Action())
	require.NotEqual(t, ConvOmit, conv.Action())
	_, ok = ConversionFromNotice("tools.parameters", "rotate")
	require.False(t, ok, "only registered actions")
	require.False(t, ConvAction{}.Lossy())

	for _, path := range []string{"", "displayLabel", "input[0].encrypted_content.extra", "tools[12345678].strict",
		"a[1][2][3][4]", "x y", "input[0", strings.Repeat("a", maxConvPathSize+1), "工具"} {
		conv, ok := ConversionFromNotice(path, "map")
		require.True(t, ok, path)
		require.Equal(t, ConvFieldOther, conv.Field(), path)
		require.Empty(t, conv.Indices(), path)
	}
}

func TestOpaqueStateNewConversionValidates(t *testing.T) {
	c, ok := NewConversion(ConvFieldToolStrict, ConvOmit, 3)
	require.True(t, ok)
	require.Equal(t, []int{3}, c.Indices())
	_, ok = NewConversion(ConvFieldToolStrict, ConvOmit)
	require.True(t, ok, "the index may be unnamed")
	for _, bad := range []struct {
		f   ConvField
		a   ConvAction
		idx []int
	}{
		{ConvField{}, ConvOmit, nil},
		{ConvFieldToolStrict, ConvAction{}, nil},
		{ConvFieldToolStrict, ConvOmit, []int{1, 2}},
		{ConvFieldStop, ConvOmit, []int{0}},
		{ConvFieldToolStrict, ConvOmit, []int{-1}},
		{ConvFieldToolStrict, ConvOmit, []int{maxLocatorIndex + 1}},
	} {
		_, ok := NewConversion(bad.f, bad.a, bad.idx...)
		require.False(t, ok, bad)
	}
	out, err := json.Marshal(c)
	require.NoError(t, err)
	require.JSONEq(t, `{"field":"tools[].strict","idx":[3],"action":"omit"}`, string(out))
	for _, f := range ConvFields() {
		require.LessOrEqual(t, f.Slots(), maxConvIndices, f.String())
	}
}

// No string a caller passes reaches the exported record: conversions keep
// registered names and numbers only, whatever path they were built from.
func TestOpaqueStateRecorderJSONCarriesNoCallerStrings(t *testing.T) {
	hostile := []string{"displayLabelQzvXw"}
	for _, c := range canaries() {
		hostile = append(hostile, c)
	}
	r := NewRecorder()
	a := r.NewAttempt()
	var direct []Conversion
	for i, h := range hostile {
		for _, path := range []string{
			h,
			"tools[0].functionDeclarations[1].parameters.properties." + h + ".enum",
			"input[" + h + "].encrypted_content",
			"tools[2]." + h,
			h + ".strict",
		} {
			conv, ok := ConversionFromNotice(path, "omit")
			require.True(t, ok)
			if i%2 == 0 {
				a.NoteConversion(conv)
			} else {
				direct = append(direct, conv)
			}
		}
	}
	a.Begin(DispatchStart{AccountID: 1, Conv: direct})
	r.RecordFinal(Final{Outcome: FinalCompleted})
	out, err := r.JSON()
	require.NoError(t, err)
	for _, h := range hostile {
		requireNoFragment(t, string(out), h, "record")
	}
	require.Contains(t, string(out), `"field":"tools[].functionDeclarations[].parameters","idx":[0,1]`)
	require.Contains(t, string(out), `"field":"other"`)
}

// The assignment set is written once, wholesale, with positive rule
// versions: the denominator is exactly the frozen view's buckets.
func TestOpaqueStateAssignments(t *testing.T) {
	r := NewRecorder()
	r.ReplaceAssignments([]Assignment{
		{Experiment: ExperimentCompactionOnReject, Bucket: BucketHoldout, RuleVersion: 1},
		{Experiment: ExperimentOriginRetry, Bucket: BucketControl, RuleVersion: 1},
		{Experiment: ExperimentCompactionOnReject, Bucket: BucketTrial, RuleVersion: 1}, // repeats an experiment
		{Bucket: BucketTrial},                                           // no experiment
		{Experiment: ExperimentOriginRetry},                             // no bucket
		{Experiment: ExperimentCollabLosslessSend, Bucket: BucketTrial}, // no rule version
		{Experiment: ExperimentClaudeSignatureClock, Bucket: BucketTrial, RuleVersion: -1},
	})
	require.False(t, r.Empty(), "an assignment alone is exported: it is the denominator")
	s := r.Snapshot()
	require.Len(t, s.Assignments, 2)
	require.Equal(t, 5, s.Invalid)
	r.ReplaceAssignments([]Assignment{{Experiment: ExperimentOriginRetry, Bucket: BucketTrial, RuleVersion: 1}})
	require.Equal(t, s.Assignments, r.Snapshot().Assignments, "written once: a later set is refused")
	require.Equal(t, 6, r.Snapshot().Invalid)

	// An empty set takes effect: nothing of an earlier resolution remains.
	empty := NewRecorder()
	empty.ReplaceAssignments(nil)
	require.Empty(t, empty.Snapshot().Assignments)
	empty.ReplaceAssignments([]Assignment{{Experiment: ExperimentOriginRetry, Bucket: BucketTrial, RuleVersion: 1}})
	require.Empty(t, empty.Snapshot().Assignments)
	out, err := json.Marshal(s.Assignments)
	require.NoError(t, err)
	require.JSONEq(t, `[{"experiment":"compaction_on_reject","behavior":"checkpoint_protection","bucket":"holdout","rule_version":1},
		{"experiment":"origin_retry","bucket":"control","rule_version":1}]`, string(out))
	require.Equal(t, BehaviorClaudeLateSignature, ExperimentClaudeSignatureClock.Behavior())
	require.True(t, ExperimentCollabLosslessSend.Behavior().IsZero())
	require.LessOrEqual(t, len(Experiments()), MaxAssignments)
}

// Truncating detailed entries does not change what the record says: a
// rejection is latched, counts saturate and mark the record, and a record
// with only integrity information is still exported.
func TestOpaqueStateRecorderIntegrity(t *testing.T) {
	r := NewRecorder()
	for i := 0; i < MaxRejections; i++ {
		r.RecordRejection(Rejection{Kind: KindNone, Form: FormUnrelated})
	}
	r.RecordRejection(Rejection{Kind: KindCiphertextUnverifiable}) // dropped by the limit
	r.RecordFinal(Final{Outcome: FinalFailed})
	s := r.Snapshot()
	require.Len(t, s.Rejections, MaxRejections)
	require.Equal(t, 1, s.Dropped)
	require.True(t, s.Final.Rejected, "the dropped rejection still marks the final")
	require.Equal(t, RecordTruncated, s.Record)

	r = NewRecorder()
	seq := r.BeginDispatch(DispatchStart{AccountID: 1})
	r.AddReceipts(seq, MaxCount-1) // exactly the cap: still exact
	require.Equal(t, MaxCount, r.Snapshot().Dispatch[0].Receipts)
	require.True(t, r.Snapshot().Dispatch[0].ReceiptsExact)
	require.Equal(t, RecordComplete, r.Snapshot().Record)
	r.AddReceipts(seq, math.MaxInt)
	r.AddReceipts(seq, 5)
	r.RecordAction(Action{Code: ActionReasoningOmit, Count: MaxCount + 1})
	r.AddMergeRestored(math.MaxInt)
	r.AddMergeRestored(math.MaxInt)
	s = r.Snapshot()
	require.Equal(t, MaxCount, s.Dispatch[0].Receipts)
	require.False(t, s.Dispatch[0].ReceiptsExact, "a capped receipt count is not exact")
	require.Equal(t, MaxCount, s.Actions[0].Count)
	require.Equal(t, MaxCount, s.Out.MergeRestored)
	require.Equal(t, RecordTruncated, s.Record, "a capped count is not complete")

	r = NewRecorder()
	r.FinishDispatch(1, DispatchResult{Receipts: MaxCount + 9}) // not issued: invalid
	seq = r.BeginDispatch(DispatchStart{AccountID: 1})
	r.FinishDispatch(seq, DispatchResult{Receipts: MaxCount + 9})
	require.Equal(t, MaxCount, r.Snapshot().Dispatch[0].Receipts)
	require.False(t, r.Snapshot().Dispatch[0].ReceiptsExact, "an absolute count above the cap is not exact")
	require.Equal(t, RecordTruncated, r.Snapshot().Record)
	seq = r.BeginDispatch(DispatchStart{AccountID: 1})
	r.FinishDispatch(seq, DispatchResult{Receipts: MaxCount})
	require.True(t, r.Snapshot().Dispatch[1].ReceiptsExact, "exactly the cap is exact")

	r = NewRecorder()
	for i := 0; i < MaxCount+2; i++ {
		r.RecordNotSent()
	}
	s = r.Snapshot()
	require.Equal(t, MaxCount, s.NotSent)
	require.Equal(t, RecordTruncated, s.Record)

	r = NewRecorder()
	for i := 0; i < MaxCount+2; i++ {
		r.RecordShadow(Shadow{})
	}
	require.Equal(t, MaxCount, r.Snapshot().Invalid)

	for name, mark := range map[string]func(*Recorder){
		"unknown": (*Recorder).MarkUnknown,
		"sampled": (*Recorder).MarkSampled,
		"invalid": func(r *Recorder) { r.RecordShadow(Shadow{}) },
		"dropped": func(r *Recorder) {
			a := r.NewAttempt()
			c, _ := NewConversion(ConvFieldStop, ConvOmit)
			for i := 0; i <= MaxConvPerDispatch; i++ {
				a.NoteConversion(c)
			}
		},
	} {
		r := NewRecorder()
		mark(r)
		require.False(t, r.Empty(), name)
		out, err := r.JSON()
		require.NoError(t, err)
		require.NotEmpty(t, out, name)
	}
	require.True(t, NewRecorder().Empty())

	// The final's rejected flag is the recorder's, never the caller's.
	r = NewRecorder()
	r.RecordFinal(Final{Outcome: FinalCompleted, Rejected: true})
	require.False(t, r.Snapshot().Final.Rejected)
}

// Each enumerated type has its own underlying type, so no conversion between
// two of them compiles and a field of one type can only hold its own values.
func TestOpaqueStateEnumTypesDoNotConvert(t *testing.T) {
	values := []any{
		Categories()[0], ProtectedSlots()[0], RecordStates()[0], SentStates()[0], StreamStatuses()[0],
		DispatchOutcomes()[0], Deliveries()[0], Platforms()[0], Carriers()[0], Kinds()[0], Families()[0],
		Forms()[0], LocatorSources()[0], Positions()[0], Permissions()[0], Attributions()[0],
		ClientRetries()[0], ActionScopes()[0], NoticeCarriers()[0], ActionReasons()[0], GrantPhases()[0],
		PreSteps()[0], PlaceholderKinds()[0], ShadowPolicies()[0], Woulds()[0], FinalOutcomes()[0],
		Behaviors()[0], SessionSources()[0], Buckets()[0], LateStages()[0], LateSkips()[0],
		OriginProofs()[0], PlaintextClasses()[0], PlaintextSkips()[0], ContinuationFailures()[0],
		ConvActions()[0], ConvFields()[0], Experiments()[0], ActionCodes()[0], TemplateIDs()[0],
		ErrorCodes()[0], ErrorTypes()[0], RPCStatuses()[0], TextReasons()[0], Keywords()[0],
		DigestDomains()[0], DigestScopes()[0],
	}
	for i, a := range values {
		ta := reflect.TypeOf(a)
		require.Zero(t, ta.Size()-reflect.TypeOf(enum{}).Size(), "%s carries no extra data", ta)
		for j, b := range values {
			if i != j {
				require.False(t, ta.ConvertibleTo(reflect.TypeOf(b)), "%s converts to %s", ta, reflect.TypeOf(b))
			}
		}
	}
}

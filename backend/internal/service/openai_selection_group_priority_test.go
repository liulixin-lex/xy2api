//go:build unit

package service

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

// withGroupPriorityOverride 把账号加入 groupID，并可选设置该分组内的优先级覆盖值。
// 只改 AccountGroups，绝不改 Account.Priority。
func withGroupPriorityOverride(account *Account, groupID int64, override *int) {
	for i := range account.AccountGroups {
		if account.AccountGroups[i].GroupID == groupID {
			account.AccountGroups[i].PriorityOverride = override
			return
		}
	}
	account.AccountGroups = append(account.AccountGroups, AccountGroup{AccountID: account.ID, GroupID: groupID, PriorityOverride: override})
}

func TestOpenAISelectionKeyUsesGroupPriority(t *testing.T) {
	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	view := selectionTestView(now)
	overridden, plain := selectionTestAccount(1, 50), selectionTestAccount(2, 10)
	withGroupPriorityOverride(overridden, 7, new(1))
	withGroupPriorityOverride(overridden, 8, nil)
	withGroupPriorityOverride(plain, 7, nil)
	withGroupPriorityOverride(plain, 8, nil)

	inA := buildSelectionKey(view, 7, "m", overridden, selectionRequest{}, now)
	require.Equal(t, 1, inA.Priority)
	require.True(t, selectionLess(inA, buildSelectionKey(view, 7, "m", plain, selectionRequest{}, now)), "override 1 ranks before default 10 in group A")

	inB := buildSelectionKey(view, 8, "m", overridden, selectionRequest{}, now)
	require.Equal(t, 50, inB.Priority)
	require.True(t, selectionLess(buildSelectionKey(view, 8, "m", plain, selectionRequest{}, now), inB), "group B keeps the default priority")

	require.Equal(t, 50, buildSelectionKey(view, 0, "m", overridden, selectionRequest{}, now).Priority)
	require.Equal(t, 50, overridden.Priority, "the group value is never written into Account.Priority")
}

func TestOpenAISelectionRuntimeRanksByGroupPriority(t *testing.T) {
	overridden, plain := selectionFixtureAccount(1, 50), selectionFixtureAccount(2, 10)
	overridden.GroupIDs, plain.GroupIDs = []int64{7, 8}, []int64{7, 8}
	withGroupPriorityOverride(&overridden, 7, new(1))
	withGroupPriorityOverride(&overridden, 8, nil)
	withGroupPriorityOverride(&plain, 7, nil)
	withGroupPriorityOverride(&plain, 8, nil)
	f := newSelectionRuntimeFixture(t, overridden, plain)
	selectIn := func(groupID int64) int64 {
		t.Helper()
		ctx := resilience.WithRequestState(context.Background(), resilience.NewRequestState())
		result, _, err := f.svc.SelectAccountWithSchedulerForCapability(ctx, ptrInt64Selection(groupID), "", "", "m", nil, OpenAIUpstreamTransportHTTPSSE, OpenAIEndpointCapabilityResponses, false, false, true, PlatformOpenAI)
		require.NoError(t, err)
		require.NotNil(t, result)
		result.ReleaseFunc()
		return result.Account.ID
	}
	require.Equal(t, int64(1), selectIn(7), "group A uses the override")
	require.Equal(t, int64(2), selectIn(8), "group B is unaffected by group A's override")
	require.Equal(t, 50, f.repo.accounts[0].Priority)
}

func TestOpenAISelectionSessionTakeoverUsesGroupPriority(t *testing.T) {
	cases := []struct {
		name  string
		setup func(*selectionSessionFixture)
		want  bool
	}{
		// 候选默认 6（比 owner 的 5 低），A 组覆盖为 1，应接管。
		{"candidate_override_better", func(f *selectionSessionFixture) {
			f.candidates[0].Priority = 6
			withGroupPriorityOverride(f.candidates[0], 7, new(1))
		}, true},
		// 候选默认 1，但 A 组覆盖为 9，不接管。
		{"candidate_override_worse", func(f *selectionSessionFixture) {
			withGroupPriorityOverride(f.candidates[0], 7, new(9))
		}, false},
		// owner 在 A 组覆盖为 0，候选默认 1 不再更优。
		{"owner_override_better", func(f *selectionSessionFixture) {
			withGroupPriorityOverride(f.owner, 7, new(0))
		}, false},
		// 覆盖值只在 B 组，A 组仍按默认值比较。
		{"override_other_group", func(f *selectionSessionFixture) {
			f.candidates[0].Priority = 6
			withGroupPriorityOverride(f.candidates[0], 8, new(0))
		}, false},
		{"all_null_unchanged", func(f *selectionSessionFixture) {
			withGroupPriorityOverride(f.candidates[0], 7, nil)
			withGroupPriorityOverride(f.owner, 7, nil)
		}, true},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			f := selectionNewSessionFixture()
			f.candidates = f.candidates[:1]
			tt.setup(f)
			ownerDefault, candidateDefault := f.owner.Priority, f.candidates[0].Priority
			result := f.selectNow(context.Background())
			if tt.want {
				require.NotNil(t, result)
				require.Equal(t, int64(1), f.binding.owner)
				result.ReleaseFunc()
			} else {
				require.Nil(t, result)
				require.Equal(t, int64(10), f.binding.owner)
			}
			require.Zero(t, f.slots.held)
			require.Equal(t, ownerDefault, f.owner.Priority)
			require.Equal(t, candidateDefault, f.candidates[0].Priority)
		})
	}
}

func TestOpenAISelectionSessionSwitchLogsGroupPriority(t *testing.T) {
	output := captureSchedObsLogs(t)
	f := selectionNewSessionFixture()
	f.candidates = f.candidates[:1]
	f.candidates[0].Priority = 6
	withGroupPriorityOverride(f.candidates[0], 7, new(1))
	withGroupPriorityOverride(f.owner, 7, new(3))
	result := f.selectNow(context.Background())
	require.NotNil(t, result)
	defer result.ReleaseFunc()
	var events []map[string]any
	for _, row := range schedObsLogRecords(t, output) {
		if row["msg"] == "sched_quality.session_switch" {
			events = append(events, row)
		}
	}
	require.Len(t, events, 1)
	require.Equal(t, float64(3), events[0]["from_priority"])
	require.Equal(t, float64(1), events[0]["to_priority"])
}

func TestOpenAISelectionRuntimeTakeoverPreflightUsesGroupPriority(t *testing.T) {
	for _, overridden := range []bool{false, true} {
		t.Run(map[bool]string{false: "default", true: "override"}[overridden], func(t *testing.T) {
			owner, candidate := selectionFixtureAccount(10, 5), selectionFixtureAccount(1, 9)
			if overridden {
				withGroupPriorityOverride(&candidate, 7, new(1))
			}
			f := newSelectionRuntimeFixture(t, owner, candidate)
			f.cache.sessionBindings["openai:session"] = owner.ID
			selected := f.selectNow(t, context.Background(), "session", nil)
			if overridden {
				require.Equal(t, candidate.ID, selected.Account.ID, "group override makes the candidate a takeover target")
				require.NotEmpty(t, f.cache.casKeys)
			} else {
				require.Equal(t, owner.ID, selected.Account.ID)
				require.Empty(t, f.cache.casKeys)
			}
		})
	}
}

func TestOpenAISelectionCandidateConstraintUsesGroupPriority(t *testing.T) {
	ctx := WithOpenAISelectionCandidateConstraint(context.Background(), 1, 7, "m", 99)
	constraint := openAIRequestCandidateConstraintFrom(ctx)
	require.NotNil(t, constraint)
	require.Equal(t, 1, constraint.originalPriority)
	require.Equal(t, int64(7), constraint.groupID)
	req := OpenAIAccountScheduleRequest{RequestedModel: "m", candidateConstraint: constraint}

	overridden := selectionTestAccount(2, 50)
	withGroupPriorityOverride(overridden, 7, new(1))
	require.Empty(t, requestCandidateConstraintFailure(req, overridden), "group value 1 matches")

	defaultMatches := selectionTestAccount(3, 1)
	withGroupPriorityOverride(defaultMatches, 7, new(5))
	require.Equal(t, "request_candidate_constraint", requestCandidateConstraintFailure(req, defaultMatches), "default 1 is shadowed by group value 5")

	inherited := selectionTestAccount(4, 1)
	withGroupPriorityOverride(inherited, 7, nil)
	require.Empty(t, requestCandidateConstraintFailure(req, inherited), "NULL override inherits the default")

	otherGroup := *constraint
	otherGroup.groupID = 8
	require.Equal(t, "request_candidate_constraint", requestCandidateConstraintFailure(OpenAIAccountScheduleRequest{RequestedModel: "m", candidateConstraint: &otherGroup}, overridden), "group B compares the default 50")
}

func TestConversionRetryConstraintUsesRequestGroupPriority(t *testing.T) {
	original, shadowed, match := selectionFixtureAccount(10, 50), selectionFixtureAccount(2, 1), selectionFixtureAccount(3, 50)
	withGroupPriorityOverride(&original, 7, new(1))
	withGroupPriorityOverride(&shadowed, 7, new(9))
	withGroupPriorityOverride(&match, 7, new(1))
	f := newSelectionRuntimeFixture(t, original, shadowed, match)
	c, state := conversionRetryTestContext(t, `{"model":"m","messages":[{"role":"user","content":"hello"}]}`)
	state.SetGroup(7)
	captureConversionTestWire(t, c, &f.repo.accounts[0], `{"model":"m","input":"hello"}`)
	failure := openAIConversionRetryError(c, &http.Response{StatusCode: 200}, &f.repo.accounts[0], "m", false, "", gatewayConversionText("conversion failed"), &apicompat.UpstreamConversionError{SourceProtocol: "responses", Field: "output", Reason: "conflicting output identity"})
	require.NotNil(t, failure)
	require.True(t, f.svc.StartOpenAIConversionRetry(c, &f.repo.accounts[0], failure))
	constraint := openAIRequestCandidateConstraintFrom(c.Request.Context())
	require.NotNil(t, constraint)
	require.Equal(t, 1, constraint.originalPriority, "the original account's group value is stored")
	require.Equal(t, int64(7), constraint.groupID)
	require.Equal(t, 50, f.repo.accounts[0].Priority)

	selected, _, err := f.svc.SelectAccountWithSchedulerForCapability(c.Request.Context(), ptrInt64Selection(7), "", "", "m", nil, OpenAIUpstreamTransportHTTPSSE, OpenAIEndpointCapabilityChatCompletions, false, false, true, PlatformOpenAI)
	require.NoError(t, err)
	require.NotNil(t, selected)
	defer selected.ReleaseFunc()
	require.Equal(t, match.ID, selected.Account.ID)
	require.Equal(t, []int64{match.ID}, f.attempts, "the default-priority match is filtered by its group value before slot acquisition")
}

func TestConversionRetryConstraintWithoutGroupUsesDefault(t *testing.T) {
	original := selectionFixtureAccount(10, 4)
	withGroupPriorityOverride(&original, 7, new(1))
	f := newSelectionRuntimeFixture(t, original, selectionFixtureAccount(2, 4))
	c, _ := conversionRetryTestContext(t, `{"model":"m","messages":[{"role":"user","content":"hello"}]}`)
	captureConversionTestWire(t, c, &f.repo.accounts[0], `{"model":"m","input":"hello"}`)
	failure := openAIConversionRetryError(c, &http.Response{StatusCode: 200}, &f.repo.accounts[0], "m", false, "", gatewayConversionText("conversion failed"), &apicompat.UpstreamConversionError{SourceProtocol: "responses", Field: "output", Reason: "conflicting output identity"})
	require.NotNil(t, failure)
	require.True(t, f.svc.StartOpenAIConversionRetry(c, &f.repo.accounts[0], failure))
	constraint := openAIRequestCandidateConstraintFrom(c.Request.Context())
	require.NotNil(t, constraint)
	require.Equal(t, 4, constraint.originalPriority)
	require.Zero(t, constraint.groupID)
}

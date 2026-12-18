//go:build unit

package service

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/stretchr/testify/require"
)

func persistentEffortMark(model string) CapabilityMark {
	return CapabilityMark{Model: model, Protocol: resilience.CapabilityProtocolResponses, Shape: persistentEffortMarkShape, Reason: persistentEffortMarkReason}
}

// The cooldown keeps its length: refusals within it do not extend it, so the
// upstream is asked again after an hour.
func TestPersistentEffortCooldownLength(t *testing.T) {
	account := capabilityTestAccount(1)
	svc := &OpenAIGatewayService{accountRepo: &capabilityRepo{accounts: map[int64]*Account{1: account}}}
	mark := persistentEffortMark("synthetic-model")
	key := capabilityMarkExtraKey(mark.Model, mark.Protocol, mark.Shape)
	learn := func() time.Time {
		t.Helper()
		require.NoError(t, svc.LearnCapabilityMark(context.Background(), account, mark))
		return capabilityMarkFromExtra(account.Extra[key]).ExpiresAt
	}
	first := learn()
	require.WithinDuration(t, time.Now().Add(time.Hour), first, time.Minute)

	nearEnd := *capabilityMarkFromExtra(account.Extra[key])
	nearEnd.ExpiresAt = time.Now().Add(time.Minute).UTC()
	account.Extra[key] = nearEnd
	require.True(t, nearEnd.ExpiresAt.Equal(learn()))

	nearEnd.ExpiresAt = time.Now().Add(-time.Second)
	account.Extra[key] = nearEnd
	require.Nil(t, account.CapabilityMarked(mark.Model, mark.Protocol, mark.Shape, time.Now()))
	require.WithinDuration(t, time.Now().Add(time.Hour), learn(), time.Minute)
}

func TestPersistentEffortCooldownIsLearnedFromTheRefusal(t *testing.T) {
	refusal := []byte(`{"error":{"code":"model_not_supported","message":"This model does not support reasoning effort 'disabled'","param":"model"}}`)
	for name, tc := range map[string]struct {
		effort string
		extra  string
		output bool
		shape  string
	}{
		"persistent": {effort: "disabled", shape: persistentEffortMarkShape},
		// The gateway itself adds this tool for Codex on some accounts.
		"image tool":              {effort: "disabled", extra: `,"tools":[{"type":"image_generation"}]`, shape: persistentEffortMarkShape},
		"compaction":              {effort: "disabled", extra: `,"input":[{"type":"compaction_trigger"}]`, shape: persistentEffortMarkShape},
		"image tool, other level": {effort: "high", extra: `,"tools":[{"type":"image_generation"}]`},
		"another level":           {effort: "high", shape: "*"},
		"after output":            {effort: "disabled", output: true},
	} {
		t.Run(name, func(t *testing.T) {
			account := capabilityTestAccount(1)
			svc := &OpenAIGatewayService{accountRepo: &capabilityRepo{accounts: map[int64]*Account{1: account}}}
			withResilienceSettings(t, nil)
			state := resilience.NewRequestState()
			ctx := resilience.WithRequestState(context.Background(), state)
			if tc.output {
				state.NoteSemanticOutput(time.Now())
			}
			learn := svc.capabilityFailureLearner(ctx, account, []byte(`{"model":"synthetic-model","reasoning":{"effort":"`+tc.effort+`"}`+tc.extra+`}`), resilience.CapabilityProtocolResponses)
			if learn != nil {
				learn(http.StatusBadRequest, refusal)
				learn(http.StatusBadRequest, refusal)
			}
			var shapes []string
			for key, value := range account.Extra {
				if strings.HasPrefix(key, CapabilityMarksExtraKey+"_") {
					shapes = append(shapes, capabilityMarkFromExtra(value).Shape)
				}
			}
			if tc.shape == "" {
				require.Empty(t, shapes)
				return
			}
			require.Equal(t, []string{tc.shape}, shapes)
		})
	}
}

// What else an image or compaction request is refused for says nothing about
// the model, at this level as at any other.
func TestPersistentEffortCooldownLearnsOnlyTheLevelFromSpecialRequests(t *testing.T) {
	withResilienceSettings(t, nil)
	account := capabilityTestAccount(1)
	svc := &OpenAIGatewayService{accountRepo: &capabilityRepo{accounts: map[int64]*Account{1: account}}}
	ctx := resilience.WithRequestState(context.Background(), resilience.NewRequestState())
	body := `{"model":"synthetic-model","reasoning":{"effort":"disabled"},"tools":[{"type":"image_generation"}]}`
	svc.capabilityFailureLearner(ctx, account, []byte(body), resilience.CapabilityProtocolResponses)(http.StatusBadRequest, []byte(`{"error":{"code":"model_not_supported","message":"Model not supported"}}`))
	for key := range account.Extra {
		require.NotContains(t, key, CapabilityMarksExtraKey)
	}
}

// Administrators see the cooldown apart from the other marks and clear one
// without the other.
func TestPersistentEffortCooldownAdminState(t *testing.T) {
	const cooldown, marked = "persistent_cooldown", "capability_marked"
	for _, action := range []string{cooldown, marked, "reset"} {
		t.Run(action, func(t *testing.T) {
			svc, engine, adminRepo := schedAdminFixture()
			account := adminRepo.rows[1]
			account.Type, account.Credentials = AccountTypeAPIKey, map[string]any{"api_key": "test"}
			repo := &capabilityRepo{accounts: map[int64]*Account{1: account}}
			gateway := &OpenAIGatewayService{accountRepo: repo}
			require.NoError(t, gateway.LearnCapabilityMark(context.Background(), account, persistentEffortMark("synthetic-model")))
			svc.d.Now, engine.resetAt = time.Now, time.Now()
			svc.d.Capability = &adminServiceImpl{accountRepo: repo}
			kinds := func() map[string]*time.Time {
				states, err := svc.AutoStates(context.Background(), 1)
				require.NoError(t, err)
				found := map[string]*time.Time{}
				for _, state := range states {
					if state.Kind == cooldown || state.Kind == marked {
						require.True(t, state.Clearable)
						found[state.Kind] = state.Until
					}
				}
				return found
			}
			only := kinds()
			require.Len(t, only, 1)
			require.WithinDuration(t, time.Now().Add(time.Hour), *only[cooldown], time.Minute)

			require.NoError(t, gateway.LearnCapabilityMark(context.Background(), account, syntheticCapabilityMark()))
			both := kinds()
			require.Len(t, both, 2)
			require.WithinDuration(t, time.Now().Add(CapabilityMarkTTL), *both[marked], time.Minute)

			if action == "reset" {
				result, err := svc.Reset(context.Background(), 1, 7)
				require.NoError(t, err)
				require.Contains(t, result.Cleared, cooldown)
				require.Contains(t, result.Cleared, marked)
				require.Empty(t, result.Failed)
				require.Empty(t, kinds())
				return
			}
			cleared, err := svc.ClearAutoState(context.Background(), 1, action, 7)
			require.NoError(t, err)
			require.True(t, cleared)
			left := kinds()
			require.Len(t, left, 1)
			require.NotContains(t, left, action)
		})
	}
}

// coolingFixture has account 1 preferred but cooling, and the rest free.
func coolingFixture(t *testing.T, ids ...int64) *selectionRuntimeFixture {
	t.Helper()
	accounts := make([]Account, 0, len(ids))
	for _, id := range ids {
		account := selectionFixtureAccount(id, int(id))
		if id == 1 {
			mark := persistentEffortMark("m")
			mark.Fingerprint, mark.ExpiresAt = capabilityFingerprint(&account), time.Now().Add(time.Hour)
			account.Extra = map[string]any{capabilityMarkExtraKey(mark.Model, mark.Protocol, mark.Shape): mark}
		}
		accounts = append(accounts, account)
	}
	return newSelectionRuntimeFixture(t, accounts...)
}

func persistentEffortTestContext(body string) context.Context {
	ctx := resilience.WithRequestState(context.Background(), resilience.NewRequestState())
	return WithOpenAIPersistentEffortRequest(ctx, []byte(body))
}

const persistentEffortTestBody = `{"model":"m","reasoning":{"effort":"disabled"},"input":"hello"}`

// Each selection judges the cooldown for itself: one that had to go without it,
// or an optional extra one, changes nothing for the next.
func TestPersistentEffortCooldownLivesForOneSelection(t *testing.T) {
	withResilienceSettings(t, nil)
	f := coolingFixture(t, 1, 2, 3)
	ctx, group := persistentEffortTestContext(persistentEffortTestBody), ptrInt64Selection(7)
	pick := func(excluded ...int64) int64 {
		t.Helper()
		blocked := map[int64]struct{}{}
		for _, id := range excluded {
			blocked[id] = struct{}{}
		}
		selection, _, err := f.svc.SelectAccountWithSchedulerForCapability(ctx, group, "", "", "m", blocked, OpenAIUpstreamTransportHTTPSSE, OpenAIEndpointCapabilityResponses, false, false, true, PlatformOpenAI)
		require.NoError(t, err)
		CombineSelectionRelease(selection, nil)()
		return selection.Account.ID
	}
	require.EqualValues(t, 2, pick())
	require.EqualValues(t, 1, pick(2, 3), "better than none")
	require.EqualValues(t, 3, pick(2))

	_, err := f.svc.SelectCollabAccount(ctx, group, "m", OpenAIEndpointCapabilityResponses, 0, map[int64]bool{2: true, 3: true})
	require.ErrorIs(t, err, ErrNoAvailableAccounts)
	require.EqualValues(t, 3, pick(2))
}

// An account that starts cooling while a request waits for it still takes the
// request: it was chosen, and there may be no other.
func TestPersistentEffortCooldownSparesWaitingRequest(t *testing.T) {
	withResilienceSettings(t, nil)
	f := coolingFixture(t, 1)
	ctx := context.WithValue(persistentEffortTestContext(persistentEffortTestBody), openAISelectionRequestKey{}, OpenAIAccountScheduleRequest{
		GroupID: ptrInt64Selection(7), Platform: PlatformOpenAI, RequestedModel: "m", RequiredTransport: OpenAIUpstreamTransportHTTPSSE, RequiredCapability: OpenAIEndpointCapabilityResponses,
	})
	_, vetoed, reason := f.svc.SelectionAdmissionVetoLatest(ctx, &f.repo.accounts[0])
	require.False(t, vetoed, reason)
}

// Requests that one account alone can serve never see the cooldown.
func TestPersistentEffortCooldownRequests(t *testing.T) {
	chain := WithOpenAIHTTPParentContext(context.Background(), &OpenAIHTTPParent{})
	for name, tc := range map[string]struct {
		ctx  context.Context
		body string
		want bool
	}{
		"persistent":    {context.Background(), persistentEffortTestBody, true},
		"another level": {context.Background(), `{"model":"m","reasoning":{"effort":"max"},"input":"hello"}`, false},
		"chain":         {chain, persistentEffortTestBody, false},
		"stored item":   {context.Background(), `{"model":"m","reasoning":{"effort":"disabled"},"input":[{"type":"item_reference","id":"msg_1"}]}`, false},
		"conversation":  {context.Background(), `{"model":"m","reasoning":{"effort":"disabled"},"conversation":"conv_1","input":"hello"}`, false},
	} {
		t.Run(name, func(t *testing.T) {
			_, marked := WithOpenAIPersistentEffortRequest(tc.ctx, []byte(tc.body)).Value(openAIPersistentRequestKey{}).(*openAIPersistentRequest)
			require.Equal(t, tc.want, marked)
		})
	}
}

// Only an account that another one would have come before is a stand-in. What
// the session's own or the parent's account answers stands, and so does the
// answer of an account that was taken for want of others.
func TestPersistentEffortCooldownStandIn(t *testing.T) {
	withResilienceSettings(t, nil)
	for name, tc := range map[string]struct {
		selected, parent int64
		lifted, optional bool
		// unseen: the selection did not come across the cooling account. It may be
		// on the avoidance list, or excluded since an earlier selection.
		unseen, avoided, before bool
		want                    bool
	}{
		"another account":  {selected: 3, want: true},
		"none cooling":     {selected: 3, unseen: true},
		"owner avoided":    {selected: 3, unseen: true, avoided: true, want: true},
		"excluded by now":  {selected: 3, unseen: true, before: true, want: true},
		"own after others": {selected: 2, unseen: true, before: true},
		"session's own":    {selected: 2},
		"parent's":         {selected: 4, parent: 4},
		"cooldown lifted":  {selected: 3, lifted: true},
		"optional attempt": {selected: 3, optional: true},
	} {
		t.Run(name, func(t *testing.T) {
			ctx := persistentEffortTestContext(persistentEffortTestBody)
			resilience.StateFrom(ctx).NoteStickyOwner(2)
			require.False(t, openAILeftRefusingSite(ctx))
			openAIPersistentRequestFrom(ctx).standIn.Store(tc.before)
			if tc.avoided {
				resilience.StateFrom(ctx).SetAvoided(map[int64]struct{}{2: {}})
			}
			if tc.optional {
				ctx = context.WithValue(ctx, collabSelectionKey{}, int64(0))
			}
			svc := &OpenAIGatewayService{}
			ctx, selection := svc.withPersistentEffortCooldown(ctx, ptrInt64Selection(7))
			selection.parent = tc.parent
			selection.skipped.Store(!tc.unseen)
			selection.lifted.Store(tc.lifted)
			svc.notePersistentEffortSelection(ctx, ptrInt64Selection(7), "session", selection, &Account{ID: tc.selected})
			require.Equal(t, tc.want, openAILeftRefusingSite(ctx))
		})
	}
}

// The mark reaches the database before the copy that selection reads first. A
// sub-agent that selects in between does not move its parent's session either.
func TestPersistentEffortCooldownBetweenDatabaseAndSnapshot(t *testing.T) {
	for _, subAgent := range []bool{true, false} {
		for _, stale := range []bool{true, false} {
			t.Run(fmt.Sprintf("subAgent=%t/stale=%t", subAgent, stale), func(t *testing.T) {
				withResilienceSettings(t, nil)
				f := coolingFixture(t, 1, 2)
				f.cache.sessionBindings["openai:session"] = 1
				cached := []*Account{new(f.repo.accounts[0]), new(f.repo.accounts[1])}
				if stale {
					cached[0].Extra = nil
				}
				f.svc.schedulerSnapshot = &SchedulerSnapshotService{cache: &openAISnapshotCacheStub{
					snapshotAccounts: cached, accountsByID: map[int64]*Account{1: cached[0], 2: cached[1]},
				}}
				ctx := context.Background()
				if subAgent {
					ctx = context.WithValue(ctx, openAITerminalRejectionScopeKey{}, openAITerminalRejectionScope{
						session: "child", hasParent: true, preserveBinding: true, selectionPreservesBinding: &atomic.Bool{},
					})
				}
				result := f.selectNow(t, WithOpenAIPersistentEffortRequest(ctx, []byte(persistentEffortTestBody)), "session", nil)
				require.EqualValues(t, 2, result.Account.ID)
				want := int64(2)
				if subAgent {
					want = 1
				}
				require.Equal(t, want, f.cache.sessionBindings["openai:session"])
			})
		}
	}
}

// A managed background request is sent upstream once, also from a stand-in. A
// sub-agent's checkpoint stays where the sub-agent works.
func TestPersistentEffortCooldownKeepsRequestOnStandIn(t *testing.T) {
	withResilienceSettings(t, nil)
	for name, tc := range map[string]struct {
		background, held, avoided, stays bool
	}{
		"ordinary":                        {},
		"managed background":              {background: true, stays: true},
		"sub-agent away from the session": {avoided: true},
		"with a checkpoint":               {avoided: true, held: true, stays: true},
		"checkpoint of unknown origin":    {held: true},
	} {
		t.Run(name, func(t *testing.T) {
			ctx := persistentEffortTestContext(persistentEffortTestBody)
			openAIPersistentRequestFrom(ctx).standIn.Store(true)
			resilience.StateFrom(ctx).NoteStickyOwner(1)
			if tc.avoided {
				resilience.StateFrom(ctx).SetAvoided(map[int64]struct{}{1: {}})
			}
			ctx = context.WithValue(ctx, openAISiteHeldStateKey{}, tc.held)
			c, _ := newOpenAIUpstreamErrorTestContext(t)
			c.Request = c.Request.WithContext(ctx)
			if tc.background {
				c.Set(bgRequestKey, &backgroundRequest{})
			}
			account := capabilityTestAccount(2)
			svc := &OpenAIGatewayService{accountRepo: &capabilityRepo{accounts: map[int64]*Account{2: account}}}
			const vague = `{"error":{"message":"Upstream request failed"}}`
			failure := svc.failoverOpenAIUnexplainedRejection(ctx, c, account, newOpenAIUpstreamErrorResponse(http.StatusBadRequest, vague), []byte(vague), "m")
			require.Equal(t, tc.stays, failure == nil)
		})
	}
}

package repository

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
)

//go:embed error_budget_count.lua
var countBudgetLua string
var countBudget = redis.NewScript(countBudgetLua)

var budgetRules = func() string {
	names := []string{}
	for _, b := range opaquestate.Behaviors() {
		names = append(names, b.String())
	}
	data, _ := json.Marshal(names)
	return string(data)
}()

func (s *resilienceStore) CountBudgetTerminal(ctx context.Context, e service.BudgetTerminal, limits resilience.ErrorBudgetSettings, baseline int64) ([]service.BudgetCrossing, error) {
	if e.GroupID <= 0 || e.RequestID == "" || len(e.Attributed) == 0 {
		return nil, nil
	}
	digest := func(label string) string {
		return opaquestate.Sum(opaquestate.DomainBudgetEvent, opaquestate.StringPart(e.RequestID), opaquestate.StringPart(label)).Hex()
	}
	id := digest("group")
	if id == "" {
		return nil, errors.New("budget event identity unavailable")
	}
	events := make([][]any, 0, len(e.Attributed))
	for _, a := range e.Attributed {
		b := a.Behavior
		if !b.IsZero() {
			events = append(events, []any{b.String(), digest(b.String()), a.Version, a.Action.String(), e.Outcome.String()})
		}
	}
	raw, _ := json.Marshal(events)
	result, err := countBudget.Run(ctx, s.rdb, nil, "count", e.GroupID, budgetRules, limits.MaxNewVisiblePerGroup, limits.MaxGroupShareOfBaseline, baseline, limits.MaxChildTerminalPerGroup, string(limits.Mode), e.At.UnixMilli(), string(raw), id).Text()
	if err != nil {
		return nil, err
	}
	var wire []struct {
		Behavior, Reason string
		Version          int
		Locked           bool
	}
	if err = json.Unmarshal([]byte(result), &wire); err != nil {
		return nil, err
	}
	var out []service.BudgetCrossing
	for _, v := range wire {
		b, _ := opaquestate.ParseBehavior(v.Behavior)
		reason, _ := opaquestate.ParseActionReason(v.Reason)
		out = append(out, service.BudgetCrossing{Behavior: b, Reason: reason, Version: v.Version, Locked: v.Locked})
	}
	return out, nil
}

func (s *resilienceStore) ReadBudget(ctx context.Context, group int64, limits resilience.ErrorBudgetSettings, grants []resilience.LossyGrant) (service.BudgetStatus, error) {
	st := service.BudgetStatus{GroupID: group, GrantRemaining: map[string]int64{}}
	result, err := countBudget.Run(ctx, s.rdb, nil, "read", group, budgetRules, limits.MaxNewVisiblePerGroup, limits.MaxGroupShareOfBaseline, 0, limits.MaxChildTerminalPerGroup, string(limits.Mode)).Text()
	if err != nil {
		return st, err
	}
	if err = json.Unmarshal([]byte(result), &st); err != nil {
		return st, err
	}
	for _, g := range grants {
		if g.GroupID != group {
			continue
		}
		st.GrantRemaining[fmt.Sprintf("%s:v%d", g.Category, g.Version)] = 0
	}
	return st, nil
}

var unlockBudget = redis.NewScript(`
local raw=redis.call('GET',KEYS[1])
if not raw then return 0 end
local lock=cjson.decode(raw)
local clock=redis.call('TIME')
if lock.rule_version~=tonumber(ARGV[1]) or tonumber(clock[1])<lock.earliest_review_at then return 0 end
redis.call('HSET',KEYS[2],'version',lock.rule_version+1,'start',tonumber(clock[1])*1000+math.floor(tonumber(clock[2])/1000),'reviewer',ARGV[3],'review',ARGV[4])
redis.call('SREM',KEYS[3],ARGV[2])
redis.call('DEL',KEYS[1])
redis.call('XADD',KEYS[4],'*','action','unlock','behavior',ARGV[5],'group',ARGV[2],'version',lock.rule_version+1,'actor',ARGV[3],'review',ARGV[4])
return 1`)

func (s *resilienceStore) UnlockBudget(ctx context.Context, group int64, b opaquestate.Behavior, version int, actor, review int64) (bool, error) {
	id := strconv.FormatInt(group, 10)
	suffix := b.String() + ":" + id
	return unlockBudget.Run(ctx, s.rdb, []string{budgetPrefix + "lock:" + suffix, budgetPrefix + "rule:" + suffix, budgetPrefix + "locked:" + b.String(), budgetPrefix + "audit"}, version, id, actor, review, b.String()).Bool()
}

const budgetPrefix = "xy:enc:budget:"

var approveBudgetChange = redis.NewScript(`
local changes=cjson.decode(ARGV[1])
if #changes>0 or ARGV[5]~='1' then
 if redis.call('EXISTS',KEYS[1]..'grants:write')==1 or redis.call('HGET',KEYS[1]..'grants','mode')~='enforce' then return -1 end
end
local conflict=false
for _,c in ipairs(changes) do
 if redis.call('SCARD',KEYS[1]..'locked:'..c[1])>0 then conflict=true end
end
if conflict and ARGV[2]~='1' then return 0 end
if #changes>0 and (tonumber(ARGV[3])<=0 or tonumber(ARGV[4])<=0) then return 0 end
local now=redis.call('TIME')[1]
for _,c in ipairs(changes) do
 redis.call('SET',KEYS[1]..'enabled:'..c[1]..':'..c[2],now,'EX',604800)
 redis.call('XADD',KEYS[1]..'audit','*','action',conflict and 'emergency_override' or 'approve_expansion','behavior',c[1],'group',c[2],'actor',ARGV[3],'review',ARGV[4])
end
return 1`)

func (s *resilienceStore) CheckBudgetChange(ctx context.Context, changes []resilience.BudgetExpansion, a service.BudgetApproval) (bool, error) {
	items := make([][2]string, 0, len(changes))
	for _, v := range changes {
		items = append(items, [2]string{v.Behavior.String(), strconv.FormatInt(v.GroupID, 10)})
	}
	raw, _ := json.Marshal(items)
	result, err := approveBudgetChange.Run(ctx, s.rdb, []string{budgetPrefix}, string(raw), a.Emergency, a.Actor, a.Record, a.BothColors).Int()
	if result == -1 && err == nil {
		return false, service.ErrBudgetDeploymentPending
	}
	return result == 1, err
}

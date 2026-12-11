package admin

import (
	"context"

	"github.com/liulixin-lex/xy2api/internal/service"
)

// fillCurrentGroupConcurrency 给按具体分组筛选的账号列表填上容量列的第三个数：
// 本分组的请求在该账号上占用的槽位（xy2api 分组并发）。不筛分组或筛“未分配分组”时不读，
// 字段不出现在响应里。读取失败时按 0 显示，与 current_concurrency 一致；
// 分组数在总数之后读取，按 current_concurrency 截断，保证第三个数不超过第一个数。
func (h *AccountHandler) fillCurrentGroupConcurrency(ctx context.Context, items []AccountWithConcurrency, groupID int64) {
	if groupID <= 0 || len(items) == 0 {
		return
	}
	accountIDs := make([]int64, 0, len(items))
	for i := range items {
		if items[i].Account != nil {
			accountIDs = append(accountIDs, items[i].ID)
		}
	}
	counts := h.concurrencyService.GetAccountGroupConcurrencyBatch(ctx, accountIDs)
	for i := range items {
		if items[i].Account == nil {
			continue
		}
		count := max(0, min(counts[items[i].ID][groupID], items[i].CurrentConcurrency))
		items[i].CurrentGroupConcurrency = &count
	}
}

// fillCurrentGroupPriority 给按具体分组筛选的账号列表填上“分组优先级”列：账号在该分组内的有效优先级。
// 从 service 层账号的 AccountGroups 计算（与 items 下标一一对应）；lite DTO 是浅拷贝，没有 AccountGroups。
// 不筛分组或筛“未分配分组”时不输出。只读计算，绝不把分组值写回 Account.Priority。
func fillCurrentGroupPriority(items []AccountWithConcurrency, accounts []service.Account, groupID int64) {
	if groupID <= 0 || len(items) == 0 {
		return
	}
	for i := range items {
		if items[i].Account == nil || i >= len(accounts) || accounts[i].ID != items[i].ID {
			continue
		}
		acc := &accounts[i]
		value := acc.PriorityIn(groupID)
		items[i].CurrentGroupPriority = &value
		for _, membership := range acc.AccountGroups {
			if membership.GroupID == groupID {
				items[i].CurrentGroupPriorityOverridden = membership.PriorityOverride != nil
				break
			}
		}
	}
}

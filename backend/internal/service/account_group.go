package service

import "time"

type AccountGroup struct {
	AccountID int64
	GroupID   int64
	Pinned    bool
	// PriorityOverride 为该分组内的优先级覆盖值；nil 表示跟随 Account.Priority。
	// omitempty 保证未设置覆盖值时调度缓存元数据与旧格式逐字节相同。
	PriorityOverride *int `json:",omitempty"`
	CreatedAt        time.Time

	Account *Account
	Group   *Group
}

// PinnedIn reports membership pinning only within the requested group.
func (a *Account) PinnedIn(groupID int64) bool {
	if a == nil || groupID <= 0 {
		return false
	}
	for _, membership := range a.AccountGroups {
		if membership.GroupID == groupID {
			return membership.Pinned
		}
	}
	return false
}

// PriorityIn returns the effective scheduling priority within the requested group.
// groupID<=0、账号不在该分组或覆盖值为 nil 时回落为 Account.Priority。
// 纯函数：绝不把分组值写回 Account.Priority。
func (a *Account) PriorityIn(groupID int64) int {
	if a == nil {
		return 0
	}
	if groupID <= 0 {
		return a.Priority
	}
	for _, membership := range a.AccountGroups {
		if membership.GroupID == groupID {
			if membership.PriorityOverride != nil {
				return *membership.PriorityOverride
			}
			return a.Priority
		}
	}
	return a.Priority
}

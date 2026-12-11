package service

import (
	"context"
	"fmt"
	infraerrors "github.com/liulixin-lex/xy2api/internal/pkg/errors"
)

type GroupMemberRepository interface {
	SetMemberPinned(context.Context, int64, int64, bool) error
	CopyAccountMembers(context.Context, int64, []int64, bool, bool) (int64, error)
}

type GroupMemberAdmin interface {
	SetGroupMemberPinned(context.Context, int64, int64, bool) error
}

// MaxGroupPriorityOverride 与账号默认优先级的取值上限一致。
const MaxGroupPriorityOverride = 100000

// GroupMemberPriorityRepository 写入账号在单个分组内的优先级覆盖值；
// override 为 nil 表示恢复继承。返回写入后的覆盖值和账号默认优先级。
// ctx 中已有事务时实现必须复用该事务（受限 Key 路径已在事务内锁住同一行）。
type GroupMemberPriorityRepository interface {
	SetMemberPriorityOverride(ctx context.Context, groupID, accountID int64, override *int) (*int, int, error)
}

// GroupMemberPriorityAdmin 与 GroupMemberAdmin 一样是可选接口，不扩大 AdminService。
type GroupMemberPriorityAdmin interface {
	SetAccountGroupPriority(ctx context.Context, accountID, groupID int64, override *int) (*AccountGroupPriorityResult, error)
}

// AccountGroupPriorityResult 是分组优先级写入接口的响应体。
type AccountGroupPriorityResult struct {
	AccountID         int64 `json:"account_id"`
	GroupID           int64 `json:"group_id"`
	PriorityOverride  *int  `json:"priority_override"`
	EffectivePriority int   `json:"effective_priority"`
}

// SetAccountGroupPriority 只改该账号在 groupID 内的有效优先级，绝不写 Account.Priority。
// 非成员或分组已删除时返回 400 INVALID_GROUP_MEMBER；不限平台，简单模式同样生效。
func (s *adminServiceImpl) SetAccountGroupPriority(ctx context.Context, accountID, groupID int64, override *int) (*AccountGroupPriorityResult, error) {
	if accountID <= 0 || groupID <= 0 {
		return nil, infraerrors.BadRequest("INVALID_GROUP_MEMBER", "account must be a member of a live group")
	}
	if override != nil && (*override < 0 || *override > MaxGroupPriorityOverride) {
		return nil, infraerrors.BadRequest("INVALID_GROUP_PRIORITY", fmt.Sprintf("priority must be between 0 and %d", MaxGroupPriorityOverride))
	}
	repo, ok := s.groupRepo.(GroupMemberPriorityRepository)
	if !ok {
		return nil, fmt.Errorf("group member repository unavailable")
	}
	stored, defaultPriority, err := repo.SetMemberPriorityOverride(ctx, groupID, accountID, override)
	if err != nil {
		return nil, err
	}
	effective := defaultPriority
	if stored != nil {
		effective = *stored
	}
	return &AccountGroupPriorityResult{AccountID: accountID, GroupID: groupID, PriorityOverride: stored, EffectivePriority: effective}, nil
}

func (s *adminServiceImpl) SetGroupMemberPinned(ctx context.Context, groupID, accountID int64, pinned bool) error {
	group, err := s.GetGroup(ctx, groupID)
	if err != nil {
		return err
	}
	if group.Platform != PlatformOpenAI {
		return infraerrors.BadRequest("INVALID_PINNED", "pinned only supports OpenAI groups")
	}
	repo, ok := s.groupRepo.(GroupMemberRepository)
	if !ok {
		return fmt.Errorf("group member repository unavailable")
	}
	return repo.SetMemberPinned(ctx, groupID, accountID, pinned)
}

func (s *adminServiceImpl) copyGroupAccountMembers(ctx context.Context, groupID int64, sources []int64, oauthOnly, replace bool) (int64, error) {
	repo, ok := s.groupRepo.(GroupMemberRepository)
	if !ok {
		return 0, fmt.Errorf("group member repository unavailable")
	}
	return repo.CopyAccountMembers(ctx, groupID, sources, oauthOnly, replace)
}

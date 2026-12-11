//go:build unit

package service

import (
	"context"
	"testing"

	infraerrors "github.com/liulixin-lex/xy2api/internal/pkg/errors"
	"github.com/stretchr/testify/require"
)

type groupPriorityRepoStub struct {
	GroupRepository
	calls           int
	lastOverride    *int
	defaultPriority int
	err             error
}

func (s *groupPriorityRepoStub) SetMemberPriorityOverride(_ context.Context, _, _ int64, override *int) (*int, int, error) {
	s.calls++
	s.lastOverride = override
	if s.err != nil {
		return nil, 0, s.err
	}
	return override, s.defaultPriority, nil
}

func TestSetAccountGroupPriorityComputesEffectiveValue(t *testing.T) {
	repo := &groupPriorityRepoStub{defaultPriority: 40}
	svc := &adminServiceImpl{groupRepo: repo}
	three := 3
	result, err := svc.SetAccountGroupPriority(context.Background(), 7, 10, &three)
	require.NoError(t, err)
	require.Equal(t, &AccountGroupPriorityResult{AccountID: 7, GroupID: 10, PriorityOverride: &three, EffectivePriority: 3}, result)

	result, err = svc.SetAccountGroupPriority(context.Background(), 7, 10, nil)
	require.NoError(t, err)
	require.Nil(t, result.PriorityOverride)
	require.Equal(t, 40, result.EffectivePriority, "恢复继承后有效值为默认优先级")

	for _, bad := range []int{-1, MaxGroupPriorityOverride + 1} {
		value := bad
		_, err = svc.SetAccountGroupPriority(context.Background(), 7, 10, &value)
		require.Equal(t, 400, infraerrors.Code(err))
	}
	_, err = svc.SetAccountGroupPriority(context.Background(), 7, 0, &three)
	require.Equal(t, "INVALID_GROUP_MEMBER", infraerrors.Reason(err))
	require.Equal(t, 2, repo.calls, "非法参数不得触达仓储")

	repo.err = infraerrors.BadRequest("INVALID_GROUP_MEMBER", "not a member")
	_, err = svc.SetAccountGroupPriority(context.Background(), 7, 99, &three)
	require.Equal(t, "INVALID_GROUP_MEMBER", infraerrors.Reason(err))
}

func TestSetAccountGroupPriorityRequiresCapableRepository(t *testing.T) {
	svc := &adminServiceImpl{groupRepo: struct{ GroupRepository }{}}
	_, err := svc.SetAccountGroupPriority(context.Background(), 7, 10, nil)
	require.Error(t, err)
}

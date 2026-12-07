package service

import (
	"context"
	"time"
)

type deleteSessionCall struct {
	groupID     int64
	sessionHash string
}

type stubSmartRetryCache struct {
	regenerated bool
	owner       int64
	GatewayCache
	deleteCalls []deleteSessionCall
}

func (c *stubSmartRetryCache) GetSessionBinding(context.Context, int64, string) (StickySessionBinding, error) {
	if c.owner == 0 {
		return StickySessionBinding{}, ErrStickySessionNotFound
	}
	generation := "initial"
	if c.regenerated {
		generation = "rebound"
	}
	return StickySessionBinding{AccountID: c.owner, Generation: generation}, nil
}
func (c *stubSmartRetryCache) DeleteSessionBinding(ctx context.Context, g int64, key string, e StickySessionBinding) (bool, error) {
	current, err := c.GetSessionBinding(ctx, g, key)
	if err != nil || e != current {
		return false, nil
	}
	c.owner = 0
	return true, c.DeleteSessionAccountID(ctx, g, key)
}

func (c *stubSmartRetryCache) DeleteSessionAccountID(_ context.Context, groupID int64, sessionHash string) error {
	c.deleteCalls = append(c.deleteCalls, deleteSessionCall{groupID: groupID, sessionHash: sessionHash})
	return nil
}

func (*stubSmartRetryCache) CommitSessionBinding(context.Context, int64, string, StickySessionBinding, int64, time.Duration, BindingCommitOptions) (BindingCommitResult, error) {
	panic("unexpected CommitSessionBinding in smart retry cleanup")
}
func (*stubSmartRetryCache) RefreshSessionBinding(context.Context, int64, string, StickySessionBinding, time.Duration, bool) (bool, error) {
	panic("unexpected RefreshSessionBinding in smart retry cleanup")
}

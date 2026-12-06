package service

import (
	"context"
	"github.com/google/uuid"
	"time"
)

func (c *stubGatewayCache) GetSessionBinding(ctx context.Context, g int64, k string) (StickySessionBinding, error) {
	id, err := c.GetSessionAccountID(ctx, g, k)
	if err != nil {
		return StickySessionBinding{}, err
	}
	if c.generations == nil {
		c.generations = make(map[string]string)
	}
	if c.generations[k] == "" {
		c.generations[k] = uuid.NewString()
	}
	return StickySessionBinding{AccountID: id, Generation: c.generations[k]}, nil
}
func (c *stubGatewayCache) ResolveSessionBinding(ctx context.Context, g int64, k, alias string, adopt bool) (StickySessionBinding, error) {
	if c.sessionBindings[k] == 0 && adopt && c.sessionBindings[alias] > 0 {
		c.sessionBindings[k] = c.sessionBindings[alias]
	}
	b, err := c.GetSessionBinding(ctx, g, k)
	b.LegacyKey = alias
	b.BothKeysMissing = err == ErrStickySessionNotFound && c.sessionBindings[alias] == 0
	if err == nil && c.sessionBindings[alias] > 0 {
		c.sessionBindings[alias], c.generations[alias] = b.AccountID, b.Generation
	}
	return b, err
}
func (c *stubGatewayCache) SessionBindingKeysMissing(_ context.Context, _ int64, k, alias string) (bool, error) {
	return c.sessionBindings[k] == 0 && c.sessionBindings[alias] == 0, nil
}
func (c *stubGatewayCache) matches(ctx context.Context, g int64, k string, e StickySessionBinding) bool {
	current, err := c.GetSessionBinding(ctx, g, k)
	if err == ErrStickySessionNotFound {
		return e.AccountID == 0 && (e.LegacyKey == "" || e.BothKeysMissing && c.sessionBindings[e.LegacyKey] == 0)
	}
	if err != nil || current.AccountID != e.AccountID || current.Generation != e.Generation {
		return false
	}
	return c.sessionBindings[e.LegacyKey] == 0 || c.sessionBindings[e.LegacyKey] == e.AccountID && c.generations[e.LegacyKey] == e.Generation
}
func (c *stubGatewayCache) CommitSessionBinding(ctx context.Context, g int64, k string, e StickySessionBinding, id int64, ttl time.Duration, o BindingCommitOptions) (BindingCommitResult, error) {
	if !c.matches(ctx, g, k, e) {
		return BindingCommitResult{Status: BindingChanged}, nil
	}
	if err := c.SetSessionAccountID(ctx, g, k, id, ttl); err != nil {
		return BindingCommitResult{}, err
	}
	next, err := c.GetSessionBinding(ctx, g, k)
	if e.LegacyKey != "" && (o.CreateAlias || c.sessionBindings[e.LegacyKey] != 0) {
		c.sessionBindings[e.LegacyKey], c.generations[e.LegacyKey] = id, next.Generation
	}
	return BindingCommitResult{Status: BindingCommitted, NewGen: next.Generation}, err
}
func (c *stubGatewayCache) RefreshSessionBinding(ctx context.Context, g int64, k string, e StickySessionBinding, ttl time.Duration, create bool) (bool, error) {
	if e.AccountID == 0 || !c.matches(ctx, g, k, e) {
		return false, nil
	}
	if create && e.LegacyKey != "" {
		c.sessionBindings[e.LegacyKey], c.generations[e.LegacyKey] = e.AccountID, e.Generation
	}
	return true, c.RefreshSessionTTL(ctx, g, k, ttl)
}
func (c *stubGatewayCache) DeleteSessionBinding(ctx context.Context, g int64, k string, e StickySessionBinding) (bool, error) {
	if e.AccountID == 0 || !c.matches(ctx, g, k, e) {
		return false, nil
	}
	if e.LegacyKey != "" {
		delete(c.sessionBindings, e.LegacyKey)
		delete(c.generations, e.LegacyKey)
	}
	return true, c.DeleteSessionAccountID(ctx, g, k)
}

func (c *schedulerTestGatewayCache) GetSessionBinding(ctx context.Context, g int64, k string) (StickySessionBinding, error) {
	return (*stubGatewayCache)(c).GetSessionBinding(ctx, g, k)
}

func (c *schedulerTestGatewayCache) ResolveSessionBinding(ctx context.Context, g int64, k, alias string, adopt bool) (StickySessionBinding, error) {
	return (*stubGatewayCache)(c).ResolveSessionBinding(ctx, g, k, alias, adopt)
}

func (c *schedulerTestGatewayCache) SessionBindingKeysMissing(ctx context.Context, g int64, k, alias string) (bool, error) {
	return (*stubGatewayCache)(c).SessionBindingKeysMissing(ctx, g, k, alias)
}

func (c *schedulerTestGatewayCache) CommitSessionBinding(ctx context.Context, g int64, k string, e StickySessionBinding, id int64, ttl time.Duration, o BindingCommitOptions) (BindingCommitResult, error) {
	return (*stubGatewayCache)(c).CommitSessionBinding(ctx, g, k, e, id, ttl, o)
}

func (c *schedulerTestGatewayCache) RefreshSessionBinding(ctx context.Context, g int64, k string, e StickySessionBinding, ttl time.Duration, create bool) (bool, error) {
	return (*stubGatewayCache)(c).RefreshSessionBinding(ctx, g, k, e, ttl, create)
}

func (c *schedulerTestGatewayCache) DeleteSessionBinding(ctx context.Context, g int64, k string, e StickySessionBinding) (bool, error) {
	return (*stubGatewayCache)(c).DeleteSessionBinding(ctx, g, k, e)
}

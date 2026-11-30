package service

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// This adapter implements only the original store interface. In particular it
// cannot publish the new format or assert a complete catalog or replay history.
type legacyParentAdapter struct{ OpenAIWSStateStore }

func TestOpenAIParentLegacyAdapter(t *testing.T) {
	ctx := context.Background()
	adapter := legacyParentAdapter{NewOpenAIWSStateStore(nil)}
	gateway := &OpenAIGatewayService{openaiWSStateStore: adapter}
	owner := OpenAIHTTPParentOwner{4, 7, 10}
	route := OpenAIHTTPParentRoute{Account: 99, Product: "fixture", MappedModel: "model", Generation: "v1", Transport: OpenAIUpstreamTransportHTTPSSE}
	const id = "resp_old"
	require.NoError(t, adapter.BindResponseAccount(ctx, owner.Group, id, route.Account, time.Hour))
	_, err := gateway.ResolveOpenAIHTTPParent(ctx, owner, id)
	require.ErrorIs(t, err, ErrOpenAIParentUnknown)
	require.NoError(t, adapter.BindHTTPResponseOwner(ctx, owner.Group, id, owner.User, owner.Key, time.Hour))
	owner.Key++
	p, err := gateway.ResolveOpenAIHTTPParent(ctx, owner, id)
	require.NoError(t, err)
	require.True(t, p.MatchRoute(route))
	require.False(t, p.KeepsNamespace(route))
	route.Account++
	require.False(t, p.MatchRoute(route))
	require.NoError(t, adapter.DeleteResponseAccount(ctx, owner.Group, id))
	p, err = gateway.ResolveOpenAIHTTPParent(ctx, owner, id)
	require.NoError(t, err)
	require.Zero(t, p.AccountID())
	require.True(t, p.MatchRoute(route))
	owner.User++
	_, err = gateway.ResolveOpenAIHTTPParent(ctx, owner, id)
	require.ErrorIs(t, err, ErrOpenAIParentOwner)
}

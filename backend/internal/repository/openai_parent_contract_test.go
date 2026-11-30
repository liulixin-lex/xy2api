package repository

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
)

type parentTestStore interface {
	service.OpenAIWSStateStore
	ResolveOpenAIHTTPParent(context.Context, service.OpenAIHTTPParentOwner, string) (*service.OpenAIHTTPParent, error)
	CommitOpenAIHTTPParent(context.Context, service.OpenAIHTTPParentOwner, string, service.OpenAIHTTPParentRoute, service.OpenAIParentTurn, *service.OpenAIHTTPParent) error
}

var parentOwner = service.OpenAIHTTPParentOwner{Group: 4, User: 7, Key: 10}
var parentRoute = service.OpenAIHTTPParentRoute{Account: 99, Product: "fixture", MappedModel: "test-model", Generation: "v1", Transport: service.OpenAIUpstreamTransportHTTPSSE}

func parentTestBind(t *testing.T, s parentTestStore, id string, owner service.OpenAIHTTPParentOwner) {
	t.Helper()
	ctx := context.Background()
	require.NoError(t, s.BindResponseAccount(ctx, owner.Group, id, parentRoute.Account, time.Hour))
	require.NoError(t, s.BindHTTPResponseOwner(ctx, owner.Group, id, owner.User, owner.Key, time.Hour))
}
func TestOpenAIParentReaderAuthority(t *testing.T) {
	ctx := context.Background()
	fixture := miniredis.RunT(t)
	db := redis.NewClient(&redis.Options{Addr: fixture.Addr()})
	defer func() { _ = db.Close() }()
	cache := NewGatewayCache(db)
	s, ok := service.NewOpenAIWSStateStore(cache).(parentTestStore)
	require.True(t, ok)
	owner := parentOwner
	parentTestBind(t, s, "resp_old", owner)
	owner.Key++
	p, err := s.ResolveOpenAIHTTPParent(ctx, owner, "resp_old")
	require.NoError(t, err)
	require.True(t, p.MatchRoute(parentRoute))
	wrong := parentRoute
	wrong.Account++
	require.False(t, p.MatchRoute(wrong))
	require.False(t, p.KeepsNamespace(parentRoute))
	require.NoError(t, cache.DeleteSessionAccountID(ctx, owner.Group, service.OpenAIParentLegacyKeys("resp_old")[0]))
	p, err = s.ResolveOpenAIHTTPParent(ctx, owner, "resp_old")
	require.NoError(t, err)
	require.Zero(t, p.AccountID())
	require.True(t, p.MatchRoute(wrong))
	require.NoError(t, s.BindResponseAccount(ctx, owner.Group, "resp_old", parentRoute.Account, time.Hour))
	owner.User++
	_, err = s.ResolveOpenAIHTTPParent(ctx, owner, "resp_old")
	require.ErrorIs(t, err, service.ErrOpenAIParentOwner)
	owner = parentOwner
	owner.Group++
	_, err = s.ResolveOpenAIHTTPParent(ctx, owner, "resp_old")
	require.ErrorIs(t, err, service.ErrOpenAIParentUnknown)
	owner = parentOwner
	keys := service.OpenAIParentLegacyKeys("resp_old")
	require.NoError(t, cache.DeleteSessionAccountID(ctx, owner.Group, keys[1]))
	_, err = s.ResolveOpenAIHTTPParent(ctx, owner, "resp_old")
	require.NoError(t, err)
	owner.Key++
	_, err = s.ResolveOpenAIHTTPParent(ctx, owner, "resp_old")
	require.ErrorIs(t, err, service.ErrOpenAIParentOwner)
	require.NoError(t, cache.DeleteSessionAccountID(ctx, owner.Group, keys[2]))
	_, err = s.ResolveOpenAIHTTPParent(ctx, parentOwner, "resp_old")
	require.ErrorIs(t, err, service.ErrOpenAIParentUnknown)
	_, err = s.ResolveOpenAIHTTPParent(ctx, parentOwner, "resp_random")
	require.ErrorIs(t, err, service.ErrOpenAIParentUnknown)
	parentTestBind(t, s, "resp_expiring", parentOwner)
	fixture.FastForward(time.Hour)
	_, err = s.ResolveOpenAIHTTPParent(ctx, parentOwner, "resp_expiring")
	require.ErrorIs(t, err, service.ErrOpenAIParentUnknown)
	require.NoError(t, db.Close())
	_, err = s.ResolveOpenAIHTTPParent(ctx, parentOwner, "resp_old")
	require.Error(t, err)
	require.False(t, errors.Is(err, service.ErrOpenAIParentUnknown))
}
func TestOpenAIParentThreeBuilds(t *testing.T) {
	// Optional separate writer/reader invocations use one freshly started, private
	// unix-socket Redis. The default tests use an isolated miniredis per test.
	mode := os.Getenv("M07_PARENT_DRILL")
	var db *redis.Client
	if mode == "" {
		fix := miniredis.RunT(t)
		db = redis.NewClient(&redis.Options{Addr: fix.Addr()})
	} else {
		dir := os.Getenv("M07_PARENT_DRILL_DIR")
		if filepath.Base(dir) != "m07-private-redis" || !filepath.IsAbs(dir) {
			t.Fatal("expected private drill directory")
		}
		db = redis.NewClient(&redis.Options{Network: "unix", Addr: filepath.Join(dir, "redis.sock")})
	}
	defer func() { _ = db.Close() }()
	ctx := context.Background()
	cache := NewGatewayCache(db)
	newStore := func() parentTestStore {
		s, ok := service.NewOpenAIWSStateStore(cache).(parentTestStore)
		require.True(t, ok)
		return s
	}
	s := newStore()
	owner := parentOwner
	rotated := owner
	rotated.Key++
	r := parentRoute
	call := service.OpenAIParentCallRef{Namespace: "tools", Name: "read", Kind: "function", DefinitionVersion: "v1"}
	root := service.OpenAIParentTurn{Status: "completed", CatalogRef: "catalog:all", NativeNamespace: true, Calls: map[string]service.OpenAIParentCallRef{"call_A": call}}
	a := service.OpenAIParentTurn{Status: "completed", CatalogRef: "catalog:revoked"}
	b := service.OpenAIParentTurn{Status: "completed", CatalogRef: "catalog:all", NativeNamespace: true}
	const prefix = "resp_test_"
	if mode != "read" {
		parentTestBind(t, s, prefix+"old", owner)
		parentTestBind(t, s, prefix+"root", owner)
		old, err := s.ResolveOpenAIHTTPParent(ctx, rotated, prefix+"old")
		require.NoError(t, err)
		err = s.CommitOpenAIHTTPParent(ctx, owner, prefix+"root", r, root, old)
		if mode == "" && errors.Is(err, service.ErrOpenAIParentUnsupported) {
			t.Log("default reader: legacy readable, new writer disabled")
			return
		}
		require.NoError(t, err)
		require.NoError(t, s.CommitOpenAIHTTPParent(ctx, owner, prefix+"root", r, root, old))
		p, err := newStore().ResolveOpenAIHTTPParent(ctx, rotated, prefix+"root")
		require.NoError(t, err)
		parentTestBind(t, s, prefix+"a", rotated)
		parentTestBind(t, s, prefix+"b", rotated)
		var wg sync.WaitGroup
		errs := make(chan error, 2)
		for id, turn := range map[string]service.OpenAIParentTurn{"a": a, "b": b} {
			wg.Add(1)
			go func() {
				defer wg.Done()
				errs <- newStore().CommitOpenAIHTTPParent(ctx, rotated, prefix+id, r, turn, p)
			}()
		}
		wg.Wait()
		close(errs)
		for e := range errs {
			require.NoError(t, e)
		}
		conflict := b
		conflict.Calls = map[string]service.OpenAIParentCallRef{"call_A": {Kind: "function", Name: "new", DefinitionVersion: "v2"}}
		require.ErrorIs(t, s.CommitOpenAIHTTPParent(ctx, rotated, prefix+"b", r, conflict, p), service.ErrOpenAIParentConflict)
		require.ErrorIs(t, s.CommitOpenAIHTTPParent(ctx, rotated, prefix+"b", r, a, p), service.ErrOpenAIParentConflict)
		for _, status := range []string{"failed", "cancelled", "incomplete", "in_progress"} {
			bad := root
			bad.Status = status
			require.ErrorIs(t, s.CommitOpenAIHTTPParent(ctx, owner, prefix+"root", r, bad, old), service.ErrOpenAIParentUnsupported)
		}
		transcript := []byte("[{\"role\":\"user\",\"content\":\"old\"}]")
		textTurn := a
		textTurn.TextHistorySHA256 = fmt.Sprintf("%x", sha256.Sum256(transcript))
		parentTestBind(t, s, prefix+"text", owner)
		require.NoError(t, s.CommitOpenAIHTTPParent(ctx, owner, prefix+"text", r, textTurn, nil))
		textParent, err := newStore().ResolveOpenAIHTTPParent(ctx, owner, prefix+"text")
		require.NoError(t, err)
		exact, ok := textParent.VerifiedReplayHistory(r, transcript)
		require.True(t, ok)
		require.Equal(t, transcript, []byte(exact))
		_, ok = textParent.VerifiedReplayHistory(r, []byte("[]"))
		require.False(t, ok)
	}
	for _, v := range []struct {
		id, catalog string
		ns          bool
	}{{"old", "", false}, {"root", root.CatalogRef, true}, {"a", a.CatalogRef, false}, {"b", b.CatalogRef, true}} {
		p, err := newStore().ResolveOpenAIHTTPParent(ctx, rotated, prefix+v.id)
		require.NoError(t, err)
		require.Equal(t, v.catalog, p.CatalogRef())
		require.Equal(t, v.ns, p.KeepsNamespace(r))
		ref, ok := p.HistoricalCall("call_A")
		if v.id != "old" {
			require.True(t, ok)
			require.Equal(t, call, ref)
			for _, w := range []service.OpenAIHTTPParentRoute{{Account: r.Account, Product: "other", MappedModel: r.MappedModel, Generation: r.Generation, Transport: r.Transport}, {Account: r.Account, Product: r.Product, MappedModel: "other", Generation: r.Generation, Transport: r.Transport}, {Account: r.Account, Product: r.Product, MappedModel: r.MappedModel, Generation: "stale", Transport: r.Transport}, {Account: r.Account, Product: r.Product, MappedModel: r.MappedModel, Generation: r.Generation, Transport: service.OpenAIUpstreamTransportResponsesWebsocketV2}} {
				require.False(t, p.MatchRoute(w))
			}
		}
		x, calls, err := p.ForkView(rotated, prefix+"local", r, a)
		require.NoError(t, err)
		require.Equal(t, a.CatalogRef, x)
		delete(calls, "call_A")
		y, _, err := p.ForkView(rotated, prefix+"local_b", r, b)
		require.NoError(t, err)
		require.Equal(t, b.CatalogRef, y)
		_, still := p.HistoricalCall("call_A")
		require.Equal(t, ok, still)
		t.Logf("mode=%q cold parent=%s account=%d catalog=%q namespace=%t historical=%t fork-A=%q fork-B=%q", mode, v.id, p.AccountID(), p.CatalogRef(), p.KeepsNamespace(r), ok, x, y)
		if mode == "read" {
			require.ErrorIs(t, s.CommitOpenAIHTTPParent(ctx, rotated, prefix+"forbidden", r, a, p), service.ErrOpenAIParentUnsupported)
		}
	}
	if mode != "read" {
		parentTestBind(t, s, prefix+"race", rotated)
		p, err := s.ResolveOpenAIHTTPParent(ctx, rotated, prefix+"root")
		require.NoError(t, err)
		keys := service.OpenAIParentLegacyKeys(prefix + "root")
		require.NoError(t, cache.DeleteSessionAccountID(ctx, owner.Group, keys[1]))
		_, err = s.ResolveOpenAIHTTPParent(ctx, owner, prefix+"root")
		require.ErrorIs(t, err, service.ErrOpenAIParentExpired)
		require.ErrorIs(t, s.CommitOpenAIHTTPParent(ctx, rotated, prefix+"race", r, a, p), service.ErrOpenAIParentConflict)
		if mode == "write" {
			require.NoError(t, cache.SetSessionAccountID(ctx, owner.Group, keys[1], owner.User, time.Hour))
		}
	}
}

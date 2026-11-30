package repository

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/require"
)

type reviewPollAccount struct {
	service.AccountRepository
	account *service.Account
}

func (a reviewPollAccount) GetByID(ctx context.Context, id int64) (*service.Account, error) {
	return a.account, nil
}

type reviewPollHTTP struct {
	service.HTTPUpstream
	client *http.Client
}

func (a reviewPollHTTP) Do(r *http.Request, proxy string, account int64, concurrency int) (*http.Response, error) {
	return a.client.Do(r)
}
func TestUnifiedReviewConcurrentBackgroundPolls(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	var gets, posts atomic.Int32
	slow, release := make(chan struct{}), make(chan struct{})
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			posts.Add(1)
			w.WriteHeader(405)
			return
		}
		status := "completed"
		if gets.Add(1) == 1 {
			close(slow)
			select {
			case <-release:
			case <-ctx.Done():
				return
			}
			status = "in_progress"
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, "{\"object\":\"response\",\"id\":\"resp_poll\",\"background\":true,\"model\":\"fixture\",\"status\":%q}", status)
	}))
	defer server.Close()
	mini := miniredis.RunT(t)
	redisClient := redis.NewClient(&redis.Options{Addr: mini.Addr()})
	defer func() { _ = redisClient.Close() }()
	cache := NewGatewayCache(redisClient)
	store, ok := cache.(service.BackgroundStore)
	require.True(t, ok)
	gid := int64(4)
	key := &service.APIKey{ID: 2, UserID: 3, GroupID: &gid, Status: service.StatusActive, User: &service.User{ID: 3, Status: service.StatusActive}, Group: &service.Group{ID: gid, Status: service.StatusActive, Platform: service.PlatformOpenAI}}
	a := &service.Account{ID: 9, GroupIDs: []int64{gid}, Platform: service.PlatformOpenAI, Type: service.AccountTypeAPIKey, Status: service.StatusActive, Credentials: map[string]any{"api_key": "fixture", "base_url": server.URL}}
	serialized, err := json.Marshal(struct {
		Platform, Type string
		Credentials    map[string]any
	}{a.Platform, a.Type, a.Credentials})
	require.NoError(t, err)
	b := service.BackgroundBinding{ID: "resp_poll", User: 3, Group: gid, Key: 2, Account: a.ID, Product: a.Platform, Generation: fmt.Sprintf("%x", sha256.Sum256(serialized)), Model: "fixture"}
	require.NoError(t, store.CreateBackground(ctx, b, "queued"))
	gw := service.NewOpenAIGatewayService(reviewPollAccount{account: a}, nil, nil, nil, nil, nil, cache, &config.Config{RunMode: config.RunModeSimple}, nil, nil, nil, nil, nil, reviewPollHTTP{client: server.Client()}, nil, nil, nil, nil, nil, nil, nil, nil)
	ch := make(chan error, 1)
	go func() { _, err := gw.QueryBackground(ctx, key, 3, b.ID, false); ch <- err }()
	select {
	case <-slow:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	body, err := gw.QueryBackground(ctx, key, 3, b.ID, false)
	close(release)
	require.NoError(t, err)
	require.Contains(t, string(body), "completed")
	oldErr := <-ch
	_, state, err := store.ReadBackground(ctx, b.ID)
	require.NoError(t, err)
	t.Logf("newerGET=completed olderGET_error=%v unavailable=%t state=%s GET=%d POST=%d", oldErr, errors.Is(oldErr, service.ErrBackgroundUnavailable), state, gets.Load(), posts.Load())
	require.NoError(t, oldErr)
	require.Equal(t, "completed", state)
	require.EqualValues(t, 2, gets.Load())
	require.Zero(t, posts.Load())
}

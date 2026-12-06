package service

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
)

type backgroundTestStore struct {
	stubGatewayCache
	binding BackgroundBinding
	status  string
}

func (s *backgroundTestStore) BackgroundReady(context.Context) error { return nil }
func (s *backgroundTestStore) CreateBackground(_ context.Context, b BackgroundBinding, v string) error {
	s.binding = b
	s.status = v
	return nil
}
func (s *backgroundTestStore) ReadBackground(_ context.Context, id string) (BackgroundBinding, string, error) {
	if s.binding.ID != id {
		return BackgroundBinding{}, "", ErrBackgroundMissing
	}
	return s.binding, s.status, nil
}
func (s *backgroundTestStore) AdvanceBackground(_ context.Context, b BackgroundBinding, v string) error {
	if b != s.binding {
		return ErrBackgroundConflict
	}
	s.status = v
	return nil
}

type backgroundTestTransport struct {
	HTTPUpstream
	client *http.Client
}

func (t backgroundTestTransport) Do(r *http.Request, _ string, _ int64, _ int) (*http.Response, error) {
	return t.client.Do(r)
}

type backgroundTestAccounts struct {
	AccountRepository
	account *Account
}

func (t backgroundTestAccounts) GetByID(_ context.Context, id int64) (*Account, error) {
	if t.account.ID != id {
		return nil, ErrBackgroundMissing
	}
	return t.account, nil
}
func TestF15BackgroundWire(t *testing.T) {
	type capture struct {
		method, path, auth, body string
		headers                  http.Header
	}
	var requests []capture
	var wrongID bool
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		requests = append(requests, capture{r.Method, r.URL.RequestURI(), r.Header.Get("Authorization"), string(raw), r.Header.Clone()})
		status := "queued"
		if r.Method == "GET" {
			status = "in_progress"
		}
		if strings.HasSuffix(r.URL.Path, "/cancel") {
			status = "cancelled"
		}
		id := "resp_fixture"
		if wrongID {
			id = "resp_other"
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"object":"response","model":"fixture","background":true,"id":%q,"status":%q}`, id, status)
	}))
	defer server.Close()
	group := int64(7)
	key := &APIKey{ID: 2, UserID: 3, GroupID: &group, Status: StatusActive, User: &User{ID: 3, Status: StatusActive}, Group: &Group{ID: group, Platform: PlatformOpenAI, Status: StatusActive}}
	a := &Account{ID: 5, GroupIDs: []int64{group}, Platform: PlatformOpenAI, Type: AccountTypeAPIKey, Status: StatusActive, Credentials: map[string]any{"api_key": "fixture-provider", "base_url": server.URL}, Extra: map[string]any{}}
	st := &backgroundTestStore{}
	tr := backgroundTestTransport{client: server.Client()}
	svc := &OpenAIGatewayService{cfg: &config.Config{RunMode: config.RunModeSimple}, cache: st, accountRepo: backgroundTestAccounts{account: a}, httpUpstream: tr}
	raw := `{"model":"fixture","input":"hello","background":true}`
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/v1/responses", strings.NewReader(raw))
	c.Set("api_key", key)
	SetOpenAIHTTPResponseOwner(c, 3, 2)
	ctx := c.Request.Context()
	require.NoError(t, svc.AdmitBackground(c, key, 3, []byte(raw)))
	require.ErrorIs(t, svc.CheckBackgroundAccount(c, a), ErrBackgroundUnsupported)
	a.Extra["openai_background_lifecycle"] = true
	req, _ := http.NewRequestWithContext(ctx, "POST", server.URL+"/v1/responses", strings.NewReader(raw))
	req.Header.Set("Authorization", "Bearer fixture-provider")
	require.NoError(t, svc.prepareBackgroundSend(c, a, req))
	require.True(t, HTTPUpstreamSingleAttempt(req.Context()))
	require.ErrorIs(t, svc.prepareBackgroundSend(c, a, req), ErrBackgroundUnsupported)
	resp, err := tr.Do(req, "", a.ID, 1)
	require.NoError(t, err)
	b, err := io.ReadAll(resp.Body)
	require.NoError(t, resp.Body.Close())
	require.NoError(t, err)
	require.NoError(t, svc.observeBackground(c, b, "", false))
	require.Equal(t, "queued", st.status)
	rotated := *key
	rotated.ID++
	a.Extra["openai_background_lifecycle"] = false
	_, err = svc.QueryBackground(ctx, &rotated, 3, "resp_fixture", false)
	require.NoError(t, err)
	require.Equal(t, "in_progress", st.status)
	for _, bad := range []func(*APIKey){func(k *APIKey) { k.Status = "disabled" }, func(k *APIKey) { k.UserID = 8; k.User = &User{ID: 8, Status: StatusActive} }, func(k *APIKey) {
		other := group + 1
		k.GroupID = &other
		k.Group = &Group{ID: other, Status: StatusActive, Platform: PlatformOpenAI}
	}} {
		k := rotated
		bad(&k)
		_, err = svc.QueryBackground(ctx, &k, k.UserID, "resp_fixture", true)
		require.ErrorIs(t, err, ErrBackgroundMissing)
	}
	_, err = svc.QueryBackground(ctx, &rotated, 3, "resp_unissued", true)
	require.ErrorIs(t, err, ErrBackgroundMissing)
	a.Credentials["api_key"] = "other"
	_, err = svc.QueryBackground(ctx, &rotated, 3, "resp_fixture", true)
	require.ErrorIs(t, err, ErrBackgroundMissing)
	a.Credentials["api_key"] = "fixture-provider"
	require.Len(t, requests, 2)
	_, err = svc.QueryBackground(ctx, &rotated, 3, "resp_fixture", true)
	require.NoError(t, err)
	require.Equal(t, "cancelled", st.status)
	require.Len(t, requests, 3)
	for i, q := range requests {
		t.Logf("wire[%d] %s %s headers=%v body=%q", i+1, q.method, q.path, q.headers, q.body)
		require.Equal(t, "Bearer fixture-provider", q.auth)
	}
	require.Equal(t, raw, requests[0].body)
	require.Equal(t, "GET", requests[1].method)
	require.Equal(t, "/v1/responses/resp_fixture", requests[1].path)
	require.Empty(t, requests[1].body)
	require.Equal(t, "POST", requests[2].method)
	require.Equal(t, "/v1/responses/resp_fixture/cancel", requests[2].path)
	require.Empty(t, requests[2].body)
	wrongID = true
	result, err := svc.QueryBackground(ctx, &rotated, 3, "resp_fixture", false)
	require.ErrorIs(t, err, ErrBackgroundProtocol)
	require.Empty(t, result)
	require.Equal(t, "cancelled", st.status)
	for _, status := range []string{"completed", "failed", "cancelled", "incomplete"} {
		id, s, err := backgroundObservation([]byte(fmt.Sprintf(`{"object":"response","model":"fixture","id":"resp_x","background":true,"status":%q}`, status)), "fixture")
		require.NoError(t, err)
		require.Equal(t, "resp_x", id)
		require.Equal(t, status, s)
	}
	svc.cfg.RunMode = "standard"
	require.ErrorIs(t, svc.AdmitBackground(c, key, 3, []byte(raw)), ErrBackgroundUnsupported)
	require.NoError(t, svc.AdmitBackground(c, key, 3, []byte(`{"model":"fixture","background":false}`)))
}

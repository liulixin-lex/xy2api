package service

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

type terminalCatalogFixture struct {
	stubGatewayCache
	t                  *testing.T
	binding            OpenAIParentBinding
	owner              OpenAIHTTPParentOwner
	route              OpenAIHTTPParentRoute
	data               string
	lookups, publishes int
}

func (f *terminalCatalogFixture) ReadOpenAIHTTPParent(_ context.Context, group int64, id string) (OpenAIParentBinding, string, error) {
	require.Equal(f.t, f.owner.Group, group)
	require.Equal(f.t, f.binding.ID, id)
	return f.binding, f.data, nil
}
func (f *terminalCatalogFixture) PublishOpenAIHTTPParent(_ context.Context, group int64, b OpenAIParentBinding, data string, previous OpenAIParentBinding, prevRaw string) error {
	require.Equal(f.t, f.owner.Group, group)
	require.Equal(f.t, f.binding, b)
	require.Empty(f.t, previous.ID)
	require.Empty(f.t, prevRaw)
	f.publishes++
	f.data = data
	return nil
}
func (f *terminalCatalogFixture) LookupOpenAIParentTerminalCatalog(_ context.Context, owner OpenAIHTTPParentOwner, route OpenAIHTTPParentRoute, child, previous string) (string, map[string]OpenAIParentCallRef, error) {
	require.Equal(f.t, f.owner, owner)
	require.Equal(f.t, f.route, route)
	require.Equal(f.t, f.binding.ID, child)
	require.Empty(f.t, previous)
	f.lookups++
	return "catalog:fixture:snapshot-A", map[string]OpenAIParentCallRef{"call_A": {Namespace: "suite", Name: "run", Kind: "function", DefinitionVersion: "immutable-A"}}, nil
}
func TestUnifiedParentTerminalCatalogAndDefaultReader(t *testing.T) {
	account := newOpenAIRejectedFieldTestAccount()
	owner := OpenAIHTTPParentOwner{Group: 4, User: 7, Key: 10}
	route := OpenAIHTTPParentRouteForAccount(account, "wire-model")
	cache := &terminalCatalogFixture{t: t, owner: owner, route: route, binding: OpenAIParentBinding{ID: "resp_child", User: 7, Key: 10, Account: account.ID}}
	gateway := &OpenAIGatewayService{cache: cache}
	c := newOpenAIRejectedFieldTestContext(nil)
	c.Set("api_key", &APIKey{ID: 10, UserID: 7, GroupID: &owner.Group})
	SetOpenAIHTTPResponseOwner(c, 7, 10)
	request := func(wire string) *http.Request {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, "https://compat.example/v1/responses", strings.NewReader(wire))
		require.NoError(t, err)
		return req
	}
	require.NoError(t, prepareOpenAIParentDispatch(t.Context(), c, account, request(`{"model":"wire-model","tools":[{"type":"namespace","name":"suite"}]}`), true))
	source := []byte(`{"id":"resp_child","status":"completed","object":"response","output":[]}`)
	openAIParentTerminalFrom(c).observe(source, nil)
	_, err := c.Writer.Write(source)
	require.NoError(t, err)
	require.NoError(t, gateway.publishOpenAIParentTerminal(t.Context(), c, owner, account, "resp_child"))
	if openAIHTTPParentWriter {
		require.Equal(t, 1, cache.lookups)
		require.Equal(t, 1, cache.publishes)
	} else {
		require.Zero(t, cache.lookups)
		require.Zero(t, cache.publishes)
		require.Empty(t, cache.data)
		// Load a persisted v1 document using this build's normal cold reader.
		record := openAIParentRecord{Version: 1, ID: "resp_child", Owner: owner, Route: route, Turn: OpenAIParentTurn{Status: "completed", NativeNamespace: true, CatalogRef: "catalog:fixture:snapshot-A", Calls: map[string]OpenAIParentCallRef{"call_A": {Namespace: "suite", Name: "run", Kind: "function", DefinitionVersion: "immutable-A"}}}}
		payload, err := json.Marshal(record)
		require.NoError(t, err)
		cache.data = string(payload)
	}
	nextOwner := owner
	nextOwner.Key++
	parent, err := gateway.ResolveOpenAIHTTPParent(t.Context(), nextOwner, "resp_child")
	require.NoError(t, err)
	require.True(t, parent.KeepsNamespace(route))
	require.Equal(t, "catalog:fixture:snapshot-A", parent.CatalogRef())
	ref, found := parent.HistoricalCall("call_A")
	require.True(t, found)
	require.Equal(t, "immutable-A", ref.DefinitionVersion)
	_, found = parent.HistoricalCall("call_unknown")
	require.False(t, found)
	t.Logf("writer=%t published=%d cold_read=%s lookup_by_call_id=%s", openAIHTTPParentWriter, cache.publishes, parent.CatalogRef(), ref.DefinitionVersion)
	for _, tc := range []struct {
		name, wire string
		account    *Account
		allowed    bool
	}{
		{"unchanged", `{"model":"wire-model","previous_response_id":"resp_child"}`, account, true},
		{"model_changed", `{"model":"other-model","previous_response_id":"resp_child"}`, account, false},
		{"pointer_changed", `{"model":"wire-model","previous_response_id":"resp_other"}`, account, false},
		{"other_account", `{"model":"wire-model","previous_response_id":"resp_child"}`, &Account{ID: account.ID + 1, Platform: PlatformOpenAI, Type: AccountTypeAPIKey}, false},
		{"ambiguous_final_wire", `{"model":"wire-model","previous_response_id":"resp_child","Previous_Response_ID":"resp_other"}`, account, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := gateway.WithRecheckedOpenAIHTTPParent(t.Context(), nextOwner, "resp_child", parent)
			c := newOpenAIRejectedFieldTestContext(nil)
			err := prepareOpenAIParentDispatch(ctx, c, tc.account, request(tc.wire), true)
			if tc.allowed {
				require.NoError(t, err)
			} else {
				var rejection *HTTPContinuationError
				require.ErrorAs(t, err, &rejection)
			}
		})
	}
}

func TestUnifiedParentTerminalIdentity(t *testing.T) {
	for _, bad := range []string{`{"object":"response","status":"completed","id":"resp_child","ID":"other"}`, `{"object":"response","status":"completed","Status":"incomplete","id":"resp_child"}`, `{"status":"completed","id":"resp_child"}`, `{"object":"response","id":"resp_child","status":"completed","error":{"code":"failed"}}`} {
		a := new(openAIParentTerminal)
		a.observe([]byte(bad), nil)
		require.True(t, a.invalid)
		require.Empty(t, a.id)
	}
	a := new(openAIParentTerminal)
	for _, id := range []string{"resp_first", "resp_changed"} {
		raw := []byte(`{"type":"response.completed","response":{"id":"` + id + `","status":"completed"}}`)
		terminal := ClassifyOpenAIResponsesTerminal("", raw)
		a.observe(raw, &terminal)
	}
	require.True(t, a.invalid)
}

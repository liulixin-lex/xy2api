package service

import (
	"fmt"
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/stretchr/testify/require"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestUnifiedReviewQueuedJSONFacts(t *testing.T) {
	for _, stream := range []bool{false} {
		for _, pass := range []bool{false, true} {
			t.Run(fmt.Sprintf("stream_%v_pass_%v", stream, pass), func(t *testing.T) {
				calls := 0
				server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					calls++
					raw, _ := io.ReadAll(r.Body)
					t.Logf("native D %s %s headers=%v body=%s", r.Method, r.URL.RequestURI(), r.Header, raw)
					require.Equal(t, "/v1/responses", r.URL.RequestURI())
					require.Equal(t, "POST", r.Method)
					require.Equal(t, "Bearer fixture", r.Header.Get("Authorization"))
					w.Header().Set("Content-Type", "application/json")
					doc := func(st string) string {
						return fmt.Sprintf(`{"object":"response","id":"resp_fixture","model":"fixture","background":true,"status":%q,"output":[]}`, st)
					}
					if !stream {
						fmt.Fprint(w, doc("queued"))
						return
					}
					w.Header().Set("Content-Type", "text/event-stream")
					for _, p := range []struct {
						event string
						raw   string
					}{{"response.created", doc("in_progress")}, {"response.incomplete", doc("incomplete")}} {
						fmt.Fprintf(w, `event: %s
data: {"type":%q,"response":%s}

`, p.event, p.event, p.raw)
					}
				}))
				defer server.Close()
				gid := int64(3)
				k := &APIKey{ID: 2, UserID: 1, GroupID: &gid, Group: &Group{ID: gid, Status: StatusActive, Platform: PlatformOpenAI}, Status: StatusActive, User: &User{ID: 1, Status: StatusActive}}
				a := &Account{ID: 7, Platform: PlatformOpenAI, Type: AccountTypeAPIKey, Status: StatusActive, Concurrency: 1, GroupIDs: []int64{gid}, Credentials: map[string]any{"base_url": server.URL, "api_key": "fixture"}, Extra: map[string]any{"openai_background_lifecycle": true, "openai_passthrough": pass}}
				store := &backgroundTestStore{}
				s := &OpenAIGatewayService{httpUpstream: backgroundTestTransport{client: server.Client()}, cfg: &config.Config{RunMode: config.RunModeSimple}, cache: store}
				raw := fmt.Sprintf(`{"model":"fixture","input":"hi","stream":%v,"background":true}`, stream)
				w := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(w)
				c.Request = httptest.NewRequest("POST", "/v1/responses", strings.NewReader(raw))
				SetOpenAIClientTransport(c, OpenAIClientTransportHTTP)
				SetOpenAIHTTPResponseOwner(c, 1, 2)
				c.Set("api_key", k)
				require.NoError(t, s.AdmitBackground(c, k, 1, []byte(raw)))
				_, err := s.Forward(c.Request.Context(), c, a, []byte(raw))
				t.Logf("calls=%d status=%d stored=%s err=%v downstream=%s", calls, w.Code, store.status, err, w.Body.String())
				require.Equal(t, 1, calls)
				require.Contains(t, w.Body.String(), "resp_fixture")
				require.Equal(t, "resp_fixture", store.binding.ID)
				require.False(t, backgroundCanBindParent(c))
				if stream {
					require.Contains(t, w.Body.String(), "event: response.created")
					require.Equal(t, "incomplete", store.status)
				} else {
					require.NoError(t, err)
					facts, found := ResponsesSourceFactsFrom(c)
					require.True(t, found)
					t.Logf("sourceTerminal=%q reasonPresence=%q downstreamStatus=%d creates=%d", facts.SourceTerminal, facts.ReasonPresence, w.Code, calls)
					require.Empty(t, facts.SourceTerminal)
					require.Empty(t, facts.ReasonPresence)
					require.Equal(t, "queued", store.status)
				}
			})
		}
	}
}

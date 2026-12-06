//go:build unit

package handler

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	coderws "github.com/coder/websocket"
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/pkg/ctxkey"
	"github.com/liulixin-lex/xy2api/internal/pkg/tlsfingerprint"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
)

// Observation must not change what a request does. Every case below runs
// the same synthetic request twice through the production handler, the
// production upstream HTTP client (and its dispatch observation) and a
// scripted upstream server: once with the turn recorder off, once with it
// on. Everything the request did must be identical: the requests the
// upstream received (credential, path, bytes) in order, and the status,
// content type and bytes the client received. The run with the recorder
// must also have produced its record (the recorder really was installed).

// paritySend is one request the upstream server received.
type paritySend struct {
	Key  string // the credential presented (identifies the account)
	Path string
	Body string
}

// parityOutcome is everything one run did that the client or the upstream
// can see, plus how many stored rows carry an opaque-state record.
type parityOutcome struct {
	Sends   []paritySend
	Status  int
	Type    string
	Body    string
	Rows    int
	Records int
	stored  []json.RawMessage // the stored records (not compared)
	// registered are the dispatch bodies the run registered, in send order;
	// lateWrites the writes that reached a recorder after its export.
	registered []string
	lateWrites uint64
}

// parityRecord is the part of a stored record the checks read.
type parityRecord struct {
	Record        string `json:"record"`
	SessionSource string `json:"session_source"`
	Rejections    []struct {
		Seq  int    `json:"seq"`
		Kind string `json:"kind"`
	} `json:"rejections"`
	Actions []struct {
		TriggerSeq int `json:"trigger_seq"`
	} `json:"actions"`
	Final struct {
		Outcome  string `json:"outcome"`
		Delivery string `json:"delivery"`
	} `json:"final"`
}

func parityStoredRecord(t *testing.T, out parityOutcome) parityRecord {
	t.Helper()
	require.Len(t, out.stored, 1, "one stored record")
	var rec parityRecord
	require.NoError(t, json.Unmarshal(out.stored[0], &rec))
	return rec
}

// parityDispatch is the part of a stored dispatch the terminal checks read.
type parityDispatch struct {
	Seq          int    `json:"seq"`
	HTTPStatus   int    `json:"http_status"`
	StreamStatus string `json:"stream_status"`
	Outcome      string `json:"outcome"`
	Delivery     string `json:"delivery"`
}

func parityDispatches(t *testing.T, out parityOutcome) []parityDispatch {
	t.Helper()
	require.Len(t, out.stored, 1, "one stored record")
	var rec struct {
		Dispatch []parityDispatch `json:"dispatch"`
	}
	require.NoError(t, json.Unmarshal(out.stored[0], &rec))
	return rec.Dispatch
}

// parityReply answers the n-th request the upstream received (1-based).
type parityReply func(n int, key string, w http.ResponseWriter, r *http.Request, body []byte)

type parityServer struct {
	*httptest.Server
	mu    sync.Mutex
	sends []paritySend
}

func newParityServer(t *testing.T, reply parityReply) *parityServer {
	t.Helper()
	s := &parityServer{}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		key := parityKey(r)
		s.mu.Lock()
		s.sends = append(s.sends, paritySend{Key: key, Path: r.URL.Path, Body: string(body)})
		n := len(s.sends)
		s.mu.Unlock()
		reply(n, key, w, r, body)
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *parityServer) received() []paritySend {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]paritySend(nil), s.sends...)
}

func parityKey(r *http.Request) string {
	for _, h := range []string{"Authorization", "X-Api-Key", "X-Goog-Api-Key"} {
		if v := r.Header.Get(h); v != "" {
			return strings.TrimPrefix(v, "Bearer ")
		}
	}
	return r.URL.Query().Get("key")
}

// parityWrite writes a scripted upstream response; sse streams the body
// with a flush (a stream break is a body without its terminal event).
func parityWrite(w http.ResponseWriter, status int, body string, sse bool) {
	if sse {
		w.Header().Set("Content-Type", "text/event-stream")
	} else {
		w.Header().Set("Content-Type", "application/json")
	}
	w.WriteHeader(status)
	_, _ = io.WriteString(w, body)
	if f, ok := w.(http.Flusher); ok {
		f.Flush()
	}
}

// parityCancelReply makes the client leave while the upstream holds the
// request: it cancels the client's context and waits until the gateway's
// upstream request is canceled with it.
func parityCancelReply(cancel *context.CancelFunc) parityReply {
	return func(_ int, _ string, w http.ResponseWriter, r *http.Request, _ []byte) {
		(*cancel)()
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	}
}

// parityRun is one run of a case: it serves body on path through a router
// built against server and returns what happened.
type parityRun func(t *testing.T, server *parityServer, rows *requestRecordRepo, ctx context.Context) *httptest.ResponseRecorder

// parityCase is one entry and scenario.
type parityCase struct {
	name  string
	reply func(cancel *context.CancelFunc) parityReply
	run   parityRun
	// record says whether the turn writes a gateway request row (and so a
	// stored record) for this entry.
	record bool
	// registered says whether every send of the entry registers its body
	// (a registering constructor); otherwise none does.
	registered bool
	// expect checks the scenario did what it claims (on the run without a
	// recorder; the run with one is then compared to it).
	expect func(t *testing.T, out parityOutcome)
	// inspect checks the record the run with a recorder stored.
	inspect func(t *testing.T, out parityOutcome)
}

func (pc parityCase) once(t *testing.T, recording bool) parityOutcome {
	t.Helper()
	restore := resilience.SetOpaqueRecordingForTest(recording)
	defer restore()
	resilience.ProcessNegativeCache().InvalidateGroup(0)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	server := newParityServer(t, pc.reply(&cancel))
	rows := &requestRecordRepo{}
	var registered []string
	var mu sync.Mutex
	restoreSink := resilience.SetRegisteredBodySinkForTest(func(b []byte) {
		mu.Lock()
		registered = append(registered, string(b))
		mu.Unlock()
	})
	defer restoreSink()
	sealedBefore := opaquestate.WritesAfterSeal()
	resp := pc.run(t, server, rows, ctx)
	out := parityOutcome{Sends: server.received(), Status: resp.Code, Type: resp.Header().Get("Content-Type"), Body: parityMaskVolatile(resp.Body.String())}
	out.lateWrites = opaquestate.WritesAfterSeal() - sealedBefore
	mu.Lock()
	out.registered = append([]string(nil), registered...)
	mu.Unlock()
	for _, row := range rows.bills {
		out.Rows++
		if row.OpaqueState != nil {
			out.Records++
			out.stored = append(out.stored, row.OpaqueState)
		}
	}
	for _, row := range rows.unbilled {
		out.Rows++
		if row.OpaqueState != nil {
			out.Records++
			out.stored = append(out.stored, row.OpaqueState)
		}
	}
	return out
}

// parityVolatile matches the only client-visible values a gateway response
// generates per request independently of observation: a protocol bridge's
// random message ID and its creation second. They are masked before the
// client bytes are compared; nothing else is.
var parityVolatile = []struct {
	re   *regexp.Regexp
	mask string
}{
	{regexp.MustCompile(`"id":"msg_01[0-9A-Za-z]{22}"`), `"id":"msg_01<generated>"`},
	{regexp.MustCompile(`"created":[0-9]{9,}`), `"created":0`},
}

func parityMaskVolatile(s string) string {
	for _, v := range parityVolatile {
		s = v.re.ReplaceAllString(s, v.mask)
	}
	return s
}

func (pc parityCase) check(t *testing.T) {
	t.Helper()
	installParityDigester(t)
	off := pc.once(t, false)
	on := pc.once(t, true)
	require.NotEmpty(t, off.Sends, "the scenario reaches the upstream: %d %s", off.Status, off.Body)
	if pc.expect != nil {
		pc.expect(t, off)
	}
	require.Equal(t, off.Sends, on.Sends, "the upstream received the same requests, in the same order")
	require.Equal(t, off.Status, on.Status, "client status")
	require.Equal(t, off.Type, on.Type, "client content type")
	require.Equal(t, off.Body, on.Body, "client bytes")
	require.Equal(t, off.Rows, on.Rows, "stored rows")
	require.Zero(t, off.Records, "no recorder, no record")
	if pc.record {
		require.Positive(t, on.Records, "the recorder was installed and its record reached the row")
	}
	require.Zero(t, on.lateWrites, "every producer settled before the export: nothing wrote after the seal")
	require.Empty(t, off.registered, "nothing is registered without a recorder")
	if pc.registered {
		bodies := make([]string, len(on.Sends))
		for i, send := range on.Sends {
			bodies[i] = send.Body
		}
		require.Equal(t, bodies, on.registered, "the upstream received exactly the registered bytes")
	} else {
		require.Empty(t, on.registered, "this entry's sends are not registered")
	}
	if pc.inspect != nil {
		pc.inspect(t, on)
	}
}

func installParityDigester(t *testing.T) {
	t.Helper()
	d, err := opaquestate.NewDigester([]byte("synthetic-parity-secret"))
	require.NoError(t, err)
	opaquestate.SetDefaultDigester(d)
	t.Cleanup(func() { opaquestate.SetDefaultDigester(nil) })
}

// parityHTTPUpstream is the upstream client of the parity fixtures: a real
// net/http client wired with exactly the observation the production client
// adds around every send (the send trace, the dispatch observation
// transport, the attempt result), so the recorder sees what it sees in
// production and the upstream receives what a real transport writes.
type parityHTTPUpstream struct{ client *http.Client }

func newParityHTTPUpstream() service.HTTPUpstream {
	return parityHTTPUpstream{client: &http.Client{Transport: &http.Transport{}}}
}

func (u parityHTTPUpstream) Do(req *http.Request, _ string, accountID int64, _ int) (*http.Response, error) {
	client := *u.client
	client.Transport = resilience.ObserveDispatchTransport(u.client.Transport, "direct")
	req = req.WithContext(service.TraceUpstreamSends(req.Context(), accountID))
	resp, err := client.Do(req)
	service.RecordGatewayHTTPAttemptResult(req.Context(), resp, err)
	return resp, err
}

func (u parityHTTPUpstream) DoWithTLS(req *http.Request, proxyURL string, accountID int64, concurrency int, _ *tlsfingerprint.Profile) (*http.Response, error) {
	return u.Do(req, proxyURL, accountID, concurrency)
}

// parityConfig is the gateway configuration of every parity fixture.
func parityConfig() *config.Config {
	cfg := &config.Config{RunMode: config.RunModeSimple}
	cfg.Default.RateMultiplier = 1
	cfg.Security.URLAllowlist.AllowInsecureHTTP = true
	cfg.Gateway.MaxAccountSwitches = 3
	return cfg
}

// parityOpenAIRouter is the OpenAI-compatible handler over accounts of one
// platform, with the production upstream client.
func parityOpenAIRouter(t *testing.T, platform string, accounts []service.Account, rows *requestRecordRepo) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	cfg := parityConfig()
	billing := service.NewBillingCacheService(nil, nil, nil, nil, nil, nil, cfg, nil)
	t.Cleanup(billing.Stop)
	gw := service.NewOpenAIGatewayService(openAIImagesFailoverAccountRepo{accounts: accounts}, rows, nil, nil, nil, nil, nil, cfg, nil, nil,
		service.NewBillingService(cfg, nil), nil, billing, newParityHTTPUpstream(), &service.DeferredService{}, nil, nil, nil, nil, nil, nil, nil)
	cache := &concurrencyCacheMock{acquireUserSlotFn: func(context.Context, int64, int, string) (bool, error) { return true, nil },
		acquireAccountSlotFn: func(context.Context, int64, int, string) (bool, error) { return true, nil }}
	h := &OpenAIGatewayHandler{gatewayService: gw, cfg: cfg, billingCacheService: billing, apiKeyService: &service.APIKeyService{},
		concurrencyHelper: NewConcurrencyHelper(service.NewConcurrencyService(cache), SSEPingFormatNone, 0), maxAccountSwitches: 3}
	groupID := int64(4201)
	group := &service.Group{ID: groupID, Platform: platform, Status: service.StatusActive, Hydrated: true, AllowMessagesDispatch: true}
	key := &service.APIKey{ID: 1801, UserID: 1701, GroupID: &groupID, Group: group, Status: service.StatusActive,
		User: &service.User{ID: 1701, Status: service.StatusActive, Concurrency: 10, Balance: 100}}
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(string(middleware.ContextKeyAPIKey), key)
		c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: 1701, Concurrency: 10})
		c.Request = c.Request.WithContext(resilience.WithRequestState(c.Request.Context(), resilience.NewRequestState()))
		service.InstallDeliveryTracking(c, time.Now())
		c.Next()
	})
	router.POST("/v1/responses", h.Responses)
	router.POST("/v1/chat/completions", h.ChatCompletions)
	router.POST("/v1/messages", h.Messages)
	return router
}

func parityOpenAIAccount(id int64, platform, key, baseURL string, extra map[string]any) service.Account {
	return service.Account{ID: id, Name: key, Platform: platform, Type: service.AccountTypeAPIKey, Status: service.StatusActive,
		Schedulable: true, Concurrency: 4, Priority: int(id % 10),
		Credentials: map[string]any{"api_key": key, "base_url": baseURL}, Extra: extra}
}

// parityServe sends one client request through router with ctx.
func parityServe(router http.Handler, ctx context.Context, path, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)).WithContext(ctx)
	req.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(rec, req)
	return rec
}

// Responses events of a completed synthetic answer.
const (
	parityResponseJSON = `{"id":"resp_parity","object":"response","status":"completed","model":"gpt-5.1","output":[{"type":"message","id":"msg_p","role":"assistant","content":[{"type":"output_text","text":"answer"}]}],"usage":{"input_tokens":12,"output_tokens":2}}`
	parityResponsesSSE = "data: " + `{"type":"response.created","response":{"id":"resp_parity","status":"in_progress"}}` + "\n\n" +
		"data: " + `{"type":"response.output_text.delta","delta":"answer"}` + "\n\n" +
		"data: " + `{"type":"response.completed","response":` + parityResponseJSON + "}\n\n"
	parityResponsesBrokenSSE = "data: " + `{"type":"response.created","response":{"id":"resp_parity","status":"in_progress"}}` + "\n\n" +
		"data: " + `{"type":"response.output_text.delta","delta":"ans"}` + "\n\n"
	parityEncryptedRejection = `{"error":{"code":"invalid_encrypted_content","type":"invalid_request_error","param":null,"message":"The encrypted content for item rs_bad could not be verified."}}`
)

// parityResponsesBody carries encrypted reasoning so the rejection and
// repair scenarios have something to repair.
const parityResponsesBody = `{"model":"gpt-5.1","stream":%s,"input":[{"type":"reasoning","id":"rs_bad","encrypted_content":"bad-A","summary":[]},{"type":"reasoning","id":"rs_good","encrypted_content":"good-B","summary":[]},{"role":"user","content":"q"}]}`

// parityScenario is one scripted upstream behavior and what it must cause.
type parityScenario struct {
	reply  func(cancel *context.CancelFunc) parityReply
	expect func(t *testing.T, out parityOutcome)
}

func paritySendKeys(out parityOutcome) []string {
	keys := make([]string, len(out.Sends))
	for i, s := range out.Sends {
		keys[i] = s.Key
	}
	return keys
}

// parityScenariosSwitching returns the scenarios every entry runs where it applies:
// success, a rejection the gateway repairs on the same account, a switch to
// another account, a stream broken before its terminal event, and a client
// that leaves while the upstream holds the request. A nil behavior leaves
// the scenario out for that entry.
//
// switchStatus and switchBody are the failure that makes the entry move to
// another account (entries differ in what fails over).
func parityScenariosSwitching(success, rejectThenRepair, brokenStream func(n int, key string, w http.ResponseWriter), switchStatus int, switchBody string) map[string]parityScenario {
	out := map[string]parityScenario{
		"success": {
			reply: func(*context.CancelFunc) parityReply {
				return func(n int, key string, w http.ResponseWriter, _ *http.Request, _ []byte) { success(n, key, w) }
			},
			expect: func(t *testing.T, out parityOutcome) {
				require.Equal(t, []string{"key-a"}, paritySendKeys(out))
				require.Equal(t, http.StatusOK, out.Status, out.Body)
			},
		},
		"switch_account": {
			reply: func(*context.CancelFunc) parityReply {
				return func(n int, key string, w http.ResponseWriter, _ *http.Request, _ []byte) {
					if key == "key-a" {
						parityWrite(w, switchStatus, switchBody, false)
						return
					}
					success(n, key, w)
				}
			},
			expect: func(t *testing.T, out parityOutcome) {
				keys := paritySendKeys(out)
				require.Equal(t, "key-a", keys[0], "%v %d %s", keys, out.Status, out.Body)
				require.Equal(t, "key-b", keys[len(keys)-1], "the request moved to the other account: %v %d %s", keys, out.Status, out.Body)
				require.Equal(t, http.StatusOK, out.Status, out.Body)
			},
		},
		"client_cancel": {
			reply: func(cancel *context.CancelFunc) parityReply { return parityCancelReply(cancel) },
			expect: func(t *testing.T, out parityOutcome) {
				require.Len(t, out.Sends, 1, "the client left during the only send")
			},
		},
	}
	if rejectThenRepair != nil {
		out["reject_then_repair"] = parityScenario{
			reply: func(*context.CancelFunc) parityReply {
				return func(n int, key string, w http.ResponseWriter, _ *http.Request, _ []byte) { rejectThenRepair(n, key, w) }
			},
			expect: func(t *testing.T, out parityOutcome) {
				require.Equal(t, []string{"key-a", "key-a"}, paritySendKeys(out), "retried on the same account")
				require.Equal(t, http.StatusOK, out.Status, out.Body)
			},
		}
	}
	if brokenStream != nil {
		out["stream_broken"] = parityScenario{
			reply: func(*context.CancelFunc) parityReply {
				return func(n int, key string, w http.ResponseWriter, _ *http.Request, _ []byte) { brokenStream(n, key, w) }
			},
		}
	}
	return out
}

func TestOpaqueObservationParityOpenAIEntries(t *testing.T) {
	withHandlerResilience(t, nil)
	responsesSuccess := func(_ int, _ string, w http.ResponseWriter) {
		parityWrite(w, http.StatusOK, parityResponsesSSE, true)
	}
	responsesRepair := func(n int, _ string, w http.ResponseWriter) {
		if n == 1 {
			parityWrite(w, http.StatusBadRequest, parityEncryptedRejection, false)
			return
		}
		parityWrite(w, http.StatusOK, parityResponsesSSE, true)
	}
	responsesBroken := func(_ int, _ string, w http.ResponseWriter) {
		parityWrite(w, http.StatusOK, parityResponsesBrokenSSE, true)
	}
	chatRepair := func(n int, _ string, w http.ResponseWriter) {
		if n == 1 {
			parityWrite(w, http.StatusBadRequest, `{"error":{"code":"unsupported_parameter","type":"invalid_request_error","param":"top_p","message":"Unsupported parameter: top_p"}}`, false)
			return
		}
		parityWrite(w, http.StatusOK, parityResponsesSSE, true)
	}
	entries := []struct {
		name       string
		platform   string
		path       string
		body       string
		extra      map[string]any
		repair     func(int, string, http.ResponseWriter)
		switchOn   int    // the status that makes the entry move to another account (0: 500)
		switchBody string // its body
		registered bool   // the entry's constructor registers its body
	}{
		{"responses_http", service.PlatformOpenAI, "/v1/responses", strings.Replace(parityResponsesBody, "%s", "true", 1), nil, responsesRepair, 0, "", false},
		{"responses_http_passthrough", service.PlatformOpenAI, "/v1/responses", strings.Replace(parityResponsesBody, "%s", "true", 1),
			map[string]any{"openai_passthrough": true}, responsesRepair, 0, "", false},
		{"chat_completions", service.PlatformOpenAI, "/v1/chat/completions",
			`{"model":"gpt-5.1","stream":true,"top_p":0.7,"messages":[{"role":"user","content":"q"}]}`, nil, chatRepair, 0, "", false},
		{"messages_via_openai", service.PlatformOpenAI, "/v1/messages",
			`{"model":"gpt-5.1","stream":true,"max_tokens":64,"messages":[{"role":"user","content":"q"}]}`, nil, nil, 0, "", false},
		{"grok", service.PlatformGrok, "/v1/responses", `{"model":"grok-4.5","stream":true,"input":[{"role":"user","content":"q"}]}`, nil, nil,
			http.StatusUnprocessableEntity, `{"error":{"type":"api_error","message":"Service temporarily unavailable"}}`, true},
	}
	for _, entry := range entries {
		switchOn, switchBody := entry.switchOn, entry.switchBody
		if switchOn == 0 {
			switchOn, switchBody = http.StatusInternalServerError, `{"error":{"type":"server_error","message":"synthetic overload"}}`
		}
		for name, scenario := range parityScenariosSwitching(responsesSuccess, entry.repair, responsesBroken, switchOn, switchBody) {
			t.Run(entry.name+"/"+name, func(t *testing.T) {
				parityCase{name: name, reply: scenario.reply, expect: scenario.expect, record: true, registered: entry.registered, run: func(t *testing.T, server *parityServer, rows *requestRecordRepo, ctx context.Context) *httptest.ResponseRecorder {
					accounts := []service.Account{
						parityOpenAIAccount(7101, entry.platform, "key-a", server.URL, entry.extra),
						parityOpenAIAccount(7102, entry.platform, "key-b", server.URL, entry.extra),
					}
					return parityServe(parityOpenAIRouter(t, entry.platform, accounts, rows), ctx, entry.path, entry.body)
				}}.check(t)
			})
		}
	}
}

// parityWSScript answers the n-th request frame the upstream received with
// the frames to send back; closeAfter ends the connection abruptly after
// them (a broken stream); hold makes the upstream wait for the connection to
// end without answering.
type parityWSScript func(n int, frame []byte) (replies []string, closeAfter, hold bool)

func newParityWSUpstream(t *testing.T, script parityWSScript) (*httptest.Server, func() []paritySend) {
	t.Helper()
	var mu sync.Mutex
	var sends []paritySend
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := parityKey(r)
		conn, err := coderws.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer func() { _ = conn.CloseNow() }()
		for {
			_, frame, err := conn.Read(r.Context())
			if err != nil {
				return
			}
			mu.Lock()
			sends = append(sends, paritySend{Key: key, Path: "ws", Body: string(frame)})
			n := len(sends)
			mu.Unlock()
			replies, closeAfter, hold := script(n, frame)
			for _, reply := range replies {
				if conn.Write(r.Context(), coderws.MessageText, []byte(reply)) != nil {
					return
				}
			}
			if closeAfter {
				return
			}
			if hold {
				_, _, _ = conn.Read(r.Context())
				return
			}
		}
	}))
	t.Cleanup(server.Close)
	return server, func() []paritySend {
		mu.Lock()
		defer mu.Unlock()
		return append([]paritySend(nil), sends...)
	}
}

// parityWSTerminal reports whether a frame ends a turn for the client.
func parityWSTerminal(frame []byte) bool {
	switch gjsonType(frame) {
	case "response.completed", "response.failed", "response.incomplete", "error":
		return true
	}
	return false
}

func gjsonType(frame []byte) string {
	var v struct {
		Type string `json:"type"`
	}
	_ = json.Unmarshal(frame, &v)
	return v.Type
}

// parityWSOutcome is what a WebSocket run did.
type parityWSOutcome struct {
	Sends    []paritySend
	Received []string
	End      string
	Rows     int
	Records  int
	// registered are the frames the run registered; lateWrites the writes
	// that reached a recorder after its export.
	registered []string
	lateWrites uint64
	records    []json.RawMessage // the stored records, usage rows first
}

func parityWSRun(t *testing.T, mode string, script parityWSScript, frames []string, leaveAfterFirstSend bool, recording bool) parityWSOutcome {
	t.Helper()
	restore := resilience.SetOpaqueRecordingForTest(recording)
	defer restore()
	resilience.ProcessNegativeCache().InvalidateGroup(0)
	upstream, sent := newParityWSUpstream(t, script)
	rows := &requestRecordRepo{}
	done := make(chan struct{})
	var registered []string
	var regMu sync.Mutex
	restoreSink := resilience.SetRegisteredBodySinkForTest(func(b []byte) {
		regMu.Lock()
		registered = append(registered, string(b))
		regMu.Unlock()
	})
	defer restoreSink()
	sealedBefore := opaquestate.WritesAfterSeal()
	_, _, router := captureFixture(t, service.Account{
		Credentials: map[string]any{"api_key": "key-a", "base_url": upstream.URL},
		Extra:       map[string]any{"openai_apikey_responses_websockets_v2_enabled": true, "openai_apikey_responses_websockets_v2_mode": mode},
	}, &compositeWSHTTPUpstream{}, captureOptions{usage: rows, noRecorder: true, requestDone: done})
	server := httptest.NewServer(router)
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	conn, _, err := coderws.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/v1/responses", nil)
	require.NoError(t, err)
	var out parityWSOutcome
	ended := false
	for _, frame := range frames {
		if ended {
			break
		}
		require.NoError(t, conn.Write(ctx, coderws.MessageText, []byte(frame)))
		if leaveAfterFirstSend {
			// The client leaves while the upstream holds the turn.
			deadline := time.Now().Add(5 * time.Second)
			for len(sent()) == 0 && time.Now().Before(deadline) {
				time.Sleep(5 * time.Millisecond)
			}
			_ = conn.Close(coderws.StatusGoingAway, "client left")
			ended = true
			break
		}
		for {
			_, reply, err := conn.Read(ctx)
			if err != nil {
				out.End = coderws.CloseStatus(err).String()
				ended = true
				break
			}
			out.Received = append(out.Received, string(reply))
			if parityWSTerminal(reply) {
				break
			}
		}
	}
	if !ended {
		_ = conn.Close(coderws.StatusNormalClosure, "")
	}
	select {
	case <-done:
	case <-ctx.Done():
		t.Fatal("handler did not exit")
	}
	out.Sends = sent()
	out.lateWrites = opaquestate.WritesAfterSeal() - sealedBefore
	regMu.Lock()
	out.registered = append([]string(nil), registered...)
	regMu.Unlock()
	for _, row := range rows.bills {
		out.Rows++
		if row.OpaqueState != nil {
			out.Records++
			out.records = append(out.records, row.OpaqueState)
		}
	}
	for _, row := range rows.unbilled {
		out.Rows++
		if row.OpaqueState != nil {
			out.Records++
			out.records = append(out.records, row.OpaqueState)
		}
	}
	return out
}

func TestOpaqueObservationParityResponsesWebSocket(t *testing.T) {
	completed := `{"type":"response.completed","response":` + parityResponseJSON + `}`
	delta := `{"type":"response.output_text.delta","delta":"answer"}`
	rejected := `{"type":"error","error":{"code":"invalid_encrypted_content","type":"invalid_request_error","message":"The encrypted content for item rs_bad could not be verified."}}`
	turn := `{"type":"response.create","model":"gpt-5.1","input":[{"type":"reasoning","id":"rs_bad","encrypted_content":"bad-A","summary":[]},{"role":"user","content":"q"}]}`
	next := `{"type":"response.create","model":"gpt-5.1","input":[{"type":"reasoning","id":"rs_bad","encrypted_content":"bad-A","summary":[]},{"role":"user","content":"again"}]}`
	scenarios := []struct {
		name   string
		script parityWSScript
		frames []string
		leave  bool
		expect func(t *testing.T, out parityWSOutcome)
	}{
		{"success_two_turns", func(int, []byte) ([]string, bool, bool) { return []string{delta, completed}, false, false },
			[]string{turn, next}, false, func(t *testing.T, out parityWSOutcome) { require.Len(t, out.Sends, 2) }},
		{"rejected_then_next_turn", func(n int, _ []byte) ([]string, bool, bool) {
			if n == 1 {
				return []string{rejected}, false, false
			}
			return []string{delta, completed}, false, false
		}, []string{turn, next}, false, func(t *testing.T, out parityWSOutcome) { require.NotEmpty(t, out.Sends) }},
		{"stream_broken", func(int, []byte) ([]string, bool, bool) { return []string{delta}, true, false },
			[]string{turn}, false, func(t *testing.T, out parityWSOutcome) { require.Len(t, out.Sends, 1) }},
		{"client_cancel", func(int, []byte) ([]string, bool, bool) { return nil, false, true },
			[]string{turn}, true, func(t *testing.T, out parityWSOutcome) { require.Len(t, out.Sends, 1) }},
	}
	for _, mode := range []string{service.OpenAIWSIngressModePassthrough, service.OpenAIWSIngressModeCtxPool} {
		for _, sc := range scenarios {
			t.Run(mode+"/"+sc.name, func(t *testing.T) {
				withHandlerResilience(t, nil)
				installParityDigester(t)
				off := parityWSRun(t, mode, sc.script, sc.frames, sc.leave, false)
				on := parityWSRun(t, mode, sc.script, sc.frames, sc.leave, true)
				sc.expect(t, off)
				require.Equal(t, off.Sends, on.Sends, "the upstream received the same frames, in the same order")
				require.Equal(t, off.Received, on.Received, "the client received the same frames")
				require.Equal(t, off.End, on.End, "the connection ended the same way")
				require.Equal(t, off.Rows, on.Rows)
				require.Zero(t, off.Records)
				require.Positive(t, on.Records, "the recorder was installed and its record reached the row")
				require.Zero(t, on.lateWrites, "every producer settled before the export: nothing wrote after the seal")
				require.Empty(t, off.registered)
				if mode == service.OpenAIWSIngressModePassthrough {
					frames := make([]string, len(on.Sends))
					for i, send := range on.Sends {
						frames[i] = send.Body
					}
					require.Equal(t, frames, on.registered, "the upstream received exactly the registered frames")
				} else {
					require.Empty(t, on.registered, "the connection pool re-encodes its frames: not registered")
				}
			})
		}
	}
}

// paritySettingsRepo serves the rectifier switches (so the Claude signature
// repair runs) and nothing else.
type paritySettingsRepo struct{ service.SettingRepository }

func (paritySettingsRepo) GetValue(_ context.Context, key string) (string, error) {
	if key == service.SettingKeyRectifierSettings {
		return `{"enabled":true,"thinking_signature_enabled":true,"thinking_budget_enabled":true,"apikey_signature_enabled":true,` +
			`"apikey_signature_patterns":["synthetic-rectify-keyword"]}`, nil
	}
	return "", service.ErrSettingNotFound
}
func (paritySettingsRepo) Get(context.Context, string) (*service.Setting, error) {
	return nil, service.ErrSettingNotFound
}
func (paritySettingsRepo) GetMultiple(context.Context, []string) (map[string]string, error) {
	return map[string]string{}, nil
}
func (paritySettingsRepo) GetAll(context.Context) (map[string]string, error) {
	return map[string]string{}, nil
}

// parityGatewayRouter is the Claude/Gemini handler over accounts of the
// group's platform, with the production upstream client.
func parityGatewayRouter(t *testing.T, group *service.Group, accounts []*service.Account, rows *requestRecordRepo) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	cfg := parityConfig()
	up := newParityHTTPUpstream()
	snapshot := service.NewSchedulerSnapshotService(&fakeSchedulerCache{accounts: accounts}, nil, nil, nil, nil)
	billingCache := service.NewBillingCacheService(nil, nil, nil, nil, nil, nil, cfg, nil)
	t.Cleanup(billingCache.Stop)
	settings := service.NewSettingService(paritySettingsRepo{}, cfg)
	plain := make([]service.Account, len(accounts))
	for i, a := range accounts {
		plain[i] = *a
	}
	rateLimit := service.NewRateLimitService(openAIImagesFailoverAccountRepo{accounts: plain}, nil, cfg, nil, nil)
	gw := service.NewGatewayService(nil, &fakeGroupRepo{group: group}, rows, nil, nil, nil, nil, nil, cfg, snapshot, nil,
		service.NewBillingService(cfg, nil), rateLimit, billingCache, nil, up, &service.DeferredService{}, nil, nil, nil, nil, settings, nil, nil, nil, nil, nil, nil)
	h := &GatewayHandler{gatewayService: gw, billingCacheService: billingCache,
		concurrencyHelper:  NewConcurrencyHelper(service.NewConcurrencyService(&fakeConcurrencyCache{}), SSEPingFormatClaude, 0),
		maxAccountSwitches: 3, maxAccountSwitchesGemini: 3,
		geminiCompatService: service.NewGeminiMessagesCompatService(nil, nil, nil, nil, nil, rateLimit, up, nil, cfg)}
	key := &service.APIKey{ID: 9202, UserID: 9203, GroupID: &group.ID, Group: group, Status: service.StatusActive,
		User: &service.User{ID: 9203, Status: service.StatusActive, Concurrency: 10, Balance: 100}}
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(string(middleware.ContextKeyAPIKey), key)
		c.Set(string(middleware.ContextKeyUser), middleware.AuthSubject{UserID: key.UserID, Concurrency: 10})
		ctx := context.WithValue(c.Request.Context(), ctxkey.Group, group)
		c.Request = c.Request.WithContext(resilience.WithRequestState(ctx, resilience.NewRequestState()))
		service.InstallDeliveryTracking(c, time.Now())
		c.Next()
	})
	router.POST("/v1/messages", h.Messages)
	router.POST("/v1/messages/count_tokens", h.CountTokens)
	router.POST("/v1/chat/completions", h.ChatCompletions)
	router.POST("/v1beta/models/*modelAction", h.GeminiV1BetaModels)
	return router
}

func parityGatewayAccounts(platform, baseURL string, groupID int64) []*service.Account {
	out := make([]*service.Account, 0, 2)
	for i, key := range []string{"key-a", "key-b"} {
		id := int64(9301 + i)
		out = append(out, &service.Account{ID: id, Name: key, Platform: platform, Type: service.AccountTypeAPIKey,
			Credentials: map[string]any{"api_key": key, "base_url": baseURL}, Status: service.StatusActive, Schedulable: true,
			Concurrency: 4, Priority: i + 1, AccountGroups: []service.AccountGroup{{AccountID: id, GroupID: groupID}}})
	}
	return out
}

const (
	parityClaudeSSE = "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_parity\",\"type\":\"message\",\"role\":\"assistant\",\"content\":[],\"model\":\"claude-sonnet-4-5\",\"stop_reason\":null,\"stop_sequence\":null,\"usage\":{\"input_tokens\":10,\"output_tokens\":1}}}\n\n" +
		"event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n" +
		"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"answer\"}}\n\n" +
		"event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n" +
		"event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\",\"stop_sequence\":null},\"usage\":{\"output_tokens\":2}}\n\n" +
		"event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n"
	parityClaudeBrokenSSE = "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_parity\",\"type\":\"message\",\"role\":\"assistant\",\"content\":[],\"model\":\"claude-sonnet-4-5\",\"stop_reason\":null,\"stop_sequence\":null,\"usage\":{\"input_tokens\":10,\"output_tokens\":1}}}\n\n" +
		"event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n" +
		"event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"ans\"}}\n\n"
	paritySignatureRejection = `{"type":"error","error":{"type":"invalid_request_error","message":"messages.1.content.0: Invalid ` + "`signature`" + ` in ` + "`thinking`" + ` block"}}`
	parityClaudeBody         = `{"model":"claude-sonnet-4-5","max_tokens":64,"stream":true,"messages":[{"role":"user","content":"q"},{"role":"assistant","content":[{"type":"thinking","thinking":"t","signature":"sig-A"},{"type":"text","text":"a"}]},{"role":"user","content":"again"}]}`
	parityGeminiSSE          = "data: {\"candidates\":[{\"content\":{\"role\":\"model\",\"parts\":[{\"text\":\"answer\"}]},\"finishReason\":\"STOP\",\"index\":0}],\"usageMetadata\":{\"promptTokenCount\":10,\"candidatesTokenCount\":2,\"totalTokenCount\":12},\"modelVersion\":\"gemini-2.5-flash\"}\n\n"
	parityGeminiBrokenSSE    = "data: {\"candidates\":[{\"content\":{\"role\":\"model\",\"parts\":[{\"text\":\"ans\"}]},\"index\":0}],\"modelVersion\":\"gemini-2.5-flash\"}\n\n" + "data: {\"candidates\":[{\"content\":"
	parityGeminiRejection    = `{"error":{"code":400,"status":"INVALID_ARGUMENT","message":"Corrupted thought signature."}}`
	// parityCustomRectifierRejection matches only the operator's custom
	// keyword, not the built-in signature patterns.
	parityCustomRectifierRejection = `{"type":"error","error":{"type":"invalid_request_error","message":"relay refused: synthetic-rectify-keyword"}}`
)

func TestOpaqueObservationParityClaudeAndGeminiEntries(t *testing.T) {
	withHandlerResilience(t, nil)
	sse := func(body string) func(int, string, http.ResponseWriter) {
		return func(_ int, _ string, w http.ResponseWriter) { parityWrite(w, http.StatusOK, body, true) }
	}
	rejectFirst := func(rejection, then string) func(int, string, http.ResponseWriter) {
		return func(n int, _ string, w http.ResponseWriter) {
			if n == 1 {
				parityWrite(w, http.StatusBadRequest, rejection, false)
				return
			}
			parityWrite(w, http.StatusOK, then, true)
		}
	}
	countTokens := func(_ int, _ string, w http.ResponseWriter) {
		parityWrite(w, http.StatusOK, `{"input_tokens":12}`, false)
	}
	geminiMessagesBody := `{"model":"gemini-2.5-flash","max_tokens":64,"stream":true,"messages":[{"role":"user","content":"q"},{"role":"assistant","content":[{"type":"thinking","thinking":"t","signature":"sig-A"},{"type":"text","text":"a"}]},{"role":"user","content":"again"}]}`
	entries := []struct {
		name     string
		platform string
		path     string
		body     string
		success  func(int, string, http.ResponseWriter)
		repair   func(int, string, http.ResponseWriter)
		broken   func(int, string, http.ResponseWriter)
		record   bool
		switchOn int // the status that moves the entry to another account; -1: the entry never switches
	}{
		{"claude_messages_custom_rectifier", service.PlatformAnthropic, "/v1/messages", parityClaudeBody, sse(parityClaudeSSE),
			rejectFirst(parityCustomRectifierRejection, parityClaudeSSE), nil, true, 0},
		{"gemini_native_cli_directory", service.PlatformGemini, "/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
			`{"contents":[{"role":"user","parts":[{"text":"workspace /home/u/.gemini/tmp/` + strings.Repeat("ab", 32) + ` q"}]}]}`,
			sse(parityGeminiSSE), nil, nil, true, http.StatusForbidden},
		{"claude_messages", service.PlatformAnthropic, "/v1/messages", parityClaudeBody, sse(parityClaudeSSE),
			rejectFirst(paritySignatureRejection, parityClaudeSSE), sse(parityClaudeBrokenSSE), true, 0},
		{"claude_count_tokens", service.PlatformAnthropic, "/v1/messages/count_tokens",
			`{"model":"claude-sonnet-4-5","messages":[{"role":"user","content":"q"}]}`, countTokens, nil, nil, false, -1},
		{"gemini_native", service.PlatformGemini, "/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
			`{"contents":[{"role":"user","parts":[{"text":"q"}]}]}`, sse(parityGeminiSSE), nil, sse(parityGeminiBrokenSSE), true, http.StatusForbidden},
		{"gemini_compat_messages", service.PlatformGemini, "/v1/messages", geminiMessagesBody, sse(parityGeminiSSE),
			rejectFirst(parityGeminiRejection, parityGeminiSSE), sse(parityGeminiBrokenSSE), true, http.StatusForbidden},
		{"gemini_compat_chat", service.PlatformGemini, "/v1/chat/completions",
			`{"model":"gemini-2.5-flash","stream":true,"messages":[{"role":"user","content":"q"}]}`, sse(parityGeminiSSE), nil, sse(parityGeminiBrokenSSE), true, http.StatusForbidden},
	}
	for _, entry := range entries {
		switchOn, switchBody := entry.switchOn, `{"error":{"type":"server_error","message":"synthetic overload"}}`
		switch switchOn {
		case 0, -1:
			switchOn = http.StatusInternalServerError
		case http.StatusForbidden:
			// An account-level refusal moves on at once (a 5xx or 429 is first
			// retried in place with real backoff).
			switchBody = `{"error":{"code":403,"status":"PERMISSION_DENIED","message":"synthetic refusal"}}`
		}
		scenarios := parityScenariosSwitching(entry.success, entry.repair, entry.broken, switchOn, switchBody)
		if entry.switchOn == -1 {
			// The entry does not move between accounts: the same failure
			// ends the request on the first account.
			s := scenarios["switch_account"]
			s.expect = func(t *testing.T, out parityOutcome) {
				require.Equal(t, []string{"key-a"}, paritySendKeys(out))
			}
			delete(scenarios, "switch_account")
			scenarios["upstream_error"] = s
		}
		for name, scenario := range scenarios {
			t.Run(entry.name+"/"+name, func(t *testing.T) {
				groupID := int64(9200)
				parityCase{name: name, reply: scenario.reply, expect: scenario.expect, record: entry.record, registered: entry.record,
					inspect: parityTerminals(entry.platform, entry.name, name),
					run: func(t *testing.T, server *parityServer, rows *requestRecordRepo, ctx context.Context) *httptest.ResponseRecorder {
						group := &service.Group{ID: groupID, Hydrated: true, Platform: entry.platform, Status: service.StatusActive}
						router := parityGatewayRouter(t, group, parityGatewayAccounts(entry.platform, server.URL, groupID), rows)
						return parityServe(router, ctx, entry.path, entry.body)
					}}.check(t)
			})
		}
	}
}

// parityTerminals checks the per-dispatch terminals the Claude and Gemini
// paths record: a stream reader that reached the end (Claude's terminal
// event, a Gemini chunk with a finishReason) records an in-stream completion
// and the delivery; a stream cut off before it leaves the outcome unknown and
// claims no delivery (the Gemini readers return success for it too); an
// intermediate dispatch keeps what the transport and the rejection reader
// established.
func parityTerminals(platform, entry, scenario string) func(t *testing.T, out parityOutcome) {
	if entry == "claude_count_tokens" {
		return nil
	}
	return func(t *testing.T, out parityOutcome) {
		ds := parityDispatches(t, out)
		require.NotEmpty(t, ds)
		last := ds[len(ds)-1]
		rec := parityStoredRecord(t, out)
		if scenario == "reject_then_repair" {
			// Every repair has its trigger: the rejection on the first
			// dispatch. (Gemini's compatibility downgrade records neither.)
			if platform == service.PlatformAnthropic {
				require.Len(t, rec.Rejections, 1, "%+v", rec)
				// The rectifier's action is recorded exactly when the resend
				// carried a changed body.
				require.Len(t, out.Sends, 2)
				require.Equal(t, out.Sends[0].Body != out.Sends[1].Body, len(rec.Actions) > 0, "%+v", rec)
			}
			for _, a := range rec.Actions {
				require.Equal(t, 1, a.TriggerSeq)
				require.NotEmpty(t, rec.Rejections)
				require.Equal(t, 1, rec.Rejections[0].Seq)
			}
			require.Equal(t, "complete", rec.Record)
			if entry == "claude_messages_custom_rectifier" {
				require.Equal(t, "unconfirmed", rec.Rejections[0].Kind, "a custom keyword is not a vendor diagnosis")
			}
		}
		if entry == "gemini_native_cli_directory" {
			require.Equal(t, "content_seed", rec.SessionSource, "the CLI directory is content, not a session header")
		}
		if last.Delivery != "completed" {
			require.NotEqual(t, "completed", rec.Final.Outcome, "the request is never more complete than its last dispatch")
		}
		switch scenario {
		case "success", "switch_account", "reject_then_repair":
			require.Equal(t, "ok", last.Outcome, "%+v", ds)
			require.Equal(t, "completed", last.Delivery, "%+v", ds)
			require.Equal(t, "completed", last.StreamStatus, "%+v", ds)
			for _, d := range ds[:len(ds)-1] {
				require.NotEqual(t, "completed", d.Delivery, "only the last dispatch delivered: %+v", ds)
				require.GreaterOrEqual(t, d.HTTPStatus, 400, "%+v", ds)
			}
			if scenario == "reject_then_repair" && platform == service.PlatformAnthropic {
				require.Equal(t, "rejected", ds[0].Outcome, "%+v", ds)
			}
		case "stream_broken":
			require.NotEqual(t, "completed", last.Delivery, "%+v", ds)
			require.Empty(t, last.StreamStatus, "%+v", ds)
			require.Equal(t, "unknown", last.Outcome, "a stream that ended without its terminal event: %+v", ds)
		case "client_cancel":
			require.NotEqual(t, "completed", last.Delivery, "%+v", ds)
		}
	}
}

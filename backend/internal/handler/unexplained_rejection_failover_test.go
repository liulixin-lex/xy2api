//go:build unit

package handler

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/model"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const (
	// The two shapes seen in production.
	unexplained400 = `{"error":{"message":"Upstream request failed","type":"upstream_error"}}`
	unexplained404 = `{"error":{"code":404,"message":"Route not found."},"success":false}`
)

func TestUnexplainedRejectionSwitchesUpstreamSiteOnce(t *testing.T) {
	hosts := []string{"a.example", "a.example", "b.example", "c.example"}
	for _, route := range relayBlockRoutes {
		for _, tc := range []struct {
			name             string
			settings         func(*resilience.Settings)
			hosts            []string
			first, next      string
			status           int
			want             []int64
			served           bool
			exhausted        int
			exhaustedMessage string
		}{
			{name: "400 leaves the site", hosts: hosts, first: unexplained400, want: []int64{1, 3}, served: true},
			{name: "404 leaves the site", hosts: hosts, first: unexplained404, status: http.StatusNotFound, want: []int64{1, 3}, served: true},
			{name: "two sites agree on 400", hosts: hosts, first: unexplained400, next: unexplained400, want: []int64{1, 3}, exhausted: http.StatusBadRequest, exhaustedMessage: "Upstream request failed"},
			{name: "two routers fail", hosts: hosts, first: unexplained404, next: unexplained404, status: http.StatusNotFound, want: []int64{1, 3, 4}, served: true},
			{name: "no other site, 400", hosts: hosts[:2], first: unexplained400, want: []int64{1}, exhausted: http.StatusBadRequest, exhaustedMessage: "Upstream request failed"},
			{name: "no other site, 404", hosts: hosts[:2], first: unexplained404, status: http.StatusNotFound, want: []int64{1}, exhausted: http.StatusNotFound, exhaustedMessage: "Route not found."},
			{name: "the next site explains", hosts: hosts, first: unexplained400, next: `{"error":{"message":"Invalid value: 'x'","type":"invalid_request_error","param":"input[0].role","code":"invalid_value"}}`,
				want: []int64{1, 3}, exhausted: http.StatusBadRequest, exhaustedMessage: "Invalid value: 'x'"},
			{name: "resilience off", settings: func(s *resilience.Settings) { s.Enabled = false }, hosts: hosts, first: unexplained400,
				want: []int64{1}, exhausted: http.StatusBadRequest, exhaustedMessage: "Upstream request failed"},
		} {
			t.Run(route+"/"+tc.name, func(t *testing.T) {
				withHandlerResilience(t, tc.settings)
				refusals := map[int64]string{1: tc.first}
				if tc.next != "" {
					refusals[3] = tc.next
				}
				up, rec, _ := runRelayBlock(t, route, tc.hosts, refusals, relayBlockOptions{refusalStatus: tc.status})
				require.Equal(t, tc.want, up.accounts, rec.Body.String())
				if tc.served {
					require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
					require.Contains(t, rec.Body.String(), "served")
					return
				}
				require.GreaterOrEqual(t, rec.Code, http.StatusBadRequest)
				if tc.exhausted != 0 {
					status, message := tc.exhausted, tc.exhaustedMessage
					if status == http.StatusNotFound && route == EndpointResponses {
						// This entry has always hidden a 404 behind its default 502.
						status, message = http.StatusBadGateway, "Upstream request failed"
					}
					require.Equal(t, status, rec.Code, rec.Body.String())
					require.Equal(t, message, gjson.Get(rec.Body.String(), "error.message").String())
				}
				if rec.Code == http.StatusBadRequest {
					require.Empty(t, rec.Header().Get("Retry-After"))
				}
				require.NotContains(t, rec.Body.String(), "model_not_found")
			})
		}
	}
}

// A switch ends in success or in the answer the client had without it: a 5xx or
// 429 from the next site would have clients resend a request that may be at
// fault.
func TestUnexplainedRejectionAnswersWhenNextSitesFail(t *testing.T) {
	hosts := []string{"a.example", "b.example", "c.example", "d.example", "e.example"}
	for _, route := range relayBlockRoutes {
		for name, tc := range map[string]struct {
			hosts    []string
			failures map[int64]int
			want     []int64
		}{
			"down":      {hosts[:2], map[int64]int{2: http.StatusBadGateway}, []int64{1, 2}},
			"limited":   {hosts[:2], map[int64]int{2: http.StatusTooManyRequests}, []int64{1, 2}},
			"forbidden": {hosts[:2], map[int64]int{2: http.StatusUnauthorized}, []int64{1, 2}},
			"at most two more sites": {hosts, map[int64]int{2: http.StatusServiceUnavailable, 3: http.StatusServiceUnavailable, 4: http.StatusServiceUnavailable, 5: http.StatusServiceUnavailable},
				[]int64{1, 2, 3}},
		} {
			for _, heartbeat := range []bool{false, true} {
				t.Run(fmt.Sprintf("%s/%s/heartbeat=%t", route, name, heartbeat), func(t *testing.T) {
					withHandlerResilience(t, nil)
					up, rec, _ := runRelayBlock(t, route, tc.hosts, map[int64]string{1: unexplained400}, relayBlockOptions{failures: tc.failures, heartbeat: heartbeat})
					require.Equal(t, tc.want, up.accounts, rec.Body.String())
					require.Equal(t, 1, strings.Count(rec.Body.String(), "Upstream request failed"), rec.Body.String())
					require.NotContains(t, rec.Body.String(), "try again")
					require.Empty(t, rec.Header().Get("Retry-After"))
					if !heartbeat {
						require.Equal(t, http.StatusBadRequest, rec.Code)
					}
				})
			}
		}
		t.Run(route+"/a refusal with a cause replaces it", func(t *testing.T) {
			withHandlerResilience(t, relayBlockOn)
			up, rec, _ := runRelayBlock(t, route, hosts[:2], map[int64]string{1: unexplained400, 2: relayBlockBody})
			require.Equal(t, []int64{1, 2}, up.accounts)
			require.Equal(t, http.StatusBadRequest, rec.Code)
			require.Contains(t, rec.Body.String(), relayBlockText)
		})
	}
}

// A refusal that names its cause follows the request to every account.
func TestExplainedRejectionNeverSwitches(t *testing.T) {
	withHandlerResilience(t, nil)
	for name, tc := range map[string]struct {
		status int
		body   string
	}{
		"parameter":         {http.StatusBadRequest, `{"error":{"message":"Upstream request failed","type":"invalid_request_error","param":"input[3]"}}`},
		"code":              {http.StatusBadRequest, `{"error":{"message":"Bad request","type":"invalid_request_error","code":"invalid_value"}}`},
		"message":           {http.StatusBadRequest, `{"error":{"message":"Upstream request failed: Unknown parameter 'x'","type":"upstream_error"}}`},
		"cyber policy":      {http.StatusBadRequest, `{"error":{"message":"Upstream request failed","type":"invalid_request_error","code":"cyber_policy"}}`},
		"context length":    {http.StatusBadRequest, `{"error":{"message":"Bad request","type":"invalid_request_error","code":"context_length_exceeded"}}`},
		"nested detail":     {http.StatusBadRequest, `{"error":{"message":"Bad request","type":"upstream_error","details":"messages[2].content is empty"}}`},
		"stored resource":   {http.StatusNotFound, `{"error":{"message":"Item with id 'rs_1' not found.","type":"invalid_request_error","param":"input"}}`},
		"404 with a type":   {http.StatusNotFound, `{"error":{"code":404,"message":"File not found","type":"file_not_found"}}`},
		"404 about a file":  {http.StatusNotFound, `{"error":{"code":404,"message":"No such File object: file-abc"}}`},
		"404 capability":    {http.StatusNotFound, `{"error":{"code":404,"message":"No endpoints found that support image input"}}`},
		"404 policy answer": {http.StatusNotFound, `{"error":{"code":404,"message":"This content was flagged for cyber_policy"}}`},
	} {
		for _, route := range relayBlockRoutes {
			t.Run(route+"/"+name, func(t *testing.T) {
				up, rec, _ := runRelayBlock(t, route, []string{"a.example", "b.example"}, map[int64]string{1: tc.body}, relayBlockOptions{refusalStatus: tc.status})
				require.Equal(t, []int64{1}, up.accounts, rec.Body.String())
				require.GreaterOrEqual(t, rec.Code, http.StatusBadRequest)
			})
		}
	}
}

// Heartbeats may have committed HTTP 200 before the upstream refuses.
func TestUnexplainedRejectionAfterHeartbeats(t *testing.T) {
	for _, route := range relayBlockRoutes {
		for status, body := range map[int]string{http.StatusBadRequest: unexplained400, http.StatusNotFound: unexplained404} {
			t.Run(fmt.Sprintf("%s/%d", route, status), func(t *testing.T) {
				withHandlerResilience(t, nil)
				options := relayBlockOptions{heartbeat: true, refusalStatus: status}
				up, rec, _ := runRelayBlock(t, route, []string{"a.example", "b.example"}, map[int64]string{1: body}, options)
				require.Equal(t, []int64{1, 2}, up.accounts, rec.Body.String())
				require.Contains(t, rec.Body.String(), "served")
				require.NotContains(t, rec.Body.String(), "Upstream request failed")

				up, rec, _ = runRelayBlock(t, route, []string{"a.example"}, map[int64]string{1: body}, options)
				require.Equal(t, []int64{1}, up.accounts)
				require.Contains(t, rec.Body.String(), `"error"`, "the stream still ends with an error")
			})
		}
	}
}

// An administrator's rule for the refusal gives the same answer either way.
func TestUnexplainedRejectionKeepsPassthroughRule(t *testing.T) {
	code, message := http.StatusUnprocessableEntity, "custom refusal"
	for _, route := range relayBlockRoutes {
		t.Run(route, func(t *testing.T) {
			withHandlerResilience(t, nil)
			_, rec, _ := runRelayBlock(t, route, []string{"a.example"}, map[int64]string{1: unexplained400}, relayBlockOptions{rule: &model.ErrorPassthroughRule{
				ID: 1, Name: "vague", Enabled: true, ErrorCodes: []int{http.StatusBadRequest}, MatchMode: model.MatchModeAny,
				Platforms: []string{service.PlatformOpenAI}, ResponseCode: &code, CustomMessage: &message,
			}})
			require.Equal(t, code, rec.Code, rec.Body.String())
			require.Equal(t, message, gjson.Get(rec.Body.String(), "error.message").String())
		})
	}
}

// As after any failure, one refusal moves the request and the second in a row
// moves the session.
func TestUnexplainedRejectionSessionOverTurns(t *testing.T) {
	withHandlerResilience(t, nil)
	runRelayBlockTurns(t, unexplained400, nil, nil, []relayBlockTurn{
		{"hello", "", http.StatusOK, []int64{1}},
		{"RISKY1", "", http.StatusOK, []int64{1, 2}},
		{"hello", "", http.StatusOK, []int64{1}},
		{"RISKY1", "", http.StatusOK, []int64{1, 2}},
		{"RISKY1 again", "", http.StatusOK, []int64{1, 2}},
		{"RISKY1 and again", "", http.StatusOK, []int64{2}},
		{"hello again", "", http.StatusOK, []int64{2}},
	})
}

// A request that only its account can serve keeps the relay's answer, and the
// session keeps the account.
func TestUnexplainedRejectionLeavesBoundRequestsAlone(t *testing.T) {
	encrypted := func(text string) string {
		return `[{"type":"message","role":"user","content":"` + text + `"},{"type":"agent_message","content":[{"type":"encrypted_content","encrypted_content":"gAAAAissuer2"}]}]`
	}
	for name, refused := range map[string]relayBlockTurn{
		"chain":             {"RISKY2", "resp_2_1", http.StatusBadRequest, []int64{2}},
		"encrypted content": {encrypted("RISKY2"), "", http.StatusBadRequest, []int64{2}},
		"conversation":      {`{"model":"gpt-4.1","stream":false,"prompt_cache_key":"conversation","conversation":"conv_2","input":"RISKY2"}`, "", http.StatusBadRequest, []int64{2}},
		"stored item":       {`[{"type":"item_reference","id":"msg_2"},{"type":"message","role":"user","content":"RISKY2"}]`, "", http.StatusBadRequest, []int64{2}},
		// Another site would answer without the compacted history.
		"compacted history": {`[{"type":"compaction","id":"cmp_1","encrypted_content":"gAAAAissuer2"},{"type":"message","role":"user","content":"RISKY2"}]`, "", http.StatusBadRequest, []int64{2}},
	} {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			runRelayBlockTurns(t, unexplained400, nil, nil, []relayBlockTurn{
				{"RISKY1", "", http.StatusOK, []int64{1, 2}},
				refused,
				{encrypted("hello"), "", http.StatusOK, []int64{2}},
				{"hello", "", http.StatusOK, []int64{2}},
			})
		})
	}
}

// On one site the request itself does not switch, so the session's streak has
// to move it to the other account, as before.
func TestUnexplainedRejectionKeepsSessionStreak(t *testing.T) {
	withHandlerResilience(t, nil)
	runRelayBlockTurns(t, unexplained400, []string{"a.example", "a.example"}, nil, []relayBlockTurn{
		{"RISKY1 a", "", http.StatusBadRequest, []int64{1}},
		{"RISKY1 b", "", http.StatusBadRequest, []int64{1}},
		{"RISKY1 c", "", http.StatusOK, []int64{2}},
		{"RISKY1 d", "", http.StatusOK, []int64{2}},
	})
}

// Two sites that refuse within one request are one finding about the session's
// account: the streak still moves it to the account of the site that serves.
func TestUnexplainedRejectionStreakWithSecondSite(t *testing.T) {
	withHandlerResilience(t, nil)
	runRelayBlockTurns(t, unexplained400, []string{"a.example", "a.example", "b.example"}, nil, []relayBlockTurn{
		{"RISKY1 RISKY3 a", "", http.StatusBadRequest, []int64{1, 3}},
		{"RISKY1 RISKY3 b", "", http.StatusBadRequest, []int64{1, 3}},
		{"RISKY1 RISKY3 c", "", http.StatusOK, []int64{2}},
	})
}

// A site that was asked only because another one refused stays available.
func TestUnexplainedRejectionKeepsNextSiteForSession(t *testing.T) {
	for name, refused := range map[string]string{"refuses too": "RISKY1 RISKY2", "is down": "RISKY1 DOWN2"} {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			runRelayBlockTurns(t, unexplained400, nil, nil, []relayBlockTurn{
				{"hello", "", http.StatusOK, []int64{1}},
				{refused, "", http.StatusBadRequest, []int64{1, 2}},
				{"DOWN1", "", http.StatusOK, []int64{1, 2}},
			})
		})
	}
}

// Threads of one tree share the account that can read their messages, which
// must not change because one of them was refused once.
func TestUnexplainedRejectionKeepsThreadTree(t *testing.T) {
	thread := func(text, metadata string) string {
		return `{"model":"gpt-4.1","stream":false,"prompt_cache_key":"conversation","client_metadata":{` + metadata + `},"input":"` + text + `"}`
	}
	root := func(text string) string { return thread(text, `"thread_id":"root"`) }
	child := func(text string) string { return thread(text, `"thread_id":"child","x-codex-parent-thread-id":"root"`) }
	for name, refused := range map[string]string{"root": root("RISKY1"), "child": child("RISKY1")} {
		t.Run(name, func(t *testing.T) {
			withHandlerResilience(t, nil)
			runRelayBlockTurns(t, unexplained400, nil, nil, []relayBlockTurn{
				{root("hello"), "", http.StatusOK, []int64{1}},
				{child("hello"), "", http.StatusOK, []int64{1}},
				{refused, "", http.StatusOK, []int64{1, 2}},
				{child("hello"), "", http.StatusOK, []int64{1}},
				{root("hello"), "", http.StatusOK, []int64{1}},
			})
		})
	}
}

// The compacted history belongs to the account that wrote it.
func TestUnexplainedRejectionNeverMovesCompaction(t *testing.T) {
	withHandlerResilience(t, nil)
	for status, body := range map[int]string{http.StatusBadRequest: unexplained400, http.StatusNotFound: unexplained404} {
		up, rec, _ := runRelayBlock(t, EndpointResponses+"/compact", []string{"a.example", "b.example"}, map[int64]string{1: body}, relayBlockOptions{refusalStatus: status})
		require.Equal(t, []int64{1}, up.accounts, rec.Body.String())
	}
}

// Only what the next site says about the request may replace the first answer.
func TestUnexplainedRejectionKeepsFirstAnswer(t *testing.T) {
	custom := func(accounts []service.Account) {
		accounts[1].Credentials["custom_error_codes_enabled"] = true
		accounts[1].Credentials["custom_error_codes"] = []any{float64(http.StatusUnauthorized)}
	}
	passthrough := func(accounts []service.Account) { accounts[1].Extra = map[string]any{"openai_passthrough": true} }
	for _, route := range relayBlockRoutes {
		for name, tc := range map[string]struct {
			status    int
			body      string
			configure func([]service.Account)
		}{
			"passthrough 403":    {http.StatusForbidden, `{"error":{"message":"no access"}}`, passthrough},
			"passthrough 404":    {http.StatusNotFound, `{"error":{"message":"Route not found."}}`, passthrough},
			"custom error codes": {http.StatusBadRequest, unexplained400, custom},
			"plain 404":          {http.StatusNotFound, `{"error":{"message":"Route not found."}}`, nil},
			"gone":               {http.StatusGone, `{"error":{"message":"gone"}}`, nil},
			"request timeout":    {http.StatusRequestTimeout, `{"error":{"message":"timeout"}}`, nil},
		} {
			t.Run(route+"/"+name, func(t *testing.T) {
				withHandlerResilience(t, nil)
				up, rec, _ := runRelayBlock(t, route, []string{"a.example", "b.example"}, map[int64]string{1: unexplained400, 2: tc.body},
					relayBlockOptions{refusalByID: map[int64]int{2: tc.status}, configure: tc.configure})
				// A 404 may have an account try its other endpoint too.
				require.Equal(t, []int64{1, 2}, slices.Compact(up.accounts), rec.Body.String())
				require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
				require.Equal(t, "Upstream request failed", gjson.Get(rec.Body.String(), "error.message").String())
				require.Empty(t, rec.Header().Get("Retry-After"))
				want := "invalid_request_error"
				if route == EndpointResponses {
					want = "upstream_error"
				}
				require.Equal(t, want, gjson.Get(rec.Body.String(), "error.type").String())
			})
		}
	}
}

// An account rule for the answer makes it an ordinary failure, after which
// another account of the same site may serve.
func TestUnexplainedRejectionFollowsAccountRule(t *testing.T) {
	withHandlerResilience(t, nil)
	runRelayBlockTurns(t, unexplained400, []string{"a.example", "a.example"}, func(accounts []service.Account) {
		accounts[0].Credentials["temp_unschedulable_enabled"] = true
		accounts[0].Credentials["temp_unschedulable_rules"] = []any{map[string]any{
			"error_code": float64(http.StatusBadRequest), "keywords": []any{"upstream request failed"}, "duration_minutes": float64(5),
		}}
	}, []relayBlockTurn{{"RISKY1", "", http.StatusOK, []int64{1, 2}}})
}

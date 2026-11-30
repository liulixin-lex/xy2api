package service

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestUnifiedNativeRequestRequirement(t *testing.T) {
	for _, tc := range []struct{ body, field string }{
		{`{"previous_response_id":"resp_parent"}`, "previous_response_id"},
		{`{"previous_response_id":"","previous_response_id":"resp_parent"}`, "previous_response_id"},
		{`{"previous_response_id":"resp_parent","previous_response_id":""}`, ""},
		{`{"background":false,"Background":true}`, "background"},
		{`{"input":[{"type":"function_call","type":"shell_call"}]}`, "input[0]"},

		{`{"background":true}`, "background"},
		{`{"conversation":{"id":"conv_1"}}`, "conversation"},
		{`{"tool_choice":"none","tools":[{"type":"shell"}],"input":"hi"}`, ""},
		{`{"tool_choice":"none","tools":[{"type":"shell"}],"input":[{"role":"user","content":[{"type":"input_text","text":"hi"}]}]}`, ""},
		{`{"tool_choice":"none","tool_choice":"none","tools":[{"type":"shell"}],"input":"hi"}`, "tools[0]"},
		{`{"tool_choice":"none","tools":[{"type":"shell","environment":{"type":"container_reference","id":"ctr_1"}}],"input":"hi"}`, "tools[0]"},
		{`{"tool_choice":"none","tools":[{"type":"shell"}],"input":[{"type":"shell_call"}]}`, "tools[0]"},
		{`{"tools":[{"type":"namespace","name":"ops","children":[{"type":"shell"}]}]}`, "tools[0].children[0]"},
		{`{"input":[{"type":"shell_call","call_id":"a","action":{"commands":["pwd"]}},{"type":"shell_call_output","call_id":"a","output":[]}]}`, "input[0]"},
		{`{"input":[{"type":"mcp_approval_response","approval_request_id":"approve_1","approve":true}]}`, "input[0]"},
		{`{"input":[{"type":"additional_tools","tools":[{"type":"mcp","server_label":"docs"}]}]}`, "input[0].tools[0]"},
		{`{"background":false,"previous_response_id":"","conversation":null,"input":"hi"}`, ""},
		{`{"tools":[{"type":"function","name":"shell","parameters":{"properties":{"value":{"const":{"type":"shell","background":true}}}}}],"input":[{"type":"function_call","name":"shell","arguments":"{\"previous_response_id\":\"business\"}"}]}`, ""},
		{`{"tools":[{"type":"custom","name":"exec"},{"type":"tool_search"}],"input":[{"type":"custom_tool_call","input":"echo ok\n"},{"type":"custom_tool_call_output","output":"ok"}]}`, ""},
	} {
		require.Equal(t, tc.field, OpenAIResponsesNativeRequirement([]byte(tc.body)), tc.body)
	}
}

package resilience

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestIsRelayGroupBlock(t *testing.T) {
	const text = "该分组已拦截高风险请求，请调整输入后重试"
	for _, tc := range []struct {
		name          string
		status        int
		message, body string
		want          bool
	}{
		{"production wording", 400, text, `{"error":{"message":"` + text + ` (code: content_policy_violation) (request id: 1)","type":"new_api_error","code":"group_risk_block"}}`, true},
		{"bare wording", 400, " " + text, `{"error":{"message":" ` + text + `","type":"content_policy_violation"}}`, true},
		{"forbidden", 403, text, `{}`, true},
		{"similar relay code", 400, text, `{"error":{"code":"content_filtered"}}`, true},
		{"server error", 502, text, `{}`, false},
		{"provider code", 400, text, `{"error":{"code":"Cyber_Policy"}}`, false},
		{"provider type", 400, text, `{"error":{"type":"cyber_policy"}}`, false},
		{"top-level provider code", 400, text, `{"code":"cyber_policy_violation","message":"` + text + `"}`, false},
		{"provider code in the text", 400, text, `{"error":{"message":"` + text + ` (code: cyber_policy) (request id: 1)","code":"group_risk_block"}}`, false},
		{"nested provider code", 400, text, `{"error":{"code":"group_risk_block","message":"{\"error\":{\"code\":\"cyber_policy\"}}"}}`, false},
		{"escaped character before the code", 400, text, `{"error":{"message":"` + text + `\uff08cyber_policy\uff09"}}`, false},
		{"newline before the code", 400, text, `{"error":{"message":"` + text + `\ncyber_policy"}}`, false},
		{"nested escaped code", 400, text, `{"error":{"message":"{\"error\":{\"message\":\"x\\ncyber_policy\"}}"}}`, false},
		{"echoed text", 400, "invalid input: " + text, `{}`, false},
		{"other relay refusal", 400, "请求内容触发平台内容合规策略，已被拦截。", `{}`, false},
		{"empty", 400, "", ``, false},
	} {
		require.Equal(t, tc.want, IsRelayGroupBlock(tc.status, tc.message, []byte(tc.body)), tc.name)
	}
}

func TestRelayGroupBlockSettings(t *testing.T) {
	old, err := Parse(`{"failure":{"decision_v2":false}}`)
	require.NoError(t, err)
	require.Equal(t, RelayGroupBlockSettings{Mode: RelayGroupBlockOff, Groups: []int64{}}, old.Failure.RelayGroupBlock, "stored documents from before the setting stay off")
	require.False(t, old.RelayGroupBlockOn(47))

	s, err := Parse(`{"failure":{"relay_group_block":{"mode":"groups","groups":[47,18,47]}}}`)
	require.NoError(t, err)
	require.Equal(t, []int64{18, 47}, s.Failure.RelayGroupBlock.Groups)
	require.True(t, s.RelayGroupBlockOn(47))
	require.False(t, s.RelayGroupBlockOn(53))

	c := s.Clone()
	c.Failure.RelayGroupBlock.Groups[0] = 1
	require.Equal(t, int64(18), s.Failure.RelayGroupBlock.Groups[0], "a clone shares no slice")

	s.Failure.RelayGroupBlock.Mode = RelayGroupBlockAll
	require.True(t, s.RelayGroupBlockOn(53))
	require.False(t, s.RelayGroupBlockOn(0), "without a group the relay's other accounts are unknown")
	s.Errors.Enabled = false
	require.False(t, s.RelayGroupBlockOn(53))
	s.Errors.Enabled, s.Enabled = true, false
	require.False(t, s.RelayGroupBlockOn(53))

	for _, raw := range []string{`{"mode":"future"}`, `{"mode":"groups","groups":[0]}`} {
		_, err := Parse(`{"failure":{"relay_group_block":` + raw + `}}`)
		require.Error(t, err, raw)
	}
}

func TestAllowRelayGroupBlockSwitchIsBounded(t *testing.T) {
	st := NewRequestState()
	require.True(t, st.AllowRelayGroupBlockSwitch())
	require.True(t, st.AllowRelayGroupBlockSwitch())
	require.False(t, st.AllowRelayGroupBlockSwitch())
	require.False(t, (*RequestState)(nil).AllowRelayGroupBlockSwitch())
}

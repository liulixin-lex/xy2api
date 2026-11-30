package apicompat

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const unifiedPrecisionProperty = `{"enum":[9007199254740992,9007199254740993],"const":-9007199254740993,"default":0.123456789012345678901,"examples":[{"n":1.00000000000000001e+27}]}`

func assertUnifiedPrecisionProperty(t *testing.T, p gjson.Result) {
	t.Helper()
	for _, entry := range []struct{ path, token string }{
		{"enum.0", "9007199254740992"},
		{"enum.1", "9007199254740993"},
		{"const", "-9007199254740993"},
		{"default", "0.123456789012345678901"},
		{"examples.0.n", "1.00000000000000001e+27"},
	} {
		assert.Equal(t, entry.token, p.Get(entry.path).Raw, entry.path)
	}
}

func TestUnifiedPrecisionBridgeAnthropic(t *testing.T) {
	raw := `{"model":"claude-sonnet-4-5","max_output_tokens":8,"tools":[{"type":"namespace","name":"catalog","children":[{"type":"function","name":"lookup","parameters":{"anyOf":[{"type":"object","properties":{"value":` + unifiedPrecisionProperty + `}}]}}]}],"input":[{"type":"additional_tools","tools":[{"type":"namespace","name":"catalog","tools":[{"type":"function","name":"lookup","parameters":{"type":"object","properties":{"replacement":{}}}}]}]},{"type":"function_call","call_id":"call_a","namespace":"catalog","name":"lookup","arguments":"{\"serial\":9007199254740993}"},{"type":"function_call_output","call_id":"call_a","output":"ok"}]}`
	var req ResponsesRequest
	require.NoError(t, json.Unmarshal([]byte(raw), &req))
	out, err := ResponsesToAnthropicRequestWithOptions(&req, ConversionOptions{Bridge: &BridgeOptions{Enabled: true}})
	require.NoError(t, err)
	wire, err := json.Marshal(out)
	require.NoError(t, err)
	require.Len(t, out.Tools, 1)
	assert.Equal(t, "catalog__lookup", out.Tools[0].Name)
	assert.Equal(t, 8, out.MaxTokens)
	assertUnifiedPrecisionProperty(t, gjson.GetBytes(wire, "tools.0.input_schema.properties.value"))
	assert.False(t, gjson.GetBytes(wire, "tools.0.input_schema.properties.replacement").Exists())
	assert.Equal(t, "9007199254740993", gjson.GetBytes(wire, `messages.#(role=="assistant").content.0.input.serial`).Raw)
}

func TestUnifiedPrecisionBridgeNestedValues(t *testing.T) {
	const decl = `{"type":"function","name":"lookup","parameters":{"type":"object","properties":{"value":` + unifiedPrecisionProperty + `}}}`
	// The same declaration in discovery must compare equal to the static one.
	raw := `{"tools":[{"type":"tool_search"},` + decl + `],"input":[{"type":"tool_search_call","arguments":{"serial":-9007199254740993}},{"type":"tool_search_output","tools":[` + decl + `]}],"tool_choice":{"type":"function","name":"lookup","extra":{"weight":1.2300e-12}}}`
	var req map[string]any
	decoder := json.NewDecoder(strings.NewReader(raw))
	decoder.UseNumber()
	require.NoError(t, decoder.Decode(&req))
	_, _, err := FlattenResponsesNamespacesWithBridgeOptions(req, ConversionOptions{Bridge: &BridgeOptions{Enabled: true}})
	require.NoError(t, err)
	wire, err := json.Marshal(req)
	require.NoError(t, err)
	assert.Len(t, gjson.GetBytes(wire, "tools").Array(), 2)
	assertUnifiedPrecisionProperty(t, gjson.GetBytes(wire, "tools.1.parameters.properties.value"))
	assert.Equal(t, "-9007199254740993", gjson.GetBytes(wire, "input.0.arguments.serial").Raw)
	assert.Equal(t, "1.2300e-12", gjson.GetBytes(wire, "tool_choice.extra.weight").Raw)
}

func TestUnifiedPrecisionRestoreNamespace(t *testing.T) {
	names := map[string]ResponsesNamespaceName{"catalog__lookup": {Namespace: "catalog", Name: "lookup"}}
	payload := []byte(`{"output":[{"type":"function_call","name":"catalog__lookup","arguments":"{\"id\":9007199254740993}"}],"metadata":` + unifiedPrecisionProperty + `}`)
	got, changed, err := RestoreResponsesNamespaceCalls(payload, names)
	require.NoError(t, err)
	require.True(t, changed)
	assert.Equal(t, "lookup", gjson.GetBytes(got, "output.0.name").String())
	assert.Equal(t, "catalog", gjson.GetBytes(got, "output.0.namespace").String())
	assert.Equal(t, `{"id":9007199254740993}`, gjson.GetBytes(got, "output.0.arguments").String())
	assertUnifiedPrecisionProperty(t, gjson.GetBytes(got, "metadata"))
	for _, suffix := range []string{" {}", " !"} {
		invalid := append(append([]byte(nil), payload...), suffix...)
		got, changed, err = RestoreResponsesNamespaceCalls(invalid, names)
		require.Error(t, err)
		require.False(t, changed)
		require.Equal(t, invalid, got)
	}
}

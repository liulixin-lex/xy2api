package apicompat

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestUnifiedRoundtripDiscoveryPrecision(t *testing.T) {
	var req ResponsesRequest
	require.NoError(t, json.Unmarshal([]byte(`{"tools":[{"type":"tool_search"}],"input":[{"type":"tool_search_output","tools":[{"type":"function","name":"lookup","parameters":{"type":"object","properties":{"serial":{"const":9007199254740993,"default":1.2300e-12}}}}]}]}`), &req))
	tools, err := EffectiveResponsesTools(&req)
	require.NoError(t, err)
	wire, err := json.Marshal(tools)
	require.NoError(t, err)
	require.Equal(t, "9007199254740993", gjson.GetBytes(wire, `#(name=="lookup").parameters.properties.serial.const`).Raw)
	require.Equal(t, "1.2300e-12", gjson.GetBytes(wire, `#(name=="lookup").parameters.properties.serial.default`).Raw)
}

func TestUnifiedRoundtripClientPayloadPrecision(t *testing.T) {
	input := []byte(`{"output":[{"type":"function_call","name":"exec","call_id":"call_1","arguments":"{\"input\":\"printf ok\\n\"}"}],"metadata":{"serial":9007199254740993,"fraction":0.123456789012345678901,"weight":1.2300e-12}}`)
	wire, changed, err := RestoreResponsesClientToolPayload(input, ResponsesClientToolMapping{CustomTools: map[string]bool{"exec": true}})
	require.NoError(t, err)
	require.True(t, changed)
	require.Equal(t, "custom_tool_call", gjson.GetBytes(wire, "output.0.type").String())
	require.Equal(t, "printf ok\n", gjson.GetBytes(wire, "output.0.input").String())
	require.Equal(t, "9007199254740993", gjson.GetBytes(wire, "metadata.serial").Raw)
	require.Equal(t, "0.123456789012345678901", gjson.GetBytes(wire, "metadata.fraction").Raw)
	require.Equal(t, "1.2300e-12", gjson.GetBytes(wire, "metadata.weight").Raw)
}

func TestUnifiedRoundtripResequencePrecision(t *testing.T) {
	r := &ResponsesClientToolStreamRestorer{}
	_, _, err := r.resequenceRaw([]byte(`{"type":"response.created","sequence_number":3}`), 3, false)
	require.NoError(t, err)
	wires, changed, err := r.resequenceRaw([]byte(`{"type":"response.in_progress","sequence_number":3,"metadata":{"serial":-9007199254740993,"weight":1.2300e-12}}`), 3, false)
	require.NoError(t, err)
	require.True(t, changed)
	require.Len(t, wires, 1)
	require.Equal(t, "4", gjson.GetBytes(wires[0], "sequence_number").Raw)
	require.Equal(t, "-9007199254740993", gjson.GetBytes(wires[0], "metadata.serial").Raw)
	require.Equal(t, "1.2300e-12", gjson.GetBytes(wires[0], "metadata.weight").Raw)
}

package apicompat

import (
	"encoding/json"
	"github.com/stretchr/testify/require"
	"testing"
)

func TestUnifiedProjectionCapabilityKeepsLegacyDefaults(t *testing.T) {
	for _, strict := range []bool{false, true} {
		req := &ResponsesRequest{Model: "claude-sonnet-4-5", Input: json.RawMessage(`"hello"`), Tools: []ResponsesTool{{Type: "function", Name: "f", Strict: &strict, Parameters: json.RawMessage(`{"$schema":"http://json-schema.org/draft-07/schema#","oneOf":[{"type":"object","properties":{"a":{"type":"string"}},"required":["a"]},{"type":"object","properties":{"b":{"type":"string"}},"required":["b"]}]}`)}}}
		wire, err := ResponsesToAnthropicRequest(req)
		require.NoError(t, err)
		var notices []ConversionNotice
		opts := ConversionOptions{ToolArgumentSchemas: map[string]*ToolDeliverySchema{}, Record: func(n ConversionNotice) { notices = append(notices, n) }}
		err = BindAnthropicProjectedSchemas(req, wire, opts)
		if strict {
			require.Error(t, err)
		} else {
			require.NoError(t, err)
			require.Contains(t, notices, ConversionNotice{Field: "tools.parameters", Action: "legacy_projection_unvalidated"})
		}
		require.Empty(t, opts.ToolArgumentSchemas)
	}
}

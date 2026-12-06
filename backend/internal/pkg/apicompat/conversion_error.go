package apicompat

import (
	"encoding/json"
	"fmt"
)

// UnsupportedConversionError identifies input that cannot be converted without
// losing client intent. Callers can use errors.As, including through json.Marshal.
// Field is a protocol field path; Reason never includes user content.
type UnsupportedConversionError struct {
	gatewayText bool
	Field       string
	Reason      string
}

func (e *UnsupportedConversionError) Error() string {
	return fmt.Sprintf("unsupported protocol conversion at %s: %s", e.Field, e.Reason)
}

// GatewayText reports whether the producer supplied a gateway-owned field and reason.
func (e *UnsupportedConversionError) GatewayText() bool { return e != nil && e.gatewayText }

func gatewayUnsupportedConversion(field, reason string) error {
	return &UnsupportedConversionError{Field: field, Reason: reason, gatewayText: true}
}

func unsupportedConversion(field, reason string) error {
	return &UnsupportedConversionError{Field: field, Reason: reason}
}

func parseStopSequences(raw json.RawMessage) ([]string, error) {
	if len(normalizedRawJSON(raw)) == 0 {
		return nil, nil
	}
	var single string
	if json.Unmarshal(raw, &single) == nil {
		if single == "" {
			return nil, gatewayUnsupportedConversion("stop", "stop strings must not be empty")
		}
		return []string{single}, nil
	}
	var values []json.RawMessage
	if json.Unmarshal(raw, &values) != nil {
		return nil, gatewayUnsupportedConversion("stop", "expected a string or an array of strings")
	}
	stops := make([]string, 0, len(values))
	for _, value := range values {
		var stop string
		if json.Unmarshal(value, &stop) != nil || stop == "" {
			return nil, gatewayUnsupportedConversion("stop", "stop strings must not be empty or null")
		}
		stops = append(stops, stop)
	}
	return stops, nil
}

func validateTokenLimit(field string, value *int) error {
	if value != nil && *value <= 0 {
		return unsupportedConversion(field, "an explicit token limit must be positive")
	}
	return nil
}

func applyAnthropicOutputControls(req *AnthropicRequest, out *ResponsesRequest) error {
	if req.MaxTokens < 0 {
		return gatewayUnsupportedConversion("max_tokens", "token limit must be positive")
	}
	if len(req.ToolChoice) > 0 {
		var choice struct {
			DisableParallel *bool `json:"disable_parallel_tool_use"`
		}
		if json.Unmarshal(req.ToolChoice, &choice) != nil {
			return gatewayUnsupportedConversion("tool_choice", "invalid parallel tool control")
		}
		if choice.DisableParallel != nil {
			parallel := !*choice.DisableParallel
			out.ParallelToolCalls = &parallel
		}
	}
	if req.OutputConfig != nil && len(normalizedRawJSON(req.OutputConfig.Format)) > 0 {
		format, ok := rawJSONObject(req.OutputConfig.Format)
		if !ok || rawString(format["type"]) != "json_schema" || len(format) != 2 {
			return gatewayUnsupportedConversion("output_config.format", "expected type and schema fields")
		}
		format["name"] = rawJSONString("response")
		format["strict"] = json.RawMessage("true")
		raw, _ := json.Marshal(format)
		if err := validateResponseFormat(raw, false); err != nil {
			return err
		}
		out.Text.Format = raw
	}
	return nil
}

// PrepareNativeResponsesRequest prepares a copy at the final Responses wire
// boundary. Intermediate conversions retain their stops and exact token limit.
func PrepareNativeResponsesRequest(req ResponsesRequest, opts ConversionOptions) (ResponsesRequest, error) {
	stops, err := parseStopSequences(req.bridgeStop)
	if err != nil {
		return req, err
	}
	out := req
	out.bridgeStop = nil
	out, err = out.NativeWireRequest()
	if err != nil {
		return req, err
	}
	if opts.Record != nil {
		if len(stops) > 0 {
			opts.Record(ConversionNotice{Field: "stop", Action: "omit"})
		}
		if req.MaxOutputTokens != nil && *req.MaxOutputTokens < 16 {
			opts.Record(ConversionNotice{Field: "max_output_tokens", Action: "map"})
		}
	}
	return out, nil
}

// NativeWireRequest applies the Responses minimum of 16 at the wire boundary.
// Larger limits and the intermediate request stay unchanged. Bridge-only stops
// cannot cross this boundary.
func (r ResponsesRequest) NativeWireRequest() (ResponsesRequest, error) {
	if stops, err := parseStopSequences(r.bridgeStop); err != nil {
		return r, err
	} else if len(stops) > 0 {
		return r, gatewayUnsupportedConversion("stop", "the Responses wire protocol has no stop-sequence equivalent")
	}
	if err := validateTokenLimit("max_output_tokens", r.MaxOutputTokens); err != nil {
		return r, err
	}
	if r.MaxOutputTokens != nil && *r.MaxOutputTokens < 16 {
		limit := 16
		r.MaxOutputTokens = &limit
	}
	return r, nil
}

// MarshalJSON refuses lossy native wire serialization, including when callers
// marshal the intermediate request through an interface or enclosing struct.
func (r ResponsesRequest) MarshalJSON() ([]byte, error) {
	r, err := r.NativeWireRequest()
	if err != nil {
		return nil, err
	}
	type wire ResponsesRequest
	if r.anthropicChatSource != nil && r.Reasoning != nil && r.Reasoning.Effort == "" && r.Reasoning.Summary != "" {
		// A Chat summary-only extension must not synthesize an empty effort.
		// Keep the shared DTO and other request paths' encoding unchanged.
		return json.Marshal(struct {
			wire
			Reasoning struct {
				Summary string `json:"summary"`
			} `json:"reasoning"`
		}{wire: wire(r), Reasoning: struct {
			Summary string `json:"summary"`
		}{Summary: r.Reasoning.Summary}})
	}
	return json.Marshal(wire(r))
}

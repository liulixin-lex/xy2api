package apicompat

import "encoding/json"

// ResponsesToGeminiIntermediateRequest uses Anthropic only as an intermediate
// shape. Target-specific policy runs against the final mapped Gemini model.
func ResponsesToGeminiIntermediateRequest(req *ResponsesRequest, mappedModel string, opts ConversionOptions) (*AnthropicRequest, error) {
	if req == nil {
		return nil, gatewayUnsupportedConversion("request", "request is nil")
	}
	copy := *req
	copy.Model = mappedModel
	var items []ResponsesInputItem
	if json.Unmarshal(copy.Input, &items) == nil {
		copy.geminiToolSignatures = make(map[int]string, len(items))
		for i, item := range items {
			copy.geminiToolSignatures[i] = item.ThoughtSignature
			if copy.geminiToolSignatures[i] == "" {
				copy.geminiToolSignatures[i] = req.geminiToolSignatures[i]
			}
		}
	}
	if err := MarkConversionTarget(&copy, "gemini"); err != nil {
		return nil, err
	}
	opts.geminiCallIDs = true
	return ResponsesToAnthropicRequestWithOptions(&copy, opts)
}

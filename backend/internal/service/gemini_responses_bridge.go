package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/pkg/apicompat"
)

// The adapter belongs to one forwarding attempt. Both the stream reader and the
// unary reader write directly to the client's writer using the same tool mapping.
type geminiResponsesOutput struct {
	options    apicompat.ConversionOptions
	mapping    apicompat.ResponsesClientToolMapping
	stream     *apicompat.AnthropicEventToResponsesState
	tools      *apicompat.ResponsesClientToolStreamRestorer
	err        error
	signatures map[string]string
}

const geminiResponsesOutputKey = "gemini_responses_output"

func geminiResponsesOutputFrom(c *gin.Context) *geminiResponsesOutput {
	v, _ := c.Get(geminiResponsesOutputKey)
	out, _ := v.(*geminiResponsesOutput)
	return out
}

func geminiMessagesOutputProtocol(c *gin.Context) string {
	if geminiResponsesOutputFrom(c) != nil {
		return PreOutputProtocolResponses
	}
	return PreOutputProtocolAnthropic
}

func (s *GeminiMessagesCompatService) ForwardAsResponses(ctx context.Context, c *gin.Context, account *Account, body []byte) (*ForwardResult, error) {
	if err := validateGeminiResponsesProtocol(account); err != nil {
		return nil, &apicompat.UnsupportedConversionError{Field: "upstream_protocol", Reason: "invalid Gemini Responses protocol configuration"}
	}
	if protocol := account.GetCredential("gemini_responses_protocol"); protocol != "" && protocol != "gemini" {
		return nil, &apicompat.UnsupportedConversionError{Field: "upstream_protocol", Reason: "unsupported Gemini Responses protocol or relay URL"}
	}
	if IsOpenAIResponsesCompactPath(c) || IsOpenAIResponsesInputTokensRequestPath(c) {
		return nil, &apicompat.UnsupportedConversionError{Field: "endpoint", Reason: "Gemini only supports generation on the Responses endpoint"}
	}
	if err := validateProviderResourceBridge(c, body); err != nil {
		return nil, err
	}
	if err := validateOpenAIResponsesBridgeState(c, body); err != nil {
		return nil, err
	}
	body, _, err := normalizeResponsesLegacyIngressForTarget(body, false, m7ConversionOptions(ctx))
	if err != nil {
		return nil, err
	}
	opts := m7BridgeConversionOptions(ctx, account)
	body, mapping, err := adaptResponsesClientToolsForAnthropic(body, opts)
	if err != nil {
		return nil, err
	}
	var req apicompat.ResponsesRequest
	if err := json.Unmarshal(body, &req); err != nil {
		return nil, err
	}
	intermediate, err := apicompat.ResponsesToGeminiIntermediateRequest(&req, account.GetMappedModel(req.Model), opts)
	if err != nil {
		return nil, err
	}
	intermediate.Model = req.Model // Forward resolves the account model once, at dispatch.
	intermediate.Stream = req.Stream
	wire, err := json.Marshal(intermediate)
	if err != nil {
		return nil, err
	}
	opts.AnthropicToolDeclarations = apicompat.NewAnthropicToolDeclarations(intermediate.Tools)
	out := &geminiResponsesOutput{options: opts, mapping: mapping}
	if req.Stream {
		out.stream = apicompat.NewAnthropicEventToResponsesState()
		out.stream.Model = req.Model
		out.tools = apicompat.NewResponsesClientToolStreamRestorer(mapping)
	}
	c.Set(geminiResponsesOutputKey, out)
	defer c.Set(geminiResponsesOutputKey, nil)
	return s.Forward(ctx, c, account, wire)
}

func writeGeminiMessageJSON(c *gin.Context, message map[string]any) error {
	blocks, _ := message["content"].([]any)
	for _, value := range blocks {
		block, _ := value.(map[string]any)
		if block["type"] == "tool_use" {
			id, _ := block["id"].(string)
			name, _ := block["name"].(string)
			signature, _ := block["signature"].(string)
			args, _ := json.Marshal(block["input"])
			rememberGeminiToolSignature(c, id, name, string(args), signature)
		}
	}
	out := geminiResponsesOutputFrom(c)
	if out == nil {
		c.JSON(http.StatusOK, message)
		return nil
	}
	raw, err := json.Marshal(message)
	if err != nil {
		return err
	}
	var msg apicompat.AnthropicResponse
	if err := json.Unmarshal(raw, &msg); err != nil {
		return err
	}
	response, err := apicompat.AnthropicToResponsesResponseWithBridgeOptions(&msg, out.options)
	if err != nil {
		return err
	}
	for i := range response.Output {
		for _, block := range msg.Content {
			if block.Type == "tool_use" && response.Output[i].CallID == block.ID {
				response.Output[i].ThoughtSignature = block.Signature
			}
		}
	}
	raw, err = json.Marshal(response)
	if err != nil {
		return err
	}
	raw, _, err = apicompat.RestoreResponsesClientToolPayload(raw, out.mapping)
	if err == nil {
		c.Data(http.StatusOK, "application/json", raw)
	}
	return err
}

func (o *geminiResponsesOutput) writeEvent(c *gin.Context, event string, payload any) {
	if o == nil {
		writeSSE(c.Writer, event, payload)
		return
	}
	if o.err != nil {
		return
	}
	raw, err := json.Marshal(payload)
	var parsed apicompat.AnthropicStreamEvent
	if err == nil {
		err = json.Unmarshal(raw, &parsed)
	}
	if err != nil {
		o.err = err
		return
	}
	if parsed.ContentBlock != nil && parsed.ContentBlock.Type == "tool_use" && parsed.ContentBlock.Signature != "" {
		if o.signatures == nil {
			o.signatures = make(map[string]string)
		}
		o.signatures[parsed.ContentBlock.ID] = parsed.ContentBlock.Signature
	}
	for _, frame := range apicompat.AnthropicEventToResponsesEventsWithBridgeOptions(&parsed, o.stream, o.options) {
		for _, restored := range o.tools.Restore(frame) {
			if restored.Item != nil {
				restored.Item.ThoughtSignature = o.signatures[restored.Item.CallID]
			}
			if restored.Response != nil {
				for i := range restored.Response.Output {
					restored.Response.Output[i].ThoughtSignature = o.signatures[restored.Response.Output[i].CallID]
				}
			}
			sse, err := apicompat.ResponsesEventToSSE(restored)
			if err == nil {
				_, err = writeConvertedResponsesFrame(c, sse)
			}
			if err != nil {
				o.err = err
				return
			}
		}
	}
	o.err = errors.Join(o.stream.Err(), o.tools.Err())
}

func geminiChatSignatureExtension(part map[string]any) json.RawMessage {
	signature, _ := part["thoughtSignature"].(string)
	if signature == "" {
		return nil
	}
	raw, _ := json.Marshal(map[string]any{"google": map[string]string{"thought_signature": signature}})
	return raw
}

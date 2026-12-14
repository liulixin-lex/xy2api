package apicompat

import (
	"encoding/json"
	"reflect"
	"strings"
)

func validateTerminalToolIdentity(previous, incoming ResponsesOutput) error {
	if previous.CallID != "" && incoming.CallID != "" && previous.CallID != incoming.CallID || previous.Name != "" && incoming.Name != "" && previous.Name != incoming.Name || previous.Type != "" && incoming.Type != previous.Type {
		return outputIdentityConflict(previous, incoming, "", "conflicting terminal tool identity")
	}
	return nil
}

// sameToolCall reports whether incoming names previous by call or item ID. A
// shared output index or position is only a guess.
func sameToolCall(previous, incoming ResponsesOutput) bool {
	return incoming.CallID != "" && incoming.CallID == previous.CallID || incoming.ID != "" && incoming.ID == previous.ID
}

func resolveToolArgumentEvent(state *ResponsesEventToChatState, evt *ResponsesStreamEvent) (*responsesTrackedTool, error) {
	call, err := state.tools.Resolve(evt)
	if err != nil {
		return nil, err
	}
	if evt.OutputIndexPresent || evt.OutputIndex != 0 {
		if call.IndexKnown && call.OutputIndex != evt.OutputIndex {
			return nil, toolTrackingError("output_index", "conflicting tool index")
		}
		for _, other := range state.tools.calls {
			if other != call && other.IndexKnown && other.OutputIndex == evt.OutputIndex {
				return nil, toolTrackingError("output_index", "tool index already belongs to another call")
			}
		}
		call.OutputIndex, call.IndexKnown = evt.OutputIndex, true
	}
	return call, nil
}

func validateToolSnapshot(prior, value string, closed bool) error {
	if closed && prior != value || !strings.HasPrefix(value, prior) {
		return toolTrackingError("arguments", "conflicting tool argument snapshot")
	}
	return nil
}

// validateToolArgumentsSnapshot also accepts a re-serialised copy of complete
// function arguments. Custom tool input is free text, where spacing counts.
func validateToolArgumentsSnapshot(kind, prior, value string, closed bool) error {
	if kind == "function_call" && sameJSON(prior, value) {
		return nil
	}
	return validateToolSnapshot(prior, value, closed)
}

// sameJSON reports whether both texts are complete JSON with the same value.
// Numbers compare as written, so no precision is lost.
func sameJSON(a, b string) bool {
	decode := func(text string) (value any, ok bool) {
		decoder := json.NewDecoder(strings.NewReader(text))
		decoder.UseNumber()
		if !json.Valid([]byte(text)) || decoder.Decode(&value) != nil {
			return nil, false
		}
		return value, true
	}
	left, ok := decode(a)
	if !ok {
		return false
	}
	right, ok := decode(b)
	return ok && reflect.DeepEqual(left, right)
}

// terminalToolSnapshot returns the arguments that value adds to the delivered
// ones. named says that the event identified the call by ID.
func terminalToolSnapshot(state *ResponsesEventToChatState, call *responsesTrackedTool, value string, complete, named bool) (string, error) {
	if complete {
		if call.Item.Type == "function_call" && sameJSON(call.Sent, value) {
			value = call.Sent // Already delivered, perhaps in another form.
		}
		// A done event without arguments confirms none, so a later copy that
		// names the call may still complete them.
		if err := validateToolSnapshot(call.Sent, value, call.Held || call.Closed && !named); err != nil {
			return "", err
		}
	}
	return state.tools.Snapshot(call, value, complete)
}

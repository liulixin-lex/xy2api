package apicompat

import "strings"

func validateTerminalToolIdentity(previous, incoming ResponsesOutput) error {
	if previous.CallID != "" && incoming.CallID != "" && previous.CallID != incoming.CallID || previous.Name != "" && incoming.Name != "" && previous.Name != incoming.Name || previous.Type != "" && incoming.Type != previous.Type {
		return outputIdentityConflict(previous, incoming, "", "conflicting terminal tool identity")
	}
	return nil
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

func terminalToolSnapshot(state *ResponsesEventToChatState, call *responsesTrackedTool, value string, complete bool) (string, error) {
	if complete {
		if err := validateToolSnapshot(call.Sent, value, call.Closed); err != nil {
			return "", err
		}
	}
	return state.tools.Snapshot(call, value, complete)
}

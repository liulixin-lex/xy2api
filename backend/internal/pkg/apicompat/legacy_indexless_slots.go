package apicompat

// legacyChatToolSlot retains indexed legacy behavior while keeping calls with
// distinct explicit IDs separate when a compatible upstream omits the index.
// Anonymous fragments continue the last slot, as established by its ID/index.
func legacyChatToolSlot(state *ChatCompletionsToResponsesStreamState, call ChatToolCall) int {
	if call.Index != nil {
		state.lastLegacyToolSlot = *call.Index
		return *call.Index
	}
	if call.ID != "" {
		for index, previous := range state.ToolCalls {
			if previous != nil && previous.ID == call.ID {
				state.lastLegacyToolSlot = index
				return index
			}
		}
		index := 0
		for state.ToolCalls[index] != nil {
			index++
		}
		state.lastLegacyToolSlot = index
		return index
	}
	return state.lastLegacyToolSlot
}

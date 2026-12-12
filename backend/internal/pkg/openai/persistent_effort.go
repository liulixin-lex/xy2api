package openai

import "strings"

// ReasoningEffortPersistent is the Codex "persistent" reasoning level that
// GPT-6.3 Astra advertises. It keeps the agent working on long-running tasks;
// the long-running behaviour (instructions, 24-hour deadline, clock) is driven
// entirely by the Codex client.
const ReasoningEffortPersistent = "persistent"

// PersistentWireReasoningEffort is the Responses reasoning.effort value Codex
// sends for the persistent level: openai/codex 219674a394f6
// codex-rs/protocol/src/openai_models/reasoning_effort.rs resolves
// ReasoningEffort::Persistent to Custom("disabled").
const PersistentWireReasoningEffort = "disabled"

// IsPersistentReasoningEffort reports whether a reasoning.effort value selects
// the persistent level, either as the wire value Codex sends or by its name.
// The level sits outside the low…max ladder: the gateway forwards it as-is and
// uses the name only to observe it.
func IsPersistentReasoningEffort(raw string) bool {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case PersistentWireReasoningEffort, ReasoningEffortPersistent:
		return true
	default:
		return false
	}
}

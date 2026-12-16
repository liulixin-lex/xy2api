package resilience

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
)

// RelayGroupBlockMode selects the groups whose requests may move to another
// upstream site after a relay refused them with its own group filter.
type RelayGroupBlockMode string

const (
	RelayGroupBlockOff    RelayGroupBlockMode = "off"
	RelayGroupBlockGroups RelayGroupBlockMode = "groups"
	RelayGroupBlockAll    RelayGroupBlockMode = "all"
)

// ValidRelayGroupBlockMode reports a known mode.
func ValidRelayGroupBlockMode(m RelayGroupBlockMode) bool {
	return m == RelayGroupBlockOff || m == RelayGroupBlockGroups || m == RelayGroupBlockAll
}

// RelayGroupBlockSettings is off by default: switching sends the same content
// to another upstream.
type RelayGroupBlockSettings struct {
	Mode   RelayGroupBlockMode `json:"mode"`
	Groups []int64             `json:"groups"`
}

// normalize leaves the published snapshot sorted, unique and non-nil.
func (s *RelayGroupBlockSettings) normalize() {
	if s.Mode == "" {
		s.Mode = RelayGroupBlockOff
	}
	s.Groups = append([]int64{}, s.Groups...)
	slices.Sort(s.Groups)
	s.Groups = slices.Compact(s.Groups)
}

// RelayGroupBlockOn reports whether the group's requests may switch account
// after a relay group block. It follows the errors switch as well as the
// master switch, because that is what renders the refusal as the client's 400
// once no switch is left.
func (s *Settings) RelayGroupBlockOn(groupID int64) bool {
	if !s.FailureOn() || !s.ErrorsOn() || groupID <= 0 {
		return false
	}
	switch s.Failure.RelayGroupBlock.Mode {
	case RelayGroupBlockAll:
		return true
	case RelayGroupBlockGroups:
		return slices.Contains(s.Failure.RelayGroupBlock.Groups, groupID)
	default:
		return false
	}
}

// relayGroupBlockPrefixes open the message a relay writes when the filter of
// one of its own groups refuses a request. The filter belongs to the relay's
// group behind one upstream key; other upstreams do not apply it.
var relayGroupBlockPrefixes = []string{"该分组已拦截"}

// providerRefusalCodes are refusals issued by the model provider. They follow
// the content to every account and never count as a relay group block.
// content_policy_violation is absent: relays put it on their own blocks.
var providerRefusalCodes = map[string]struct{}{
	"cyber_policy":                    {},
	"cyber_policy_violation":          {},
	"session_blocked_by_cyber_policy": {},
	"bio_policy":                      {},
	"misalignment_policy_violation":   {},
	"invalid_prompt":                  {},
	"content_filter":                  {},
	"request_check_blocked":           {},
	"data_inspection_failed":          {},
}

// IsRelayGroupBlock recognises a relay's own group filter in an error answer.
// The wording must open the structured error message: an upstream may echo
// request text further on, and an echo must not turn another refusal into a
// switch. A provider refusal code anywhere in the body wins, because relays
// also forward it inside the text ("(code: cyber_policy)") or in a nested
// error; an echoed code only costs a switch.
func IsRelayGroupBlock(status int, message string, body []byte) bool {
	if status != http.StatusBadRequest && status != http.StatusForbidden {
		return false
	}
	message = strings.TrimSpace(message)
	if !slices.ContainsFunc(relayGroupBlockPrefixes, func(prefix string) bool {
		return strings.HasPrefix(message, prefix)
	}) {
		return false
	}
	return !NamesProviderRefusal(string(body))
}

// NamesProviderRefusal looks for a provider refusal code as a whole word. JSON
// is decoded first, also inside strings, so that an escape next to the code
// ("\\ncyber_policy") does not hide it.
func NamesProviderRefusal(text string) bool {
	if trimmed := strings.TrimSpace(text); strings.HasPrefix(trimmed, "{") {
		var object map[string]any
		if json.Unmarshal([]byte(trimmed), &object) == nil {
			return valueNamesProviderRefusal(object)
		}
	}
	words := strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return r != '_' && (r < 'a' || r > 'z') && (r < '0' || r > '9')
	})
	return slices.ContainsFunc(words, func(word string) bool {
		_, refused := providerRefusalCodes[word]
		return refused
	})
}

func valueNamesProviderRefusal(value any) bool {
	switch v := value.(type) {
	case string:
		return NamesProviderRefusal(v)
	case []any:
		return slices.ContainsFunc(v, valueNamesProviderRefusal)
	case map[string]any:
		for _, item := range v {
			if valueNamesProviderRefusal(item) {
				return true
			}
		}
	}
	return false
}

// relayRefusalMaxSwitches bounds how many more upstreams receive a request a
// relay refused. It is two because two unrelated relay sites were seen applying
// the same filter, so a single switch may meet it again.
const relayRefusalMaxSwitches = 2

// relayRefusalTrace is the request's record of refusals that belong to a relay
// and not to the model provider: group blocks and answers without a cause.
type relayRefusalTrace struct {
	refusal   error
	explained bool
	switches  int
}

// NoteRelayRefusal records a refusal. The first one is kept, because it answers
// the client when no other upstream serves the request; one that names its
// cause replaces one that does not.
func (s *RequestState) NoteRelayRefusal(refusal error, explained bool) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.relayRefusal.refusal == nil || explained && !s.relayRefusal.explained {
		s.relayRefusal.refusal, s.relayRefusal.explained = refusal, explained
	}
}

// RelayRefusal returns the recorded refusal, nil when there is none.
func (s *RequestState) RelayRefusal() error {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.relayRefusal.refusal
}

// AllowRelayRefusalSwitch consumes one of the switches left after a relay
// refusal. It works with the request budget disabled too.
func (s *RequestState) AllowRelayRefusalSwitch() bool {
	if s == nil {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.relayRefusal.switches >= relayRefusalMaxSwitches {
		return false
	}
	s.relayRefusal.switches++
	return true
}

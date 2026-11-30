package apicompat

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"
)

type CatalogSemantics string

const (
	CatalogSnapshot   CatalogSemantics = "authoritative-snapshot-v1"
	CatalogCumulative CatalogSemantics = "codex-cumulative-v1"
)

// CatalogBinding is a verified server-side projection of this request. Events
// include an authoritative initial snapshot (possibly []) or extend Parent.
// Authorize intersects current declarations with actual route permissions.
type CatalogBinding struct {
	Semantics      CatalogSemantics
	Scope          string
	Parent         *CatalogState
	ParentRevision [32]byte
	Events         []CatalogEvent
	Authorize      func(namespace []string, name, kind string) bool
}

type CatalogEventKind string

const (
	CatalogReplace CatalogEventKind = "snapshot"
	CatalogDeclare CatalogEventKind = "declare"
	CatalogRevoke  CatalogEventKind = "revoke"
	CatalogCall    CatalogEventKind = "call"
)

// Sequence starts at 1. Tools is an array for snapshot and declare only.
// Revoke and call address a structured path. Call records a historical binding.
type CatalogEvent struct {
	ID                 string
	Sequence           uint64
	Action             CatalogEventKind
	Tools              json.RawMessage
	Namespace          []string
	Name, Kind, CallID string
}

type catalogEntry struct {
	path      []string
	parent    string
	kind, raw string
}

// CatalogDefinition is a detached copy. Headers run from the root down to the
// immediate namespace, preserving its version at the time of the call.
type CatalogDefinition struct {
	Raw     json.RawMessage
	Headers []json.RawMessage
}
type catalogCall struct {
	entry   catalogEntry
	headers []string
}

// CatalogState is immutable after compilation. Its revision is an internal
// parent precondition, not an authorization or a public telemetry digest.
type CatalogState struct {
	scope     string
	semantics CatalogSemantics
	sequence  uint64
	revision  [32]byte
	events    map[string][32]byte
	entries   map[string]catalogEntry
	order     []string
	calls     map[string]catalogCall
	paths     map[ToolNameIdentity]string
	aliases   *BridgeToolNameMap
}

func catalogPath(path []string) string {
	raw, _ := json.Marshal(path)
	return string(raw)
}
func extendCatalogPath(path []string, name string) []string { return append(slices.Clip(path), name) }
func (s *CatalogState) Revision() [32]byte                  { return s.revision }

// SetDigest identifies the current definition set independent of event/order.
// Like Revision it is private storage data, not a log or permission token.
func (s *CatalogState) SetDigest() [32]byte {
	keys := slices.Sorted(maps.Keys(s.entries))
	h := sha256.New()
	encoder := json.NewEncoder(h)
	for _, k := range keys {
		_ = encoder.Encode([2]string{k, s.entries[k].raw})
	}
	var result [32]byte
	copy(result[:], h.Sum(nil))
	return result
}
func (s *CatalogState) LookupCall(callID string) (CatalogDefinition, bool) {
	c, ok := s.calls[callID]
	if !ok {
		return CatalogDefinition{}, false
	}
	return copyCatalogDefinition(c.entry, c.headers), true
}
func (s *CatalogState) Lookup(namespace []string, name string) (CatalogDefinition, bool) {
	e, ok := s.entries[catalogPath(extendCatalogPath(namespace, name))]
	if !ok {
		return CatalogDefinition{}, false
	}
	return copyCatalogDefinition(e, s.headers(e)), true
}
func copyCatalogDefinition(e catalogEntry, headers []string) CatalogDefinition {
	d := CatalogDefinition{Raw: json.RawMessage(e.raw)}
	for _, h := range headers {
		d.Headers = append(d.Headers, json.RawMessage(h))
	}
	return d
}
func (s *CatalogState) headers(entry catalogEntry) []string {
	var headers []string
	for entry.parent != "" {
		entry = s.entries[entry.parent]
		headers = append(headers, entry.raw)
	}
	slices.Reverse(headers)
	return headers
}

func CompileCatalog(binding CatalogBinding) (*CatalogState, error) {
	if binding.Scope == "" || (binding.Semantics != CatalogSnapshot && binding.Semantics != CatalogCumulative) {
		return nil, fmt.Errorf("catalog requires a verified scope and semantics")
	}
	s := &CatalogState{scope: binding.Scope, semantics: binding.Semantics, entries: map[string]catalogEntry{}, events: map[string][32]byte{}, calls: map[string]catalogCall{}}
	if p := binding.Parent; p != nil {
		if p.scope != binding.Scope || p.semantics != binding.Semantics || p.revision != binding.ParentRevision {
			return nil, fmt.Errorf("catalog parent scope, semantics or revision mismatch")
		}
		*s = *p
		s.paths = maps.Clone(p.paths)
		s.entries = maps.Clone(p.entries)
		s.events = maps.Clone(p.events)
		s.calls = maps.Clone(p.calls)
		s.order = slices.Clone(p.order)
	} else if binding.ParentRevision != ([32]byte{}) {
		return nil, fmt.Errorf("catalog missing expected parent")
	}
	for i, e := range binding.Events {
		if err := s.apply(e); err != nil {
			return nil, fmt.Errorf("catalog events[%d] sequence %d: %w", i, e.Sequence, err)
		}
	}
	if s.sequence == 0 {
		return nil, fmt.Errorf("catalog missing complete baseline")
	}
	return s, nil
}

func (s *CatalogState) apply(e CatalogEvent) error {
	if e.ID == "" || e.Sequence == 0 {
		return fmt.Errorf("missing event identity or sequence")
	}
	if (e.Action == CatalogReplace || e.Action == CatalogDeclare) && len(e.Tools) == 0 {
		return fmt.Errorf("tools must be an explicit array")
	}
	raw, err := json.Marshal(e)
	if err != nil {
		return err
	}
	digest := sha256.Sum256(raw)
	if previous, seen := s.events[e.ID]; seen {
		if previous != digest {
			return fmt.Errorf("conflicting replay for event ID")
		}
		return nil
	}
	if e.Sequence != s.sequence+1 {
		return fmt.Errorf("out of order: expected %d", s.sequence+1)
	}
	if s.sequence == 0 && e.Action != CatalogReplace {
		return fmt.Errorf("first event must be a complete snapshot")
	}
	switch e.Action {
	case CatalogDeclare, CatalogReplace:
		if e.Action == CatalogDeclare && s.semantics != CatalogCumulative {
			return fmt.Errorf("delta in snapshot mode")
		}
		if len(e.Namespace) != 0 || e.Name != "" || e.Kind != "" || e.CallID != "" {
			return fmt.Errorf("mixed declaration and target fields")
		}
		var batch []json.RawMessage
		if err := json.Unmarshal(e.Tools, &batch); err != nil || batch == nil {
			return fmt.Errorf("tools must be an explicit array")
		}
		previous := s.entries
		if e.Action == CatalogReplace {
			s.entries = make(map[string]catalogEntry)
			s.order = nil
		}
		if err := s.declare(batch, nil, "", previous, map[string]string{}, "tools"); err != nil {
			return err
		}
		if len(batch) > 0 {
			if err := s.allocateAliases(); err != nil {
				return err
			}
		}
	case CatalogCall, CatalogRevoke:
		if len(e.Tools) != 0 || e.Name == "" || e.Kind == "" {
			return fmt.Errorf("expected a typed target only")
		}
		key := catalogPath(extendCatalogPath(e.Namespace, e.Name))
		entry, ok := s.entries[key]
		if !ok || entry.kind != e.Kind {
			return fmt.Errorf("unknown %s target or kind mismatch", e.Action)
		}
		if e.Action == CatalogCall {
			if e.CallID == "" || entry.kind == "namespace" {
				return fmt.Errorf("invalid call binding")
			}
			if _, exists := s.calls[e.CallID]; exists {
				return fmt.Errorf("call_id already bound")
			}
			s.calls[e.CallID] = catalogCall{entry, s.headers(entry)}
		} else {
			if s.semantics != CatalogCumulative || e.CallID != "" {
				return fmt.Errorf("unexpected revoke")
			}
			s.order = slices.DeleteFunc(s.order, func(k string) bool {
				path := s.entries[k].path
				if len(path) >= len(entry.path) && slices.Equal(path[:len(entry.path)], entry.path) {
					delete(s.entries, k)
					return true
				}
				return false
			})
		}
	default:
		return fmt.Errorf("unknown catalog action")
	}
	s.events[e.ID] = digest
	s.sequence = e.Sequence
	s.revision = sha256.Sum256(append(s.revision[:len(s.revision):len(s.revision)], digest[:]...))
	return nil
}

func (s *CatalogState) declare(batch []json.RawMessage, path []string, parent string, previous map[string]catalogEntry, seen map[string]string, field string) error {
	for i, raw := range batch {
		location := fmt.Sprintf("%s[%d]", field, i)
		var object map[string]json.RawMessage
		if err := json.Unmarshal(raw, &object); err != nil {
			return fmt.Errorf("%s: %w", location, err)
		}
		kind, name := rawString(object["type"]), rawString(object["name"])
		if name == "" || (kind != "function" && kind != "custom" && kind != "namespace") {
			return fmt.Errorf("%s: unsupported declaration kind or missing name", location)
		}
		var children []json.RawMessage
		if kind == "namespace" {
			child, key := object["tools"], "tools"
			if other := object["children"]; other != nil {
				if child != nil {
					return fmt.Errorf("%s: conflicting namespace carriers", location)
				}
				child, key = other, "children"
			}
			if child != nil {
				if json.Unmarshal(child, &children) != nil || children == nil {
					return fmt.Errorf("%s.%s: expected array", location, key)
				}
			}
			delete(object, "tools")
			delete(object, "children")
		}
		full := extendCatalogPath(path, name)
		key := catalogPath(full)
		if old, ok := previous[key]; ok && old.kind != kind {
			return fmt.Errorf("%s.type: implicit kind change", location)
		}
		head, err := json.Marshal(object)
		if err != nil {
			return err
		}
		if prior, ok := seen[key]; ok && !bridgeSchemaEqual([]byte(prior), head) {
			return fmt.Errorf("%s: conflicting declaration in batch", location)
		}
		if _, ok := seen[key]; !ok {
			if _, exists := s.entries[key]; !exists {
				s.order = append(s.order, key)
			}
			seen[key] = string(head)
			s.entries[key] = catalogEntry{path: full, parent: parent, kind: kind, raw: string(head)}
		}
		if err := s.declare(children, full, key, previous, seen, location+".tools"); err != nil {
			return err
		}
	}
	return nil
}

func (entry catalogEntry) identity() ToolNameIdentity {
	n := len(entry.path) - 1
	return ToolNameIdentity{Kind: entry.kind, Namespace: strings.Join(entry.path[:n], "."), Name: entry.path[n]}
}

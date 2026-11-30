package apicompat

import (
	"encoding/json"
	"slices"
	"sort"
	"strings"
)

// CatalogEvidenceDefinition is a detached view of one active or historically
// referenced definition. It lets route policy inspect the complete compiled
// state without exposing CatalogState's mutable indexes.
type CatalogEvidenceDefinition struct {
	Path    []string
	Kind    string
	Raw     json.RawMessage
	Active  bool
	CallIDs []string
}

// Definitions returns active definitions in catalog order followed by any
// historical-only definitions in stable path order.
func (s *CatalogState) Definitions() []CatalogEvidenceDefinition {
	if s == nil {
		return nil
	}
	result := make([]CatalogEvidenceDefinition, 0, len(s.entries)+len(s.calls))
	index := map[string]int{}
	add := func(e catalogEntry, active bool, callID string) {
		key := strings.Join(e.path, "\x00") + "\x01" + e.raw
		i, ok := index[key]
		if !ok {
			result = append(result, CatalogEvidenceDefinition{Path: slices.Clone(e.path), Kind: e.kind, Raw: json.RawMessage(e.raw), Active: active})
			i = len(result) - 1
			index[key] = i
		}
		if callID != "" {
			result[i].CallIDs = append(result[i].CallIDs, callID)
		}
		result[i].Active = result[i].Active || active
	}
	for _, key := range s.order {
		if e, ok := s.entries[key]; ok {
			add(e, true, "")
		}
	}
	ids := make([]string, 0, len(s.calls))
	for id := range s.calls {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		add(s.calls[id].entry, false, id)
	}
	for i := range result {
		result[i].CallIDs = slices.Clone(result[i].CallIDs)
	}
	return result
}

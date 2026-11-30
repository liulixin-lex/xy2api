package apicompat

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestCatalogEvidenceDefinitionsIncludesInheritedAndHistorical(t *testing.T) {
	parent, err := CompileCatalog(CatalogBinding{
		Semantics: CatalogCumulative, Scope: "scope",
		Events: []CatalogEvent{
			{ID: "snapshot", Sequence: 1, Action: CatalogReplace, Tools: json.RawMessage(`[{"type":"namespace","name":"ops","tools":[{"type":"custom","name":"run","format":{"type":"text"}}]}]`)},
			{ID: "call", Sequence: 2, Action: CatalogCall, Namespace: []string{"ops"}, Name: "run", Kind: "custom", CallID: "old-call"},
		},
	})
	require.NoError(t, err)
	defs := parent.Definitions()
	require.Len(t, defs, 2)
	require.Equal(t, []string{"ops"}, defs[0].Path)
	require.True(t, defs[0].Active)
	require.Equal(t, []string{"ops", "run"}, defs[1].Path)
	require.True(t, defs[1].Active)
	require.Equal(t, []string{"old-call"}, defs[1].CallIDs)
	defs[1].Raw[0] = 'x'
	require.NotEqual(t, 'x', parent.Definitions()[1].Raw[0])

	child, err := CompileCatalog(CatalogBinding{
		Semantics: CatalogCumulative, Scope: "scope", Parent: parent, ParentRevision: parent.Revision(),
		Events: []CatalogEvent{{ID: "replace", Sequence: 3, Action: CatalogDeclare, Tools: json.RawMessage(`[{"type":"namespace","name":"ops","tools":[{"type":"custom","name":"run","format":{"type":"text"}},{"type":"function","name":"lookup"}]}]`)}},
	})
	require.NoError(t, err)
	current := child.Definitions()
	require.Len(t, current, 3)
	require.Equal(t, []string{"old-call"}, current[1].CallIDs)
	require.True(t, current[1].Active)
	require.Equal(t, []string{"ops", "lookup"}, current[2].Path)
}

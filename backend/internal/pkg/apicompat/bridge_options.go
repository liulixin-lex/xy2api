package apicompat

// ToolNameIdentity identifies a tool independently of its bridge wire alias.
type ToolNameIdentity struct{ Kind, Namespace, Name string }
type BridgeToolNameMap struct {
	Forward map[ToolNameIdentity]string
	Reverse map[string]ToolNameIdentity
}

// BridgeOptions is an explicit path opt-in; the zero value retains legacy behavior.
type BridgeOptions struct {
	Enabled   bool
	ToolNames *BridgeToolNameMap
	// Catalog is supplied only by a trusted direct-Chat route after verifying
	// this request, its owner, parent, complete event history and authorization.
	Catalog func(*ResponsesRequest) (CatalogBinding, error) `json:"-"`
}

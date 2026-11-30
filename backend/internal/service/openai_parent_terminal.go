package service

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/tidwall/gjson"
)

// OpenAIParentTerminalCatalog is an optional server-side source. The reference
// must identify an immutable, resolvable snapshot for this child and route.
// Calls must be frozen by call_id at invocation, including the definition
// version. A server without such a catalog leaves these fields unpopulated.
type OpenAIParentTerminalCatalog interface {
	LookupOpenAIParentTerminalCatalog(ctx context.Context, owner OpenAIHTTPParentOwner, route OpenAIHTTPParentRoute, childID, previousID string) (catalogRef string, calls map[string]OpenAIParentCallRef, err error)
}

const openAIParentTerminalKey = "xy_openai_native_http_parent_attempt"

type openAIParentTerminal struct {
	route     OpenAIHTTPParentRoute
	owner     OpenAIHTTPParentOwner
	parent    *OpenAIHTTPParent
	namespace bool
	id        string
	invalid   bool
	before    int
}

// Inspect the physical request after final builder, conversion replay and FCO
// edits. Reset the witness for every physical attempt, including repairs.
func prepareOpenAIParentDispatch(ctx context.Context, c *gin.Context, account *Account, req *http.Request, nativeResponse bool) error {
	parent := openAIHTTPParentFromContext(ctx)
	if c == nil {
		if parent != nil {
			return NewHTTPContinuationUnsupportedError()
		}
		return nil
	}
	var owner OpenAIHTTPParentOwner
	if openAIHTTPParentWriter && nativeResponse {
		c.Set(openAIParentTerminalKey, (*openAIParentTerminal)(nil))
		raw, _ := c.Get(openAIHTTPResponseOwnerContextKey)
		if auth, ok := raw.(openAIHTTPResponseOwner); ok {
			owner = OpenAIHTTPParentOwner{Group: getOpenAIGroupIDFromContext(c), User: auth.userID, Key: auth.apiKeyID}
		}
	}
	capture := openAIHTTPParentWriter && nativeResponse && owner.User > 0 && owner.Key > 0 && account != nil && account.IsOpenAIApiKey() && !isOpenAIResponsesCompactPath(c) &&
		req != nil && req.URL != nil && strings.HasSuffix(strings.TrimRight(req.URL.Path, "/"), "/responses")
	if parent == nil && !capture {
		return nil
	}
	wire, err := openAIParentRequestBytes(req)
	if err != nil {
		if parent == nil {
			return nil
		}
		rejection := NewHTTPContinuationUnsupportedError()
		WriteHTTPContinuationError(c, nil, rejection)
		return rejection
	}
	model := gjson.GetBytes(wire, "model").Str
	if parent != nil {
		if !uniqueOpenAIParentFields(gjson.ParseBytes(wire), "model", "previous_response_id") {
			rejection := NewHTTPContinuationOwnerMismatchError()
			WriteHTTPContinuationError(c, nil, rejection)
			return rejection
		}
		// The initial identity and immutable record stay bound for this turn.
		if refresh, ok := ctx.Value(openAIHTTPParentRefreshContextKey{}).(func(context.Context) (*OpenAIHTTPParent, error)); ok {
			live, err := refresh(ctx)
			if err != nil || live == nil || live.record.binding() != parent.record.binding() || live.raw != parent.raw {
				failure := NewHTTPContinuationOwnerMismatchError()
				if errors.Is(err, ErrOpenAIParentExpired) {
					failure = NewHTTPContinuationExpiredError()
				}
				WriteHTTPContinuationError(c, nil, failure)
				return failure
			}
		}
		if err := validateOpenAIHTTPParentRoute(ctx, c, account, wire, model); err != nil {
			return err
		}
	}
	if !capture || !uniqueOpenAIParentFields(gjson.ParseBytes(wire), "model", "previous_response_id") || (parent == nil && gjson.GetBytes(wire, "previous_response_id").Str != "") {
		return nil
	}
	route := OpenAIHTTPParentRouteForAccount(account, model)
	if route.valid() {
		c.Set(openAIParentTerminalKey, &openAIParentTerminal{
			owner: owner, route: route, parent: parent,
			namespace: hasOpenAIResponsesNamespaceToolDeclaration(wire) || parent.KeepsNamespace(route),
			before:    max(0, OpenAICompactKeepaliveAdjustedWrittenSize(c)),
		})
	}
	return nil
}

func openAIParentRequestBytes(req *http.Request) ([]byte, error) {
	if req == nil || req.GetBody == nil {
		return nil, ErrOpenAIParentUnsupported
	}
	reader, err := req.GetBody()
	if err != nil {
		return nil, err
	}
	defer func() { _ = reader.Close() }()
	return io.ReadAll(reader)
}

func openAIParentTerminalFrom(c *gin.Context) *openAIParentTerminal {
	if !openAIHTTPParentWriter || c == nil {
		return nil
	}
	v, _ := c.Get(openAIParentTerminalKey)
	a, _ := v.(*openAIParentTerminal)
	return a
}

// Accept at most one canonical spelling per control. Opaque business objects
// remain unexamined and no generated content is copied to check presence.
func uniqueOpenAIParentFields(obj gjson.Result, names ...string) bool {
	if !obj.IsObject() {
		return false
	}
	var seen uint64
	valid := true
	obj.ForEach(func(k, v gjson.Result) bool {
		for i, name := range names {
			if !strings.EqualFold(k.Str, name) {
				continue
			}
			bit := uint64(1) << i
			if k.Str != name || seen&bit != 0 {
				valid = false
				return false
			}
			seen |= bit
			break
		}
		return true
	})
	return valid
}

// Observe a classified source frame or a native JSON response before projection.
func (a *openAIParentTerminal) observe(raw []byte, terminal *OpenAIResponsesTerminal) {
	if a == nil || a.invalid || (terminal != nil && !terminal.Seen) {
		return
	}
	if !gjson.ValidBytes(raw) {
		a.invalid = true
		return
	}
	doc := gjson.ParseBytes(raw)
	if terminal != nil {
		if !terminal.Valid || !terminal.Success || terminal.ErrorPresent || !uniqueOpenAIParentFields(doc, "type", "response", "error") {
			a.invalid = true
			return
		}
		doc = doc.Get("response")
	}
	if !uniqueOpenAIParentFields(doc, "object", "id", "status", "error") || doc.Get("status").Str != "completed" || openAIResponsesMeaningfulError(doc.Get("error")) {
		a.invalid = true
		return
	}
	if obj := doc.Get("object"); (terminal == nil || obj.Exists()) && obj.Str != "response" {
		a.invalid = true
		return
	}
	id := doc.Get("id").Str
	if id == "" || strings.TrimSpace(id) != id || (a.id != "" && a.id != id) {
		a.invalid = true
		return
	}
	a.id = id
}

func (s *OpenAIGatewayService) publishOpenAIParentTerminal(ctx context.Context, c *gin.Context, owner OpenAIHTTPParentOwner, account *Account, id string) error {
	a := openAIParentTerminalFrom(c)
	if a == nil || a.invalid || a.id == "" || a.id != id || a.owner != owner || a.route != OpenAIHTTPParentRouteForAccount(account, a.route.MappedModel) {
		return nil
	}
	if GatewayDeliveryFailed(c) || len(c.Errors) > 0 || OpenAICompactKeepaliveAdjustedWrittenSize(c) <= a.before {
		return nil
	}
	turn := OpenAIParentTurn{Status: "completed", NativeNamespace: a.namespace}
	if catalog, ok := s.cache.(OpenAIParentTerminalCatalog); ok {
		previous := ""
		if a.parent != nil {
			previous = a.parent.record.ID
		}
		ref, calls, err := catalog.LookupOpenAIParentTerminalCatalog(ctx, owner, a.route, id, previous)
		if err != nil {
			return err
		}
		if ref != "" {
			turn.CatalogRef, turn.Calls = ref, calls
		}
	}
	return s.CommitOpenAIHTTPParent(ctx, owner, id, a.route, turn, a.parent)
}

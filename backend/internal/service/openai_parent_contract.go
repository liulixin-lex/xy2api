package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"strings"
)

// All inputs to this API come from authentication, the frozen server route and
// the terminal event handler. Never deserialize an HTTP parent from a request.
type OpenAIHTTPParentOwner struct{ Group, User, Key int64 }
type OpenAIHTTPParentRoute struct {
	Account                          int64
	Product, MappedModel, Generation string
	Transport                        OpenAIUpstreamTransport
}

func (r OpenAIHTTPParentRoute) valid() bool {
	return r.Account > 0 && r.Product != "" && r.MappedModel != "" && r.Generation != "" && r.Transport == OpenAIUpstreamTransportHTTPSSE
}

type OpenAIParentCallRef struct{ Namespace, Name, Kind, DefinitionVersion string }

// CatalogRef identifies the immutable catalog chosen by its authoritative interpreter.
// Calls is the newly observed call_id set on write. Readers see the accumulated history.
type OpenAIParentTurn struct {
	Status          string
	CatalogRef      string
	NativeNamespace bool
	Calls           map[string]OpenAIParentCallRef
	// Optional digest of the exact complete, server-assembled text transcript.
	TextHistorySHA256 string
}
type openAIParentRecord struct {
	Version        int
	ID, PreviousID string
	Owner          OpenAIHTTPParentOwner
	Route          OpenAIHTTPParentRoute
	Turn           OpenAIParentTurn
}
type OpenAIHTTPParent struct {
	record openAIParentRecord
	raw    string
}

var (
	ErrOpenAIParentUnknown     = errors.New("HTTP response parent unavailable")
	ErrOpenAIParentExpired     = errors.New("HTTP response parent binding expired")
	ErrOpenAIParentOwner       = errors.New("HTTP response parent owner mismatch")
	ErrOpenAIParentRoute       = errors.New("HTTP response parent route mismatch")
	ErrOpenAIParentConflict    = errors.New("HTTP response parent binding changed")
	ErrOpenAIParentUnsupported = errors.New("HTTP response parent version or capability unsupported")
)

// AccountID returns the frozen affinity, or zero for an authorized legacy owner-only record.
func (p *OpenAIHTTPParent) AccountID() int64 {
	if p == nil {
		return 0
	}
	return p.record.Route.Account
}
func (p *OpenAIHTTPParent) MatchRoute(r OpenAIHTTPParentRoute) bool {
	if p == nil || p.record.ID == "" || !r.valid() {
		return false
	}
	// Legacy owner-only records predate affinity. The scheduler can select a
	// native account the authenticated principal may use. Any recorded account
	// is binding; v1 also pins its entire server-selected route.
	if p.record.Version == 0 {
		return p.AccountID() == 0 || p.AccountID() == r.Account
	}
	return p.record.Route == r
}
func (p *OpenAIHTTPParent) KeepsNamespace(r OpenAIHTTPParentRoute) bool {
	return p.MatchRoute(r) && p.record.Turn.NativeNamespace
}
func (p *OpenAIHTTPParent) CatalogRef() string {
	if p == nil {
		return ""
	}
	return p.record.Turn.CatalogRef
}
func (p *OpenAIHTTPParent) HistoricalCall(id string) (OpenAIParentCallRef, bool) {
	if p == nil {
		return OpenAIParentCallRef{}, false
	}
	ref, ok := p.record.Turn.Calls[id]
	return ref, ok
}

// VerifiedReplayHistory only returns the exact server-attested complete text prefix.
// The caller must check current dispatch safety and append the current turn once.
// Tool, media, provider-private and mixed histories require a native route.
func (p *OpenAIHTTPParent) VerifiedReplayHistory(route OpenAIHTTPParentRoute, history []byte) (json.RawMessage, bool) {
	if !p.MatchRoute(route) || p.record.Version != 1 || len(p.record.Turn.Calls) != 0 || p.record.Turn.TextHistorySHA256 == "" {
		return nil, false
	}
	sum := sha256.Sum256(history)
	if hex.EncodeToString(sum[:]) != p.record.Turn.TextHistorySHA256 {
		return nil, false
	}
	var items []map[string]json.RawMessage
	if json.Unmarshal(history, &items) != nil || len(items) == 0 {
		return nil, false
	}
	for _, item := range items {
		var role string
		var content *string
		if len(item) != 2 || json.Unmarshal(item["role"], &role) != nil || json.Unmarshal(item["content"], &content) != nil || content == nil {
			return nil, false
		}
		switch role {
		case "user", "assistant", "system", "developer":
		default:
			return nil, false
		}
	}
	return append(json.RawMessage(nil), history...), true
}

// OpenAIHTTPParentCache extends the existing gateway cache. Its read also
// verifies the live legacy keys. Publish compares the parent and child bindings
// atomically with the immutable child insert, without refreshing any TTL.
type OpenAIHTTPParentCache interface {
	ReadOpenAIHTTPParent(context.Context, int64, string) (OpenAIParentBinding, string, error)
	PublishOpenAIHTTPParent(ctx context.Context, group int64, child OpenAIParentBinding, data string, previous OpenAIParentBinding, previousData string) error
}

// The three original keys also remain the source of rollback routing and ownership.
type OpenAIParentBinding struct {
	ID                 string
	Account, User, Key int64
}

func OpenAIParentLegacyKeys(id string) [3]string {
	return [3]string{openAIWSResponseAccountCacheKey(id), openAIHTTPResponseOwnerCacheKey(openAIHTTPResponseOwnerUserPrefix, id), openAIHTTPResponseOwnerCacheKey(openAIHTTPResponseOwnerKeyPrefix, id)}
}
func (r openAIParentRecord) binding() OpenAIParentBinding {
	return OpenAIParentBinding{r.ID, r.Route.Account, r.Owner.User, r.Owner.Key}
}
func (r openAIParentRecord) valid() bool {
	if r.Version != 1 || r.ID == "" || r.ID == r.PreviousID || r.Owner.Group < 0 || r.Owner.User <= 0 || r.Owner.Key <= 0 || !r.Route.valid() || r.Turn.Status != "completed" {
		return false
	}
	if digest := r.Turn.TextHistorySHA256; digest != "" {
		raw, err := hex.DecodeString(digest)
		if err != nil || len(raw) != sha256.Size {
			return false
		}
	}
	for id, ref := range r.Turn.Calls {
		if id == "" || ref.Name == "" || ref.Kind == "" || ref.DefinitionVersion == "" {
			return false
		}
	}
	return true
}
func (o OpenAIHTTPParentOwner) allows(stored OpenAIHTTPParentOwner) bool {
	return o.Group >= 0 && o.Key > 0 && o.User > 0 && o.Group == stored.Group && (stored.User == o.User || (stored.User == 0 && stored.Key == o.Key))
}

func (s *OpenAIGatewayService) ResolveOpenAIHTTPParent(ctx context.Context, owner OpenAIHTTPParentOwner, id string) (parent *OpenAIHTTPParent, err error) {
	defer func() { recordOpaqueContinuationFailure(ctx, err) }()
	store := s.getOpenAIWSStateStore()
	if store == nil {
		return nil, ErrOpenAIParentUnknown
	}
	if reader, ok := store.(interface {
		ResolveOpenAIHTTPParent(context.Context, OpenAIHTTPParentOwner, string) (*OpenAIHTTPParent, error)
	}); ok {
		return reader.ResolveOpenAIHTTPParent(ctx, owner, id)
	}
	return resolveLegacyOpenAIHTTPParent(ctx, store, owner, id, store.GetResponseAccount)
}
func (s *defaultOpenAIWSStateStore) ResolveOpenAIHTTPParent(ctx context.Context, owner OpenAIHTTPParentOwner, id string) (*OpenAIHTTPParent, error) {
	id = strings.TrimSpace(id)
	if id == "" || owner.Group < 0 || owner.User <= 0 || owner.Key <= 0 {
		return nil, ErrOpenAIParentUnknown
	}
	ctx, cancel := withOpenAIWSStateStoreRedisTimeout(ctx)
	defer cancel()
	if cache, ok := s.cache.(OpenAIHTTPParentCache); ok {
		binding, data, err := cache.ReadOpenAIHTTPParent(ctx, owner.Group, id)
		if err != nil {
			return nil, err
		}
		if data != "" {
			var r openAIParentRecord
			if len(data) > maxOpenAIParentBytes || json.Unmarshal([]byte(data), &r) != nil || !r.valid() || r.ID != id || r.Owner.Group != owner.Group {
				return nil, ErrOpenAIParentUnsupported
			}
			if binding != r.binding() {
				return nil, ErrOpenAIParentConflict
			}
			if !owner.allows(r.Owner) {
				return nil, ErrOpenAIParentOwner
			}
			return &OpenAIHTTPParent{r, data}, nil
		}
		if binding.Key <= 0 {
			return nil, ErrOpenAIParentUnknown
		}
		stored := OpenAIHTTPParentOwner{owner.Group, binding.User, binding.Key}
		if !owner.allows(stored) {
			return nil, ErrOpenAIParentOwner
		}
		return &OpenAIHTTPParent{record: openAIParentRecord{ID: id, Owner: stored, Route: OpenAIHTTPParentRoute{Account: binding.Account}}}, nil
	}
	return resolveLegacyOpenAIHTTPParent(ctx, s, owner, id, s.responseAccount)
}

func resolveLegacyOpenAIHTTPParent(ctx context.Context, store OpenAIWSStateStore, owner OpenAIHTTPParentOwner, id string, getAccount func(context.Context, int64, string) (int64, error)) (*OpenAIHTTPParent, error) {
	id = strings.TrimSpace(id)
	if id == "" || owner.Group < 0 || owner.User <= 0 || owner.Key <= 0 {
		return nil, ErrOpenAIParentUnknown
	}
	user, key, found, err := store.GetHTTPResponseOwner(ctx, owner.Group, id)
	if err != nil && !errors.Is(err, ErrStickySessionNotFound) {
		return nil, err
	}
	if !found {
		return nil, ErrOpenAIParentUnknown
	}
	stored := OpenAIHTTPParentOwner{owner.Group, user, key}
	if !owner.allows(stored) {
		return nil, ErrOpenAIParentOwner
	}
	account, err := getAccount(ctx, owner.Group, id)
	if err != nil && !errors.Is(err, ErrStickySessionNotFound) {
		return nil, err
	}
	if account < 0 {
		return nil, ErrOpenAIParentUnknown
	}
	return &OpenAIHTTPParent{record: openAIParentRecord{ID: id, Owner: stored, Route: OpenAIHTTPParentRoute{Account: account}}}, nil
}

const maxOpenAIParentBytes = 256 << 10

// CommitOpenAIHTTPParent runs only after a confirmed completed terminal and
// legacy owner/account publication. Turning the writer off leaves both readers live.
func (s *OpenAIGatewayService) CommitOpenAIHTTPParent(ctx context.Context, owner OpenAIHTTPParentOwner, id string, route OpenAIHTTPParentRoute, turn OpenAIParentTurn, parent *OpenAIHTTPParent) error {
	store, ok := s.getOpenAIWSStateStore().(*defaultOpenAIWSStateStore)
	if !ok {
		return ErrOpenAIParentUnsupported
	}
	return store.CommitOpenAIHTTPParent(ctx, owner, id, route, turn, parent)
}
func (s *defaultOpenAIWSStateStore) CommitOpenAIHTTPParent(ctx context.Context, owner OpenAIHTTPParentOwner, id string, route OpenAIHTTPParentRoute, turn OpenAIParentTurn, parent *OpenAIHTTPParent) error {
	if !openAIHTTPParentWriter {
		return ErrOpenAIParentUnsupported
	}
	cache, ok := s.cache.(OpenAIHTTPParentCache)
	if !ok {
		return ErrOpenAIParentUnsupported
	}
	r, err := parent.derive(owner, id, route, turn)
	if err != nil {
		return err
	}
	var prev OpenAIParentBinding
	var expected string
	if parent != nil {
		prev = parent.record.binding()
		expected = parent.raw
	}
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	if len(data) > maxOpenAIParentBytes {
		return fmt.Errorf("HTTP parent exceeds %d bytes", maxOpenAIParentBytes)
	}
	ctx, cancel := withOpenAIWSStateStoreRedisTimeout(ctx)
	defer cancel()
	return cache.PublishOpenAIHTTPParent(ctx, owner.Group, r.binding(), string(data), prev, expected)
}

// ForkView derives an unpublished catalog and replay-only calls. Reader-only builds
// use this for in-flight branches without issuing new durable v1 response ids.
func (parent *OpenAIHTTPParent) ForkView(owner OpenAIHTTPParentOwner, id string, route OpenAIHTTPParentRoute, turn OpenAIParentTurn) (string, map[string]OpenAIParentCallRef, error) {
	if parent == nil || parent.record.ID == "" {
		return "", nil, ErrOpenAIParentUnknown
	}
	r, err := parent.derive(owner, id, route, turn)
	if err != nil {
		return "", nil, err
	}
	return r.Turn.CatalogRef, r.Turn.Calls, nil
}

func (parent *OpenAIHTTPParent) derive(owner OpenAIHTTPParentOwner, id string, route OpenAIHTTPParentRoute, turn OpenAIParentTurn) (*openAIParentRecord, error) {
	turn.Calls = maps.Clone(turn.Calls)
	r := openAIParentRecord{Version: 1, ID: strings.TrimSpace(id), Owner: owner, Route: route, Turn: turn}

	if parent != nil {
		if !owner.allows(parent.record.Owner) {
			return nil, ErrOpenAIParentOwner
		}
		if !parent.MatchRoute(route) {
			return nil, ErrOpenAIParentRoute
		}
		r.PreviousID = parent.record.ID

		calls := r.Turn.Calls
		if len(parent.record.Turn.Calls) > 0 && calls == nil {
			calls = make(map[string]OpenAIParentCallRef)
		}
		for k, old := range parent.record.Turn.Calls {
			if v, exists := calls[k]; exists && old != v {
				return nil, ErrOpenAIParentConflict
			}
			calls[k] = old
		}
		r.Turn.Calls = calls
	}
	if !r.valid() {
		return nil, ErrOpenAIParentUnsupported
	}
	return &r, nil
}

package service

import (
	"context"
	"errors"
	"sync"
	"time"
)

type stickyBindingKey struct {
	group       int64
	key, legacy string
	createGuard string // known alias when compatibility reads and writes are both disabled
}

type stickyBindingReads struct {
	mu    sync.Mutex
	reads map[stickyBindingKey]*stickyBindingRead
}

// cached returns an observation already made in this selection, without I/O.
func (scope *stickyBindingReads) cached(key stickyBindingKey) *stickyBindingRead {
	if scope == nil {
		return nil
	}
	scope.mu.Lock()
	defer scope.mu.Unlock()
	return scope.reads[key]
}

type stickyBindingReadsKey struct{}

// WithStickyBindingReads shares the first cache observation with selection,
// post-slot admission and detached completion. A redirected group or a
// different digest key has its own observation.
func WithStickyBindingReads(ctx context.Context) context.Context {
	if ctx.Value(stickyBindingReadsKey{}) != nil {
		return ctx
	}
	return WithFreshStickyBindingReads(ctx)
}

// WithFreshStickyBindingReads begins an independent selection or WebSocket turn.
// Detached work keeps the observation from the attempt that authorized it.
func WithFreshStickyBindingReads(ctx context.Context) context.Context {
	return context.WithValue(ctx, stickyBindingReadsKey{}, &stickyBindingReads{})
}

type stickyBindingRead struct {
	mu             sync.Mutex
	store          StickyBindingCache
	afterMigration func(int64, BindingCommitStatus)
	stickyBindingKey
	expected                StickySessionBinding
	err                     error
	conflicted              bool
	expiredReservationOwner int64 // a confirmed refresh miss permits only an empty-key promotion
}

func observeStickyBinding(ctx context.Context, cache GatewayCache, id stickyBindingKey, fallback bool) *stickyBindingRead {
	if cache == nil || id.key == "" {
		return nil
	}
	reads, _ := ctx.Value(stickyBindingReadsKey{}).(*stickyBindingReads)
	if reads != nil {
		reads.mu.Lock()
		defer reads.mu.Unlock()
		if read := reads.reads[id]; read != nil {
			return read
		}
	}
	read := &stickyBindingRead{store: cache, stickyBindingKey: id}
	if id.legacy == "" {
		read.expected, read.err = cache.GetSessionBinding(ctx, id.group, id.key)
		if errors.Is(read.err, ErrStickySessionNotFound) {
			read.guardMissingPair(ctx, id.createGuard)
		}
	} else if aliases, ok := cache.(OpenAIStickyAliasCache); ok {
		read.expected, read.err = aliases.ResolveSessionBinding(ctx, id.group, id.key, id.legacy, fallback)
		read.expected.LegacyKey = id.legacy
	} else {
		read.err = errors.New("sticky alias lookup unavailable")
	}
	if reads != nil {
		if reads.reads == nil {
			reads.reads = make(map[stickyBindingKey]*stickyBindingRead)
		}
		reads.reads[id] = read
	}
	return read
}

func (r *stickyBindingRead) snapshot() (StickySessionBinding, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.expected, r.err
}

// A disabled compatibility alias still fences first creation. Probe the two
// owner keys together without adopting, refreshing or modifying either one.
func (r *stickyBindingRead) guardMissingPair(ctx context.Context, alias string) {
	if alias == "" {
		return
	}
	r.expected.LegacyKey = alias
	store, ok := r.store.(interface {
		SessionBindingKeysMissing(context.Context, int64, string, string) (bool, error)
	})
	if !ok {
		return
	}
	missing, err := store.SessionBindingKeysMissing(ctx, r.group, r.key, alias)
	r.expected.BothKeysMissing = missing
	if err != nil {
		r.err = err
	}
}

func (r *stickyBindingRead) missing() bool {
	return errors.Is(r.err, ErrStickySessionNotFound) && (r.expected.LegacyKey == "" || r.expected.BothKeysMissing)
}

type stickyWriteOptions struct {
	replace     bool // a different observed owner may be displaced
	promote     bool // a v2 admission may recreate an expired reservation
	provisional bool // a v2 reservation must not renew an existing owner
	createAlias bool
}

// Only a successful mutation by this request can advance its expected state.
// A conflict reads the winner for routing and revokes this request's writes.
func (r *stickyBindingRead) bind(ctx context.Context, target int64, ttl time.Duration, options stickyWriteOptions) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.conflicted {
		if options.promote && r.expiredReservationOwner == target {
			return r.recreateExpiredReservation(ctx, target, ttl, options.createAlias)
		}
		return nil
	}
	if r.err != nil && !r.missing() {
		return nil
	}
	if r.expected.AccountID == target {
		if options.provisional {
			return nil
		}
		ok, err := r.refreshLocked(ctx, ttl, options.createAlias)
		if !ok && err == nil && options.promote && errors.Is(r.err, ErrStickySessionNotFound) {
			r.expiredReservationOwner = target
			return r.recreateExpiredReservation(ctx, target, ttl, options.createAlias)
		}
		if ok && options.createAlias && r.legacy != "" {
			openAIStickyLegacyDualWriteTotal.Add(1)
		}
		return err
	}
	if !r.missing() && ((!options.replace && r.afterMigration == nil) || r.expected.AccountID <= 0 || r.expected.Generation == "") {
		return nil
	}
	_, err := r.commitLocked(ctx, target, ttl, BindingCommitOptions{CreateAlias: options.createAlias})
	return err
}

// The failed refresh re-read the primary as missing. Check any related alias
// before issuing the empty-expectation CAS, which checks both keys again.
func (r *stickyBindingRead) recreateExpiredReservation(ctx context.Context, owner int64, ttl time.Duration, createAlias bool) error {
	alias := r.legacy
	if alias == "" {
		alias = r.createGuard
	}
	r.guardMissingPair(ctx, alias)
	if !r.missing() {
		return nil
	}
	r.expiredReservationOwner = 0
	result, err := r.commitLocked(ctx, owner, ttl, BindingCommitOptions{CreateAlias: createAlias})
	r.conflicted = result.Status != BindingCommitted || err != nil
	return err
}

// An OpenAI delivery can complete after another stage of this request.
// Its planned owner and generation still have to match the request's observation.
func (r *stickyBindingRead) commitPlanned(ctx context.Context, expected StickySessionBinding, target int64, ttl time.Duration, options BindingCommitOptions) (BindingCommitResult, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.conflicted || (r.err != nil && !r.missing()) || r.expected.AccountID != expected.AccountID || r.expected.Generation != expected.Generation {
		return BindingCommitResult{Status: BindingChanged, ObservedGen: r.expected.Generation}, nil
	}
	return r.commitLocked(ctx, target, ttl, options)
}

func (r *stickyBindingRead) commitLocked(ctx context.Context, target int64, ttl time.Duration, options BindingCommitOptions) (BindingCommitResult, error) {
	result, err := r.store.CommitSessionBinding(ctx, r.group, r.key, r.expected, target, ttl, options)
	if err != nil {
		r.conflicted = true
		return result, err
	}
	switch result.Status {
	case BindingCommitted:
		if options.CreateAlias && r.legacy != "" {
			openAIStickyLegacyDualWriteTotal.Add(1)
		}
		if r.afterMigration != nil && r.expected.AccountID > 0 {
			r.afterMigration(target, result.Status)
			r.afterMigration = nil
		}
		r.expected = StickySessionBinding{AccountID: target, Generation: result.NewGen, LegacyKey: r.legacy}
		r.err = nil
	case BindingChanged:
		if r.afterMigration != nil {
			r.afterMigration(target, result.Status)
			r.afterMigration = nil
		}
		r.noteConflict(ctx)
	}
	return result, nil
}

// Called under mu. Reading only the canonical key cannot adopt or alter an alias.
func (r *stickyBindingRead) noteConflict(ctx context.Context) {
	r.conflicted = true
	r.expected, r.err = r.store.GetSessionBinding(ctx, r.group, r.key)
	r.expected.LegacyKey = r.legacy
}

func (r *stickyBindingRead) refreshLocked(ctx context.Context, ttl time.Duration, createAlias bool) (bool, error) {
	ok, err := r.store.RefreshSessionBinding(ctx, r.group, r.key, r.expected, ttl, createAlias)
	// A TTL-only write preserves owner and generation even if its reply is lost.
	if err == nil && !ok {
		r.noteConflict(ctx)
	}
	return ok, err
}

func (r *stickyBindingRead) refresh(ctx context.Context, owner int64, ttl time.Duration) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.conflicted || r.err != nil || r.expected.AccountID <= 0 || (owner != 0 && r.expected.AccountID != owner) {
		return nil
	}
	_, err := r.refreshLocked(ctx, ttl, false)
	return err
}

func (r *stickyBindingRead) remove(ctx context.Context, owner int64) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.conflicted || r.err != nil || r.expected.AccountID <= 0 || (owner != 0 && r.expected.AccountID != owner) {
		return false, nil
	}
	ok, err := r.store.DeleteSessionBinding(ctx, r.group, r.key, r.expected)
	if err == nil && ok {
		r.afterMigration = nil
		r.expected = StickySessionBinding{LegacyKey: r.legacy, BothKeysMissing: r.legacy != ""}
		r.err = ErrStickySessionNotFound
		r.guardMissingPair(ctx, r.createGuard)
	} else if err == nil {
		r.noteConflict(ctx)
	} else {
		r.conflicted = true
	}
	return ok, err
}

func gatewayStickyRead(ctx context.Context, cache GatewayCache, group int64, key string) *stickyBindingRead {
	return observeStickyBinding(ctx, cache, stickyBindingKey{group: group, key: key}, false)
}

func gatewayStickyOwner(ctx context.Context, cache GatewayCache, group int64, key string) (int64, error) {
	if r := gatewayStickyRead(ctx, cache, group, key); r != nil {
		b, err := r.snapshot()
		return b.AccountID, err
	}
	return 0, ErrStickySessionNotFound
}

func deleteGatewayStickyOwner(ctx context.Context, cache GatewayCache, group int64, key string, owner int64) (bool, error) {
	if owner <= 0 {
		return false, nil
	}
	if r := gatewayStickyRead(ctx, cache, group, key); r != nil {
		return r.remove(ctx, owner)
	}
	return false, nil
}

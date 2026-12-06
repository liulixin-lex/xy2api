package opaquestate

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"hash"
	"sync/atomic"
)

// DigestDomain separates digests of different meanings: the same input never
// yields the same digest in two domains. Every domain has a scope: process
// domains (DigestScopeProcess) are digested by a Digester; tenant domains
// (DigestScopeTenant) only by a TenantDigester, so a value a tenant sent or
// received never produces a digest another tenant's request can be
// correlated with.
//
// A value belongs to the process scope only when the gateway itself creates
// it and no tenant sees it, so equal digests across tenants reveal nothing a
// tenant could learn:
//
//   - credential: the version of an upstream account's credential, a value
//     of the gateway's own account pool. The same account serves many
//     tenants; comparing credential versions across their requests is the
//     purpose (which dispatches used the same credential).
//   - budget_event: the idempotency key of a stop-line count, built from the
//     gateway's own request UUID, the behavior and the rule version. The
//     stop line is per group, not per tenant, and the key never leaves the
//     gateway's counters.
//   - upstream_host: the hostname of the gateway-configured outbound
//     endpoint, used to group observations for that endpoint.
//
// Everything that comes from outside the gateway is tenant scoped, including
// the upstream's request IDs: they arrive in response headers and bodies and
// some paths return them to the client.
//
// As an exception, upstream_host is process scoped because it comes from the
// administrator's account configuration and tenants do not see the endpoint.
type DigestDomain struct {
	_ tag[DigestDomain]
	enum
}

var (
	DomainItemID            = DigestDomain{enum: enum{"item_id"}}             // upstream item IDs (rs_..., cmp_..., amsg_...); tenant
	DomainCredential        = DigestDomain{enum: enum{"credential"}}          // credential version of a dispatch (shown as cv8); process
	DomainUpstreamRequestID = DigestDomain{enum: enum{"upstream_request_id"}} // upstream request IDs; tenant
	DomainUnknownText       = DigestDomain{enum: enum{"unknown_text"}}        // unrecognized error messages and bodies; tenant
	DomainUnknownCode       = DigestDomain{enum: enum{"unknown_code"}}        // error codes outside the code table; tenant
	DomainChainSession      = DigestDomain{enum: enum{"chain_session"}}       // logical-turn chain: session; tenant
	DomainChainBody         = DigestDomain{enum: enum{"chain_body"}}          // logical-turn chain: request body; tenant
	DomainCompactionNotice  = DigestDomain{enum: enum{"compaction_notice"}}   // compaction notice state key; tenant
	DomainReasoningText     = DigestDomain{enum: enum{"reasoning_text"}}      // plaintext reasoning cache key; tenant
	DomainBudgetEvent       = DigestDomain{enum: enum{"budget_event"}}        // stop-line idempotency event ID; process
	DomainUpstreamHost      = DigestDomain{enum: enum{"upstream_host"}}       // configured upstream hostname; process
	DomainDiagnosticBody    = DigestDomain{enum: enum{"diagnostic_body"}}     // omitted request and response payloads; tenant
)

var digestDomains = newRegistry(DomainItemID, DomainCredential, DomainUpstreamRequestID,
	DomainUnknownText, DomainUnknownCode, DomainChainSession, DomainChainBody,
	DomainCompactionNotice, DomainReasoningText, DomainBudgetEvent, DomainUpstreamHost, DomainDiagnosticBody)

func DigestDomains() []DigestDomain                   { return digestDomains.list() }
func ParseDigestDomain(s string) (DigestDomain, bool) { return digestDomains.parse(s) }

// DigestScope says which digester may digest a domain.
type DigestScope struct {
	_ tag[DigestScope]
	enum
}

var (
	DigestScopeProcess = DigestScope{enum: enum{"process"}} // gateway-side values: Digester
	DigestScopeTenant  = DigestScope{enum: enum{"tenant"}}  // values a tenant sent or received: TenantDigester
)

var digestScopes = newRegistry(DigestScopeProcess, DigestScopeTenant)

func DigestScopes() []DigestScope                   { return digestScopes.list() }
func ParseDigestScope(s string) (DigestScope, bool) { return digestScopes.parse(s) }

// Scope returns the domain's scope (the zero value for an undeclared domain).
func (d DigestDomain) Scope() DigestScope {
	switch d {
	case DomainCredential, DomainBudgetEvent, DomainUpstreamHost:
		return DigestScopeProcess
	case DomainItemID, DomainUpstreamRequestID, DomainUnknownText, DomainUnknownCode, DomainChainSession,
		DomainChainBody, DomainCompactionNotice, DomainReasoningText, DomainDiagnosticBody:
		return DigestScopeTenant
	}
	return DigestScope{}
}

// digestSize is the stored digest length: 128 bits, 32 hex characters.
const digestSize = 16

// Digest is a truncated domain-separated HMAC-SHA256. The zero value means
// "not available" and is written as null. It can only be produced by a
// Digester or a TenantDigester, so a raw identifier can never be stored where
// a Digest is expected.
type Digest struct {
	sum [digestSize]byte
	ok  bool
}

// IsZero reports whether the digest is unavailable.
func (d Digest) IsZero() bool { return !d.ok }

// Hex returns the 32-character hex form ("" when unavailable).
func (d Digest) Hex() string {
	if !d.ok {
		return ""
	}
	return hex.EncodeToString(d.sum[:])
}

// Short returns the first 8 hex characters, for display only ("cv8").
// Equality must use the full digest (Equal).
func (d Digest) Short() string {
	if !d.ok {
		return ""
	}
	return hex.EncodeToString(d.sum[:4])
}

// Equal reports whether both digests are available and equal.
func (d Digest) Equal(o Digest) bool { return d.ok && o.ok && hmac.Equal(d.sum[:], o.sum[:]) }

// MarshalJSON writes the hex form, or null when unavailable.
func (d Digest) MarshalJSON() ([]byte, error) {
	if !d.ok {
		return []byte("null"), nil
	}
	return []byte(`"` + d.Hex() + `"`), nil
}

// ShortDigest is a Digest written in its 8-character display form.
type ShortDigest struct{ d Digest }

// ShortForm wraps d for display.
func (d Digest) ShortForm() ShortDigest { return ShortDigest{d} }

// IsZero reports whether the digest is unavailable.
func (s ShortDigest) IsZero() bool { return s.d.IsZero() }

// String returns the 8-character form.
func (s ShortDigest) String() string { return s.d.Short() }

// MarshalJSON writes the 8-character form, or null.
func (s ShortDigest) MarshalJSON() ([]byte, error) {
	if s.d.IsZero() {
		return []byte("null"), nil
	}
	return []byte(`"` + s.d.Short() + `"`), nil
}

// DigestPart is one typed component of a digest input. Components are framed
// with their type and length, so different splits of the same bytes never
// collide ("ab"+"c" differs from "a"+"bc").
type DigestPart struct {
	tag  byte
	data []byte
	num  uint64
}

const (
	partString byte = 's'
	partBytes  byte = 'b'
	partInt    byte = 'i'
)

// StringPart is a string component.
func StringPart(s string) DigestPart { return DigestPart{tag: partString, data: []byte(s)} }

// BytesPart is a byte component. The slice is read during Sum only.
func BytesPart(b []byte) DigestPart { return DigestPart{tag: partBytes, data: b} }

// IntPart is an integer component.
func IntPart(n int64) DigestPart { return DigestPart{tag: partInt, num: uint64(n)} }

// digestKey is derived key material. Only NewDigester and ForTenant create
// one, so a Digester or TenantDigester that was not built by them (a zero
// value, a nil pointer) has no key and digests nothing.
type digestKey [sha256.Size]byte

// Digester computes process-scoped digests with a key derived from the server
// secret, and derives TenantDigesters. A nil or zero-value Digester is
// unusable: every method returns an unavailable result.
type Digester struct{ key *digestKey }

// digestKeyLabel derives the digest key, so the server secret itself is never
// used directly as an HMAC key here.
const digestKeyLabel = "xy2api/opaque-state/digest-key"

// tenantKeyLabel derives a tenant's key from the process key.
const tenantKeyLabel = "xy2api/opaque-state/tenant-key"

// digestPrefix starts every domain label; the framing version is part of it.
const digestPrefix = "opaque-state-v1/"

// ErrEmptySecret is returned when no server secret is configured.
var ErrEmptySecret = errors.New("opaquestate: empty digest secret")

// NewDigester derives a digest key from secret. The repository's existing
// practice keys service-side HMACs with the server's JWT secret
// (config jwt.secret); callers pass that secret here.
func NewDigester(secret []byte) (*Digester, error) {
	if len(secret) == 0 {
		return nil, ErrEmptySecret
	}
	mac := hmac.New(sha256.New, secret)
	_, _ = mac.Write([]byte(digestKeyLabel))
	key := new(digestKey)
	copy(key[:], mac.Sum(nil))
	return &Digester{key: key}, nil
}

// Usable reports whether d was built by NewDigester.
func (d *Digester) Usable() bool { return d != nil && d.key != nil }

// Sum digests parts in a process domain. It returns an unavailable digest
// when d is unusable or the domain is not a declared process domain.
func (d *Digester) Sum(domain DigestDomain, parts ...DigestPart) Digest {
	if !d.Usable() || domain.Scope() != DigestScopeProcess {
		return Digest{}
	}
	return sumWith(d.key, domain, parts)
}

// SumHex returns the full 64-character HMAC of a process domain in hex, for
// keys that need more than the stored 128 bits. It returns "" when d is
// unusable or the domain is not a declared process domain.
func (d *Digester) SumHex(domain DigestDomain, parts ...DigestPart) string {
	if !d.Usable() || domain.Scope() != DigestScopeProcess {
		return ""
	}
	return sumHexWith(d.key, domain, parts)
}

// ForTenant derives the digester of one trusted tenant: the authenticated API
// key ID of the request (never a value the client sent in the body). The
// tenant is part of the key, so the same value digests differently for two
// tenants. An unusable d or a tenant <= 0 yields an unusable TenantDigester.
func (d *Digester) ForTenant(tenant int64) TenantDigester {
	if !d.Usable() || tenant <= 0 {
		return TenantDigester{}
	}
	mac := hmac.New(sha256.New, d.key[:])
	_, _ = mac.Write([]byte(tenantKeyLabel + "\x00"))
	var frame [9]byte
	frame[0] = partInt
	binary.BigEndian.PutUint64(frame[1:], uint64(tenant))
	_, _ = mac.Write(frame[:])
	key := new(digestKey)
	copy(key[:], mac.Sum(nil))
	return TenantDigester{key: key, tenant: tenant}
}

// TenantDigester computes tenant-scoped digests: item IDs, unknown error text
// and codes, chain and notice keys. Only Digester.ForTenant builds a usable
// one; the zero value is unusable and digests nothing, which is how code
// without a trusted tenant behaves (fixed reasons and lengths only). It is a
// small value and safe for concurrent use.
type TenantDigester struct {
	key    *digestKey
	tenant int64
}

// Usable reports whether t was derived for a trusted tenant.
func (t TenantDigester) Usable() bool { return t.key != nil && t.tenant > 0 }

// Tenant returns the tenant t was derived for (0 when unusable).
func (t TenantDigester) Tenant() int64 {
	if !t.Usable() {
		return 0
	}
	return t.tenant
}

// Sum digests parts in a tenant domain; unavailable when t is unusable or the
// domain is not a declared tenant domain.
func (t TenantDigester) Sum(domain DigestDomain, parts ...DigestPart) Digest {
	if !t.Usable() || domain.Scope() != DigestScopeTenant {
		return Digest{}
	}
	return sumWith(t.key, domain, parts)
}

// SumHex returns the full 64-character HMAC of a tenant domain in hex (for
// example the compaction notice state key); "" when unavailable.
func (t TenantDigester) SumHex(domain DigestDomain, parts ...DigestPart) string {
	if !t.Usable() || domain.Scope() != DigestScopeTenant {
		return ""
	}
	return sumHexWith(t.key, domain, parts)
}

func sumWith(key *digestKey, domain DigestDomain, parts []DigestPart) Digest {
	mac := hmac.New(sha256.New, key[:])
	writeDigestInput(mac, domain, parts)
	var out Digest
	copy(out.sum[:], mac.Sum(nil))
	out.ok = true
	return out
}

func sumHexWith(key *digestKey, domain DigestDomain, parts []DigestPart) string {
	mac := hmac.New(sha256.New, key[:])
	writeDigestInput(mac, domain, parts)
	return hex.EncodeToString(mac.Sum(nil))
}

func writeDigestInput(mac hash.Hash, domain DigestDomain, parts []DigestPart) {
	_, _ = mac.Write([]byte(digestPrefix + domain.name + "\x00"))
	var frame [9]byte
	for _, p := range parts {
		frame[0] = p.tag
		if p.tag == partInt {
			binary.BigEndian.PutUint64(frame[1:], p.num)
			_, _ = mac.Write(frame[:])
			continue
		}
		binary.BigEndian.PutUint64(frame[1:], uint64(len(p.data)))
		_, _ = mac.Write(frame[:])
		_, _ = mac.Write(p.data)
	}
}

var defaultDigester atomic.Pointer[Digester]

// SetDefaultDigester installs the process-wide digester. Server start-up
// installs it once; tests may replace it. nil, or a Digester not built by
// NewDigester, removes it, so an unusable digester is never installed.
func SetDefaultDigester(d *Digester) {
	if !d.Usable() {
		d = nil
	}
	defaultDigester.Store(d)
}

// DefaultDigester returns the process-wide digester, or nil.
func DefaultDigester() *Digester { return defaultDigester.Load() }

// Sum digests a process domain with the process-wide digester; unavailable
// when none is installed.
func Sum(domain DigestDomain, parts ...DigestPart) Digest {
	return DefaultDigester().Sum(domain, parts...)
}

// ForTenant derives a tenant digester from the process-wide digester;
// unusable when none is installed or tenant <= 0.
func ForTenant(tenant int64) TenantDigester {
	return DefaultDigester().ForTenant(tenant)
}

// CredentialDigest is the DomainCredential digest of the credential version a
// dispatch used (DispatchStart.Credential). Only Digester.Credential and the
// package-level Credential build one, so a digest of another domain cannot
// be stored as a credential. Its underlying type differs from every other
// purpose type (the tag), so no conversion turns one into the other.
type CredentialDigest struct {
	_ tag[CredentialDigest]
	d Digest
}

// Credential digests a dispatch's credential version (for example the
// account ID and the credential version string); unavailable when d is
// unusable.
func (d *Digester) Credential(parts ...DigestPart) CredentialDigest {
	return CredentialDigest{d: d.Sum(DomainCredential, parts...)}
}

// Credential digests a credential version with the process-wide digester.
func Credential(parts ...DigestPart) CredentialDigest {
	return DefaultDigester().Credential(parts...)
}

// IsZero reports whether the digest is unavailable.
func (c CredentialDigest) IsZero() bool { return c.d.IsZero() }

// Equal reports whether both digests are available and equal.
func (c CredentialDigest) Equal(o CredentialDigest) bool { return c.d.Equal(o.d) }

// Short returns the 8-character display form ("cv8").
func (c CredentialDigest) Short() string { return c.d.Short() }

// Digest returns the underlying digest.
func (c CredentialDigest) Digest() Digest { return c.d }

// UpstreamRequestDigest is the tenant-scoped DomainUpstreamRequestID digest of
// an upstream request ID (DispatchResult.UpstreamRequestID). Only
// TenantDigester.UpstreamRequestID builds one; without a trusted tenant it
// is unavailable and nothing is stored. Its underlying type differs from
// every other purpose type (the tag), so no conversion turns one into the
// other.
type UpstreamRequestDigest struct {
	_ tag[UpstreamRequestDigest]
	d Digest
}

// UpstreamRequestID digests the request ID an upstream returned for a
// dispatch.
func (t TenantDigester) UpstreamRequestID(id string) UpstreamRequestDigest {
	if id == "" {
		return UpstreamRequestDigest{}
	}
	return UpstreamRequestDigest{d: t.Sum(DomainUpstreamRequestID, StringPart(id))}
}

// IsZero reports whether the digest is unavailable.
func (u UpstreamRequestDigest) IsZero() bool { return u.d.IsZero() }

// Digest returns the underlying digest.
func (u UpstreamRequestDigest) Digest() Digest { return u.d }

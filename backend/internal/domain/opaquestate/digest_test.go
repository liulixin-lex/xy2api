//go:build unit

package opaquestate

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"
)

func testDigester(t *testing.T) *Digester {
	t.Helper()
	d, err := NewDigester([]byte("unit-test-secret-not-a-real-key"))
	require.NoError(t, err)
	return d
}

// testTenant is the digester of a synthetic tenant (API key ID).
func testTenant(t *testing.T, tenant int64) TenantDigester {
	t.Helper()
	td := testDigester(t).ForTenant(tenant)
	require.True(t, td.Usable())
	return td
}

func TestOpaqueStateDigestDomainsAndFraming(t *testing.T) {
	d := testDigester(t)
	td := testTenant(t, 41)
	a := td.Sum(DomainItemID, StringPart("rs_example"))
	require.False(t, a.IsZero())
	require.Len(t, a.Hex(), 32)
	require.Len(t, a.Short(), 8)
	require.Equal(t, a.Hex()[:8], a.Short())
	require.True(t, a.Equal(td.Sum(DomainItemID, StringPart("rs_example"))))
	require.False(t, a.Equal(td.Sum(DomainChainBody, StringPart("rs_example"))), "domains separate")
	require.False(t, td.Sum(DomainItemID, StringPart("ab"), StringPart("c")).Equal(td.Sum(DomainItemID, StringPart("a"), StringPart("bc"))), "parts are framed")
	require.False(t, td.Sum(DomainItemID, StringPart("1")).Equal(td.Sum(DomainItemID, IntPart(1))), "parts are typed")
	require.False(t, td.Sum(DomainItemID, StringPart("x")).Equal(td.Sum(DomainItemID, BytesPart([]byte("x")))), "parts are typed")
	require.Len(t, td.SumHex(DomainCompactionNotice, StringPart("x")), 64)

	cred := d.Sum(DomainCredential, IntPart(7), StringPart("v1"))
	require.False(t, cred.IsZero())
	require.Len(t, d.SumHex(DomainBudgetEvent, StringPart("x")), 64)

	other, err := NewDigester([]byte("another-secret"))
	require.NoError(t, err)
	require.False(t, a.Equal(other.ForTenant(41).Sum(DomainItemID, StringPart("rs_example"))), "keyed")

	require.True(t, d.Sum(DigestDomain{}, StringPart("x")).IsZero())
	require.False(t, Digest{}.Equal(Digest{}), "unavailable digests never compare equal")

	_, err = NewDigester(nil)
	require.ErrorIs(t, err, ErrEmptySecret)

	out, err := json.Marshal(struct {
		Full  Digest      `json:"full"`
		Short ShortDigest `json:"short"`
	}{a, a.ShortForm()})
	require.NoError(t, err)
	require.JSONEq(t, `{"full":"`+a.Hex()+`","short":"`+a.Short()+`"}`, string(out))
}

// Each domain belongs to one scope: the process digester refuses tenant
// domains and a tenant digester refuses process domains.
func TestOpaqueStateDigestScopes(t *testing.T) {
	d := testDigester(t)
	td := testTenant(t, 5)
	for _, domain := range DigestDomains() {
		scope := domain.Scope()
		require.False(t, scope.IsZero(), domain.String())
		process := d.Sum(domain, StringPart("x"))
		tenant := td.Sum(domain, StringPart("x"))
		if scope == DigestScopeProcess {
			require.False(t, process.IsZero(), domain.String())
			require.True(t, tenant.IsZero(), domain.String())
			require.Empty(t, td.SumHex(domain, StringPart("x")), domain.String())
		} else {
			require.True(t, process.IsZero(), domain.String())
			require.Empty(t, d.SumHex(domain, StringPart("x")), domain.String())
			require.False(t, tenant.IsZero(), domain.String())
		}
	}
	require.Equal(t, DigestScopeTenant, DomainItemID.Scope())
	require.Equal(t, DigestScopeProcess, DomainCredential.Scope())
	require.Equal(t, DigestScopeProcess, DomainBudgetEvent.Scope())
	require.Equal(t, DigestScopeProcess, DomainUpstreamHost.Scope())
	require.Equal(t, DigestScopeTenant, DomainUpstreamRequestID.Scope(), "an upstream's request ID is external data")
}

// Record inputs take purpose-specific digests: a credential digest from the
// process digester, an upstream request ID digest from the turn's tenant
// digester (none without a trusted tenant), so the same upstream request ID
// never joins two tenants' records.
func TestOpaqueStateDigestPurposes(t *testing.T) {
	d := testDigester(t)
	cred := d.Credential(IntPart(7), StringPart("v1"))
	require.False(t, cred.IsZero())
	require.True(t, cred.Digest().Equal(d.Sum(DomainCredential, IntPart(7), StringPart("v1"))))
	require.True(t, cred.Equal(d.Credential(IntPart(7), StringPart("v1"))))
	require.Equal(t, cred.Digest().Short(), cred.Short())
	require.True(t, (*Digester)(nil).Credential(IntPart(7)).IsZero())

	a, b := testTenant(t, 1), testTenant(t, 2)
	x, y := a.UpstreamRequestID("req_synthetic"), b.UpstreamRequestID("req_synthetic")
	require.False(t, x.IsZero())
	require.False(t, x.Digest().Equal(y.Digest()), "tenant scoped")
	require.True(t, TenantDigester{}.UpstreamRequestID("req_synthetic").IsZero(), "no trusted tenant, no digest")
	require.True(t, a.UpstreamRequestID("").IsZero())
	require.True(t, d.Sum(DomainUpstreamRequestID, StringPart("req_synthetic")).IsZero(), "never process scoped")

	r := NewRecorder()
	seq := r.BeginDispatch(DispatchStart{AccountID: 7, Credential: cred})
	r.FinishDispatch(seq, DispatchResult{UpstreamRequestID: x})
	got := r.Snapshot().Dispatch[0]
	require.True(t, got.Credential().Equal(cred))
	require.Equal(t, cred.Short(), got.CV8.String())
	require.True(t, got.UpstreamRequestID.Equal(x.Digest()))
}

// The same value digests differently for two tenants, so records of two
// tenants cannot be joined on it.
func TestOpaqueStateDigestTenantIsolation(t *testing.T) {
	a, b := testTenant(t, 1001), testTenant(t, 1002)
	require.Equal(t, int64(1001), a.Tenant())
	for _, domain := range []DigestDomain{DomainItemID, DomainUnknownText, DomainUnknownCode, DomainCompactionNotice} {
		x, y := a.Sum(domain, StringPart("rs_shared")), b.Sum(domain, StringPart("rs_shared"))
		require.False(t, x.IsZero())
		require.False(t, x.Equal(y), domain.String())
		require.True(t, x.Equal(testTenant(t, 1001).Sum(domain, StringPart("rs_shared"))), "stable per tenant")
	}
	require.False(t, testDigester(t).ForTenant(0).Usable())
	require.False(t, testDigester(t).ForTenant(-3).Usable())
}

// A Digester or TenantDigester not built by its constructor digests nothing
// and cannot be installed.
func TestOpaqueStateZeroDigestersAreUnusable(t *testing.T) {
	var zero Digester
	var nilDigester *Digester
	for _, d := range []*Digester{&zero, nilDigester} {
		require.False(t, d.Usable())
		require.True(t, d.Sum(DomainCredential, StringPart("x")).IsZero())
		require.Empty(t, d.SumHex(DomainCredential, StringPart("x")))
		require.False(t, d.ForTenant(1).Usable())
	}
	var zeroTenant TenantDigester
	require.False(t, zeroTenant.Usable())
	require.Zero(t, zeroTenant.Tenant())
	require.True(t, zeroTenant.Sum(DomainItemID, StringPart("x")).IsZero())
	require.Empty(t, zeroTenant.SumHex(DomainCompactionNotice, StringPart("x")))

	p := ProjectUpstreamError([]byte(`{"error":{"code":"weird_code","item_id":"rs_x","message":"unknown text"}}`), zeroTenant)
	require.True(t, p.Item.IsZero())
	require.True(t, p.CodeDigest.IsZero())
	require.True(t, p.Message.Digest.IsZero())
	require.Equal(t, len("rs_x"), p.ItemLength, "fixed reasons and lengths remain")

	prev := DefaultDigester()
	t.Cleanup(func() { SetDefaultDigester(prev) })
	SetDefaultDigester(&zero)
	require.Nil(t, DefaultDigester(), "an unusable digester is never installed")
	require.False(t, ForTenant(1).Usable())
}

func TestOpaqueStateDefaultDigester(t *testing.T) {
	prev := DefaultDigester()
	t.Cleanup(func() { SetDefaultDigester(prev) })
	SetDefaultDigester(nil)
	require.True(t, Sum(DomainCredential, StringPart("x")).IsZero())
	require.False(t, ForTenant(3).Usable())
	d := testDigester(t)
	SetDefaultDigester(d)
	require.True(t, Sum(DomainCredential, StringPart("x")).Equal(d.Sum(DomainCredential, StringPart("x"))))
	require.True(t, ForTenant(3).Sum(DomainItemID, StringPart("x")).Equal(d.ForTenant(3).Sum(DomainItemID, StringPart("x"))))
}

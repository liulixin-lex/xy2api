//go:build unit

package opaquestate

import (
	"context"
	"fmt"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// costBody builds a Responses dispatch body of about size bytes. Shape
// "single" is one compaction item holding almost all of it (a long
// conversation compacted into one ciphertext); "items" spreads it over
// 1 KiB items (a long history); "escaped" is "items" with escaped keys and
// IDs, which the walk must decode. The last item is a reasoning item with
// ID rs_last.
func costBody(size int, shape string) ([]byte, int) {
	n := 1 // input items written
	var b strings.Builder
	b.Grow(size + 256)
	_, _ = b.WriteString(`{"model":"m","input":[{"type":"message","role":"user","content":[{"type":"input_text","text":"hi"}]}`)
	switch shape {
	case "items", "escaped":
		filler := strings.Repeat("Q", 900)
		reasoning, message := `,{"type":"reasoning","id":"rs_%d","summary":[],"encrypted_content":"%s"}`,
			`,{"type":"message","role":"assistant","content":[{"type":"output_text","text":"%s"}]}`
		if shape == "escaped" {
			reasoning = `,{"\u0074ype":"reasoning","\u0069d":"rs\u005f%d","summary":[],"encrypted\u005fcontent":"%s"}`
			message = `,{"\u0074ype":"message","role":"assistant","content":[{"type":"output_text","text":"%s"}]}`
		}
		for i := 0; b.Len() < size-2048; i++ {
			if i%2 == 0 {
				fmt.Fprintf(&b, reasoning, i, filler)
			} else {
				fmt.Fprintf(&b, message, filler)
			}
			n++
		}
	default:
		_, _ = b.WriteString(`,{"type":"compaction","id":"cmp_big","encrypted_content":"`)
		_, _ = b.WriteString(strings.Repeat("Q", max(size-512, 0)))
		_, _ = b.WriteString(`"}`)
		n++
	}
	if shape == "escaped" {
		_, _ = b.WriteString(`,{"type":"reasoning","id":"rs\u005flast","encrypted_content":"tail"}]}`)
	} else {
		_, _ = b.WriteString(`,{"type":"reasoning","id":"rs_last","encrypted_content":"tail"}]}`)
	}
	return []byte(b.String()), n
}

// costDispatch starts one dispatch with body (an account, a credential and
// the slice itself) and binds the same slice to it.
func costDispatch(tb testing.TB, tenant TenantDigester, cred CredentialDigest, body []byte) DispatchBody {
	r := NewRecorder()
	seq := r.BeginDispatch(DispatchStart{AccountID: 1, Credential: cred, Body: body})
	sent := Dispatched(WithBinding(context.Background(), testBinding{r: r, d: tenant}), seq, body)
	if sent.IsZero() {
		tb.Fatal("dispatch not bound")
	}
	return sent
}

// Verification time grows with the body only by a byte scan (and, for the
// learning-grade named ID, one syntax check), and its allocations do not grow
// with ordinary bodies. Timings are printed (they depend on the machine and
// its load); allocations are asserted for unescaped bodies. Escaped keys and
// IDs are decoded, which allocates in proportion to them. A body beyond
// MaxLearnBodyBytes yields no evidence, quickly.
func TestOpaqueStateVerifyCost(t *testing.T) {
	if testing.Short() {
		t.Skip("cost measurement")
	}
	tenant := testTenant(t, 42)
	cred := testCredential(t)
	named := NamedItemFromError([]byte(`{"error":{"item_id":"rs_last"}}`))
	for _, size := range []int{1 << 20, 8 << 20, 16<<20 - 4096, 32<<20 - 4096} {
		for _, shape := range []string{"single", "items", "escaped"} {
			if shape == "escaped" && size > 8<<20 {
				continue
			}
			body, last := costBody(size, shape)
			require.LessOrEqual(t, len(body), MaxVerifyBodyBytes)
			sent := costDispatch(t, tenant, cred, body)
			cand, ok := NewLocationCandidate(PositionInputItem, last)
			require.True(t, ok)
			_, ok = VerifyNamedID(sent, FamilyReasoning, named, cand)
			require.Equal(t, len(body) <= MaxLearnBodyBytes, ok, "evidence only within MaxLearnBodyBytes")
			_, ok = cand.Verify(sent, FamilyReasoning)
			require.True(t, ok, "the index is verified at any size within MaxVerifyBodyBytes")

			runs := 30
			if size > 8<<20 {
				runs = 10
			}
			for _, op := range []struct {
				name string
				fn   func()
			}{
				{"VerifyNamedID", func() { VerifyNamedID(sent, FamilyReasoning, named, cand) }},
				{"Verify", func() { cand.Verify(sent, FamilyReasoning) }},
				{"SoleCandidate", func() { SoleCandidate(sent, FamilyCompaction, NamedItem{}) }},
			} {
				durations := make([]time.Duration, runs)
				var before, after runtime.MemStats
				runtime.GC()
				runtime.ReadMemStats(&before)
				for i := range durations {
					start := time.Now()
					op.fn()
					durations[i] = time.Since(start)
				}
				runtime.ReadMemStats(&after)
				slices.Sort(durations)
				perOp := (after.TotalAlloc - before.TotalAlloc) / uint64(runs)
				t.Logf("%s %s %.1f MiB: P50 %v P95 %v max %v, allocated %d B/op",
					op.name, shape, float64(len(body))/(1<<20), durations[runs/2], durations[runs*95/100], durations[runs-1], perOp)
				if shape != "escaped" {
					require.Less(t, perOp, uint64(16<<10), "allocations do not grow with an ordinary body")
				}
			}
		}
	}
}

func BenchmarkOpaqueStateVerify(b *testing.B) {
	d, err := NewDigester([]byte("unit-test-secret-not-a-real-key"))
	if err != nil {
		b.Fatal(err)
	}
	tenant := d.ForTenant(42)
	cred := d.Credential(IntPart(1), StringPart("v1"))
	named := NamedItemFromError([]byte(`{"error":{"item_id":"rs_last"}}`))
	for _, size := range []int{1 << 20, 8 << 20, 16<<20 - 4096, 32<<20 - 4096} {
		for _, shape := range []string{"single", "items"} {
			body, _ := costBody(size, shape)
			sent := costDispatch(b, tenant, cred, body)
			b.Run(fmt.Sprintf("%s/%dMiB/named_id", shape, (len(body)+(1<<19))>>20), func(b *testing.B) {
				b.ReportAllocs()
				b.SetBytes(int64(len(body)))
				for i := 0; i < b.N; i++ {
					VerifyNamedID(sent, FamilyReasoning, named, LocationCandidate{})
				}
			})
		}
	}
}

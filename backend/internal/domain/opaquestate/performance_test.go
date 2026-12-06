//go:build unit

package opaquestate

import (
	"bytes"
	"encoding/json"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestOpaqueProjectionEightMiB(t *testing.T) {
	const bodySize, valueCount = 8 << 20, 1000
	body := make([]byte, 0, bodySize)
	body = append(body, `{"input":[`...)
	value := bytes.Repeat([]byte("k"), (bodySize-4096)/valueCount)
	for i := range valueCount {
		if i != 0 {
			body = append(body, ',')
		}
		body = append(body, '"')
		body = append(body, value...)
		body = append(body, '"')
	}
	body = append(body, ']', '}')
	body = append(body, bytes.Repeat([]byte(" "), bodySize-len(body))...)
	require.Len(t, body, bodySize)

	d := testDigester(t).ForTenant(1)
	durations := make([]time.Duration, 400)
	for i := range durations {
		start := time.Now()
		p := ProjectUpstreamError(body, d)
		durations[i] = time.Since(start)
		if p.Parse != TextOversize || p.Length != bodySize {
			t.Fatalf("unexpected projection: %+v", p)
		}
	}
	slices.Sort(durations)
	p99 := durations[len(durations)*99/100-1]
	allocations := testing.AllocsPerRun(20, func() { _ = ProjectUpstreamError(body, d) })
	t.Logf("8 MiB, 1000 values: p99=%s allocations=%.0f", p99, allocations)
	require.Less(t, p99, 50*time.Millisecond)
	require.LessOrEqual(t, allocations, 16.0)
}

func BenchmarkOpaqueProjection(b *testing.B) {
	digester, err := NewDigester([]byte("diagnostic benchmark secret"))
	if err != nil {
		b.Fatal(err)
	}
	tenant := digester.ForTenant(1)
	for _, size := range []int{1 << 10, 4 << 10, 16 << 10, 60 << 10, MaxProjectedInput} {
		b.Run(strconv.Itoa(size), func(b *testing.B) {
			tile := func(text string, n int) string {
				return strings.Repeat(text, n/len(text)+1)[:n]
			}
			const prefix, suffix = `{"error":{"message":"`, `"}}`
			for _, tc := range []struct{ name, input string }{
				{"plain", tile("a long paragraph without recognized templates. ", size)},
				{"many_keys", "{" + strings.Repeat(`"a":0,`, (size-7)/6) + `"b":0}`},
				{"json_array", `{"items":[` + strings.Repeat("0,", (size-13)/2) + `0]}`},
				{"escaped_message", prefix + strings.Repeat(`\u0061`, (size-len(prefix)-len(suffix))/6) + suffix},
				{"deep_array", strings.Repeat("[", size/2-1) + "0" + strings.Repeat("]", size/2-1)},
				{"html", tile("<html><b>relay upstream service unavailable</b></html>", size)},
				{"near_match", tile("The encrypted content for item near_match could not quite be verified. ", size)},
				{"json", prefix + tile("Invalid signature in thinking blok, encrypted content. ", size-len(prefix)-len(suffix)) + suffix},
			} {
				b.Run(tc.name, func(b *testing.B) {
					input := []byte(tc.input)
					durations := make([]time.Duration, min(b.N, 2048))
					b.ReportAllocs()
					b.SetBytes(int64(len(input)))
					b.ResetTimer()
					for i := range b.N {
						if i < len(durations) {
							start := time.Now()
							_, _ = json.Marshal(ProjectUpstreamError(input, tenant))
							durations[i] = time.Since(start)
						} else {
							_, _ = json.Marshal(ProjectUpstreamError(input, tenant))
						}
					}
					b.StopTimer()
					slices.Sort(durations)
					b.ReportMetric(float64(durations[len(durations)/2].Nanoseconds())/1000, "p50-us")
					b.ReportMetric(float64(durations[(len(durations)-1)*99/100].Nanoseconds())/1000, "p99-us")
				})
			}
		})
	}
}

func TestOpaqueProjectionCanonicalSentences(t *testing.T) {
	for _, tc := range []struct{ input, keywords string }{
		{"upstream error: The encrypted content for item rs_fixture could not be verified", "encrypted"},
		{"messages.0.content.1: Invalid signature in thinking block", "signature|thinking"},
		{"Corrupted thought signature", "signature"},
		{"thinking.signature: field required", "thinking.signature|field required"},
		{`Unknown name "thoughtSignature" at functionCall: Cannot find field`, "unknown name|thoughtsignature|cannot find field"},
		{"signature is not valid for this conversation", "not valid for this conversation"},
		{"signature is not valid for the current conversation", "not valid for the current conversation"},
		{"Cannot decrypt the encrypted content", "cannot decrypt|encrypted content"},
		{"Invalid ciphertext", "invalid ciphertext"},
		{"reasoning_content is missing in assistant tool call message", "reasoning_content is missing in assistant tool call message"},
		{"provided without its required 'reasoning' item", "provided without its required 'reasoning' item"},
	} {
		projection := ProjectText(tc.input, TenantDigester{})
		require.Equal(t, TextMatched, projection.Reason)
		data, err := json.Marshal(projection)
		require.NoError(t, err)
		for _, keyword := range strings.Split(tc.keywords, "|") {
			require.Contains(t, strings.ToLower(projection.Template.CanonicalSentence()), keyword)
			require.Contains(t, strings.ToLower(string(data)), keyword)
		}
		require.NotContains(t, string(data), "rs_fixture")
	}
}

func TestDiagnosticJSONComplexityBudget(t *testing.T) {
	keys := "{" + strings.Repeat(`"a":0,`, 10000) + `"b":0}`
	deep := strings.Repeat("[", maxDiagnosticDepth+1) + "0" + strings.Repeat("]", maxDiagnosticDepth+1)
	encoded, _ := json.Marshal(map[string]string{"message": "{" + strings.Repeat(`"a":0,`, 1000) + `"b":0}`})
	for _, body := range []string{keys, deep, string(encoded)} {
		d := testDigester(t).ForTenant(1)
		want := ErrorProjection{Parse: TextOversize, Length: len(body)}
		raw := []byte(body)
		require.Equal(t, want, ProjectUpstreamError(raw, d))
		allocs := testing.AllocsPerRun(50, func() { _ = ProjectUpstreamError(raw, d) })
		require.Less(t, allocs, 100.0)
	}
}

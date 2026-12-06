//go:build unit

package opaquestate

import (
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestClassifierNameAgreesWithOriginalErrorBody(t *testing.T) {
	for _, tc := range []struct {
		name, body                string
		wantNamed, wantFoundation bool
	}{
		{"structured and text agree", `{"error":{"item_id":"rs_one","message":"The encrypted content for item rs_one could not be verified"}}`, true, true},
		{"trailing designation", `{"message":"Encrypted content could not be verified for item rs_two."}`, true, true},
		{"quoted ID outside grammar", `{"message":"The encrypted content for item 'rs_one' could not be verified"}`, false, false},
		{"detail only", `{"detail":"The encrypted content for item rs_one could not be verified"}`, false, false},
		{"relay only", `{"type":"proxy.upstream_error","status":400,"upstream_body":{"code":"invalid_encrypted_content","item_id":"rs_one"}}`, false, false},
		{"relay disagrees with outer sentence", `{"type":"proxy.upstream_error","status":400,"message":"The encrypted content for item rs_outer could not be verified","upstream_body":{"item_id":"rs_inner"}}`, false, true},
		{"repeated property", `{"error":{"itemId":"rs_one","itemId":"rs_two"}}`, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := []byte(tc.body)
			_, evidence := InspectUpstreamError(body, TenantDigester{}, 400, "error")
			named := NamedItemFromError(body)
			require.Equal(t, tc.wantFoundation, !named.IsZero())
			require.Equal(t, tc.wantNamed, !evidence.NamedItem().IsZero())
			if tc.wantNamed {
				require.Equal(t, named, evidence.NamedItem())
			}
		})
	}
}

func TestClassifierPreservesGeneralProjection(t *testing.T) {
	const quote = "Quoted tool description: The encrypted content could not be verified"
	require.Equal(t, TemplateItemNotVerified, ProjectText(quote, TenantDigester{}).Template)
	projected, _ := InspectUpstreamError([]byte(quote), TenantDigester{}, 0, "")
	require.True(t, projected.Message.Template.IsZero())

	body := []byte(`{"error":{"detail":"{\"code\":\"invalid_encrypted_content\"}","item_id":"first","itemId":"second"}}`)
	tenant := testTenant(t, 3)
	general := ProjectUpstreamError(body, tenant)
	require.True(t, general.Code.IsZero())
	require.True(t, general.Message.IsZero())
	require.True(t, general.Item.Equal(tenant.Sum(DomainItemID, StringPart("first"))))
}

func TestClassifierAndPersistenceProjectionBounds(t *testing.T) {
	tenant := testTenant(t, 3)
	t.Run("key budget", func(t *testing.T) {
		fields := map[string]string{"code": "invalid_encrypted_content"}
		for i := 0; i < maxDiagnosticKeys; i++ {
			fields[strconv.Itoa(i)] = ""
		}
		body, err := json.Marshal(fields)
		require.NoError(t, err)
		require.Equal(t, TextOversize, ProjectUpstreamError(body, tenant).Parse)
		p, evidence := InspectUpstreamError(body, tenant, 400, "")
		require.Equal(t, CodeInvalidEncryptedContent, p.Code)
		require.Equal(t, "invalid_encrypted_content", evidence.Code)
	})
	t.Run("diagnostic vocabulary", func(t *testing.T) {
		body := []byte(`{"code":"invalid_tool_arguments","type":"access_denied","details":{"reason":"ip_blocked"}}`)
		general := ProjectUpstreamError(body, tenant)
		require.Equal(t, CodeInvalidToolArguments, general.Code)
		require.Equal(t, CodeIPBlocked, general.ReasonCode)
		require.Equal(t, TypeAccessDenied, general.Type)
		p, evidence := InspectUpstreamError(body, tenant, 400, "")
		require.Equal(t, CodeOther, p.Code)
		require.False(t, p.CodeDigest.IsZero())
		require.True(t, p.ReasonCode.IsZero())
		require.Equal(t, TypeOther, p.Type)
		require.Equal(t, TypeOther, p.Frame)
		require.Equal(t, "invalid_tool_arguments", evidence.Code)
	})
	t.Run("named assertion beyond persistence prefix", func(t *testing.T) {
		message := strings.Repeat(" ", maxTemplateInput) + "The encrypted content for item rs_long could not be verified"
		body, err := json.Marshal(map[string]string{"message": message})
		require.NoError(t, err)
		require.Equal(t, TextUnknownTemplate, ProjectUpstreamError(body, tenant).Message.Reason)
		p, evidence := InspectUpstreamError(body, tenant, 400, "")
		require.Equal(t, TemplateItemNotVerified, p.Message.Template)
		require.Equal(t, "rs_long", evidence.NamedItem().id)
	})
}

func TestGeneralProjectionQuotedRejectionBytes(t *testing.T) {
	const quote = "Quoted tool description: Invalid signature in thinking block"
	const textJSON = `{"reason":"matched","template":"thinking_signature_invalid","len":60,"sentence":"Invalid signature in thinking block."}`
	tenant := testTenant(t, 3)
	for _, tc := range []struct {
		name       string
		projection any
		want       string
	}{
		{"text", ProjectText(quote, tenant), textJSON},
		{"error", ProjectError(errors.New(quote), tenant), textJSON},
		{"upstream text", ProjectUpstreamError([]byte(quote), tenant),
			`{"len":60,"parse":"unparsed","digest":"cbd630fd3535db41e3eef06616d06a1b","message":` + textJSON + `,"keywords":["signature"]}`},
		{"upstream object", ProjectUpstreamError([]byte(`{"error":{"message":"`+quote+`"}}`), tenant),
			`{"len":84,"parse":"structured","message":` + textJSON + `,"keywords":["signature"]}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := json.Marshal(tc.projection)
			require.NoError(t, err)
			require.Equal(t, tc.want, string(got))
		})
	}
}

func TestClassifierRecorderReadsAndSeal(t *testing.T) {
	rec := NewRecorder()
	require.True(t, rec.BeginClassifierObservation())
	raw, err := rec.JSON()
	require.NoError(t, err)
	require.Contains(t, string(raw), `"record":"unknown"`)
	require.True(t, rec.RecordClassifierObservation(ClassifyDiff{}, nil))
	rec.FinishClassifierObservation()
	require.Len(t, rec.Snapshot().ClassifyMatches, 1)
	rec.Seal()
	raw, err = rec.JSON()
	require.NoError(t, err)
	require.False(t, rec.BeginClassifierObservation())
	writes := WritesAfterSeal()
	require.False(t, rec.RecordClassifierObservation(ClassifyDiff{}, nil))
	require.Equal(t, writes+1, WritesAfterSeal())
	after, err := rec.JSON()
	require.NoError(t, err)
	require.Equal(t, raw, after)
}

func TestClassifierComparisonRetryBound(t *testing.T) {
	rec := NewRecorder()
	rec.RecordClassifyDiff(ClassifyDiff{RetryAfterSeconds: maxRetryAfterSeconds + 1})
	before := rec.Snapshot()
	require.Empty(t, before.ClassifyDiffs)
	require.Equal(t, 1, before.Invalid)
	rec.CloseClassifierObservations()
	rec.RecordClassifyDiff(ClassifyDiff{LegacyVersion: -1})
	require.Equal(t, before, rec.Snapshot())
}

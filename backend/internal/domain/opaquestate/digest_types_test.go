//go:build unit

package opaquestate_test

import (
	"go/ast"
	"go/importer"
	"go/parser"
	"go/token"
	"go/types"
	"reflect"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

// The two purpose digests have different underlying types: outside the
// package, no conversion turns a credential digest into an upstream request
// digest or back (nor a bare Digest into either). The conversion rule is
// checked with reflect, and the same conversions are type-checked as source
// outside the package, where they must not compile.
func TestOpaqueStatePurposeDigestsDoNotConvert(t *testing.T) {
	cred := reflect.TypeFor[opaquestate.CredentialDigest]()
	upstream := reflect.TypeFor[opaquestate.UpstreamRequestDigest]()
	digest := reflect.TypeFor[opaquestate.Digest]()
	for _, pair := range [][2]reflect.Type{{cred, upstream}, {upstream, cred}, {digest, cred}, {digest, upstream}} {
		require.False(t, pair[0].ConvertibleTo(pair[1]), "%v -> %v", pair[0], pair[1])
	}

	if testing.Short() {
		t.Skip("type-checks the package from source")
	}
	const src = `package probe

import "github.com/liulixin-lex/xy2api/internal/domain/opaquestate"

var c opaquestate.CredentialDigest
var u opaquestate.UpstreamRequestDigest

var _ = opaquestate.UpstreamRequestDigest(c)
var _ = opaquestate.CredentialDigest(u)
var _ = opaquestate.CredentialDigest(opaquestate.Digest{})
`
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, "probe.go", src, 0)
	require.NoError(t, err)
	var errs []string
	conf := types.Config{Importer: importer.ForCompiler(fset, "source", nil), Error: func(err error) {
		errs = append(errs, err.Error())
	}}
	_, _ = conf.Check("probe", fset, []*ast.File{f}, nil)
	require.Len(t, errs, 3, strings.Join(errs, "\n"))
	for _, e := range errs {
		require.Contains(t, e, "cannot convert")
	}
}

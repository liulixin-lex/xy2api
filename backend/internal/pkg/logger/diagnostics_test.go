//go:build unit

package logger

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
	"go.uber.org/zap/zapcore"
)

type nilUnsafeLogError struct{ message string }

func (e *nilUnsafeLogError) Error() string { return e.message }

func TestOpaqueDiagnosticFallbackPreservesLogStructure(t *testing.T) {
	var physical bytes.Buffer
	core := diagnosticCore{zapcore.NewCore(
		zapcore.NewJSONEncoder(zap.NewProductionEncoderConfig()),
		zapcore.AddSync(&physical), zapcore.DebugLevel,
	)}
	log := zap.New(core)
	opaque := strings.Repeat("Gd5lqA9n-", 10)
	var typedNil *nilUnsafeLogError
	log.With(zap.String("model", "gpt-5.2-codex")).Warn("upstream warning "+opaque,
		zap.NamedError("cause", errors.New("upstream "+opaque)), zap.NamedError("typed_nil", typedNil),
		zap.Error(context.Canceled), zap.Int("count", 7),
		zap.Dict("object", zap.String("value", opaque)),
		zap.Any("any", map[string]any{"nested": []any{opaque, 42}}))
	slog.New(newSlogZapHandler(log)).WithGroup("upstream").Warn("group warning", "detail", opaque)
	out := physical.String()
	require.NotContains(t, out, opaque[:16])
	require.Contains(t, out, `"level":"warn"`)
	require.Contains(t, out, `"model":"gpt-5.2-codex"`)
	require.Contains(t, out, `"error":"context canceled"`)
	require.Contains(t, out, `"typed_nil":"<nil>"`)
	require.Contains(t, out, `"count":7`)
	require.Contains(t, out, `"cause":"upstream [opaque]"`)
	require.Contains(t, out, `"object":{"value":"[opaque]"}`)
	require.Contains(t, out, `"any":{"nested":["[opaque]",42]}`)
	require.Contains(t, out, `"upstream.detail":"[opaque]"`)
}

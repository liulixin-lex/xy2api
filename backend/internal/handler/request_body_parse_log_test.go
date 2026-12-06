//go:build unit

package handler

import (
	"encoding/json"
	"errors"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/testutil/opaquecanary"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
	"go.uber.org/zap/zaptest/observer"
)

func newObservedLogger(t *testing.T) (*zap.Logger, *observer.ObservedLogs) {
	t.Helper()
	core, logs := observer.New(zap.WarnLevel)
	return zap.New(core), logs
}

func TestLogRequestBodyParseFailure_Syntax(t *testing.T) {
	core, logs := observer.New(zap.WarnLevel)
	body := []byte(`{"model": bad}`)
	logRequestBodyParseFailure(zap.New(core), body, nil)
	require.Len(t, logs.All(), 1)
	fields := logs.All()[0].ContextMap()
	require.EqualValues(t, len(body), fields["body_len"])
	require.Equal(t, "syntax", fields["error_kind"])
	require.EqualValues(t, 11, fields["error_offset"])
}

func TestLogRequestBodyParseFailure_OpaqueCanaries(t *testing.T) {
	opaquecanary.Matrix(t, func(t *testing.T, sample opaquecanary.Sample) {
		core, logs := observer.New(zap.WarnLevel)
		body := append(append([]byte{}, sample.Body...), '.')
		logRequestBodyParseFailure(zap.New(core), body, errors.New(sample.Text))
		require.Len(t, logs.All(), 1)
		fields := logs.All()[0].ContextMap()
		require.EqualValues(t, len(body), fields["body_len"])
		require.Equal(t, "validation", fields["error_kind"])
		encoded, err := json.Marshal(fields)
		require.NoError(t, err)
		sample.Check(t, string(encoded))
	})
}

func TestLogRequestBodyParseFailure_NilLoggerNoPanic(t *testing.T) {
	require.NotPanics(t, func() {
		logRequestBodyParseFailure(nil, []byte(`{`), nil)
	})
}

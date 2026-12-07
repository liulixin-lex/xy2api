package service

import (
	"errors"
	"fmt"
	"io"
	"strconv"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
)

// upstreamError keeps wire text available for protocol decisions. Its error
// string and formatted representations are safe to pass to diagnostic sinks.
type upstreamError struct {
	prefix    string
	raw       string
	projected string
}

func newUpstreamError(prefix, raw string, tenant opaquestate.TenantDigester) *upstreamError {
	return upstreamErrorWithProjection(prefix, raw, logredact.OpaqueText(raw, tenant))
}

func upstreamErrorWithProjection(prefix, raw, projected string) *upstreamError {
	return &upstreamError{prefix: prefix, raw: raw, projected: projected}
}

func (e *upstreamError) Error() string { return e.prefix + e.projected }

// clientErrorText reproduces the wire diagnostic with its original prefix.
func clientErrorText(err error) string {
	if e, ok := err.(*upstreamError); ok {
		return e.prefix + e.raw
	}
	return err.Error()
}

func (e *upstreamError) Format(state fmt.State, verb rune) {
	formatUpstreamDiagnostic(state, verb, e.Error())
}

func formatUpstreamDiagnostic(state fmt.State, verb rune, message string) {
	if verb == 'q' {
		_, _ = io.WriteString(state, strconv.Quote(message))
		return
	}
	_, _ = io.WriteString(state, message)
}

func (e *upstreamError) rawUpstreamMessage() string { return e.raw }

// rawUpstreamErrorMessage is used at protocol decision boundaries that also
// accept ordinary Go errors (for example WS fallback after a dial error).
func rawUpstreamErrorMessage(err error) string {
	var peer *wsPeerCloseDiagnostic
	if errors.As(err, &peer) {
		return peer.Unwrap().Error()
	}
	var upstream interface{ rawUpstreamMessage() string }
	if errors.As(err, &upstream) {
		return upstream.rawUpstreamMessage()
	}
	return err.Error()
}

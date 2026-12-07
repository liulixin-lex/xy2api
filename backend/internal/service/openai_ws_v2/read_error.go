package openai_ws_v2

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"

	coderws "github.com/coder/websocket"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/util/logredact"
)

// PeerCloseDiagnostic exposes the original transport cause to protocol decisions.
// All printable representations use the projected peer reason.
type PeerCloseDiagnostic struct {
	cause   error
	message string
	reason  string
}

func (e *PeerCloseDiagnostic) Error() string           { return e.message }
func (e *PeerCloseDiagnostic) Unwrap() error           { return e.cause }
func (e *PeerCloseDiagnostic) ProjectedReason() string { return e.reason }
func (e *PeerCloseDiagnostic) Format(s fmt.State, verb rune) {
	message := e.message
	if verb == 'q' {
		message = strconv.Quote(message)
	}
	_, _ = io.WriteString(s, message)
}

// ProjectReadError retains transport errors and projects peer-controlled close reasons.
func ProjectReadError(ctx context.Context, err error) error {
	var safe *PeerCloseDiagnostic
	var closeErr coderws.CloseError
	if err == nil || errors.As(err, &safe) || !errors.As(err, &closeErr) {
		return err
	}
	prefix := strings.TrimSuffix(err.Error(), closeErr.Error())
	switch prefix {
	case "fail to get reader: received close frame: ", "received close frame: ", "failed to get reader: received close frame: ", "failed to read: failed to get reader: received close frame: ":
	default:
		prefix = ""
	}
	closeErr.Reason = logredact.OpaqueText(closeErr.Reason, opaquestate.DigesterFromContext(ctx))
	return &PeerCloseDiagnostic{cause: err, message: prefix + closeErr.Error(), reason: closeErr.Reason}
}

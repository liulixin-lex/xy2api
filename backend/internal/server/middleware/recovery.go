package middleware

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"runtime/debug"
	"strings"

	"github.com/gin-gonic/gin"
	infraerrors "github.com/liulixin-lex/xy2api/internal/pkg/errors"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/pkg/response"
)

// Recovery converts panics into the project's standard JSON error envelope.
//
// It preserves Gin's broken-pipe handling by not attempting to write a response
// when the client connection is already gone.
func Recovery() gin.HandlerFunc {
	return func(c *gin.Context) {
		defer func() {
			recovered := recover()
			if recovered == nil {
				return
			}
			if output := gin.DefaultErrorWriter; output != nil {
				_, _ = fmt.Fprintf(output, "request panic (%s)\n%s", logger.PanicDiagnostic(recovered), debug.Stack())
			}
			recoveredErr, _ := recovered.(error)

			if isBrokenPipe(recoveredErr) {
				if recoveredErr != nil {
					_ = c.Error(recoveredErr)
				}
				c.Abort()
				return
			}

			if c.Writer.Written() {
				c.Abort()
				return
			}

			response.ErrorWithDetails(
				c,
				http.StatusInternalServerError,
				infraerrors.UnknownMessage,
				infraerrors.UnknownReason,
				nil,
			)
			c.Abort()
		}()
		c.Next()
	}
}

func isBrokenPipe(err error) bool {
	if err == nil {
		return false
	}

	var opErr *net.OpError
	if !errors.As(err, &opErr) {
		return false
	}

	var syscallErr *os.SyscallError
	if !errors.As(opErr.Err, &syscallErr) {
		return false
	}

	msg := strings.ToLower(syscallErr.Error())
	return strings.Contains(msg, "broken pipe") || strings.Contains(msg, "connection reset by peer")
}

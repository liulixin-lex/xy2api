package handler

import (
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/service"
)

// Settle the saved response before counting the child terminal. An eligible
// single original send can still replace the buffered failure with success.
func finishOpenAIM3TaskRejection(c *gin.Context, seam *collabSeam, task *service.OpenAIM3TaskRejection, result *service.OpenAIForwardResult) bool {
	if seam != nil && !seam.singleOriginal {
		seam.writer.release()
	}
	committed := c.Writer.Written()
	claimed := task.Write(c)
	if claimed && seam.beforeSettlement(c, result) {
		return false
	}
	ctx := c.Request.Context()
	recordForwardRecovery(c, task, ctx.Err() != nil, false)
	if claimed {
		task.RecordTerminal(ctx, committed)
		resilience.StateFrom(ctx).SetRecoveryOutcome("terminal_rejection")
	}
	return true
}

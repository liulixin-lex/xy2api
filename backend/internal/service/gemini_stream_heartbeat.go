package service

import (
	"bufio"
	"bytes"
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// geminiStreamHeartbeat keeps a started Gemini stream alive towards the CDN
// while the upstream is silent. Gemini does not stream function-call arguments:
// a large call arrives as one event after minutes without a byte, while
// Cloudflare drops a response that stays idle for 120 s.
//
// Heartbeats are written by the goroutine that also writes the stream, and only
// between complete events, so they never interleave with model output.
type geminiStreamHeartbeat struct {
	c        *gin.Context
	frame    []byte
	interval time.Duration
	failed   bool
}

var errGeminiStreamReadAborted = errors.New("gemini stream read aborted")

type geminiStreamLine struct {
	line string
	err  error
}

// newGeminiStreamHeartbeat returns nil (no heartbeat) under the conditions of
// the pre-output keepalive: switched off, no recognised CDN in front, or a
// client SDK that rejects SSE comments on the native protocol.
func newGeminiStreamHeartbeat(c *gin.Context, resp *http.Response, protocol string) *geminiStreamHeartbeat {
	cfg := resilience.Current()
	if c == nil || c.Request == nil || geminiAttemptOf(resp) == nil || !cfg.KeepaliveOn() ||
		resilience.StateFrom(c.Request.Context()).Edge() == "" {
		return nil
	}
	h := &geminiStreamHeartbeat{c: c, frame: preOutputCommentFrame, interval: time.Duration(cfg.Keepalive.IntervalSeconds) * time.Second}
	switch protocol {
	case PreOutputProtocolGemini:
		if downstreamRejectsSSEComments(c) {
			return nil
		}
	case PreOutputProtocolAnthropic:
		h.frame = preOutputPingFrame
	case PreOutputProtocolResponses:
		h.frame = responsesPreOutputHeartbeatFrame(c)
	}
	return h
}

// readLine reads the next upstream line. With ready (output has started and the
// last event is complete) it writes a heartbeat after every idle interval.
// It returns only when the read has finished, so the reader is never shared;
// a stall, a client disconnect or the end of the attempt closes the body and
// ends the read.
func (h *geminiStreamHeartbeat) readLine(reader *bufio.Reader, ready bool) (string, error) {
	if h == nil || !ready || h.failed || h.interval <= 0 {
		return reader.ReadString('\n')
	}
	if buffered, _ := reader.Peek(reader.Buffered()); bytes.IndexByte(buffered, '\n') >= 0 {
		return reader.ReadString('\n')
	}
	result := make(chan geminiStreamLine, 1)
	go func() {
		defer resilience.RecoverCollabWorker()
		// A panicking read reports this error before the recovery above, so the
		// request ends instead of waiting for a line that never comes.
		next := geminiStreamLine{err: errGeminiStreamReadAborted}
		defer func() { result <- next }()
		next.line, next.err = reader.ReadString('\n')
	}()
	ticker := time.NewTicker(h.interval)
	defer ticker.Stop()
	for {
		select {
		case next := <-result:
			return next.line, next.err
		case <-ticker.C:
			if h.failed {
				continue
			}
			if _, err := writeOpenAIStreamKeepalive(h.c, h.c.Writer, h.frame, true); err != nil {
				h.failed = true
				continue
			}
			h.c.Writer.Flush()
		}
	}
}

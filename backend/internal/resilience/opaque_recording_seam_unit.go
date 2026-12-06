//go:build unit

package resilience

import (
	"sync/atomic"

	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
)

// opaqueRecordingOff is a unit-test seam: parity tests run the same request
// with and without a turn recorder and compare everything the request did.
// Production builds always record (opaque_recording_seam_prod.go).
var opaqueRecordingOff atomic.Bool

// SetOpaqueRecordingForTest turns the turn recorder off (on=false) or on for
// turns begun afterwards and returns a function restoring the previous
// setting. Turns still begin either way; only the recorder is absent.
func SetOpaqueRecordingForTest(on bool) (restore func()) {
	previous := opaqueRecordingOff.Swap(!on)
	return func() { opaqueRecordingOff.Store(previous) }
}

// opaqueRecordingEnabled reports whether turns get a recorder.
func opaqueRecordingEnabled() bool { return !opaqueRecordingOff.Load() }

// newOpaqueTurnRecorder is the recorder a new turn gets (nil when a test
// turned recording off).
func newOpaqueTurnRecorder() *opaquestate.Recorder {
	if opaqueRecordingOff.Load() {
		return nil
	}
	return opaquestate.NewRecorder()
}

// registeredBodySink receives every registered dispatch body at its send
// (unit tests compare it with what the upstream received).
var registeredBodySink atomic.Pointer[func([]byte)]

// SetRegisteredBodySinkForTest installs fn as the receiver of every
// registered body at its send and returns a function removing it.
func SetRegisteredBodySinkForTest(fn func([]byte)) (restore func()) {
	previous := registeredBodySink.Swap(&fn)
	return func() { registeredBodySink.Store(previous) }
}

func noteRegisteredBody(b []byte) {
	if fn := registeredBodySink.Load(); fn != nil && *fn != nil {
		(*fn)(b)
	}
}

// frameWrittenHook runs after a frame's writer returned and before the
// frame reports it (unit tests delay that report past the turn's export).
var frameWrittenHook atomic.Pointer[func(sealed func() bool)]

// SetFrameWrittenHookForTest installs fn to run between a registered
// frame's write and its report; sealed reports whether the frame's record
// was exported. It returns a function removing it.
func SetFrameWrittenHookForTest(fn func(sealed func() bool)) (restore func()) {
	previous := frameWrittenHook.Swap(&fn)
	return func() { frameWrittenHook.Store(previous) }
}

func frameWrittenSeam(d *FrameDispatch) {
	if fn := frameWrittenHook.Load(); fn != nil && *fn != nil && d != nil {
		(*fn)(func() bool { return d.rec.Sealed() })
	}
}

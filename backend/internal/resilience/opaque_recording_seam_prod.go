//go:build !unit

package resilience

import "github.com/liulixin-lex/xy2api/internal/domain/opaquestate"

// newOpaqueTurnRecorder is the recorder a new turn gets: production always
// records (unit tests can compare with recording off, see
// opaque_recording_seam_unit.go).
func newOpaqueTurnRecorder() *opaquestate.Recorder { return opaquestate.NewRecorder() }

// opaqueRecordingEnabled reports whether turns get a recorder: always in
// production.
func opaqueRecordingEnabled() bool { return true }

// noteRegisteredBody is a unit-test seam (opaque_recording_seam_unit.go).
func noteRegisteredBody([]byte) {}

// frameWrittenSeam is a unit-test seam (opaque_recording_seam_unit.go).
func frameWrittenSeam(*FrameDispatch) {}

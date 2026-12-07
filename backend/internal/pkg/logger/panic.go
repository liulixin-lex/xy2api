package logger

import (
	"fmt"
	"reflect"
	"runtime"
)

// PanicDiagnostic preserves runtime diagnostics and describes other panic
// values without formatting them or invoking user-defined methods.
func PanicDiagnostic(value any) string {
	if err, ok := value.(runtime.Error); ok {
		return fmt.Sprintf("%T: %s", value, err.Error())
	}
	kind := reflect.ValueOf(value)
	switch kind.Kind() {
	case reflect.String, reflect.Slice, reflect.Array, reflect.Map, reflect.Chan:
		return fmt.Sprintf("%T (len=%d)", value, kind.Len())
	default:
		return fmt.Sprintf("%T", value)
	}
}

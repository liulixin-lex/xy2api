package logger

import (
	"encoding/json"
	"regexp"
	"strings"

	"go.uber.org/zap"
	"go.uber.org/zap/zapcore"
)

// This is a diagnostic aid for recognizable encoded values. Protocol
// diagnostics must be projected where their provenance is known.
var opaqueLogToken = regexp.MustCompile(`gAAAA[A-Za-z0-9_-]{20,}|[A-Za-z0-9_+/=-]{64,}`)

func maskOpaqueLogTokens(value string) string {
	if len(value) < 25 {
		return value
	}
	return opaqueLogToken.ReplaceAllString(value, "[opaque]")
}

type diagnosticCore struct{ zapcore.Core }

func (c diagnosticCore) With(fields []zapcore.Field) zapcore.Core {
	return diagnosticCore{c.Core.With(diagnosticFields(fields))}
}

func (c diagnosticCore) Check(entry zapcore.Entry, ce *zapcore.CheckedEntry) *zapcore.CheckedEntry {
	if c.Enabled(entry.Level) {
		return ce.AddCore(entry, c)
	}
	return ce
}

func (c diagnosticCore) Write(entry zapcore.Entry, fields []zapcore.Field) error {
	entry.Message = maskOpaqueLogTokens(entry.Message)
	return c.Core.Write(entry, diagnosticFields(fields))
}

func diagnosticFields(fields []zapcore.Field) []zapcore.Field {
	var safe []zapcore.Field
	for i, field := range fields {
		switch field.Type {
		case zapcore.StringType:
			masked := maskOpaqueLogTokens(field.String)
			if masked == field.String {
				continue
			}
			field.String = masked
		case zapcore.ErrorType, zapcore.StringerType, zapcore.ReflectType, zapcore.ByteStringType, zapcore.BinaryType,
			zapcore.ArrayMarshalerType, zapcore.ObjectMarshalerType, zapcore.InlineMarshalerType:
			original := field
			field = zap.Inline(zapcore.ObjectMarshalerFunc(func(enc zapcore.ObjectEncoder) error {
				original.AddTo(diagnosticObjectEncoder{enc})
				return nil
			}))
		default:
			continue
		}
		if safe == nil {
			safe = append([]zapcore.Field(nil), fields...)
		}
		safe[i] = field
	}
	if safe == nil {
		return fields
	}
	return safe
}

type diagnosticObjectEncoder struct{ zapcore.ObjectEncoder }

func (e diagnosticObjectEncoder) AddString(k, v string) {
	e.ObjectEncoder.AddString(k, maskOpaqueLogTokens(v))
}

func (e diagnosticObjectEncoder) AddByteString(k string, v []byte) {
	e.AddString(k, string(v))
}

func (e diagnosticObjectEncoder) AddBinary(k string, v []byte) {
	masked := maskOpaqueLogTokens(string(v))
	if masked != string(v) {
		v = []byte(masked)
	}
	e.ObjectEncoder.AddBinary(k, v)
}

func (e diagnosticObjectEncoder) AddObject(k string, v zapcore.ObjectMarshaler) error {
	return e.ObjectEncoder.AddObject(k, zapcore.ObjectMarshalerFunc(func(enc zapcore.ObjectEncoder) error {
		return v.MarshalLogObject(diagnosticObjectEncoder{enc})
	}))
}

func (e diagnosticObjectEncoder) AddArray(k string, v zapcore.ArrayMarshaler) error {
	return e.ObjectEncoder.AddArray(k, diagnosticArray(v))
}

func (e diagnosticObjectEncoder) AddReflected(k string, v any) error {
	return e.ObjectEncoder.AddReflected(k, diagnosticReflected(v))
}

type diagnosticArrayEncoder struct{ zapcore.ArrayEncoder }

func diagnosticArray(v zapcore.ArrayMarshaler) zapcore.ArrayMarshaler {
	return zapcore.ArrayMarshalerFunc(func(enc zapcore.ArrayEncoder) error {
		return v.MarshalLogArray(diagnosticArrayEncoder{enc})
	})
}

func (e diagnosticArrayEncoder) AppendString(v string) {
	e.ArrayEncoder.AppendString(maskOpaqueLogTokens(v))
}

func (e diagnosticArrayEncoder) AppendByteString(v []byte) {
	e.AppendString(string(v))
}

func (e diagnosticArrayEncoder) AppendObject(v zapcore.ObjectMarshaler) error {
	return e.ArrayEncoder.AppendObject(zapcore.ObjectMarshalerFunc(func(enc zapcore.ObjectEncoder) error {
		return v.MarshalLogObject(diagnosticObjectEncoder{enc})
	}))
}

func (e diagnosticArrayEncoder) AppendArray(v zapcore.ArrayMarshaler) error {
	return e.ArrayEncoder.AppendArray(diagnosticArray(v))
}

func (e diagnosticArrayEncoder) AppendReflected(v any) error {
	return e.ArrayEncoder.AppendReflected(diagnosticReflected(v))
}

func diagnosticReflected(v any) any {
	raw, err := json.Marshal(v)
	if err != nil || len(raw) < 25 || !opaqueLogToken.Match(raw) {
		return v
	}
	var value any
	decoder := json.NewDecoder(strings.NewReader(string(raw)))
	decoder.UseNumber()
	if err := decoder.Decode(&value); err != nil {
		return v
	}
	return maskOpaqueJSONValues(value)
}

func maskOpaqueJSONValues(value any) any {
	switch v := value.(type) {
	case string:
		return maskOpaqueLogTokens(v)
	case map[string]any:
		for key, child := range v {
			v[key] = maskOpaqueJSONValues(child)
		}
	case []any:
		for i, child := range v {
			v[i] = maskOpaqueJSONValues(child)
		}
	}
	return value
}

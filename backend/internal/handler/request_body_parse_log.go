package handler

import (
	"encoding/json"
	"errors"

	"go.uber.org/zap"
)

// A JSON error can include the rejected value or field. Log only the shape of
// the failure and the offset, even when a caller has already parsed the body.
func logRequestBodyParseFailure(reqLog *zap.Logger, body []byte, err error) {
	if reqLog == nil {
		return
	}
	fields := []zap.Field{zap.Int("body_len", len(body))}
	var syntax *json.SyntaxError
	var mismatch *json.UnmarshalTypeError
	if err == nil {
		err = json.Unmarshal(body, new(json.RawMessage))
	}
	switch {
	case errors.As(err, &syntax) && syntax != nil:
		fields = append(fields, zap.String("error_kind", "syntax"), zap.Int64("error_offset", syntax.Offset))
	case errors.As(err, &mismatch) && mismatch != nil:
		fields = append(fields, zap.String("error_kind", "type"), zap.Int64("error_offset", mismatch.Offset))
	default:
		fields = append(fields, zap.String("error_kind", "validation"))
	}
	reqLog.Warn("parse request body failed", fields...)
}

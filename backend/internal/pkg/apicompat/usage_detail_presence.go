package apicompat

import (
	"bytes"
	"encoding/json"
)

// Presence is independent from value: a reported zero is not an unknown count.
// It is kept out of the public wire shape and does not change billing totals.
type usageDetailPresence uint8

var outputDetailKeys = [...]string{
	"reasoning_tokens", "audio_tokens", "accepted_prediction_tokens", "rejected_prediction_tokens",
}

func tokenDetailPresence(data []byte) (usageDetailPresence, bool) {
	var fields map[string]json.RawMessage
	if json.Unmarshal(data, &fields) != nil {
		return 0, false
	}
	var present usageDetailPresence
	for i, key := range outputDetailKeys {
		if raw, ok := fields[key]; ok && !bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
			present |= 1 << i
		}
	}
	cached, ok := fields["cached_tokens"]
	return present, ok && !bytes.Equal(bytes.TrimSpace(cached), []byte("null"))
}

func marshalTokenDetailPresence(value any, present usageDetailPresence, cached bool) ([]byte, error) {
	data, err := json.Marshal(value)
	if err != nil || (present == 0 && !cached) {
		return data, err
	}
	var fields map[string]json.RawMessage
	if err = json.Unmarshal(data, &fields); err != nil {
		return nil, err
	}
	for i, key := range outputDetailKeys {
		if present&(1<<i) != 0 && fields[key] == nil {
			fields[key] = json.RawMessage("0")
		}
	}
	if cached && fields["cached_tokens"] == nil {
		fields["cached_tokens"] = json.RawMessage("0")
	}
	return json.Marshal(fields)
}

func (d *ChatTokenDetails) UnmarshalJSON(data []byte) error {
	type alias ChatTokenDetails
	var value alias
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	*d = ChatTokenDetails(value)
	d.presentFields, d.CachedTokensPresent = tokenDetailPresence(data)
	return nil
}

func (d *ResponsesOutputTokensDetails) UnmarshalJSON(data []byte) error {
	type alias ResponsesOutputTokensDetails
	var value alias
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	*d = ResponsesOutputTokensDetails(value)
	d.presentFields, _ = tokenDetailPresence(data)
	return nil
}

func (d ResponsesOutputTokensDetails) MarshalJSON() ([]byte, error) {
	type alias ResponsesOutputTokensDetails
	return marshalTokenDetailPresence(alias(d), d.presentFields, false)
}

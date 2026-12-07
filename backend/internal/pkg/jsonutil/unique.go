package jsonutil

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
)

// HasUniqueJSONMembers reports whether body is exactly one valid JSON value
// and every object in it has unique member names.
func HasUniqueJSONMembers(body []byte) bool {
	return HasUniqueJSONMembersWithin(body, len(body))
}

// HasUniqueJSONMembersWithin also bounds the number of tokens visited.
func HasUniqueJSONMembersWithin(body []byte, tokens int) bool {
	decoder := json.NewDecoder(bytes.NewReader(body))
	if !consumeUniqueJSONValue(decoder, &tokens) {
		return false
	}
	_, err := decoder.Token()
	return err == io.EOF
}

func consumeUniqueJSONValue(decoder *json.Decoder, tokens *int) bool {
	token, err := nextToken(decoder, tokens)
	if err != nil {
		return false
	}
	delim, ok := token.(json.Delim)
	if !ok {
		return true
	}
	switch delim {
	case '{':
		members := map[string]struct{}{}
		for decoder.More() {
			keyToken, err := nextToken(decoder, tokens)
			if err != nil {
				return false
			}
			key, ok := keyToken.(string)
			if !ok {
				return false
			}
			if _, exists := members[key]; exists {
				return false
			}
			members[key] = struct{}{}
			if !consumeUniqueJSONValue(decoder, tokens) {
				return false
			}
		}
		end, err := nextToken(decoder, tokens)
		return err == nil && end == json.Delim('}')
	case '[':
		for decoder.More() {
			if !consumeUniqueJSONValue(decoder, tokens) {
				return false
			}
		}
		end, err := nextToken(decoder, tokens)
		return err == nil && end == json.Delim(']')
	default:
		return false
	}
}

var errJSONTokenLimit = errors.New("JSON token limit exceeded")

func nextToken(decoder *json.Decoder, tokens *int) (json.Token, error) {
	if *tokens <= 0 {
		return nil, errJSONTokenLimit
	}
	*tokens--
	return decoder.Token()
}

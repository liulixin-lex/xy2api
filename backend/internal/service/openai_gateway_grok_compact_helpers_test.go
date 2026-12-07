//go:build unit

package service

func convertGrokResponseToOpenAICompact(body []byte) ([]byte, error) {
	response, err := decodeGrokCompactResponse(body)
	if err != nil {
		return nil, err
	}
	return buildGrokCompactResult(response)
}

func buildGrokCompactResult(response map[string]any) ([]byte, error) {
	return encodeGrokCompactResult(response, false, nil)
}

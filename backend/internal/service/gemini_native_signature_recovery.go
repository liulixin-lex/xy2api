package service

import (
	"strings"

	"github.com/tidwall/gjson"
)

func filterGeminiNativeEmptyParts(body []byte) []byte {
	// Gemini rejects empty parts.
	if filteredBody, err := filterEmptyPartsFromGeminiRequest(body); err == nil {
		return filteredBody
	}
	return body
}

// A missing sticky binding says nothing about a provider signature's validity.
// Only a native request rejection naming the thought signature permits this
// same-account repair. Authentication signatures never trigger it.
func rejectedGeminiNativeSignatureRepair(body, baselineBody, rejection []byte) (repaired, baselineRepaired []byte, retry bool) {
	message := gjson.GetBytes(rejection, "error.message").String()
	if message == "" {
		message = gjson.GetBytes(rejection, "response.error.message").String()
	}
	message = strings.ToLower(message)
	if !strings.Contains(message, "thought signature") && !strings.Contains(message, "thought_signature") && !strings.Contains(message, "thoughtsignature") {
		return body, baselineBody, false
	}
	return repairGeminiPartSignaturesAfterRejection(body, baselineBody)
}

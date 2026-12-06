package service

import (
	"regexp"
	"strings"
)

type ChannelMonitorV2ErrorInput struct {
	ErrorType          string
	ErrorOwner         string
	ErrorSource        string
	StatusCode         int
	UpstreamStatusCode int
	Message            string
}

// ClassifyChannelMonitorV2Error is deliberately ordered. Once rows are stored
// with a taxonomy version, changing this order requires a new version.
func ClassifyChannelMonitorV2Error(input ChannelMonitorV2ErrorInput) string {
	return classifyChannelMonitorV2Error(input, channelMonitorV2ContainsAny)
}

func classifyChannelMonitorV2Error(input ChannelMonitorV2ErrorInput, containsAny func(string, ...string) bool) string {
	errorType := strings.ToLower(strings.TrimSpace(input.ErrorType))
	owner := strings.ToLower(strings.TrimSpace(input.ErrorOwner))
	text := strings.ToLower(strings.Join([]string{input.ErrorType, input.ErrorSource, input.Message}, " "))

	if errorType == "cyber_policy" || containsAny(text, "content policy", "content_policy", "safety policy", "moderation", "blocked keyword") {
		return "content_policy"
	}
	if input.StatusCode == 401 || input.UpstreamStatusCode == 401 || containsAny(text, "unauthorized", "invalid api key", "invalid_api_key", "authentication", "api_key_disabled") {
		return "authentication"
	}
	if containsAny(text, "context window", "context length", "maximum prompt length", "too many tokens", "max_tokens") {
		return "context_limit"
	}
	if containsAny(text, "failed to deserialize", "missing required parameter", "invalid request", "invalid_request", "tool_choice") {
		return "invalid_request"
	}
	if containsAny(text, "does not support the requested model", "not supported by any configured account", "model not supported", "unsupported model") {
		return "model_unsupported"
	}
	if containsAny(text, "group not allowed", "group_not_allowed", "group access") {
		return "group_access"
	}
	if containsAny(text, "run out of credits", "insufficient balance", "insufficient quota", "subscription", "quota exceeded", "billing hard limit") {
		return "quota_or_balance"
	}
	if containsAny(text, "no available accounts", "no healthy account", "no healthy upstream account", "failover budget exhausted", "account pool") {
		return "account_pool_unavailable"
	}
	if input.StatusCode == 429 || input.UpstreamStatusCode == 429 || containsAny(text, "rate limit", "rate_limit", "high demand", "overloaded", "concurrency limit", "capacity") {
		return "rate_or_capacity"
	}
	if input.StatusCode == 408 || input.StatusCode == 504 || containsAny(text, "timeout", "deadline exceeded", "error code: 524", "gateway time-out", "gateway timeout") {
		return "timeout"
	}
	if containsAny(text, "transport", "stream_read_error", "connection reset", "connection refused", "tls", "http2", "missing terminal event", "unexpected eof") {
		return "transport_or_stream"
	}
	if input.StatusCode == 403 || input.UpstreamStatusCode == 403 {
		return "upstream_forbidden"
	}
	if input.StatusCode == 404 || input.UpstreamStatusCode == 404 {
		return "not_found"
	}
	if input.StatusCode == 499 || containsAny(text, "client cancelled", "client canceled", "context canceled") {
		return "client_cancelled"
	}
	if input.UpstreamStatusCode >= 500 || (owner == "provider" && input.StatusCode >= 500) {
		return "upstream_5xx"
	}
	if input.StatusCode >= 500 || errorType == "internal" || owner == "system" {
		return "internal"
	}
	return "other"
}

func channelMonitorV2ContainsAny(value string, needles ...string) bool {
	for _, needle := range needles {
		if strings.Contains(value, needle) {
			return true
		}
	}
	return false
}

// The old SQL rollup uses LIKE, where "_" matches one character. Keep this
// distinction from the literal Go detail classifier for existing categories.
var channelMonitorV2SQLWildcards = func() map[string]*regexp.Regexp {
	patterns := make(map[string]*regexp.Regexp)
	for _, needle := range []string{
		"content_policy", "invalid_api_key", "api_key_disabled", "max_tokens", "invalid_request",
		"tool_choice", "group_not_allowed", "rate_limit", "stream_read_error",
	} {
		patterns[needle] = regexp.MustCompile("(?s)" + strings.ReplaceAll(needle, "_", "."))
	}
	return patterns
}()

func channelMonitorV2SQLContainsAny(text string, needles ...string) bool {
	for _, needle := range needles {
		if strings.Contains(text, needle) {
			return true
		}
		if pattern := channelMonitorV2SQLWildcards[needle]; pattern != nil && pattern.MatchString(text) {
			return true
		}
	}
	return false
}

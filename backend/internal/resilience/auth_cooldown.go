package resilience

import (
	"strconv"
	"strings"
	"time"
)

// Reason401Cooldown prefixes the temp_unschedulable reason of an API-key
// account that an upstream answered with 401. It is a soft cooldown: relays
// pass on the 401 of an account of their own, which says nothing about the key.
const Reason401Cooldown = "auth:401_cooldown"

// authCooldownSteps are the cooldowns of consecutive 401 rounds. The round
// after the last one is taken as proof that the key no longer works.
var authCooldownSteps = [...]time.Duration{2 * time.Minute, 10 * time.Minute}

// AuthCooldownLimit is the round of 401s that puts the account in error.
const AuthCooldownLimit = len(authCooldownSteps) + 1

// AuthCooldownFor returns the cooldown of a round below AuthCooldownLimit.
func AuthCooldownFor(round int) time.Duration {
	return authCooldownSteps[min(max(round, 1), len(authCooldownSteps))-1]
}

// AuthCooldownReason formats the persisted reason of a round.
func AuthCooldownReason(round int, evidence string) string {
	return Reason401Cooldown + "[round=" + strconv.Itoa(round) + "]: " + truncate(evidence, 200)
}

// AuthCooldownRound returns the round that a reason records, 0 for any other
// reason.
func AuthCooldownRound(reason string) int {
	rest, ok := strings.CutPrefix(strings.TrimSpace(reason), Reason401Cooldown+"[round=")
	if !ok {
		return 0
	}
	digits, _, ok := strings.Cut(rest, "]")
	round, err := strconv.Atoi(digits)
	if !ok || err != nil || round < 1 || round >= AuthCooldownLimit {
		return 0
	}
	return round
}

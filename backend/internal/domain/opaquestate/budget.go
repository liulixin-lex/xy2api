package opaquestate

import (
	"sync"
	"time"
)

// Budget is the wall time one unit of observation work may add to a
// request: everything ingress observes for one request (its census and its
// chain digest), or everything one dispatch observes (its outbound census
// and the location of a rejection it received). The steps of a unit run
// against the same Budget one after another. Each step reads the clock after
// every fixed-size block of work and stops as soon as the budget is spent,
// so the time a unit adds is at most its budget plus one block, whatever the
// size of the body; a step that stopped says so (a partial census, no
// digest, no position) instead of guessing.
//
// A nil Budget has nothing left: every step stops before reading a byte.
type Budget struct {
	mu   sync.Mutex
	left time.Duration
}

// NewBudget returns a budget of limit.
func NewBudget(limit time.Duration) *Budget { return &Budget{left: limit} }

// Left returns the time the budget has left (zero or negative when spent).
func (b *Budget) Left() time.Duration {
	if b == nil {
		return 0
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.left
}

// Clock times one step against a budget. It is used by one goroutine.
type Clock struct {
	b        *Budget
	start    time.Time
	deadline time.Time
	over     bool
}

// Step starts a step with what the budget has left.
func (b *Budget) Step() Clock {
	if b == nil {
		return Clock{over: true}
	}
	now := time.Now()
	left := b.Left()
	return Clock{b: b, start: now, deadline: now.Add(left), over: left <= 0}
}

// Over reads the clock and reports whether the step has used up what the
// budget had left when it started. Once over, it stays over.
func (c *Clock) Over() bool {
	if !c.over && time.Now().After(c.deadline) {
		c.over = true
	}
	return c.over
}

// Done charges the step's elapsed time to its budget.
func (c *Clock) Done() {
	if c.b == nil {
		return
	}
	elapsed := time.Since(c.start)
	c.b.mu.Lock()
	c.b.left -= elapsed
	c.b.mu.Unlock()
}

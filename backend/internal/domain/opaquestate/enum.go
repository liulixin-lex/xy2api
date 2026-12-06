package opaquestate

import (
	"encoding/json"
	"errors"
	"strconv"
)

// enum is the representation shared by every enumerated type. Its only field
// is unexported, so values can only be declared inside this package: a free
// text string can never become an enumerated value.
type enum struct{ name string }

// tag gives every enumerated type its own underlying type. Each type is
// declared as struct{ _ tag[T]; enum }, so Go refuses a conversion between two
// enumerated types (Kind(someFamily) does not compile) and a value of type T
// is always a value declared for T, or its zero value. The field has no size.
type tag[T any] [0]*T

// String returns the wire name ("" for the zero value).
func (e enum) String() string { return e.name }

// IsZero reports whether the value is unset. Fields tagged omitzero use it.
func (e enum) IsZero() bool { return e.name == "" }

var errZeroEnumKey = errors.New("opaquestate: zero enumerated value used as a JSON key")

// MarshalText returns the wire name; it lets enumerated types key JSON maps.
func (e enum) MarshalText() ([]byte, error) {
	if e.name == "" {
		return nil, errZeroEnumKey
	}
	return []byte(e.name), nil
}

// MarshalJSON writes the wire name, or null for the zero value.
func (e enum) MarshalJSON() ([]byte, error) {
	if e.name == "" {
		return []byte("null"), nil
	}
	return json.Marshal(e.name)
}

// enumValue is satisfied by every enumerated type of this package.
type enumValue interface {
	comparable
	String() string
}

// registry holds the declared values of one enumerated type in declaration
// order. Declaring two values with the same name panics at start-up.
type registry[T enumValue] struct {
	all   []T
	index map[string]int
}

func newRegistry[T enumValue](values ...T) registry[T] {
	r := registry[T]{all: values, index: make(map[string]int, len(values))}
	for i, v := range values {
		name := v.String()
		if name == "" {
			panic("opaquestate: enumerated value without a name")
		}
		if _, dup := r.index[name]; dup {
			panic("opaquestate: duplicate enumerated value " + name)
		}
		r.index[name] = i
	}
	return r
}

func (r registry[T]) parse(name string) (T, bool) {
	if i, ok := r.index[name]; ok {
		return r.all[i], true
	}
	var zero T
	return zero, false
}

// ordinal returns the declaration index of v, or -1 for the zero value.
func (r registry[T]) ordinal(v T) int {
	if i, ok := r.index[v.String()]; ok {
		return i
	}
	return -1
}

func (r registry[T]) valid(v T) bool { return r.ordinal(v) >= 0 }

func (r registry[T]) list() []T { return append([]T(nil), r.all...) }

func (r registry[T]) names() []string {
	out := make([]string, len(r.all))
	for i, v := range r.all {
		out[i] = v.String()
	}
	return out
}

// MaxCount caps every count of a record (each category at most 65,535).
// Reaching the cap marks the record truncated.
const MaxCount = 65535

// maxCountKeys bounds the number of values of a countable type.
const maxCountKeys = 32

// countable is an enumerated type that can key Counts.
type countable interface {
	enumValue
	ordinal() int
	countKeys() []string
}

// Counts is a bounded count per value of an enumerated type. The zero value is
// empty and ready to use; it is a plain value, so copies never share state.
type Counts[T countable] struct {
	v         [maxCountKeys]uint32
	saturated bool
}

// Add adds n (n <= 0 is ignored) and saturates at MaxCount.
func (c *Counts[T]) Add(key T, n int) {
	i := key.ordinal()
	if c == nil || i < 0 || i >= maxCountKeys || n <= 0 {
		return
	}
	sum := uint64(c.v[i]) + uint64(n)
	if sum > MaxCount {
		sum = MaxCount
		c.saturated = true
	}
	c.v[i] = uint32(sum)
}

// Merge adds every count of o, saturating at MaxCount.
func (c *Counts[T]) Merge(o Counts[T]) {
	if c == nil {
		return
	}
	for i, n := range o.v {
		sum := uint64(c.v[i]) + uint64(n)
		if sum > MaxCount {
			sum = MaxCount
			c.saturated = true
		}
		c.v[i] = uint32(sum)
	}
	c.saturated = c.saturated || o.saturated
}

// Get returns the count of key.
func (c Counts[T]) Get(key T) int {
	i := key.ordinal()
	if i < 0 || i >= maxCountKeys {
		return 0
	}
	return int(c.v[i])
}

// Total returns the sum of all counts.
func (c Counts[T]) Total() int {
	total := 0
	for _, n := range c.v {
		total += int(n)
	}
	return total
}

// IsZero reports whether every count is zero.
func (c Counts[T]) IsZero() bool { return c.v == [maxCountKeys]uint32{} }

// Saturated reports whether an Add was capped at MaxCount.
func (c Counts[T]) Saturated() bool { return c.saturated }

// MarshalJSON writes the non-zero counts as an object in declaration order.
func (c Counts[T]) MarshalJSON() ([]byte, error) {
	var zero T
	keys := zero.countKeys()
	out := []byte{'{'}
	for i, name := range keys {
		if i >= maxCountKeys || c.v[i] == 0 {
			continue
		}
		if len(out) > 1 {
			out = append(out, ',')
		}
		out = strconv.AppendQuote(out, name)
		out = append(out, ':')
		out = strconv.AppendUint(out, uint64(c.v[i]), 10)
	}
	return append(out, '}'), nil
}

// SeqRef refers to a dispatch by its sequence number; 0 means none and is
// written as null.
type SeqRef int

// MarshalJSON writes the number, or null for 0.
func (s SeqRef) MarshalJSON() ([]byte, error) {
	if s <= 0 {
		return []byte("null"), nil
	}
	return []byte(strconv.Itoa(int(s))), nil
}

// ActionID identifies an action within one record ("a1", "a2", ...). The
// recorder assigns it; 0 means none and is written as null.
type ActionID int

// String returns the wire form ("" for 0).
func (a ActionID) String() string {
	if a <= 0 {
		return ""
	}
	return "a" + strconv.Itoa(int(a))
}

// MarshalJSON writes "a<n>", or null for 0.
func (a ActionID) MarshalJSON() ([]byte, error) {
	if a <= 0 {
		return []byte("null"), nil
	}
	return json.Marshal(a.String())
}

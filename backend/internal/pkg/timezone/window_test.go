package timezone

import (
	"errors"
	"testing"
	"time"
)

func TestParseQueryWindowRejectsOutOfRangeOffsets(t *testing.T) {
	const good = "2026-12-03T10:15:00Z"
	for _, raw := range []string{
		"2026-12-02T10:15:00+24:00", // time.Parse accepts it
		"2026-12-02T10:15:00+00:60", // time.Parse reads it as +01:00
		"2026-12-02T10:15:00-24:00",
		"2026-12-02T10:15:00+23:60",
		"2026-12-02T10:15:00.5+24:00",
	} {
		if _, _, err := ParseQueryWindow(raw, good, ""); !errors.Is(err, ErrWindowStartFormat) {
			t.Errorf("start %q: got %v, want ErrWindowStartFormat", raw, err)
		}
		if _, _, err := ParseQueryWindow("2026-12-01T10:15:00Z", raw, ""); !errors.Is(err, ErrWindowEndFormat) {
			t.Errorf("end %q: got %v, want ErrWindowEndFormat", raw, err)
		}
	}
}

// Round 17 review: time.Parse is looser than RFC 3339 (a one-digit hour, a comma before the fraction); either bound in
// such a form is refused, before time.Parse reads it.
func TestParseQueryWindowRejectsMalformedRFC3339(t *testing.T) {
	const goodStart, goodEnd = "2026-12-01T10:15:00Z", "2026-12-03T10:15:00Z"
	for _, raw := range []string{
		"2026-12-02T1:15:00Z",    // one-digit hour (time.Parse accepts it)
		"2026-12-02T10:15:00,5Z", // comma fractional separator (time.Parse accepts it)
		"2026-12-02T10:15:00,5+08:00",
		"2026-12-02T10:5:00Z",      // one-digit minute
		"2026-12-02T10:15:0Z",      // one-digit second
		"2026-12-2T10:15:00Z",      // one-digit day
		"2026-12-02T10:15:00.Z",    // a separator with no fraction digits
		"2026-12-02T10:15:00+8:00", // one-digit offset hour
		"2026-12-02T10:15:00+0800", // offset without a colon
		"2026-12-02 10:15:00Z",     // a space for the T
		"2026-12-02T10:15:00",      // no offset
		"２０２６-12-02T10:15:00Z",     // non-ASCII digits
		"2026-12-02T10:15:00Zjunk",
	} {
		if _, _, err := ParseQueryWindow(raw, goodEnd, ""); !errors.Is(err, ErrWindowStartFormat) {
			t.Errorf("start %q: got %v, want ErrWindowStartFormat", raw, err)
		}
		if _, _, err := ParseQueryWindow(goodStart, raw, ""); !errors.Is(err, ErrWindowEndFormat) {
			t.Errorf("end %q: got %v, want ErrWindowEndFormat", raw, err)
		}
	}
	// Field ranges are still time.Parse's to check.
	for _, raw := range []string{"2026-13-02T10:15:00Z", "2026-12-02T25:15:00Z", "2026-02-30T10:15:00Z"} {
		if _, _, err := ParseQueryWindow(raw, goodEnd, ""); !errors.Is(err, ErrWindowStartFormat) {
			t.Errorf("start %q: got %v, want ErrWindowStartFormat", raw, err)
		}
	}
	// What the pages send (toISOString) and every other strict form still reads; surrounding spaces are trimmed first.
	for _, raw := range []string{"2026-12-02T10:15:00.000Z", "2026-12-02T10:15:00.5+08:00", "2026-12-02T10:15:00-09:30", " 2026-12-02T10:15:00Z "} {
		if _, _, err := ParseQueryWindow(raw, goodEnd, ""); err != nil {
			t.Errorf("start %q: unexpected error %v", raw, err)
		}
	}
}

func TestParseQueryWindowAcceptsInRangeOffsets(t *testing.T) {
	for _, pair := range [][2]string{
		{"2026-12-02T10:15:00+23:59", "2026-12-03T10:15:00-23:59"},
		{"2026-12-02T10:15:00+00:00", "2026-12-03T10:15:00Z"},
		{"2026-12-02T10:15:00.123+05:30", "2026-12-03T10:15:00.123456789-09:30"},
		{"2026-12-02T10:15:00+14:00", "2026-12-03T10:15:00Z"},
	} {
		start, end, err := ParseQueryWindow(pair[0], pair[1], "UTC")
		if err != nil || start == nil || end == nil {
			t.Fatalf("%v: unexpected error %v", pair, err)
		}
		want, _ := time.Parse(time.RFC3339Nano, pair[0])
		if !start.Equal(want) {
			t.Errorf("%v: start %v, want %v", pair, start, want)
		}
	}
}

func TestInclusiveEndDate(t *testing.T) {
	shanghai, _ := time.LoadLocation("Asia/Shanghai")
	madrid, _ := time.LoadLocation("Europe/Madrid")
	cases := []struct {
		name string
		end  time.Time
		want string
	}{
		// A date range ends at the start of the day after end_date.
		{"date range", time.Date(2026, 12, 4, 0, 0, 0, 0, shanghai), "2026-12-03"},
		// The day before is 23 hours long (spring forward): end - 24h landed on the 28th.
		{"date range after a 23-hour day", time.Date(2026, 3, 30, 0, 0, 0, 0, madrid), "2026-03-29"},
		// A window shorter than a day: end - 24h was the day before the start.
		{"short window", time.Date(2026, 12, 3, 1, 0, 0, 0, shanghai), "2026-12-03"},
		{"rolling 24 hours", time.Date(2026, 12, 3, 10, 15, 7, 0, shanghai), "2026-12-03"},
	}
	for _, tc := range cases {
		if got := InclusiveEndDate(tc.end); got != tc.want {
			t.Errorf("%s: got %s, want %s", tc.name, got, tc.want)
		}
	}
}

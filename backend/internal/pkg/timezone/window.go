package timezone

import (
	"regexp"
	"strings"
	"time"
)

// WindowError is ParseQueryWindow's error: its message is safe to return to the client as it is.
type WindowError string

func (e WindowError) Error() string { return string(e) }

const (
	ErrWindowStartFormat WindowError = "Invalid start_time format, use RFC3339 (e.g. 2026-12-03T10:15:00+08:00)"
	ErrWindowEndFormat   WindowError = "Invalid end_time format, use RFC3339 (e.g. 2026-12-03T10:15:00Z)"
	ErrWindowPair        WindowError = "start_time and end_time must be given together"
	ErrWindowOrder       WindowError = "end_time must be after start_time"
)

// ParseQueryWindow reads the optional start_time / end_time pair that the usage read endpoints take beside
// start_date / end_date: two RFC3339 instants (fractional seconds allowed) for the half-open window
// [start_time, end_time), e.g. the usage pages' rolling "last 24 hours". When given they take precedence over the dates.
//
// Neither given: (nil, nil, nil), and the caller reads its date parameters as before. One alone, a value that is not
// RFC3339, or an end_time not after start_time: an error (see the Err* values). The instants come back in the user's
// timezone (as the date parameters do), so a date derived from them reads in the user's calendar.
func ParseQueryWindow(startRaw, endRaw, userTZ string) (*time.Time, *time.Time, error) {
	startRaw = strings.TrimSpace(startRaw)
	endRaw = strings.TrimSpace(endRaw)
	if startRaw == "" && endRaw == "" {
		return nil, nil, nil
	}
	if startRaw == "" || endRaw == "" {
		return nil, nil, ErrWindowPair
	}
	if !validRFC3339(startRaw) {
		return nil, nil, ErrWindowStartFormat
	}
	start, err := time.Parse(time.RFC3339Nano, startRaw)
	if err != nil {
		return nil, nil, ErrWindowStartFormat
	}
	if !validRFC3339(endRaw) {
		return nil, nil, ErrWindowEndFormat
	}
	end, err := time.Parse(time.RFC3339Nano, endRaw)
	if err != nil {
		return nil, nil, ErrWindowEndFormat
	}
	if !end.After(start) {
		return nil, nil, ErrWindowOrder
	}
	loc := Location()
	if userTZ != "" {
		if userLoc, err := time.LoadLocation(userTZ); err == nil {
			loc = userLoc
		}
	}
	start, end = start.In(loc), end.In(loc)
	return &start, &end, nil
}

// rfc3339Syntax is RFC 3339 §5.6's date-time, digit for digit: a four-digit year, two-digit month, day, hour, minute and
// second, an optional "." and one or more fraction digits, then "Z" or ±hh:mm. time.Parse is looser than the layout it
// is given: it takes a one-digit hour ("T1:15:00Z") and a comma before the fraction ("10:15:00,5Z").
var rfc3339Syntax = regexp.MustCompile(`^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?(?:Z|[+-][0-9]{2}:[0-9]{2})$`)

// validRFC3339 checks a raw bound's syntax before time.Parse reads it (which then checks the field ranges, e.g. month 13
// or hour 25): the exact RFC 3339 layout above, with an offset of hh 00–23 and mm 00–59 (§5.6). time.Parse itself lets
// "+24:00" and "+00:60" through.
func validRFC3339(raw string) bool {
	if !rfc3339Syntax.MatchString(raw) {
		return false
	}
	if strings.HasSuffix(raw, "Z") {
		return true
	}
	offset := raw[len(raw)-6:]
	hh, mm := offset[1:3], offset[4:6]
	return hh <= "23" && mm <= "59"
}

// InclusiveEndDate is the calendar date (YYYY-MM-DD, in end's own location: the request's timezone) of the last instant
// of a half-open range that ends at end. For a date range (end is the start of the day after end_date) it is end_date,
// on DST days too; for a start_time / end_time window it is the date the window's end falls on, so it is never before
// the start's date (end.Add(-24 * time.Hour) was, for a window shorter than a day).
func InclusiveEndDate(end time.Time) string {
	return end.Add(-time.Nanosecond).Format("2006-01-02")
}

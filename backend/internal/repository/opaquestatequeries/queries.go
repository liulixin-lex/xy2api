// Package opaquestatequeries holds the read-only reporting queries over the
// opaque-state observation record (usage_logs.opaque_state and
// gateway_unbilled_requests.opaque_state, plus the ops error table for the
// historical series). Each file is one PostgreSQL statement; run it inside a
// read-only transaction. Parameters: $1 window start and $2 window end
// (timestamptz, half-open); the logical-turn query takes $3, the largest gap
// in seconds between two requests of one chain.
//
// Robustness: every JSON access is type-guarded (jsonb_typeof before a
// cast, an element walk or a key walk), so any legal record, with missing
// fields, nulls, empty or scalar values, is read and never fails a query.
// Each query counts a gateway request once (a usage row wins over an
// unbilled row of the same request).
//
// Cost: every query bounds both tables by created_at in the window, which
// the existing created_at indexes of usage_logs, gateway_unbilled_requests
// and ops_error_logs serve. There is no index on opaque_state: a query reads
// and parses every record of the window, and b14_logical_turns also sorts
// the window's chains (by API key, session and body digest). They are meant
// for bounded windows (hours to a day) or offline analysis on a replica; an
// expression index on the record (for example on the final outcome) would be
// a separate migration and is not part of this package.
//
// The queries are kept as files so operators can run them unchanged with
// psql and so the unit tests run exactly the same text against synthetic
// rows.
package opaquestatequeries

import (
	"embed"
	"sort"
	"strings"
)

//go:embed *.sql
var files embed.FS

// Names lists the query names (file names without .sql), sorted.
func Names() []string {
	entries, _ := files.ReadDir(".")
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, strings.TrimSuffix(e.Name(), ".sql"))
	}
	sort.Strings(names)
	return names
}

// Get returns the text of query name, or "" when there is none.
func Get(name string) string {
	raw, err := files.ReadFile(name + ".sql")
	if err != nil {
		return ""
	}
	return string(raw)
}

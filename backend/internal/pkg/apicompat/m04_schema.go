package apicompat

import (
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

var errJSONBudget = errors.New("invalid or oversized JSON tool value")

const maxSchemaWork = 65536

// Token decoding keeps exact decimals and detects duplicate keys at every level.
func parseDeliveryJSON(raw string) (any, error) {
	if len(raw) > maxDeliveryBytes || !utf8.ValidString(raw) {
		return nil, errJSONBudget
	}
	dec := json.NewDecoder(strings.NewReader(raw))
	dec.UseNumber()
	nodes := 0
	var read func(int) (any, error)
	read = func(depth int) (any, error) {
		nodes++
		if depth > 64 || nodes > maxSchemaWork {
			return nil, errJSONBudget
		}
		t, err := dec.Token()
		if err != nil {
			return nil, errJSONBudget
		}
		switch t {
		case json.Delim('{'):
			o := map[string]any{}
			for dec.More() {
				k, err := dec.Token()
				key, ok := k.(string)
				if err != nil || !ok {
					return nil, errJSONBudget
				}
				if _, ok = o[key]; ok {
					return nil, errJSONBudget
				}
				o[key], err = read(depth + 1)
				if err != nil {
					return nil, err
				}
			}
			end, err := dec.Token()
			if end != json.Delim('}') || err != nil {
				return nil, errJSONBudget
			}
			return o, nil
		case json.Delim('['):
			var a []any
			for dec.More() {
				v, err := read(depth + 1)
				if err != nil {
					return nil, err
				}
				a = append(a, v)
			}
			end, err := dec.Token()
			if end != json.Delim(']') || err != nil {
				return nil, errJSONBudget
			}
			return a, nil
		default:
			return t, nil
		}
	}
	v, err := read(0)
	if err != nil {
		return nil, err
	}
	if _, err = dec.Token(); err != io.EOF {
		return nil, errJSONBudget
	}
	return v, nil
}

func validateCustomCarrier(raw string) error {
	if len(raw) > maxDeliveryBytes {
		return errJSONBudget
	}
	// Raw custom text is opaque. Only a JSON object with an input member
	// represents the reversible wrapper. Inspect its first key even if truncated.
	trimmed := strings.TrimSpace(raw)
	if !strings.HasPrefix(trimmed, "{") {
		return nil
	}
	dec := json.NewDecoder(strings.NewReader(trimmed))
	_, _ = dec.Token()
	first, _ := dec.Token()
	var fields map[string]json.RawMessage
	if json.Unmarshal([]byte(trimmed), &fields) != nil {
		if first == "input" {
			return deliveryError("arguments", "incomplete custom input wrapper")
		}
		return nil
	}
	if _, ok := fields["input"]; !ok {
		return nil
	}
	value, err := parseDeliveryJSON(trimmed)
	if err != nil {
		return deliveryError("arguments", "ambiguous custom input wrapper")
	}
	if _, ok := value.(map[string]any)["input"].(string); !ok {
		return deliveryError("arguments", "expected custom input string")
	}
	return nil
}

// ToolDeliverySchema supports a bounded subset of the source JSON Schema.
// Unsupported assertions require another route before the request is sent.
type ToolDeliverySchema struct {
	allow                 *bool
	types                 map[string]bool
	properties            map[string]*ToolDeliverySchema
	required              []string
	additional, items     *ToolDeliverySchema
	groups                map[string][]*ToolDeliverySchema
	constants, enumValues []any
	pattern               *regexp.Regexp
	limits                map[string]int
	numbers               map[string]*big.Rat
}

func schemaUnsupported() error {
	return gatewayUnsupportedConversion("tools.parameters", "unsupported source schema or validation budget")
}
func CompileToolDeliverySchema(raw json.RawMessage) (*ToolDeliverySchema, error) {
	if len(raw) > 64<<10 {
		return nil, schemaUnsupported()
	}
	value, err := parseDeliveryJSON(string(raw))
	if err != nil {
		return nil, schemaUnsupported()
	}
	count := 0
	var compile func(any, int) (*ToolDeliverySchema, error)
	compile = func(value any, depth int) (*ToolDeliverySchema, error) {
		count++
		if depth > 24 || count > 512 {
			return nil, schemaUnsupported()
		}
		s := &ToolDeliverySchema{groups: map[string][]*ToolDeliverySchema{}, numbers: map[string]*big.Rat{}, limits: map[string]int{}}
		if b, ok := value.(bool); ok {
			s.allow = &b
			return s, nil
		}
		obj, ok := value.(map[string]any)
		if !ok {
			return nil, schemaUnsupported()
		}
		for k, v := range obj {
			switch k {
			case "title", "description", "default", "examples", "$comment", "deprecated", "readOnly", "writeOnly":
			case "$schema":
				if v != "https://json-schema.org/draft/2020-12/schema" {
					return nil, schemaUnsupported()
				}
			case "type":
				list, ok := v.([]any)
				if !ok {
					list = []any{v}
				}
				if len(list) == 0 {
					return nil, schemaUnsupported()
				}
				s.types = map[string]bool{}
				for _, t := range list {
					n, ok := t.(string)
					if !ok {
						return nil, schemaUnsupported()
					}
					switch n {
					case "object", "array", "integer", "number", "string", "boolean", "null":
						s.types[n] = true
					default:
						return nil, schemaUnsupported()
					}
				}
			case "properties":
				props, ok := v.(map[string]any)
				if !ok {
					return nil, schemaUnsupported()
				}
				s.properties = map[string]*ToolDeliverySchema{}
				for name, p := range props {
					child, e := compile(p, depth+1)
					if e != nil {
						return nil, e
					}
					s.properties[name] = child
				}
			case "additionalProperties", "items":
				child, e := compile(v, depth+1)
				if e != nil {
					return nil, e
				}
				if k == "items" {
					s.items = child
				} else {
					s.additional = child
				}
			case "required":
				list, ok := v.([]any)
				if !ok {
					return nil, schemaUnsupported()
				}
				for _, x := range list {
					n, ok := x.(string)
					if !ok {
						return nil, schemaUnsupported()
					}
					s.required = append(s.required, n)
				}
			case "allOf", "oneOf", "anyOf":
				a, ok := v.([]any)
				if !ok || len(a) == 0 {
					return nil, schemaUnsupported()
				}
				for _, x := range a {
					child, e := compile(x, depth+1)
					if e != nil {
						return nil, e
					}
					s.groups[k] = append(s.groups[k], child)
				}
			case "const":
				s.constants = append(s.constants, v)
			case "enum":
				a, ok := v.([]any)
				if !ok || len(a) == 0 {
					return nil, schemaUnsupported()
				}
				s.enumValues = a
			case "pattern":
				p, ok := v.(string)
				if !ok || !portableToolPattern(p) {
					return nil, schemaUnsupported()
				}
				s.pattern, err = regexp.Compile(p)
				if err != nil {
					return nil, schemaUnsupported()
				}
			case "minLength", "maxLength", "minItems", "maxItems", "minProperties", "maxProperties":
				n, ok := v.(json.Number)
				if !ok {
					return nil, schemaUnsupported()
				}
				i, e := n.Int64()
				if e != nil || i < 0 || i > 1<<31 {
					return nil, schemaUnsupported()
				}
				s.limits[k] = int(i)
			case "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf":
				n, ok := v.(json.Number)
				if !ok {
					return nil, schemaUnsupported()
				}
				rat := boundedRat(n)
				if rat == nil || k == "multipleOf" && rat.Sign() <= 0 {
					return nil, schemaUnsupported()
				}
				s.numbers[k] = rat
			default:
				return nil, schemaUnsupported()
			}
		}
		return s, nil
	}
	return compile(value, 0)
}

// Use the intersection of RE2 and ECMAScript. Exclude wildcard and Unicode
// shorthand classes whose line terminator or character semantics differ.
func portableToolPattern(p string) bool {
	if len(p) > 512 || strings.Contains(p, "(?") || strings.Contains(p, "[:") {
		return false
	}
	inClass := false
	for i := 0; i < len(p); i++ {
		switch p[i] {
		case '\\':
			i++
			if i == len(p) || !strings.ContainsRune("\\/[]{}().^$|?*+-dDwWnrt", rune(p[i])) {
				return false
			}
		case '[':
			if inClass {
				return false
			}
			inClass = true
		case ']':
			inClass = false
		case '.':
			if !inClass {
				return false
			}
		}
	}
	return !inClass
}

func boundedRat(n json.Number) *big.Rat {
	str := n.String()
	if len(str) > 256 {
		return nil
	}
	if p := strings.IndexAny(str, "eE"); p >= 0 {
		exp, e := strconv.Atoi(str[p+1:])
		if e != nil || exp < -512 || exp > 512 {
			return nil
		}
	}
	r, ok := new(big.Rat).SetString(str)
	if !ok {
		return nil
	}
	return r
}

func schemaLength(limits map[string]int, low, high string, n int) bool {
	min, ok := limits[low]
	if ok && n < min {
		return false
	}
	max, ok := limits[high]
	return !ok || n <= max
}

func (s *ToolDeliverySchema) validate(v any) error {
	budget := maxSchemaWork
	valid, err := s.matches(v, &budget)
	if err != nil {
		return err
	}
	if !valid {
		return deliveryError("arguments", "source tool schema mismatch")
	}
	return nil
}

func chargeSchema(b *int, n int) error {
	*b -= n
	if *b < 0 {
		return deliveryError("arguments", "source schema evaluation budget exceeded")
	}
	return nil
}

func equalToolJSON(a, b any, work *int) (bool, error) {
	if err := chargeSchema(work, 1); err != nil {
		return false, err
	}
	switch x := a.(type) {
	case json.Number:
		y, ok := b.(json.Number)
		if !ok {
			return false, nil
		}
		if err := chargeSchema(work, (len(x)+len(y))/16); err != nil {
			return false, err
		}
		return normalizeCatalogNumbers(x) == normalizeCatalogNumbers(y), nil
	case []any:
		y, ok := b.([]any)
		if !ok || len(x) != len(y) {
			return false, nil
		}
		for i, z := range x {
			ok, err := equalToolJSON(z, y[i], work)
			if !ok || err != nil {
				return ok, err
			}
		}
		return true, nil
	case map[string]any:
		y, ok := b.(map[string]any)
		if !ok || len(x) != len(y) {
			return false, nil
		}
		for k, z := range x {
			other, exists := y[k]
			if !exists {
				return false, nil
			}
			ok, err := equalToolJSON(z, other, work)
			if !ok || err != nil {
				return ok, err
			}
		}
		return true, nil
	case string:
		y, ok := b.(string)
		if !ok {
			return false, nil
		}
		if err := chargeSchema(work, min(len(x), len(y))/32); err != nil {
			return false, err
		}
		return x == y, nil
	default:
		return a == b, nil
	}
}

func (s *ToolDeliverySchema) matches(v any, work *int) (bool, error) {
	if err := chargeSchema(work, 1); err != nil {
		return false, err
	}
	if s.allow != nil {
		return *s.allow, nil
	}
	kind := "null"
	switch x := v.(type) {
	case map[string]any:
		kind = "object"
		if !schemaLength(s.limits, "minProperties", "maxProperties", len(x)) {
			return false, nil
		}
		for _, key := range s.required {
			if err := chargeSchema(work, 1); err != nil {
				return false, err
			}
			if _, ok := x[key]; !ok {
				return false, nil
			}
		}
		if len(s.properties) > 0 || s.additional != nil {
			for k, v := range x {
				if err := chargeSchema(work, 1); err != nil {
					return false, err
				}
				child := s.properties[k]
				if child == nil {
					child = s.additional
				}
				if child != nil {
					ok, e := child.matches(v, work)
					if !ok || e != nil {
						return ok, e
					}
				}
			}
		}
	case []any:
		kind = "array"
		if !schemaLength(s.limits, "minItems", "maxItems", len(x)) {
			return false, nil
		}
		if s.items != nil {
			for _, v := range x {
				ok, e := s.items.matches(v, work)
				if !ok || e != nil {
					return ok, e
				}
			}
		}
	case string:
		kind = "string"
		if err := chargeSchema(work, len(x)/32); err != nil {
			return false, err
		}
		if !schemaLength(s.limits, "minLength", "maxLength", utf8.RuneCountInString(x)) {
			return false, nil
		}
		if s.pattern != nil {
			if err := chargeSchema(work, (1+len(x)/16)*(1+len(s.pattern.String())/8)); err != nil {
				return false, err
			}
			if !s.pattern.MatchString(x) {
				return false, nil
			}
		}
	case json.Number:
		kind = "number"
		if len(s.numbers) > 0 || s.types["integer"] && !s.types["number"] {
			n := boundedRat(x)
			if n == nil {
				return false, deliveryError("arguments", "numeric validation budget exceeded")
			}
			if s.types["integer"] && n.IsInt() {
				kind = "integer"
			}
			for k, z := range s.numbers {
				d := n.Cmp(z)
				if k == "minimum" && d < 0 || k == "maximum" && d > 0 || k == "exclusiveMinimum" && d <= 0 || k == "exclusiveMaximum" && d >= 0 || k == "multipleOf" && !new(big.Rat).Quo(n, z).IsInt() {
					return false, nil
				}
			}
		}
	case bool:
		kind = "boolean"
	}
	if s.types != nil && !s.types[kind] && (kind != "integer" || !s.types["number"]) {
		return false, nil
	}
	for _, c := range s.constants {
		ok, e := equalToolJSON(c, v, work)
		if !ok || e != nil {
			return ok, e
		}
	}
	if s.enumValues != nil {
		found := false
		for _, c := range s.enumValues {
			ok, e := equalToolJSON(c, v, work)
			if e != nil {
				return false, e
			}
			if ok {
				found = true
				break
			}
		}
		if !found {
			return false, nil
		}
	}
	for k, list := range s.groups {
		matches := 0
		for _, branch := range list {
			ok, e := branch.matches(v, work)
			if e != nil {
				return false, e
			}
			if ok {
				matches++
			}
			if k == "allOf" && !ok || k == "oneOf" && matches > 1 {
				return false, nil
			}
			if k == "anyOf" && ok {
				break
			}
		}
		if (k == "anyOf" || k == "oneOf") && matches == 0 {
			return false, nil
		}
	}
	return true, nil
}

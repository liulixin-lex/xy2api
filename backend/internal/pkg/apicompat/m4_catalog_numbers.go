package apicompat

import (
	"encoding/json"
	"strconv"
	"strings"
)

// JSON numbers have a finite decimal significand. Keep its exponent in decimal
// too: comparison is linear in the token length even for enormous exponents.
type catalogDecimal struct{ digits, exponent string }

func normalizeCatalogNumbers(v any) any {
	switch x := v.(type) {
	case map[string]any:
		for k, child := range x {
			x[k] = normalizeCatalogNumbers(child)
		}
	case []any:
		for i, child := range x {
			x[i] = normalizeCatalogNumbers(child)
		}
	case json.Number:
		s := x.String()
		sign := ""
		if s[0] == '-' {
			sign, s = "-", s[1:]
		}
		exp := "0"
		if i := strings.IndexAny(s, "eE"); i >= 0 {
			s, exp = s[:i], s[i+1:]
		}
		shift := 0
		if i := strings.IndexByte(s, '.'); i >= 0 {
			shift = -(len(s) - i - 1)
			s = s[:i] + s[i+1:]
		}
		s = strings.TrimLeft(s, "0")
		if s == "" {
			return catalogDecimal{}
		}
		digits := strings.TrimRight(s, "0")
		shift += len(s) - len(digits)
		return catalogDecimal{sign + digits, adjustCatalogExponent(exp, shift)}
	}
	return v
}

// Add a mantissa-length adjustment without expanding a power of ten or parsing
// an unbounded decimal token into a binary integer.
func adjustCatalogExponent(exp string, shift int) string {
	negative := exp[0] == '-'
	exp = strings.TrimLeft(strings.TrimLeft(exp, "+-"), "0")
	if exp == "" {
		return strconv.Itoa(shift)
	}
	if negative {
		shift = -shift
	}
	if shift < 0 {
		delta := strconv.Itoa(-shift)
		if len(exp) < len(delta) || (len(exp) == len(delta) && exp <= delta) {
			small, _ := strconv.Atoi(exp)
			n := small + shift
			if negative {
				n = -n
			}
			return strconv.Itoa(n)
		}
	}
	digits := []byte(exp)
	for i := len(digits) - 1; i >= 0 && shift != 0; i-- {
		digit := int(digits[i]-'0') + shift%10
		shift /= 10
		if digit < 0 {
			digit += 10
			shift--
		} else if digit > 9 {
			digit -= 10
			shift++
		}
		digits[i] = byte(digit) + '0'
	}
	magnitude := strings.TrimLeft(string(digits), "0")
	if shift > 0 {
		magnitude = strconv.Itoa(shift) + string(digits)
	}
	if negative {
		return "-" + magnitude
	}
	return magnitude
}

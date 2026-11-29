/**
 * A group's alias: the short text on its pill (the accounts page's groups column, the quality panel, the group picker,
 * the groups page) and the length rule its input follows (spec 6, 7a).
 */

const HAN = /\p{Script=Han}/u
const ALNUM = /[A-Za-z0-9]/

/**
 * A group's pill text: its alias; or when it has none, its name whole when the name fits the pill as an alias would
 * ("探3", "K图", "02"; round 10: a short name keeps its letters and digits beside its Chinese); or else the first two
 * Chinese characters of its name, or its first three letters and digits ("Gemini Ultra" → "Gem"). The tip card has
 * the whole name.
 */
export function groupPillText(group: { name: string; alias?: string | null }): string {
  const alias = group.alias?.trim()
  if (alias) return alias
  const name = (group.name ?? '').replace(EDGE_SPACE, '')
  if (name && groupAliasFits(name)) return name
  const chars = Array.from(group.name ?? '')
  const han = chars.filter((char) => HAN.test(char))
  if (han.length) return han.slice(0, 2).join('')
  const alnum = chars.filter((char) => ALNUM.test(char))
  if (alnum.length) return alnum.slice(0, 3).join('')
  return chars.slice(0, 2).join('')
}

/** Text made of ASCII only is set at 11px so three letters fit the pill. */
export const isLatinPillText = (text: string) => text.length > 0 && Array.from(text).every((char) => char.charCodeAt(0) < 0x80)

/**
 * East Asian wide and fullwidth characters (Unicode UAX #11, W and F) as the backend counts them
 * (service/group_alias.go, golang.org/x/text/width): Han, kana with the prolonged sound mark and middle dot (ー・),
 * Hangul syllables, Bopomofo, Yi, CJK punctuation, strokes and ideographic description characters, Kanbun, enclosed
 * and compatibility CJK symbols, vertical and small form variants, fullwidth forms, the angle brackets 〈〉 (U+2329–232A),
 * the trigrams and hexagrams (☰ ⚊ ䷀), the squared CJK symbols (🈂 🈐–🈱 🉀 🉠) and emoji; halfwidth forms, conjoining
 * Hangul jamo and the regional-indicator letters of flags are narrow (7m-4). What still differs from the backend is a
 * few rare scripts (Tangut, Nushu, Khitan, the kana supplements, Tai Xuan Jing and counting rod symbols) and characters
 * newer than its width table: its answer stands.
 */
// eslint-disable-next-line no-misleading-character-class -- U+3099–309A are combining kana marks, counted alone as the backend does
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Emoji_Presentation}\u2329-\u232a\u2630-\u2637\u268a-\u268f\u2ff0-\u2fff\u3000-\u303e\u3099-\u30ff\u3105-\u312f\u3190-\u319f\u31a0-\u31bf\u31c0-\u31e5\u31ef\u3200-\u321e\u3220-\u3247\u3250-\u33ff\u4dc0-\u4dff\ua000-\ua48c\ua490-\ua4c6\ufe10-\ufe19\ufe30-\ufe6b\uff01-\uff60\uffe0-\uffe6\u{1f202}\u{1f210}-\u{1f231}\u{1f237}\u{1f23b}\u{1f240}-\u{1f248}\u{1f260}-\u{1f265}]/u
const NARROW = /[\u1160-\u11ff\ud7b0-\ud7ff\uff61-\uffdc\u{1f1e6}-\u{1f1ff}]/u
/** The white space the backend trims (Go's strings.TrimSpace); a byte-order mark is not part of it. */
const EDGE_SPACE = /^[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g

/**
 * The alias fits its pill (spec 7a): a wide character counts 1, any other 2/3, at most 2 in all, so 2 Chinese
 * characters or 3 letters and digits. Counted in thirds, as the backend does: 3 and 2, at most 6. Surrounding white
 * space does not count (both sides trim it).
 */
export function groupAliasFits(alias: string): boolean {
  let thirds = 0
  for (const char of alias.replace(EDGE_SPACE, '')) thirds += WIDE.test(char) && !NARROW.test(char) ? 3 : 2
  return thirds <= 6
}

/**
 * Where a value may break across lines (round 18, G4: no ellipsis, no cut — a long value wraps only at its natural
 * points). BreakText renders the pieces: each piece unbreakable, a break opportunity between pieces (the space the text
 * already had, or a <wbr>), and nothing else may break (word-break: keep-all; overflow-wrap: normal).
 *
 * - email: before the '@' first (the local part over the domain), then after a '.' inside either part;
 * - path (an endpoint, a URL path): after '/', ':', '?', '&' and '=';
 * - slug (ids, model names, key names, request ids): after '-', '_', '.' and '/', never inside a number ("2.5");
 * - name (a group or channel name such as 「GPT-企业专线（不降智）」): never inside a run of letters or Chinese characters
 *   and never inside brackets; before an opening bracket, after a '-' and at a space;
 * - plain: free text — at spaces, and (BreakText's CSS) between CJK characters as prose; a very long token last.
 */

export type BreakKind = 'email' | 'path' | 'slug' | 'name' | 'plain'

/**
 * An unbreakable piece and what follows it: the value's own spaces exactly as it has them (one or more: kept, and a
 * break opportunity), a break mark (''), or nothing (null, after the last piece unless the value ends in spaces).
 * Leading spaces are a first piece with empty text. Joining text + spaces gives the value back exactly.
 */
export interface BreakPiece {
  text: string
  after: string | null
}

/**
 * The value in groups of pieces. Groups break before pieces do: a group is laid out as one inline block, so a line
 * breaks between groups first and inside a group only when that group alone is wider than the line. Only an e-mail has
 * two groups (the local part and '@' with the domain); every other kind has one.
 */
export function breakGroups(text: string, kind: BreakKind): BreakPiece[][] {
  const value = String(text ?? '')
  if (!value) return [[]]
  if (kind === 'email') {
    const at = value.lastIndexOf('@')
    if (at > 0) return [split(value.slice(0, at), afterDot), split(value.slice(at), afterDot)]
    return [split(value, afterDot)]
  }
  if (kind === 'path') return [split(value, afterAny('/:?&='))]
  if (kind === 'slug') return [split(value, afterSlug)]
  if (kind === 'name') return [splitName(value)]
  return [splitSpaces(value)]
}

/** The offsets (in UTF-16 units of the text) where a line may break: for tests and callers that measure. */
export function breakOffsets(text: string, kind: BreakKind): number[] {
  const offsets: number[] = []
  const total = String(text ?? '').length
  let at = 0
  const groups = breakGroups(text, kind)
  groups.forEach((group, gi) => {
    if (gi > 0) offsets.push(at)
    group.forEach((piece) => {
      at += piece.text.length + (piece.after?.length ?? 0)
      if (piece.after !== null && piece.text && at < total) offsets.push(at)
    })
  })
  return offsets
}

/** The value back from its pieces (exactly: spaces included). */
export function joinPieces(groups: BreakPiece[][]): string {
  return groups.map((group) => group.map((piece) => piece.text + (piece.after ?? '')).join('')).join('')
}

/** A breaker says whether a line may break after the character at i (the text is split there). */
type Breaker = (text: string, i: number) => boolean

const afterDot: Breaker = (text, i) => text[i] === '.' && !isDigitPair(text, i)
const afterAny = (chars: string): Breaker => (text, i) => chars.includes(text[i])
const afterSlug: Breaker = (text, i) => '-_/'.includes(text[i]) || (text[i] === '.' && !isDigitPair(text, i))
const isDigitPair = (text: string, i: number) => /\d/.test(text[i - 1] ?? '') && /\d/.test(text[i + 1] ?? '')

/**
 * Splits at spaces (kept as breakable spaces) and after every character the breaker allows, except where a piece would
 * hold separators only (the "//" of "https://", a leading "/"): those stay with the next piece.
 */
function split(text: string, breaks: Breaker): BreakPiece[] {
  const pieces: BreakPiece[] = []
  let start = 0
  let hasWord = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === ' ') {
      let end = i
      while (text[end] === ' ') end++
      pieces.push({ text: text.slice(start, i), after: text.slice(i, end) })
      start = end
      i = end - 1
      hasWord = false
      continue
    }
    const isBreak = breaks(text, i)
    if (!isBreak) hasWord = true
    const next = text[i + 1]
    if (isBreak && hasWord && next !== undefined && next !== ' ' && !breaks(text, i + 1)) {
      pieces.push({ text: text.slice(start, i + 1), after: '' })
      start = i + 1
      hasWord = false
    }
  }
  return finish(pieces, text, start)
}

/** The last piece (when the value does not end in spaces) takes nothing after it. */
function finish(pieces: BreakPiece[], text: string, start: number): BreakPiece[] {
  if (start < text.length) pieces.push({ text: text.slice(start), after: null })
  else if (pieces.length && pieces[pieces.length - 1].after === '') pieces[pieces.length - 1].after = null
  return pieces
}

function splitSpaces(text: string): BreakPiece[] {
  return split(text, () => false)
}

const OPEN = '([{（【「『《〈〔［｛'
const CLOSE = ')]}）】」』》〉〕］｝'

/** A name: a break before an opening bracket and after a '-', at spaces; nothing inside brackets. */
function splitName(text: string): BreakPiece[] {
  const pieces: BreakPiece[] = []
  let start = 0
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (OPEN.includes(ch)) {
      if (depth === 0 && i > start) {
        pieces.push({ text: text.slice(start, i), after: '' })
        start = i
      }
      depth++
      continue
    }
    if (CLOSE.includes(ch)) {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (depth > 0) continue
    if (ch === ' ') {
      let end = i
      while (text[end] === ' ') end++
      pieces.push({ text: text.slice(start, i), after: text.slice(i, end) })
      start = end
      i = end - 1
      continue
    }
    if (ch === '-' && i > start && text[i + 1] !== undefined && text[i + 1] !== ' ' && text[i + 1] !== '-') {
      pieces.push({ text: text.slice(start, i + 1), after: '' })
      start = i + 1
    }
  }
  return finish(pieces, text, start)
}

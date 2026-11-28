/**
 * The whole segments a secondary text folds by (TruncatedTextPopover): a line, or a sentence ending in 。；！？ or
 * ;!? followed by a space. Each segment keeps its own ending (and the line break after it), so joining any leading
 * run gives the text's own start.
 */
export function foldSegments(text: string): string[] {
  const out: string[] = []
  let cur = ''
  const chars = Array.from(text)
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    cur += ch
    const next = chars[i + 1]
    const end = ch === '\n' || '。；！？'.includes(ch) || (';!?.'.includes(ch) && (next === ' ' || next === '\n'))
    if (end) {
      // the spaces after a Latin sentence stay with it
      while (chars[i + 1] === ' ') cur += chars[++i]
      out.push(cur)
      cur = ''
    }
  }
  if (cur) out.push(cur)
  return out
}

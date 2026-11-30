/**
 * Whether a table's rows are a new result (another page, filter or order) rather than the same rows refreshed in place
 * (round 11, S-08 and S-20: a new result fades in as one block; a refresh, a row coming in at the top or one going
 * away changes nothing on screen but those rows).
 *
 * New when fewer than half the rows on screen are still there, or when the rows that stayed moved out of their order
 * (more than a fifth of them land before a row they used to follow).
 */
export function isNewResult(before: readonly string[], after: readonly string[]): boolean {
  if (!before.length || !after.length) return false
  const was = new Map<string, number>()
  before.forEach((key, i) => was.set(key, i))
  let kept = 0
  let descents = 0
  let last = -1
  for (const key of after) {
    const i = was.get(key)
    if (i === undefined) continue
    if (kept > 0 && i < last) descents++
    last = i
    kept++
  }
  if (kept < Math.min(before.length, after.length) / 2) return true
  return kept > 1 && descents > (kept - 1) / 5
}

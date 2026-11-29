/**
 * Histogram geometry: fixed buckets on a category axis, percentile marks placed by their position inside a bucket.
 * Marks never crowd: rules are at least MIN px apart, labels take as many rows as they need and never overlap.
 */
import { clamp } from './scale'

export interface HistBucketIn {
  lo: number
  hi: number | null
}

export interface MarkIn {
  key: string
  ms: number | null
}

export interface PlacedMark {
  key: string
  ms: number
  /** Rule x (pixel-snapped). */
  x: number
  /** Label row (0 = top). */
  row: number
  /** The label sits left of the rule when it would run off the right edge. */
  left: boolean
  /** Label box. */
  x0: number
  x1: number
}

export const MARK_MIN_GAP = 11

/** Index of the bucket holding `ms`; the open last bucket takes everything above. */
export function bucketOf(buckets: readonly HistBucketIn[], ms: number): number {
  const i = buckets.findIndex((b) => ms >= b.lo && (b.hi == null || ms < b.hi))
  return i < 0 ? buckets.length - 1 : i
}

/**
 * Place marks: inside a closed bucket by proportion (4%–96%); inside the open last bucket (no scale) spread evenly in
 * order of size. Then push apart left to right (≥ MIN px), pull back from the right edge, and stack labels in rows.
 */
export function placeMarks(
  buckets: readonly HistBucketIn[],
  marks: readonly MarkIn[],
  o: { L: number; bw: number; W: number; R: number; labelW: (text: string) => number; text: (m: MarkIn & { ms: number }) => string }
): PlacedMark[] {
  const ms = marks.filter((m): m is MarkIn & { ms: number } => m.ms != null && Number.isFinite(m.ms)).slice().sort((a, b) => a.ms - b.ms)
  if (!ms.length || !buckets.length) return []
  const openList = ms.filter((m) => buckets[bucketOf(buckets, m.ms)].hi == null)
  const pts = ms.map((m) => {
    const i = bucketOf(buckets, m.ms)
    const b = buckets[i]
    let frac: number
    if (b.hi == null) {
      const k = openList.indexOf(m)
      const cnt = openList.length
      frac = cnt === 1 ? 0.32 : 0.16 + k * (0.7 / (cnt - 1))
    } else frac = clamp((m.ms - b.lo) / (b.hi - b.lo), 0.04, 0.96)
    return { m, x: o.L + (i + frac) * o.bw }
  })
  for (let q = 1; q < pts.length; q++) if (pts[q].x - pts[q - 1].x < MARK_MIN_GAP) pts[q].x = pts[q - 1].x + MARK_MIN_GAP
  const lim = o.W - o.R - 2
  for (let r = pts.length - 1; r >= 0; r--) {
    const cap = r === pts.length - 1 ? lim : pts[r + 1].x - MARK_MIN_GAP
    if (pts[r].x > cap) pts[r].x = cap
  }
  const placed: PlacedMark[] = []
  for (const p of pts) {
    const x = Math.round(p.x) + 0.5
    const lw = o.labelW(o.text(p.m)) + 8
    const left = x + lw > o.W - 2
    const x0 = left ? x - lw : x
    const x1 = left ? x : x + lw
    let row = 0
    while (placed.some((q) => q.row === row && x0 < q.x1 + 4 && x1 > q.x0 - 4)) row++
    placed.push({ key: p.m.key, ms: p.m.ms, x, row, left, x0, x1 })
  }
  return placed
}

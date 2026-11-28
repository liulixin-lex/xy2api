/**
 * Monotone cubic paths (Fritsch–Carlson with Steffen's slope limit): the curve never overshoots its neighbours, so a
 * bucket never reads higher or lower than it was. Missing buckets (null) break the line into runs and are never
 * bridged; a run of one point draws as a dot, never as area.
 *
 * Coordinates are rounded to 0.1px in the output, the same as the prototype (kit/curve.js).
 */

export interface Pt {
  x: number
  y: number
}

/** A point slot: a pixel point, or null for a missing bucket. */
export type Slot = Pt | null

/** Control points per segment: [c1x, c1y, c2x, c2y]. */
export type Seg = [number, number, number, number]

export interface Cubic {
  pts: Pt[]
  segs: Seg[]
}

const f = (v: number) => Math.round(v * 10) / 10
const sign = (v: number) => (v < 0 ? -1 : 1)

/** Control points of the monotone cubic through `p` (at least one point). */
export function cubic(p: Pt[]): Cubic {
  const n = p.length
  const segs: Seg[] = []
  if (n < 2) return { pts: p, segs }
  if (n === 2) {
    const dx = (p[1].x - p[0].x) / 3
    const dy = (p[1].y - p[0].y) / 3
    segs.push([p[0].x + dx, p[0].y + dy, p[1].x - dx, p[1].y - dy])
    return { pts: p, segs }
  }
  const t = new Array<number>(n).fill(0)
  for (let i = 1; i < n - 1; i++) {
    const h0 = p[i].x - p[i - 1].x
    const h1 = p[i + 1].x - p[i].x
    const s0 = (p[i].y - p[i - 1].y) / h0
    const s1 = (p[i + 1].y - p[i].y) / h1
    const q = (s0 * h1 + s1 * h0) / (h0 + h1)
    t[i] = (sign(s0) + sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(q)) || 0
  }
  const end = (a: Pt, b: Pt, tt: number) => {
    const h = b.x - a.x
    return h ? (3 * (b.y - a.y) / h - tt) / 2 : tt
  }
  t[0] = end(p[0], p[1], t[1])
  t[n - 1] = end(p[n - 2], p[n - 1], t[n - 2])
  for (let j = 0; j < n - 1; j++) {
    const a = p[j]
    const b = p[j + 1]
    const dx = (b.x - a.x) / 3
    segs.push([a.x + dx, a.y + dx * t[j], b.x - dx, b.y - dx * t[j + 1]])
  }
  return { pts: p, segs }
}

/**
 * The path between points i0 and i1 of a cubic. The solid line and the dashed tail share one set of tangents, so the
 * joint has no kink. A single point draws as a zero-length stroke (round caps make it a dot).
 */
export function pathRange(c: Cubic, i0: number, i1 = c.pts.length - 1, noMove = false): string {
  const p = c.pts
  if (!p.length) return ''
  let d = noMove ? '' : `M${f(p[i0].x)},${f(p[i0].y)}`
  if (i0 === i1) return `${d}l0.01,0`
  for (let j = i0; j < i1; j++) {
    const s = c.segs[j]
    const b = p[j + 1]
    d += `C${f(s[0])},${f(s[1])} ${f(s[2])},${f(s[3])} ${f(b.x)},${f(b.y)}`
  }
  return d
}

export function monotone(pts: Pt[]): string {
  return pts.length ? pathRange(cubic(pts), 0, pts.length - 1) : ''
}

export interface Run {
  /** Index of the first point of the run in the source array. */
  start: number
  pts: Array<Pt & { i: number }>
}

/** Split at missing buckets into continuous runs; each point keeps its source index `i`. */
export function runs(points: readonly Slot[]): Run[] {
  const out: Run[] = []
  let cur: Run | null = null
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (p == null || !Number.isFinite(p.y) || !Number.isFinite(p.x)) {
      cur = null
      continue
    }
    if (!cur) {
      cur = { start: i, pts: [] }
      out.push(cur)
    }
    cur.pts.push({ x: p.x, y: p.y, i })
  }
  return out
}

/** A broken line: each run interpolated on its own. */
export function line(points: readonly Slot[]): string {
  return runs(points).map((r) => monotone(r.pts)).join('')
}

/** Area under each run of two or more points, closed down to `baseY`. */
export function area(points: readonly Slot[], baseY: number): string {
  return runs(points)
    .map((r) => {
      if (r.pts.length < 2) return ''
      const first = r.pts[0]
      const last = r.pts[r.pts.length - 1]
      return `${monotone(r.pts)}L${f(last.x)},${f(baseY)}L${f(first.x)},${f(baseY)}Z`
    })
    .join('')
}

/**
 * Solid line plus a dashed tail: with `partial`, the last bucket is still running, so the segment from the
 * second-to-last point to the last one is drawn apart (dashed by CSS). Only when the last run reaches the end.
 */
export function lineWithTail(points: readonly Slot[], partial: boolean): { solid: string; tail: string } {
  const rs = runs(points)
  let solid = ''
  let tail = ''
  rs.forEach((r, k) => {
    const isLastRun = k === rs.length - 1 && r.start + r.pts.length === points.length
    if (partial && isLastRun && r.pts.length >= 2) {
      const c = cubic(r.pts)
      const n = r.pts.length
      solid += pathRange(c, 0, n - 2)
      tail += pathRange(c, n - 2, n - 1)
    } else if (partial && isLastRun && r.pts.length === 1) {
      tail += monotone(r.pts)
    } else {
      solid += monotone(r.pts)
    }
  })
  return { solid, tail }
}

/** The last point that has a value, or null. */
export function lastPoint(points: readonly Slot[]): Pt | null {
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]
    if (p) return p
  }
  return null
}

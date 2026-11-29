/**
 * Eased gradient stops (Larsen's easing-gradient idea): every fade is sampled from an easing curve into several stops
 * instead of two linear ones, so it has no hard band and no visible edge.
 * Values follow the prototype's curve layer (visual/fx-curve.js, research 5 · K5).
 */

/** [offset 0–1, opacity 0–1] */
export type Stop = [number, number]

const r3 = (v: number) => Math.round(v * 1000) / 1000
const smooth = (t: number) => t * t * (3 - 2 * t)
const easeOut3 = (t: number) => 1 - (1 - t) ** 3

/** Area, vertical: 1 − smoothstep in 9 stops. A shoulder at the top, zero slope at the bottom: it melts into the paper. */
export const AREA_STOPS: Stop[] = [0, 0.12, 0.25, 0.38, 0.5, 0.62, 0.75, 0.88, 1].map((t) => [t, r3(1 - smooth(t))])

/** Main chart, along time: from half strength in the past to full strength now (ease-out). */
export const TREND_MAIN_STOPS: Stop[] = [0, 0.15, 0.3, 0.5, 0.7, 1].map((t) => [t, r3(0.5 + 0.5 * easeOut3(t))])

/** Sparkline, along time: the left end disappears, fading in over the first 60%. */
export const TREND_SPARK_STOPS: Stop[] = [0, 0.08, 0.18, 0.3, 0.45, 0.6, 1].map((t) => {
  const u = Math.min(1, t / 0.6)
  return [t, r3(smooth(u))]
})

/** Grid lines: fade in at the left end; the right end is the notch, the sharpest place. */
export const GRID_STOPS: Stop[] = [
  [0, 0],
  [0.1, 0.55],
  [0.24, 1],
  [1, 1]
]

/** Baseline: from 18% at the left, solid from the middle on (its end cap is on the right). */
export const BASE_STOPS: Stop[] = [
  [0, 0.18],
  [0.14, 0.55],
  [0.36, 0.9],
  [0.5, 1],
  [1, 1]
]

/** Histogram bar body, top to bottom (objectBoundingBox). */
export const BAR_STOPS: Stop[] = [
  [0, 1],
  [0.2, 0.9],
  [0.5, 0.66],
  [0.8, 0.5],
  [1, 0.44]
]

/** Percentile rule, from its label down to the baseline. */
export const PMARK_STOPS: Stop[] = [
  [0, 1],
  [0.3, 0.85],
  [0.7, 0.45],
  [1, 0.22]
]

/** Ribbon top edge: invisible at the source, 80% where it lands. */
export const RIBBON_EDGE_STOPS: Stop[] = [
  [0, 0],
  [0.35, 0.18],
  [0.7, 0.55],
  [1, 0.8]
]

/**
 * Ribbon body along x as mixes of the source strength A and the middle strength B: solid at the source, most
 * transparent at 2/3, back up a little where it lands. [offset, weight of A] — opacity = A·w + B·(1 − w).
 */
export const RIBBON_MIX: Stop[] = [
  [0, 1],
  [0.12, 0.86],
  [0.3, 0.5],
  [0.5, 0.14],
  [0.66, 0],
  [0.84, 0.18],
  [1, 0.38]
]

/**
 * Ribbon seam (dark mode), along x as a share of the source strength: the 2px gap near the source is filled with the
 * neighbours' own colour, fading out by the middle where the gap has opened into a wedge — no constant dark line.
 */
export const RIBBON_SEAM_STOPS: Stop[] = [
  [0, 1],
  [0.12, 0.9],
  [0.26, 0.55],
  [0.4, 0.2],
  [0.52, 0]
]

/**
 * The cursor rule, top to bottom: fades out at the top, is most solid at the dot, eases down to the time chip.
 * `f` is the dot's position along the rule (0–1), or null when there is no dot.
 */
export function cursorStops(f: number | null): Stop[] {
  if (f == null) {
    return [
      [0, 0],
      [0.45, 0.28],
      [1, 0.5]
    ]
  }
  const d = Math.max(0.05, Math.min(0.98, f))
  return [
    [0, 0],
    [r3(d * 0.55), 0.16],
    [r3(Math.max(0, d - 0.04)), 0.62],
    [r3(d), 0.78],
    [r3(Math.min(1, d + 0.04)), 0.62],
    [1, 0.36]
  ]
}

/**
 * Where the area gradient runs, in px: it hugs the line rather than the box. It starts at the line's highest point
 * and has faded out `reach` × plot height below the line's lowest point (never past the baseline), at least 12px.
 * A flat, high line (ops QPS) keeps a thin band under itself instead of a slab down to the axis.
 */
export function areaSpan(
  ys: ReadonlyArray<number | null | undefined>,
  baseY: number,
  plotH: number,
  reach = 0.3
): { y1: number; y2: number } | null {
  let top = Infinity
  let bot = -Infinity
  for (const y of ys) {
    if (y == null || !Number.isFinite(y)) continue
    if (y < top) top = y
    if (y > bot) bot = y
  }
  if (top > bot) return null
  let end = Math.min(baseY, bot + plotH * reach)
  if (end - top < 12) end = Math.min(baseY, top + 12)
  return { y1: r3(top), y2: r3(Math.max(top + 1, end)) }
}

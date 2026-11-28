/** Grid rows and x ticks of a time chart (pure; the components render them). */
import { gridValues, tickEvery, type TimeUnit } from './scale'

export interface GridRow {
  v: number
  /** Pixel-snapped y (x.5 for a crisp 1px line). */
  y: number
  label: string | null
}

/** One grid line per nice step above 0; no labels when the chart has no samples. */
export function gridRows(max: number, Y: (v: number) => number, fmt: (v: number) => string, empty: boolean): GridRow[] {
  return gridValues(max, 4).map((v) => ({ v, y: Math.round(Y(v)) + 0.5, label: empty ? null : fmt(v) }))
}

export interface TickRow {
  i: number
  x: number
  major: boolean
  /** Label on a major tick, or null. */
  label: string | null
  /** The first label is anchored at its start so it never hangs left of the plot. */
  start: boolean
}

export function xTickRows(
  n: number,
  X: (i: number) => number,
  labels: ReadonlyArray<string | null | undefined>,
  maxTicks: number,
  unit: TimeUnit
): TickRow[] {
  const every = tickEvery(n, maxTicks, unit)
  const out: TickRow[] = []
  for (let i = 0; i < n; i++) {
    const major = i % every === 0
    const l = labels[i]
    out.push({ i, x: Math.round(X(i)) + 0.5, major, label: major && l != null ? String(l) : null, start: i === 0 })
  }
  return out
}

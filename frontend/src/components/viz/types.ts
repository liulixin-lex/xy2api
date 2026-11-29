/**
 * Data shapes of the viz components. They follow the prototype's `update(d)` objects (kit/charts.js) field for field,
 * so a page can be wired the way the prototype's pages/*.js are.
 */
import type { TimeUnit } from './core/scale'
import type { MorphMode } from './core/morph'

export type { TimeUnit, MorphMode }

/** Metric identity colour. Plural ids are accepted too (the prototype's tab ids). */
export type Metric = 'token' | 'request' | 'cost' | 'cache' | 'tokens' | 'requests'

export type Tone = 'ok' | 'warn' | 'err'

export type ReadHow = 'pointer' | 'pin'

export interface Pad {
  l: number
  r: number
  t: number
  b: number
}

/** Chart geometry in px: width, height and the plot's left, right, top and bottom insets. */
export interface ChartGeom {
  W: number
  H: number
  L: number
  R: number
  T: number
  B: number
}

export interface ChartMarker {
  /** Event time (ms). */
  ts: number
  tone?: Tone
  /** Accessible name; also the button's label. */
  label?: string
  id?: string | number
  [k: string]: unknown
}

export interface Threshold {
  value: number
  tone?: 'err' | 'warn'
  /** Short tag drawn on the rule, e.g. "上限 3%". */
  label?: string
  /** Which side is over the line. Default 'above'. */
  dir?: 'above' | 'below'
}

export interface Overlay {
  values: ReadonlyArray<number | null>
  color?: string
  dash?: boolean
}

/** Shared by the time charts (AreaChart, FocusLines). */
export interface TimeAxisData {
  /** Bucket starts (ms); the shared cursor syncs on them. */
  times?: readonly number[]
  bucketMs?: number
  /** Full label per bucket (time chip). */
  labels?: ReadonlyArray<string | null>
  /** Axis labels per bucket; defaults to `labels`. */
  tickLabels?: ReadonlyArray<string | null>
  /** Slots on the axis; may exceed the values (today's hours still to come). */
  slots?: number
  unit?: TimeUnit
  maxTicks?: number
  /** The last bucket is still running: its segment is dashed. */
  partial?: boolean
  /** Furthest bucket the cursor may reach. */
  limit?: number
  /** Resting bucket when nothing points at the chart. */
  pin?: number
  /** Axis label format. */
  fmtY?: (v: number) => string
  ariaLabel?: string
}

export interface AreaChartData extends TimeAxisData {
  values: ReadonlyArray<number | null>
  /** Any CSS colour; wins over the `metric` prop. */
  color?: string
  /** Comparison line (yesterday, same hours): dotted. */
  compare?: ReadonlyArray<number | null> | null
  overlays?: readonly Overlay[]
  markers?: readonly ChartMarker[]
  threshold?: Threshold | null
  /** Value chip format; defaults to fmtY. */
  fmtChip?: (v: number) => string
}

export interface FocusSeries {
  id: string | number
  name: string
  values: ReadonlyArray<number | null>
}

export interface FocusLinesData extends TimeAxisData {
  series: readonly FocusSeries[]
  focus: string | number | null
  /** Hover preview of another series (drawn lighter). */
  preview?: string | number | null
  color?: string
  /** Second line of the end label, e.g. "27.0M · 6.5%". */
  endText?: string | ((s: FocusSeries) => string)
}

export interface SparkData {
  values: ReadonlyArray<number | null>
  color?: string
  partial?: boolean
  /** Bucket with the dot; null hides it. Prefer Spark's `cursor` prop (a moving cursor then never touches the data). */
  cursor?: number | null
  compare?: ReadonlyArray<number | null> | null
  /** Start the scale at 0 instead of just below the lowest value. */
  minZero?: boolean
  slots?: number
}

export interface HistBucket {
  label: string
  lo: number
  /** null for the open last bucket (≥ 2s). */
  hi: number | null
  count: number | null
}

export interface HistMark {
  key: string
  ms: number | null
}

export interface HistogramData {
  buckets: readonly HistBucket[]
  marks?: readonly HistMark[]
  color?: string
  fmtCount?: (v: number) => string
  /** Single highlight: the other bars recede. */
  focus?: number | null
}

const METRIC_VAR: Record<Metric, string> = {
  token: '--m-token',
  tokens: '--m-token',
  request: '--m-request',
  requests: '--m-request',
  cost: '--m-cost',
  cache: '--m-cache'
}

/** `color` wins; else the metric's identity colour; else the fallback. */
export function resolveColor(color: string | null | undefined, metric: Metric | null | undefined, fallback: string): string {
  if (color) return color
  if (metric && METRIC_VAR[metric]) return `var(${METRIC_VAR[metric]})`
  return fallback
}

export function toneColor(tone: Tone): string {
  return `var(--${tone})`
}

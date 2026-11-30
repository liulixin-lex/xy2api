/**
 * Axis labels give way to the cursor's read-outs: a tick label covered by the y value chip or the x time chip hides
 * while the cursor is there, and comes back when it moves on. Text never overlaps text.
 */
import { clamp } from './scale'

export interface XTick {
  x: number
  /** Measured label width in px. */
  w: number
  /** The first label is anchored at its start, the others at their middle. */
  start: boolean
}

export interface YTick {
  y: number
}

/** Gap kept between a chip and the labels it pushes aside. */
export const X_CHIP_GAP = 4
export const Y_CHIP_GAP = 3
/** Half the height a y tick label occupies around its baseline-centred y. */
const Y_HALF = 6

/** Which x labels the range [lo, hi] covers. */
export function coverX(ticks: readonly XTick[], lo: number | null, hi: number | null): boolean[] {
  return ticks.map((t) => {
    if (lo == null || hi == null) return false
    const l = t.start ? t.x : t.x - t.w / 2
    return l + t.w > lo && l < hi
  })
}

/** Which y labels the range [lo, hi] covers. */
export function coverY(ticks: readonly YTick[], lo: number | null, hi: number | null): boolean[] {
  return ticks.map((t) => lo != null && hi != null && t.y + Y_HALF > lo && t.y - Y_HALF < hi)
}

export interface ChipBox {
  x: number
  y: number
  w: number
  h: number
}

/** A read-out chip: 12px digits (round 10) with 3px above and below. */
export const CHIP_H = 18
/** The chip text's baseline below the chip's top. */
export const CHIP_BASE = 13

/** The value chip on the right axis, centred on the point's y. */
export function yChipBox(py: number, textW: number, axisX: number): ChipBox {
  const w = Math.max(30, Math.ceil(textW) + 12)
  return { x: axisX + 4, y: py - CHIP_H / 2, w, h: CHIP_H }
}

/** The time chip on the x axis under bucket x, kept inside the plot (it may reach 30px into the right gutter). */
export function xChipBox(x: number, textW: number, plotL: number, plotR: number, baseY: number): ChipBox {
  const w = Math.max(38, Math.ceil(textW) + 14)
  const cx = clamp(x, plotL + w / 2, plotR - w / 2 + 30)
  return { x: cx - w / 2, y: baseY + 5, w, h: CHIP_H }
}

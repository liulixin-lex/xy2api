/**
 * Threshold segmentation: a rule at the limit (drawn only when it is inside the axis), and a clip region covering the
 * side that is over it. The line drawn again through that clip, in the status colour and without the time fade, is
 * the over-threshold run — an alert never looks faded.
 */
export interface ThresholdIn {
  value: number
  dir?: 'above' | 'below'
}

export interface ThresholdGeom {
  on: boolean
  /** Pixel y of the limit. */
  y: number
  /** The over side as a horizontal band [clipY, clipY + clipH]. */
  clipY: number
  clipH: number
}

export function thresholdGeom(
  th: ThresholdIn | null | undefined,
  max: number,
  Y: (v: number) => number,
  H: number
): ThresholdGeom {
  if (!th || th.value == null || !Number.isFinite(th.value) || th.value > max || th.value < 0) {
    return { on: false, y: 0, clipY: 0, clipH: 0 }
  }
  const y = Y(th.value)
  return th.dir === 'below'
    ? { on: true, y, clipY: y, clipH: Math.max(0, H - y) }
    : { on: true, y, clipY: 0, clipH: Math.max(0, y) }
}

/** Is `v` over the threshold (strictly)? */
export function isOver(v: number | null | undefined, th: ThresholdIn | null | undefined, on = true): boolean {
  if (!on || !th || v == null || !Number.isFinite(v)) return false
  return th.dir === 'below' ? v < th.value : v > th.value
}

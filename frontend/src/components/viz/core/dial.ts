/**
 * ArcDial's move from one reading to another as keyframes for its two faces: opacity and transform only, so the
 * compositor plays it (no per-frame property, no repaint of the gradient). Readings are fractions of the scale (0–1);
 * the scale is 270°, the opening below it 90°. Offsets are in eased progress, the needle's: the needle is at
 * `from + p × (to − from)` at offset p.
 *
 * The face of the larger reading turns about the centre with its solid end on the needle (rising, the new face comes
 * round from the old reading; falling, the old face goes back to the new one), and the still face cross-fades with it
 * where the two differ least visibly: the first 30% of a rise, the last 30% of a fall.
 *
 * A face turns back at most MAX_TURN: its start goes into the opening, and past the opening it would come round again
 * at the far end of the scale. A longer move (more than about a third of the scale, such as the first reading after an
 * empty dial) turns the face for the part next to the turning face's own reading and cross-fades for the rest: rising,
 * the needle leads and the new face fades in on it for the last MAX_TURN, the slow end of the ease; falling, the old
 * face goes back with the needle for the first MAX_TURN, then hands over to the new face.
 */

export const SCALE_DEG = 270
export const MAX_TURN = 86

export interface DialKeyframes {
  /** The face of the new reading (the one seen at rest). */
  to: Keyframe[]
  /** The face of the reading being left (hidden at rest). */
  from: Keyframe[]
}

const turn = (d: number) => `rotate(${(-d).toFixed(2)}deg)`
const r4 = (v: number) => Math.round(v * 1e4) / 1e4

export function dialKeyframes(from: number, to: number): DialKeyframes {
  const span = Math.abs(to - from) * SCALE_DEG
  const back = Math.min(span, MAX_TURN)
  if (to > from) {
    // Turning (the new face) from p0 on, faded in over [p0, p0 + w]; the old face out over the same window.
    const p0 = span > 0 ? r4(1 - back / span) : 0
    const w = r4(0.3 * (1 - p0))
    const held = p0 > 0
    return {
      to: [
        { opacity: 0, transform: turn(back), offset: 0 },
        ...(held ? [{ opacity: 0, transform: turn(back), offset: p0 }] : []),
        { opacity: 1, offset: r4(p0 + w) },
        { opacity: 1, transform: 'none', offset: 1 }
      ],
      from: [
        { opacity: 1, offset: 0 },
        ...(held ? [{ opacity: 1, offset: p0 }] : []),
        { opacity: 0, offset: r4(p0 + w) },
        { opacity: 0, offset: 1 }
      ]
    }
  }
  // Falling: the old face turns until p1, faded out over [p1 − w, p1]; the new face in over the same window.
  const p1 = span > 0 ? r4(back / span) : 1
  const w = r4(0.3 * p1)
  const held = p1 < 1
  return {
    from: [
      { opacity: 1, transform: 'none', offset: 0 },
      { opacity: 1, offset: r4(p1 - w) },
      { opacity: 0, transform: turn(back), offset: p1 },
      ...(held ? [{ opacity: 0, transform: turn(back), offset: 1 }] : [])
    ],
    to: [
      { opacity: 0, offset: 0 },
      { opacity: 0, offset: r4(p1 - w) },
      { opacity: 1, offset: p1 },
      ...(held ? [{ opacity: 1, offset: 1 }] : [])
    ]
  }
}

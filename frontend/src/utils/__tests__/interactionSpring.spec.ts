import { describe, expect, it } from 'vitest'
import { springSample, springs } from '../interactionSpring'

describe('interaction spring', () => {
  for (const profile of Object.keys(springs) as Array<keyof typeof springs>) {
    it(profile + ' settles within its window and reverses from the same position and velocity', () => {
      const samples = Array.from({ length: 401 }, (_, i) => springSample(0, 0, 1, i / 1000, profile))
      expect(Math.max(...samples.map(s => s.value))).toBeLessThanOrEqual(1.05)
      expect(Math.abs(1 - samples[springs[profile].duration].value)).toBeLessThan(0.005)
      const moving = samples[45]
      const reversed = springSample(moving.value, moving.velocity, 0, 0, profile)
      expect(reversed.value).toBeCloseTo(moving.value, 8)
      expect(reversed.velocity).toBeCloseTo(moving.velocity, 8)
    })
  }
})

it('preserves the rendered tangent at a mid-frame reversal', async () => {
  const { createSpring } = await import('../interactionSpring')
  const tracks: Keyframe[][] = []
  const el = { animate(frames: Keyframe[]) {
    tracks.push(frames)
    return { currentTime: 82, cancel() {} }
  } } as unknown as HTMLElement
  const control = createSpring()
  const run = (from: number, to: number) => control.move(el, [from], [to], 'fast', ([x]) => String(x))
  run(0, 120)
  run(120, 0)
  const read = (frames: Keyframe[], time: number) => {
    const times = frames.map((frame, i) => 180 * Number(frame.offset ?? i / (frames.length - 1)))
    const hi = times.findIndex(t => t > time)
    const lo = hi - 1
    const a = Number(frames[lo].transform)
    const v = (Number(frames[hi].transform) - a) / (times[hi] - times[lo])
    return [a + v * (time - times[lo]), v]
  }
  const before = read(tracks[0], 82)
  const after = read(tracks[1], 0)
  expect(after[0]).toBeCloseTo(before[0], 8)
  expect(after[1]).toBeCloseTo(before[1], 8)
})

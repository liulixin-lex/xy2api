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

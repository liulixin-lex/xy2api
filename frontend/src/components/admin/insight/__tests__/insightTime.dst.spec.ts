import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildSlots, slotKey, spanOf } from '../insightTime'

/*
 * Review item 8: hours over whole days are the hours that pass between local midnights. Run in a zone with daylight
 * saving: 2026-03-08 has 23 hours there (02:00 never happens), 2026-11-01 has 25 (01:00 happens twice).
 */
const ZONE = 'America/Los_Angeles'
let saved: string | undefined
beforeAll(() => {
  saved = process.env.TZ
  process.env.TZ = ZONE
})
afterAll(() => {
  if (saved === undefined) delete process.env.TZ
  else process.env.TZ = saved
})

const p = (date: string, requests: number) => ({ date, requests })
const sum = (rows: Array<{ requests: number } | null | undefined>) => rows.reduce((n, r) => n + (r?.requests ?? 0), 0)
const day = (date: string) => ({ start: date, end: date })

describe(`buildSlots across daylight saving (${ZONE})`, () => {
  it('runs in the zone', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(ZONE)
  })

  it('the day clocks spring forward has 23 distinct hours and counts its 03:00 bucket once', () => {
    const now = new Date(2026, 2, 9, 12).getTime()
    const v = buildSlots([p('2026-03-08 03:00', 17)], { range: 'custom', span: day('2026-03-08'), gran: 'hour', now })
    expect(v.times).toHaveLength(23)
    expect(new Set(v.times).size).toBe(23)
    expect(v.times.map((t) => slotKey(t, 'hour'))).not.toContain('2026-03-08 02:00')
    expect(sum(v.live)).toBe(17)
  })

  it('the day clocks fall back has 25 hours; both 01:00 buckets land once each', () => {
    const now = new Date(2026, 10, 2, 12).getTime()
    const v = buildSlots([p('2026-11-01 00:00', 1), p('2026-11-01 01:00', 10), p('2026-11-01 01:00', 20), p('2026-11-01 02:00', 3)], {
      range: 'custom', span: day('2026-11-01'), gran: 'hour', now
    })
    expect(v.times).toHaveLength(25)
    expect(v.rows.slice(0, 4).map((r) => r?.requests)).toEqual([1, 10, 20, 3])
    expect(sum(v.live)).toBe(34)
  })

  it('a single 01:00 answer on the fall-back day is counted once', () => {
    const now = new Date(2026, 10, 2, 12).getTime()
    const v = buildSlots([p('2026-11-01 01:00', 8)], { range: 'custom', span: day('2026-11-01'), gran: 'hour', now })
    expect(sum(v.live)).toBe(8)
  })

  it('an ordinary day keeps 24 hours', () => {
    const now = new Date(2026, 5, 2, 12).getTime()
    const v = buildSlots([p('2026-06-01 05:00', 2)], { range: 'custom', span: day('2026-06-01'), gran: 'hour', now })
    expect(v.times).toHaveLength(24)
    expect(v.rows[5]?.requests).toBe(2)
  })

  it('the last 24 hours across the spring change are 24 real hours with no repeat', () => {
    const now = new Date(2026, 2, 8, 12, 30).getTime()
    const v = buildSlots([p('2026-03-08 03:00', 17), p('2026-03-08 11:00', 1)], { range: 'h24', span: spanOf('h24', new Date(now)), gran: 'hour', now })
    expect(new Set(v.times).size).toBe(24)
    expect(sum(v.live)).toBe(18)
  })
})

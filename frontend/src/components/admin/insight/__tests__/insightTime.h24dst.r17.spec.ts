import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildSlots, h24Slots, hourStart, slotKey, spanOf } from '../insightTime'

/*
 * Round 17 review: the last 24 hours across daylight saving in Europe/Madrid. 2026-03-29 has 23 hours (02:00 → 03:00),
 * 2026-10-25 has 25 (03:00 CEST → 02:00 CET, so 02:00–03:00 happens twice).
 */
const ZONE = 'Europe/Madrid'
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

describe(`the last 24 hours across daylight saving (${ZONE})`, () => {
  it('runs in the zone', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(ZONE)
  })

  it('just after midnight following the 23-hour day, the trend is asked from the date of the oldest slot', () => {
    const now = Date.parse('2026-03-29T22:15:00Z') // 00:15 CEST on 2026-03-30
    const slots = h24Slots(now)
    expect(slotKey(slots[0], 'hour')).toBe('2026-03-28 23:00')
    expect(slotKey(slots[23], 'hour')).toBe('2026-03-29 23:00')
    // The request has to cover 03-28 23:00: from 03-28, not from "yesterday" (03-29).
    expect(spanOf('h24', new Date(now))).toEqual({ start: '2026-03-28', end: '2026-03-30' })

    const v = buildSlots([p('2026-03-28 23:00', 5), p('2026-03-29 23:00', 2)], { range: 'h24', span: spanOf('h24', new Date(now)), gran: 'hour', now })
    expect(v.times).toEqual(slots)
    expect(v.live[0]?.requests).toBe(5)
    expect(v.live[23]?.requests).toBe(2)
  })

  it('during the second 02:30 of the fall-back day, the current hour is the second 02:00', () => {
    const now = Date.parse('2026-10-25T01:30:00Z') // 02:30 CET, the repeated hour
    const cur = hourStart(now)
    expect(cur).toBe(Date.parse('2026-10-25T01:00:00Z')) // not 00:00Z, the first 02:00 (CEST)
    const slots = h24Slots(now)
    expect(slots[23]).toBe(Date.parse('2026-10-25T00:00:00Z')) // the hour before: the first 02:00
    expect(slots[0]).toBe(Date.parse('2026-10-24T01:00:00Z'))
    expect(new Set(slots).size).toBe(24)
    expect(slots.every((t, i) => i === 0 || t - slots[i - 1] === 3_600_000)).toBe(true)
  })

  it('an ordinary hour starts at the top of the hour and asks yesterday and today', () => {
    const now = Date.parse('2026-06-10T08:42:13.500Z') // 10:42 CEST
    expect(hourStart(now)).toBe(Date.parse('2026-06-10T08:00:00Z'))
    expect(spanOf('h24', new Date(now))).toEqual({ start: '2026-06-09', end: '2026-06-10' })
  })
})

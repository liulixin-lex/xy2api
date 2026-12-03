import { describe, expect, it } from 'vitest'
import { addDays, buildSlots, defaultGran, elapsedMinutes, pointTime, rangeParams, rollingWindow, spanOf } from '../insightTime'
import { compact, full, rankSlot, share } from '../insightFormat'

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime()
const p = (date: string, requests: number) => ({ date, requests })

describe('spanOf / defaultGran', () => {
  const now = new Date(2026, 10, 28, 14, 20)
  it('maps the ranges to inclusive dates', () => {
    expect(spanOf('today', now)).toEqual({ start: '2026-11-28', end: '2026-11-28' })
    expect(spanOf('h24', now)).toEqual({ start: '2026-11-27', end: '2026-11-28' })
    expect(spanOf('d7', now)).toEqual({ start: '2026-11-22', end: '2026-11-28' })
    expect(spanOf('d30', now)).toEqual({ start: '2026-10-30', end: '2026-11-28' })
    expect(spanOf('custom', now, { start: '2026-11-20', end: '2026-11-10' })).toEqual({ start: '2026-11-10', end: '2026-11-20' })
  })
  it('uses hours for one day and the last 24 hours, days otherwise', () => {
    expect(defaultGran('today', spanOf('today', now))).toBe('hour')
    expect(defaultGran('h24', spanOf('h24', now))).toBe('hour')
    expect(defaultGran('d7', spanOf('d7', now))).toBe('day')
  })
  it('steps days across month ends', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
})

// Round 17: the usage pages' "last 24 hours" is a rolling window, now − 24 h … now, sent as start_time / end_time.
describe('rollingWindow / rangeParams', () => {
  const now = Date.UTC(2026, 11, 3, 2, 15, 7, 123)
  it('is the 24 hours up to now, in RFC3339 UTC', () => {
    expect(rollingWindow(now)).toEqual({ start_time: '2026-12-02T02:15:07.123Z', end_time: '2026-12-03T02:15:07.123Z' })
  })
  it('replaces the dates for the last 24 hours only', () => {
    const params = { start_date: '2026-12-02', end_date: '2026-12-03', model: 'm' }
    const rolling = rangeParams('h24', params, now)
    expect(rolling).toEqual({ start_date: undefined, end_date: undefined, model: 'm', start_time: '2026-12-02T02:15:07.123Z', end_time: '2026-12-03T02:15:07.123Z' })
    expect(params).toEqual({ start_date: '2026-12-02', end_date: '2026-12-03', model: 'm' }) // not changed in place
    for (const r of ['today', 'd7', 'd30', 'custom'] as const) expect(rangeParams(r, params, now)).toBe(params)
  })
  it('reads the clock when no moment is given, so each request has its own window', () => {
    const p = rangeParams('h24', { start_date: 'x', end_date: 'y' })
    expect(Date.parse(p.end_time!) - Date.parse(p.start_time!)).toBe(24 * 3_600_000)
    expect(Math.abs(Date.parse(p.end_time!) - Date.now())).toBeLessThan(5_000)
  })
})

describe('buildSlots', () => {
  it('today: 24 hours, the running hour partial, the reading resting on the last whole hour; a gap is null', () => {
    const now = at(2026, 11, 28, 14, 20)
    const v = buildSlots([p('2026-11-28 00:00', 5), p('2026-11-28 02:00', 0), p('2026-11-28 14:00', 3)], {
      range: 'today', span: spanOf('today', new Date(now)), gran: 'hour', now
    })
    expect(v.times).toHaveLength(24)
    expect(v.limit).toBe(14)
    expect(v.partial).toBe(true)
    expect(v.pin).toBe(13)
    expect(v.rows[0]?.requests).toBe(5)
    expect(v.rows[1]).toBeNull() // missing bucket: the line breaks
    expect(v.rows[2]?.requests).toBe(0) // an explicit 0 stays 0
    expect(v.rows[15]).toBeUndefined() // still to come
    expect(v.live).toHaveLength(15)
    expect(elapsedMinutes(v, 14, now)).toBe(20)
    expect(elapsedMinutes(v, 13, now)).toBe(60)
  })

  it('h24: the last 24 whole hours, ending before the running hour', () => {
    const now = at(2026, 11, 28, 9, 30)
    const v = buildSlots([p('2026-11-27 09:00', 1), p('2026-11-28 08:00', 2), p('2026-11-28 09:00', 9)], {
      range: 'h24', span: spanOf('h24', new Date(now)), gran: 'hour', now
    })
    expect(v.times).toHaveLength(24)
    expect(v.times[0]).toBe(at(2026, 11, 27, 9))
    expect(v.times[23]).toBe(at(2026, 11, 28, 8))
    expect(v.partial).toBe(false)
    expect(v.pin).toBe(23)
    expect(v.rows[0]?.requests).toBe(1)
    expect(v.rows[23]?.requests).toBe(2)
    expect(v.multiDay).toBe(true)
  })

  it('days: one slot a day, today partial', () => {
    const now = at(2026, 11, 28, 9, 30)
    const v = buildSlots([p('2026-11-22', 4), p('2026-11-28', 1)], { range: 'd7', span: spanOf('d7', new Date(now)), gran: 'day', now })
    expect(v.times).toHaveLength(7)
    expect(v.limit).toBe(6)
    expect(v.partial).toBe(true)
    expect(v.pin).toBe(5)
    expect(v.rows[0]?.requests).toBe(4)
    expect(v.rows[3]).toBeNull()
  })

  it('reads "YYYY-MM-DD HH:mm" and "YYYY-MM-DD" as local time', () => {
    expect(pointTime('2026-11-28 14:00')).toBe(at(2026, 11, 28, 14))
    expect(pointTime('2026-11-28')).toBe(at(2026, 11, 28))
    expect(Number.isNaN(pointTime('bad'))).toBe(true)
  })
})

describe('insightFormat', () => {
  it('writes short and full figures, never 0 for no value', () => {
    expect(compact(1_874_500, 'tokens')).toBe('1.87M')
    expect(compact(12.05, 'money')).toBe('$12.05')
    expect(full(17093, 'requests')).toBe('17,093')
    expect(full(1234.5, 'money')).toBe('$1,234.50')
    expect(full(null, 'requests')).toBe('—')
  })
  it('writes shares, "—" for unknown sides and the empty word for a zero whole', () => {
    expect(share(25, 100)).toBe('25.0%')
    expect(share(null, 100)).toBe('—')
    expect(share(1, 0, 'none')).toBe('none')
  })
  it('keeps a name in its colour slot once seen; the sixth name onward is "other"', () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f']
    expect(names.map((n) => rankSlot('spec', n))).toEqual([1, 2, 3, 4, 5, 0])
    expect(rankSlot('spec', 'c')).toBe(3)
  })
})

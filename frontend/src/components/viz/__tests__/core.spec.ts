import { describe, expect, it, vi } from 'vitest'
import { area, cubic, line, lineWithTail, monotone, runs, type Pt } from '../core/monotone'
import { gridValues, indexAt, locate, maxOf, niceMax, niceStep, tickEvery, isEmpty } from '../core/scale'
import { coverX, coverY, xChipBox, yChipBox } from '../core/ticks'
import { AREA_STOPS, TREND_MAIN_STOPS, TREND_SPARK_STOPS, areaSpan, cursorStops } from '../core/gradients'
import { MIN_TH, ribbonLayout } from '../core/ribbon'
import { compatible, flatten, mix, sameState, Morpher, type MorphFrame } from '../core/morph'
import { isOver, thresholdGeom } from '../core/threshold'
import { MARK_MIN_GAP, bucketOf, placeMarks } from '../core/histogram'
import { gridRows, xTickRows } from '../core/axes'
import { formatDuration } from '../core/format'
import { CrosshairGroup } from '../core/crosshair'

/* Point on a cubic Bézier. */
function bez(a: Pt, c1: Pt, c2: Pt, b: Pt, t: number): Pt {
  const u = 1 - t
  return {
    x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y
  }
}
const pts = (ys: number[]): Pt[] => ys.map((y, i) => ({ x: i * 10, y }))
const moves = (d: string) => (d.match(/M/g) ?? []).length
const curves = (d: string) => (d.match(/C/g) ?? []).length

describe('monotone path', () => {
  it('never overshoots its neighbours', () => {
    const p = pts([50, 10, 12, 80, 80, 20, 0, 0, 40])
    const c = cubic(p)
    for (let j = 0; j < p.length - 1; j++) {
      const s = c.segs[j]
      const lo = Math.min(p[j].y, p[j + 1].y) - 1e-9
      const hi = Math.max(p[j].y, p[j + 1].y) + 1e-9
      for (let t = 0; t <= 1; t += 0.05) {
        const q = bez(p[j], { x: s[0], y: s[1] }, { x: s[2], y: s[3] }, p[j + 1], t)
        expect(q.y).toBeGreaterThanOrEqual(lo)
        expect(q.y).toBeLessThanOrEqual(hi)
      }
    }
  })

  it('is flat at a local peak and passes through every point', () => {
    const p = pts([0, 30, 0])
    const c = cubic(p)
    /* Tangent at the peak is 0: the control points either side sit at the peak's height. */
    expect(c.segs[0][3]).toBeCloseTo(30)
    expect(c.segs[1][1]).toBeCloseTo(30)
    const d = monotone(p)
    expect(d.startsWith('M0,0')).toBe(true)
    expect(d).toContain(' 10,30C')
    expect(d.endsWith(' 20,0')).toBe(true)
    expect(curves(d)).toBe(2)
  })

  it('draws two points as a straight cubic', () => {
    const [c1x, c1y, c2x, c2y] = cubic(pts([0, 30])).segs[0]
    expect([c1x, c1y, c2x, c2y].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([3.333333, 10, 6.666667, 20])
  })

  it('handles empty input and a single point', () => {
    expect(monotone([])).toBe('')
    expect(line([])).toBe('')
    expect(line([null, null])).toBe('')
    expect(monotone([{ x: 5, y: 7 }])).toBe('M5,7l0.01,0')
    expect(area([{ x: 5, y: 7 }], 100)).toBe('')
  })
})

describe('missing buckets', () => {
  const p = [{ x: 0, y: 1 }, { x: 10, y: 2 }, null, { x: 30, y: 3 }, { x: 40, y: 4 }]
  it('splits into runs and never bridges the gap', () => {
    const r = runs(p)
    expect(r.map((x) => [x.start, x.pts.length])).toEqual([
      [0, 2],
      [3, 2]
    ])
    const d = line(p)
    expect(moves(d)).toBe(2)
    expect(d).toContain('M30,3')
    /* No segment ends at x = 20 (the missing bucket). */
    expect(d).not.toMatch(/ 20,/)
  })

  it('closes each run of the area separately; single-point runs get no area', () => {
    const d = area([...p, null, { x: 60, y: 9 }], 100)
    expect((d.match(/Z/g) ?? []).length).toBe(2)
    expect(d).toContain('L10,100L0,100Z')
  })

  it('treats non-finite values as missing', () => {
    expect(runs([{ x: 0, y: NaN }, { x: 1, y: 1 }]).length).toBe(1)
  })
})

describe('running bucket tail', () => {
  it('splits the last segment into the dashed tail, sharing tangents', () => {
    const p = pts([10, 20, 15, 30])
    const lt = lineWithTail(p, true)
    expect(curves(lt.solid)).toBe(2)
    expect(lt.tail.startsWith('M20,15C')).toBe(true)
    expect(curves(lt.tail)).toBe(1)
    /* Same tangents as the full curve: the tail is the full curve's last segment. */
    expect(monotone(p).endsWith(lt.tail.slice(lt.tail.indexOf('C')))).toBe(true)
  })

  it('draws no tail when not partial or when the last run ends early', () => {
    expect(lineWithTail(pts([1, 2, 3]), false).tail).toBe('')
    expect(lineWithTail([{ x: 0, y: 1 }, { x: 1, y: 2 }, null], true).tail).toBe('')
  })

  it('a running bucket alone after a gap is a dot', () => {
    expect(lineWithTail([{ x: 0, y: 1 }, null, { x: 2, y: 3 }], true).tail).toBe('M2,3l0.01,0')
  })
})

describe('scale', () => {
  it('picks nice steps and maxima', () => {
    expect(niceStep(0)).toBe(1)
    expect(niceStep(17)).toBe(20)
    expect(niceStep(0.23)).toBe(0.25)
    expect(niceMax(63971146 * 1.06, 4)).toBe(80_000_000)
    expect(niceMax(0)).toBe(1)
  })

  it('ignores missing buckets when looking for the top', () => {
    expect(maxOf([[1, null, 5], null, [3]])).toBe(5)
    expect(isEmpty([[null, null], undefined])).toBe(true)
    expect(isEmpty([[null, 0]])).toBe(false)
  })

  it('thins time labels to at most maxTicks', () => {
    expect(tickEvery(24, 12, 'hour')).toBe(2)
    expect(tickEvery(60, 8, 'minute')).toBe(10)
    expect(tickEvery(7, 10, 'day')).toBe(1)
  })

  it('locates a time inside its bucket, and -1 outside the range', () => {
    const t = [0, 100, 200]
    expect(locate(t, 100, 0)).toBe(0)
    expect(locate(t, 100, 199)).toBe(1)
    expect(locate(t, 100, 299)).toBe(2)
    expect(locate(t, 100, 300)).toBe(-1)
    expect(locate(t, 100, -1)).toBe(-1)
    expect(locate([], 100, 5)).toBe(-1)
    expect(locate(t, 100, null)).toBe(-1)
  })

  it('grid lines stay at the top or under it, about `count` of them, whatever the magnitude', () => {
    expect(gridValues(80_000_000, 4)).toEqual([20_000_000, 40_000_000, 60_000_000, 80_000_000])
    expect(gridValues(1, 4)).toEqual([0.25, 0.5, 0.75, 1])
    /* Review repro: an absolute 1e-9 tolerance let 1e-12 grow 4,004 lines, 4,000 of them past the top. */
    for (const max of [1e-12, 1e-15, 7e-7, 0.3, 1e15]) {
      const v = gridValues(max, 4)
      expect(v.length).toBeGreaterThan(0)
      expect(v.length).toBeLessThanOrEqual(5)
      expect(v.every((x) => x > 0 && x <= max)).toBe(true)
    }
    expect(gridValues(1e-12, 4)).toEqual([2.5e-13, 5e-13, 7.5e-13, 1e-12])
    /* Index × step, not a running sum: 0.1 + 0.1 + 0.1 would land just past 0.3 and drop the top line. */
    expect(gridValues(0.3, 4)).toEqual([0.1, 0.2, 0.3])
    /* Never more than 50 lines, even for a count that asks for more. */
    expect(gridValues(1, 1000).length).toBeLessThanOrEqual(50)
  })

  it('a max that is not a positive finite number has no grid', () => {
    for (const max of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) expect(gridValues(max, 4)).toEqual([])
  })

  it('maps a pixel back to the nearest bucket, clamped to the limit', () => {
    expect(indexAt(64, 10, 20, 110, 9)).toBe(4)
    expect(indexAt(500, 10, 20, 110, 6)).toBe(6)
    expect(indexAt(-50, 10, 20, 110, 6)).toBe(0)
  })
})

describe('tick give-way', () => {
  it('hides only the x labels the time chip covers', () => {
    const ticks = [
      { x: 20, w: 30, start: true },
      { x: 100, w: 30, start: false },
      { x: 160, w: 30, start: false }
    ]
    const box = xChipBox(110, 28, 20, 300, 200)
    expect(coverX(ticks, box.x - 4, box.x + box.w + 4)).toEqual([false, true, false])
    expect(coverX(ticks, null, null)).toEqual([false, false, false])
  })

  it('hides y labels within the value chip band', () => {
    const rows = [{ y: 40 }, { y: 80 }, { y: 120 }]
    expect(coverY(rows, 72, 95)).toEqual([false, true, false])
    expect(coverY(rows, 60, 76)).toEqual([false, true, false])
    expect(coverY(rows, 60, 70)).toEqual([false, false, false])
    expect(coverY(rows, null, null)).toEqual([false, false, false])
  })

  it('sizes chips from the text, with minimum widths, and keeps the time chip inside the plot', () => {
    expect(yChipBox(50, 10, 700)).toEqual({ x: 704, y: 41, w: 30, h: 18 })
    expect(yChipBox(50, 31, 700).w).toBe(43)
    const left = xChipBox(20, 30, 20, 700, 300)
    expect(left.x).toBe(20)
    expect(xChipBox(700, 30, 20, 700, 300).x).toBe(678)
    const right = xChipBox(720, 30, 20, 700, 300)
    expect(right.x + right.w).toBe(730)
  })
})

describe('gradients', () => {
  it('area fades from full to nothing in 9 eased stops', () => {
    expect(AREA_STOPS).toHaveLength(9)
    expect(AREA_STOPS[0]).toEqual([0, 1])
    expect(AREA_STOPS[8]).toEqual([1, 0])
    for (let i = 1; i < 9; i++) expect(AREA_STOPS[i][1]).toBeLessThan(AREA_STOPS[i - 1][1])
  })

  it('main lines start at half strength, sparks disappear at the left', () => {
    expect(TREND_MAIN_STOPS[0][1]).toBe(0.5)
    expect(TREND_MAIN_STOPS.at(-1)?.[1]).toBe(1)
    expect(TREND_SPARK_STOPS[0][1]).toBe(0)
    expect(TREND_SPARK_STOPS.at(-1)?.[1]).toBe(1)
  })

  it('hugs the line: from its top to 30% of the plot below its bottom, capped at the base, at least 12px', () => {
    expect(areaSpan([50, 80, null, 60], 200, 180, 0.3)).toEqual({ y1: 50, y2: 134 })
    expect(areaSpan([150, 190], 200, 180, 0.3)).toEqual({ y1: 150, y2: 200 })
    expect(areaSpan([100, 100], 200, 0, 0.3)).toEqual({ y1: 100, y2: 112 })
    expect(areaSpan([null], 200, 180)).toBeNull()
  })

  it('the cursor rule is most solid at the point and invisible at the top', () => {
    const s = cursorStops(0.5)
    expect(s[0]).toEqual([0, 0])
    const peak = s.reduce((a, b) => (b[1] > a[1] ? b : a))
    expect(peak[0]).toBe(0.5)
    expect(cursorStops(null)).toHaveLength(3)
  })
})

describe('ribbon geometry', () => {
  const items = [
    { id: 'a', share: 0.5, color: 'red' },
    { id: 'b', share: 0.3, color: 'green' },
    { id: 'c', share: 0.2, color: 'blue' },
    { id: 'd', share: 0.0001, color: 'gray' }
  ]
  const L = ribbonLayout(items, { rowH: 46, rowTop: 6, width: 120, gap: 2 })

  it('lands every ribbon centred on its row', () => {
    L.bands.forEach((b, i) => expect(b.yr + b.th / 2).toBeCloseTo(6 + i * 46 + 23))
  })

  it('thickness follows the share; tiny shares keep a visible minimum', () => {
    const [a, b, c, d] = L.bands
    expect(a.th / b.th).toBeCloseTo(0.5 / 0.3)
    expect(b.th / c.th).toBeCloseTo(0.3 / 0.2)
    expect(d.th).toBe(MIN_TH)
    expect(a.th).toBeCloseTo(46 * 0.82)
  })

  it('stacks the sources with the gap and centres the stack on the list', () => {
    for (let i = 1; i < L.bands.length; i++) {
      expect(L.bands[i].y0 - (L.bands[i - 1].y0 + L.bands[i - 1].th)).toBeCloseTo(2)
    }
    const top = L.bands[0].y0
    const last = L.bands.at(-1)!
    const bottom = last.y0 + last.th
    expect((top + bottom) / 2).toBeCloseTo(6 + (4 * 46) / 2)
    expect(L.height).toBe(6 + 4 * 46)
  })

  it('has one seam per neighbouring pair, closing the gap from source to landing', () => {
    expect(L.seams).toHaveLength(3)
    const a = L.bands[0]
    const b = L.bands[1]
    expect(L.seams[0].d.startsWith(`M6,${Math.round((a.y0 + a.th) * 100) / 100}C`)).toBe(true)
    expect(L.seams[0].d.endsWith(`6,${Math.round(b.y0 * 100) / 100}Z`)).toBe(true)
    expect(L.seams[0].above).toBe('red')
    expect(L.seams[0].below).toBe('green')
  })

  it('handles an empty list', () => {
    expect(ribbonLayout([], { rowH: 46, rowTop: 0, width: 100, gap: 2 }).bands).toEqual([])
  })
})

describe('morph', () => {
  const a = { v: [{ x: 0, y: 0 }, null, { x: 2, y: 2 }] }
  const b = { v: [{ x: 0, y: 10 }, null, { x: 2, y: 20 }] }

  it('interpolates only states with the same buckets and gaps', () => {
    expect(compatible(a, b)).toBe(true)
    expect(compatible(a, { v: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }] })).toBe(false)
    expect(compatible(a, { v: [{ x: 0, y: 0 }] })).toBe(false)
    expect(compatible(a, { w: a.v })).toBe(false)
    expect(mix(a, b, 0.5).v).toEqual([{ x: 0, y: 5 }, null, { x: 2, y: 11 }])
    expect(flatten(b, 99).v).toEqual([{ x: 0, y: 99 }, null, { x: 2, y: 99 }])
    expect(sameState(a, { v: [...a.v] })).toBe(true)
    expect(sameState(a, b)).toBe(false)
  })

  it('lands at once with reduced motion', () => {
    document.documentElement.dataset.motion = 'reduced'
    const frames: MorphFrame[] = []
    const m = new Morpher((f) => frames.push(f))
    m.set(a, 'morph')
    m.set(b, 'morph')
    m.set({ v: [{ x: 0, y: 1 }] }, 'morph')
    expect(frames.map((f) => [f.opacity, f.ghostOpacity])).toEqual([
      [1, null],
      [1, null],
      [1, null]
    ])
    expect(frames[1].state).toBe(b)
    delete document.documentElement.dataset.motion
  })

  it('morphs point by point, or cross-fades when the buckets change', () => {
    document.documentElement.dataset.motion = 'full'
    vi.useFakeTimers()
    const frames: MorphFrame[] = []
    const ghost = vi.fn()
    const m = new Morpher((f) => frames.push(f), ghost)
    m.set(a, 'none')
    m.set(b, 'morph')
    vi.advanceTimersByTime(200)
    const mid = frames.at(-1)!.state.v[2]!
    expect(mid.y).toBeGreaterThan(2)
    expect(mid.y).toBeLessThan(20)
    vi.advanceTimersByTime(400)
    expect(frames.at(-1)!.state).toEqual(b)
    m.set({ v: [{ x: 0, y: 1 }] }, 'morph')
    expect(ghost).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60)
    const f = frames.at(-1)!
    expect(f.ghostOpacity).not.toBeNull()
    expect(f.opacity).toBeLessThan(1)
    vi.advanceTimersByTime(300)
    expect(frames.at(-1)!.ghostOpacity).toBeNull()
    vi.useRealTimers()
    delete document.documentElement.dataset.motion
  })
})

describe('threshold', () => {
  const Y = (v: number) => 100 - v * 10
  it('clips the side over the limit', () => {
    expect(thresholdGeom({ value: 3 }, 10, Y, 120)).toEqual({ on: true, y: 70, clipY: 0, clipH: 70 })
    expect(thresholdGeom({ value: 3, dir: 'below' }, 10, Y, 120)).toEqual({ on: true, y: 70, clipY: 70, clipH: 50 })
  })
  it('is off when the limit is outside the axis', () => {
    expect(thresholdGeom({ value: 30 }, 10, Y, 120).on).toBe(false)
    expect(thresholdGeom(null, 10, Y, 120).on).toBe(false)
  })
  it('tells over from not over, strictly', () => {
    expect(isOver(3.1, { value: 3 })).toBe(true)
    expect(isOver(3, { value: 3 })).toBe(false)
    expect(isOver(2, { value: 3, dir: 'below' })).toBe(true)
    expect(isOver(null, { value: 3 })).toBe(false)
    expect(isOver(9, { value: 3 }, false)).toBe(false)
  })
})

describe('histogram marks', () => {
  const buckets = [
    { lo: 0, hi: 100 },
    { lo: 100, hi: 200 },
    { lo: 200, hi: 500 },
    { lo: 500, hi: 1000 },
    { lo: 1000, hi: 2000 },
    { lo: 2000, hi: null }
  ]
  const opts = { L: 16, bw: 60, W: 392, R: 16, labelW: (t: string) => t.length * 6, text: (m: { key: string }) => `${m.key} 9.99s` }
  it('puts each mark in its bucket; the open bucket takes everything above', () => {
    expect(bucketOf(buckets, 150)).toBe(1)
    expect(bucketOf(buckets, 99999)).toBe(5)
  })
  it('keeps rules apart and labels from overlapping', () => {
    const marks = placeMarks(
      buckets,
      [
        { key: 'P50', ms: 1702 },
        { key: 'P90', ms: 5665 },
        { key: 'P95', ms: 7883 },
        { key: 'P99', ms: 14467 },
        { key: 'P0', ms: null }
      ],
      opts
    )
    expect(marks.map((m) => m.key)).toEqual(['P50', 'P90', 'P95', 'P99'])
    for (let i = 1; i < marks.length; i++) expect(marks[i].x - marks[i - 1].x).toBeGreaterThanOrEqual(MARK_MIN_GAP - 1)
    for (const a of marks)
      for (const b of marks) if (a !== b && a.row === b.row) expect(a.x1 + 4 <= b.x0 || b.x1 + 4 <= a.x0).toBe(true)
    expect(Math.max(...marks.map((m) => m.x))).toBeLessThanOrEqual(392 - 16 - 2 + 0.5)
  })
})

describe('axes', () => {
  it('writes no labels when there are no samples', () => {
    const rows = gridRows(80, (v) => 100 - v, String, true)
    expect(rows.length).toBe(4)
    expect(rows.every((r) => r.label == null)).toBe(true)
  })
  it('labels every n-th bucket and anchors the first at its start', () => {
    const t = xTickRows(24, (i) => i * 10, Array.from({ length: 24 }, (_, i) => `${i}`), 12, 'hour')
    expect(t.filter((x) => x.label != null).map((x) => x.label)).toEqual(['0', '2', '4', '6', '8', '10', '12', '14', '16', '18', '20', '22'])
    expect(t[0].start).toBe(true)
    expect(t[1].major).toBe(false)
  })
})

describe('formatDuration', () => {
  it.each([
    [850, '850ms'],
    [3820, '3.82s'],
    [12400, '12.4s'],
    [87000, '1m 27s'],
    [7_500_000, '2h 5m'],
    [null, '—']
  ])('%s → %s', (ms, out) => expect(formatDuration(ms)).toBe(out))
})

describe('shared crosshair', () => {
  it('syncs members by time, hides out-of-range members, and leaves after a pause', () => {
    vi.useFakeTimers()
    const g = new CrosshairGroup('t')
    const a = vi.fn()
    const b = vi.fn()
    const sub = vi.fn()
    g.add({ id: 'a', locate: (ts) => locate([0, 10, 20], 10, ts), show: a })
    g.add({ id: 'b', locate: (ts) => locate([20, 25], 5, ts), show: b })
    g.subscribe(sub)
    g.publish(12, 'a')
    g.publish(22, 'a')
    vi.advanceTimersByTime(20)
    expect(a).toHaveBeenCalledTimes(1)
    expect(a).toHaveBeenLastCalledWith(2, 22, 'a')
    expect(b).toHaveBeenLastCalledWith(0, 22, 'a')
    g.publish(5, 'a')
    vi.advanceTimersByTime(20)
    expect(b).toHaveBeenLastCalledWith(-1, 5, 'a')
    g.leave('a')
    vi.advanceTimersByTime(50)
    expect(sub).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(60)
    expect(a).toHaveBeenLastCalledWith(-1, null, 'a')
    expect(sub).toHaveBeenLastCalledWith(null, 'a')
    vi.useRealTimers()
  })
})

// Round 11 (M): the document's duration tokens are read once per motion setting, not on every chart update (each read
// forced a page-wide style recalc right after a click).
describe('cssMs', () => {
  it('reads a document token once per motion setting, and an element token every time', async () => {
    const { cssMs, resetCssMsForTests } = await import('../core/motion')
    resetCssMsForTests()
    const root = document.documentElement
    root.style.setProperty('--motion-slow', '420ms')
    const spy = vi.spyOn(window, 'getComputedStyle')
    expect(cssMs('--motion-slow', 1)).toBe(420)
    expect(cssMs('--motion-slow', 1)).toBe(420)
    expect(spy).toHaveBeenCalledTimes(1)
    root.dataset.motion = 'reduce'
    root.style.setProperty('--motion-slow', '0ms')
    expect(cssMs('--motion-slow', 1)).toBe(0)
    expect(spy).toHaveBeenCalledTimes(2)
    const el = document.createElement('div')
    el.style.setProperty('--motion-fade', '0.2s')
    document.body.appendChild(el)
    expect(cssMs('--motion-fade', 1, el)).toBe(200)
    expect(cssMs('--motion-fade', 1, el)).toBe(200)
    expect(spy).toHaveBeenCalledTimes(4)
    expect(cssMs('--unset-token', 77)).toBe(77)
    spy.mockRestore()
    delete root.dataset.motion
    root.style.removeProperty('--motion-slow')
    el.remove()
    resetCssMsForTests()
  })

  // F1: each token name was a read of its own, so the first chart on the next page to use another token (the usage
  // page's fade after the dashboard's slow morph) recalculated the page's style right as its data arrived (53ms at
  // 1440). One read takes every motion token of the setting.
  it('reads all the motion tokens of a setting in one go', async () => {
    const { cssMs, resetCssMsForTests } = await import('../core/motion')
    resetCssMsForTests()
    const root = document.documentElement
    root.style.setProperty('--motion-slow', '420ms')
    root.style.setProperty('--motion-fade', '180ms')
    root.style.setProperty('--motion-base', '220ms')
    const spy = vi.spyOn(window, 'getComputedStyle')
    expect(cssMs('--motion-slow', 1)).toBe(420)
    expect(cssMs('--motion-fade', 1)).toBe(180)
    expect(cssMs('--motion-base', 1)).toBe(220)
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockRestore()
    for (const name of ['--motion-slow', '--motion-fade', '--motion-base']) root.style.removeProperty(name)
    resetCssMsForTests()
  })
})

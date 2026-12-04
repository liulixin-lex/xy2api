// Round 11 (A0 P2-02): a click that reloads the usage list paints its own answer first; the reload starts once that
// frame is out (a quick answer no longer lands its full-table render in the click's frame).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { afterPaint, useAfterPaint } from '../afterPaint'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('afterPaint', () => {
  it('runs the work after the next frame, not in the click', () => {
    vi.useFakeTimers()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    const work = vi.fn()
    afterPaint(work)
    expect(work).not.toHaveBeenCalled()
    // the frame's callback runs before its paint: still not yet
    frames.shift()!(0)
    expect(work).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(work).toHaveBeenCalledTimes(1)
  })

  it('still runs (on the next task) where there are no frames', () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', undefined)
    const work = vi.fn()
    afterPaint(work)
    expect(work).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(work).toHaveBeenCalledTimes(1)
  })

  // Round 19 (R21): queued work belongs to the page; leaving it within that frame drops the work.
  it('drops the work when cancelled, before or after the frame', () => {
    vi.useFakeTimers()
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const work = vi.fn()
    afterPaint(work)()
    const cancel = afterPaint(work)
    frames.forEach((frame) => frame(0))
    cancel()
    vi.runAllTimers()
    expect(work).not.toHaveBeenCalled()
  })

  it('useAfterPaint drops what is queued when its scope goes', () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', undefined)
    const work = vi.fn()
    const scope = effectScope()
    const paint = scope.run(() => useAfterPaint())!
    paint(work)
    scope.stop()
    vi.runAllTimers()
    expect(work).not.toHaveBeenCalled()
    paint(work) // after the page went: nothing is queued at all
    vi.runAllTimers()
    expect(work).not.toHaveBeenCalled()
  })
})

describe('the admin usage page defers its click-driven reloads', () => {
  it('sorts, pages and refreshes through afterPaint', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const source = readFileSync(resolve(process.cwd(), 'src/views/admin/UsageView.vue'), 'utf8')
    expect(source).toMatch(/const handlePageChange = \(p: number\) => \{ pagination\.page = p; afterPaint\(/)
    expect(source).toMatch(/const handleSort = [\s\S]{0,160}afterPaint\(\(\) => void reloadUsage\(\)\)/)
    expect(source).toContain('const refreshData = () => afterPaint(refreshNow)')
  })
})

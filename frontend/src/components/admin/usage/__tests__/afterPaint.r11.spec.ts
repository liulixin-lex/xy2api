// Round 11 (A0 P2-02): a click that reloads the usage list paints its own answer first; the reload starts once that
// frame is out (a quick answer no longer lands its full-table render in the click's frame).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { afterPaint } from '../afterPaint'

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

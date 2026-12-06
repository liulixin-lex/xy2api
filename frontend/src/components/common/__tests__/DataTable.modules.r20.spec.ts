import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { createFitSheet } from '../dataTable/fitSheet'
import { holdReducedMotionRule, REDUCED_MOTION_SELECTOR } from '../dataTable/reducedMotion'
import { createScrollIdle, scrollPageBy, SCROLL_IDLE_MS, SCROLL_STALE_MS } from '../dataTable/scrollIdle'
import { buildRenderRows, isPrepend, listEnd, nextLaidOut, offsetOfKey, PAD_BOTTOM_KEY, PAD_TOP_KEY, shrinkStep, withPads } from '../dataTable/windowRows'
import { createRecordSig, medianHeight, pickSizer, sameSizer, shallowSig, type RecordMeasure } from '../dataTable/recordMeasure'
import { captureRowFocus, moveFocusToLast, sameControl } from '../dataTable/rowFocus'

// Round 20: the modules DataTable's window, fit and holds are built from (components/common/dataTable).

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
  document.adoptedStyleSheets = []
  document.querySelectorAll('style[data-dt-fit-sheet]').forEach((el) => el.remove())
})

describe('fitSheet: a table’s own rules for what its fit works out (E1)', () => {
  it('writes a value only when it changes, matches only the elements its selector names, and goes with dispose', () => {
    document.body.innerHTML = '<div data-dt-fit="t1"><table><tbody><tr><td class="a">x</td><td class="b">y</td></tr></tbody></table></div>'
    const sheet = createFitSheet(document)
    const a = document.querySelector<HTMLElement>('td.a')!
    const b = document.querySelector<HTMLElement>('td.b')!
    expect(sheet.set('[data-dt-fit="t1"] td.a', '--dt-gap-half', '4px')).toBe(true)
    // The same value again: nothing is written (nothing restyles).
    expect(sheet.set('[data-dt-fit="t1"] td.a', '--dt-gap-half', '4px')).toBe(false)
    expect(sheet.get('[data-dt-fit="t1"] td.a', '--dt-gap-half')).toBe('4px')
    expect(getComputedStyle(a).getPropertyValue('--dt-gap-half').trim()).toBe('4px')
    expect(getComputedStyle(b).getPropertyValue('--dt-gap-half').trim()).toBe('')
    // In a constructed sheet the document adopts (no <style> element a content security policy could refuse).
    expect(document.adoptedStyleSheets).toHaveLength(1)
    expect(document.querySelector('style[data-dt-fit-sheet]')).toBeNull()
    // null removes the property; removing what was never set writes nothing.
    expect(sheet.set('[data-dt-fit="t1"] td.a', '--dt-gap-half', null)).toBe(true)
    expect(getComputedStyle(a).getPropertyValue('--dt-gap-half').trim()).toBe('')
    expect(sheet.set('[data-dt-fit="t1"] td.b', 'left', null)).toBe(false)
    sheet.set('[data-dt-fit="t1"] td.b', 'left', 'auto')
    sheet.dispose()
    expect(document.adoptedStyleSheets).toHaveLength(0)
  })

  it('falls back to a <style> element where the document cannot adopt a constructed sheet', () => {
    document.body.innerHTML = '<table><tbody><tr><td class="a">x</td></tr></tbody></table>'
    // A browser without adoptedStyleSheets (the document's own property hides the prototype's for this test).
    Object.defineProperty(document, 'adoptedStyleSheets', { value: undefined, configurable: true })
    try {
      const sheet = createFitSheet(document)
      expect(sheet.set('td.a', '--dt-boost', '12px')).toBe(true)
      const style = document.querySelector('style[data-dt-fit-sheet]') as HTMLStyleElement
      expect(style).not.toBeNull()
      expect((style.sheet!.cssRules[0] as CSSStyleRule).style.getPropertyValue('--dt-boost')).toBe('12px')
      expect(getComputedStyle(document.querySelector('td.a')!).getPropertyValue('--dt-boost').trim()).toBe('12px')
      sheet.dispose()
      expect(document.querySelector('style[data-dt-fit-sheet]')).toBeNull()
    } finally {
      delete (document as { adoptedStyleSheets?: unknown }).adoptedStyleSheets
    }
  })

  // Dec 5: a rule edited in place (rule.style.setProperty) gets mutable declarations in Chromium, and each element it
  // matches costs more to style (rowcost: 396 against 359 ms per 100 new rows at 4x CPU). Each change writes the rule anew.
  it('writes each rule whole, as text: one rule per selector, in order, replaced on a change, gone with its last value', () => {
    document.body.innerHTML = '<table><tbody><tr><td class="a">x</td><td class="b">y</td></tr></tbody></table>'
    const sheet = createFitSheet(document)
    const texts = () => Array.from(document.adoptedStyleSheets[0].cssRules, (rule) => rule.cssText.replace(/\s+/g, ''))
    sheet.set('td.a', '--x', '1px')
    sheet.set('td.b', '--y', '2px')
    sheet.set('td.a', '--z', '3px')
    expect(texts()).toEqual(['td.a{--x:1px;--z:3px;}', 'td.b{--y:2px;}'])
    const before = document.adoptedStyleSheets[0].cssRules[0]
    sheet.set('td.a', '--x', '4px')
    expect(document.adoptedStyleSheets[0].cssRules[0]).not.toBe(before)
    expect(texts()).toEqual(['td.a{--x:4px;--z:3px;}', 'td.b{--y:2px;}'])
    expect(getComputedStyle(document.querySelector('td.a')!).getPropertyValue('--x').trim()).toBe('4px')
    sheet.set('td.a', '--x', null)
    sheet.set('td.a', '--z', null)
    expect(texts()).toEqual(['td.b{--y:2px;}'])
    expect(sheet.get('td.a', '--z')).toBeNull()
    sheet.dispose()
  })
})

describe('reducedMotion: nothing in a table transitions with reduced motion (round 19, problem 1)', () => {
  afterEach(() => {
    delete document.documentElement.dataset.motion
  })
  const rule = () => document.adoptedStyleSheets.flatMap((sheet) => Array.from(sheet.cssRules, (r) => r.cssText.replace(/\s+/g, '')))

  it('has the rule only while <html data-motion="reduce">, follows a switch, and goes with the last table', async () => {
    document.documentElement.dataset.motion = 'full'
    const first = holdReducedMotionRule()
    const second = holdReducedMotionRule()
    // Motion on: no rule at all (as a fixed rule it cost every element a style check).
    expect(rule()).toEqual([])
    document.documentElement.dataset.motion = 'reduce'
    await Promise.resolve()
    expect(rule()).toEqual([`${REDUCED_MOTION_SELECTOR.replace(/\s+/g, '')}{transition-property:none;}`])
    document.body.innerHTML = '<div data-dt-fit="t"><table><tbody><tr><td>x</td></tr></tbody></table></div><p>outside</p>'
    expect(getComputedStyle(document.querySelector('td')!).transitionProperty).toBe('none')
    expect(document.querySelector('td')!.matches(REDUCED_MOTION_SELECTOR)).toBe(true)
    expect(document.querySelector('p')!.matches(REDUCED_MOTION_SELECTOR)).toBe(false)
    document.documentElement.dataset.motion = 'full'
    await Promise.resolve()
    expect(rule()).toEqual([])
    first()
    first() // letting go twice counts once
    document.documentElement.dataset.motion = 'reduce'
    await Promise.resolve()
    expect(rule()).toHaveLength(1)
    second()
    expect(document.adoptedStyleSheets).toHaveLength(0)
  })

  it('DataTable holds no fixed rule of its own for it', () => {
    const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../DataTable.vue'), 'utf8')
    expect(source).not.toMatch(/data-motion='reduce'\]\s*\.table-wrapper/)
    expect(source).toContain('holdReducedMotionRule()')
  })
})

// Dec 5: what the fit's values cost (useColumnFit's header). jsdom has no style cost to measure, so this pins the two
// choices in DataTable's styles: the values are not registered (a registered value declared on each cell cost every new
// row about 45 ms of style per 100 rows at 4x CPU), and a cell's children take no gap of their own (unregistered values
// inherit: without the reset every gap change would restyle the cells' content as well).
describe('the fit’s values in DataTable’s styles', () => {
  const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../DataTable.vue'), 'utf8')
  it('registers neither the gap nor the boost', () => {
    expect(source).not.toMatch(/@property\s+--dt-(gap-half|boost)\b/)
  })
  it('gives a cell’s children an unset gap', () => {
    expect(source).toMatch(/\.table-wrapper :deep\(:where\(\.dt-col > \*\)\) \{\s*--dt-gap-half: initial;\s*\}/)
  })
})

describe('scrollIdle: whether the reader is scrolling (decision 6)', () => {
  function fakeWindow(withScrollEnd: boolean) {
    const target = new EventTarget() as EventTarget & { document: Document; scrollY: number; onscrollend?: null }
    target.document = document
    target.scrollY = 0
    if (withScrollEnd) target.onscrollend = null
    return target as unknown as Window & { scrollY: number }
  }
  const scrollOf = (win: Window, target: EventTarget = win.document) => {
    const event = new Event('scroll')
    Object.defineProperty(event, 'target', { value: target })
    win.dispatchEvent(event)
  }
  const scrollEndOf = (win: Window, target: EventTarget = win.document) => {
    const event = new Event('scrollend')
    Object.defineProperty(event, 'target', { value: target })
    win.dispatchEvent(event)
  }

  it('with scrollend: waiters run inside the scrollend event (momentum included), at once when no scroll is on', () => {
    vi.useFakeTimers()
    let clock = 0
    const win = fakeWindow(true)
    const idle = createScrollIdle(win, () => clock)
    const ran: string[] = []
    idle.whenScrollIdle(() => ran.push('now'))
    expect(ran).toEqual(['now'])
    scrollOf(win)
    expect(idle.userScrolling()).toBe(true)
    idle.whenScrollIdle(() => ran.push('after'))
    const cancel = idle.whenScrollIdle(() => ran.push('cancelled'))
    cancel()
    // Momentum: no idle timeout ends a scroll while the browser has not sent scrollend.
    clock = SCROLL_IDLE_MS + 50
    vi.advanceTimersByTime(SCROLL_IDLE_MS + 50)
    expect(ran).toEqual(['now'])
    win.dispatchEvent(new Event('scrollend'))
    expect(ran).toEqual(['now', 'after'])
    expect(idle.userScrolling()).toBe(false)
    idle.dispose()
  })

  it('with scrollend: a scrollend that never comes holds the waiters SCROLL_STALE_MS at most', () => {
    vi.useFakeTimers()
    let clock = 0
    const win = fakeWindow(true)
    const idle = createScrollIdle(win, () => clock)
    scrollOf(win)
    const ran: number[] = []
    idle.whenScrollIdle(() => ran.push(clock))
    clock = SCROLL_STALE_MS + 1
    vi.advanceTimersByTime(SCROLL_STALE_MS + 1)
    expect(ran).toEqual([SCROLL_STALE_MS + 1])
    idle.dispose()
  })

  it('without scrollend: a scroll ends SCROLL_IDLE_MS after its last event', () => {
    vi.useFakeTimers()
    let clock = 0
    const win = fakeWindow(false)
    const idle = createScrollIdle(win, () => clock)
    scrollOf(win)
    const ran: number[] = []
    idle.whenScrollIdle(() => ran.push(clock))
    clock = 150
    scrollOf(win)
    clock = 200
    vi.advanceTimersByTime(200)
    // The second event (at 150) keeps the scroll on until 350.
    expect(ran).toEqual([])
    clock = 360
    vi.advanceTimersByTime(200)
    expect(ran).toEqual([360])
    idle.dispose()
  })

  // Review 3, #10: one boolean for every scroll target let a sideways box's scrollend release the waiters while the page
  // still coasted (a hold then wrote the page's offset into the reader's momentum).
  it('with scrollend: ends each scroll target on its own; the waiters go when the last one ends', () => {
    const win = fakeWindow(true)
    const idle = createScrollIdle(win, () => 0)
    const box = document.createElement('div')
    scrollOf(win)
    scrollOf(win, box)
    const ran: string[] = []
    idle.whenScrollIdle(() => ran.push('idle'))
    scrollEndOf(win, box)
    expect(ran).toEqual([])
    expect(idle.userScrolling()).toBe(true)
    scrollEndOf(win)
    expect(ran).toEqual(['idle'])
    expect(idle.userScrolling()).toBe(false)
    idle.dispose()
  })

  it('with scrollend: a target whose scrollend never comes counts SCROLL_STALE_MS after its own last event', () => {
    vi.useFakeTimers()
    let clock = 0
    const win = fakeWindow(true)
    const idle = createScrollIdle(win, () => clock)
    const box = document.createElement('div')
    scrollOf(win, box) // the box goes away mid-scroll: no scrollend for it
    clock = 400
    scrollOf(win)
    const ran: number[] = []
    idle.whenScrollIdle(() => ran.push(clock))
    clock = 500
    scrollEndOf(win)
    expect(ran).toEqual([])
    clock = SCROLL_STALE_MS + 1
    vi.advanceTimersByTime(SCROLL_STALE_MS + 1)
    expect(ran).toEqual([SCROLL_STALE_MS + 1])
    idle.dispose()
  })

  it('lets whoever waits go when it stops listening (no table holds it any more)', () => {
    const win = fakeWindow(true)
    const idle = createScrollIdle(win, () => 0)
    scrollOf(win)
    const ran: string[] = []
    idle.whenScrollIdle(() => ran.push('idle'))
    idle.detach()
    expect(ran).toEqual(['idle'])
    expect(idle.userScrolling()).toBe(false)
    idle.dispose()
  })

  it('does not count the table’s own page scroll (a hold) as the reader’s', () => {
    const win = fakeWindow(true)
    const idle = createScrollIdle(win, () => 0)
    idle.noteOwnScroll(0)
    scrollOf(win)
    expect(idle.userScrolling()).toBe(false)
    // Only the one event that lands where the table scrolled to.
    scrollOf(win)
    expect(idle.userScrolling()).toBe(true)
    idle.dispose()
  })
})

// Review 3, #6: the root scrolls smoothly (style.css `scroll-smooth`); the numeric scrollBy glided the row being read, and
// the place recorded right after it was the old one.
describe('scrollPageBy: the table’s own correction is an instant scroll to an absolute place', () => {
  it('scrolls to where the page is plus the shift, instantly, never with scrollBy', () => {
    let y = 300
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y)
    const by = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined)
    const to = vi.spyOn(window, 'scrollTo').mockImplementation(((options: ScrollToOptions) => {
      y = options.top ?? y
    }) as never)
    scrollPageBy(40)
    expect(to).toHaveBeenCalledWith({ top: 340, behavior: 'instant' })
    expect(by).not.toHaveBeenCalled()
    scrollPageBy(0.2)
    expect(to).toHaveBeenCalledTimes(1)
    vi.restoreAllMocks()
  })
})

describe('windowRows: the rows a windowed table renders', () => {
  const data = Array.from({ length: 10 }, (_, i) => ({ id: i }))
  const place = (_row: unknown, index: number) => ({ index })
  const item = (index: number, size = 40) => ({ index, start: index * size, end: index * size + size })

  it('puts a spacer between rows mounted apart (the focused row kept by the pin), less the trimmed row line', () => {
    const rows = buildRenderRows(data, [item(0), item(1), item(6)], null, 1, place)
    expect(rows.map((r) => (r.gap ? `gap:${r.height}` : r.index))).toEqual([0, 1, 'gap:161', 6])
  })

  it('keeps the switch’s rows outside the window in their places, hidden and not measured', () => {
    const rows = buildRenderRows(data, [item(3), item(4)], { lo: 1, hi: 6 }, 0, place)
    expect(rows.map((r) => (r.gap ? 'gap' : `${r.index}${r.hidden ? 'h' : ''}${r.measure ? 'm' : ''}`))).toEqual(['1h', '2h', '3m', '4m', '5h', '6h'])
  })

  it('adds the pads as keyed items of the same list', () => {
    const rows = buildRenderRows(data, [item(2)], null, 0, place)
    expect(withPads(rows, 0, 0)).toBe(rows)
    const padded = withPads(rows, 80, 40)
    expect(padded.map((r) => (r.gap ? r.key : r.index))).toEqual([PAD_TOP_KEY, 2, PAD_BOTTOM_KEY])
  })

  it('finds a record’s offset from the sizes before it', () => {
    const sizes: Record<string, number> = { 0: 40, 1: 60, 2: 40 }
    expect(offsetOfKey(data, '2', (row) => row.id, (raw) => sizes[raw] ?? 40)).toBe(100)
    expect(offsetOfKey(data, 'x', (row) => row.id, () => 40)).toBeNull()
  })

  it('unmounts the kept rows from the side with more of them first, in steps', () => {
    expect(shrinkStep({ lo: 0, hi: 99 }, [40, 60], 16)).toEqual({ done: false, keep: { lo: 16, hi: 99 }, taken: 16 })
    expect(shrinkStep({ lo: 0, hi: 99 }, [10, 20], 16)).toEqual({ done: false, keep: { lo: 0, hi: 83 }, taken: 16 })
    // Both sides in one step when one runs out.
    expect(shrinkStep({ lo: 38, hi: 70 }, [40, 60], 16)).toEqual({ done: false, keep: { lo: 40, hi: 60 }, taken: 12 })
    expect(shrinkStep({ lo: 40, hi: 60 }, [40, 60], 16)).toEqual({ done: true, keep: null, taken: 0 })
  })

  it('tells a prepend (new records above, a tail may go) from anything else', () => {
    expect(isPrepend([5, 4, 1, 2, 3], [1, 2, 3])).toBe(true)
    expect(isPrepend([5, 4, 1, 2], [1, 2, 3])).toBe(true)
    expect(isPrepend([1, 2, 3], [1, 2, 3])).toBe(false)
    expect(isPrepend([5, 1, 3, 2], [1, 2, 3])).toBe(false)
    expect(isPrepend([5, 6], [1, 2, 3])).toBe(false)
    expect(isPrepend([5], [])).toBe(false)
  })

  it('keeps the list’s end where it was in view, else brings it to the view’s bottom (decision 2)', () => {
    expect(listEnd(700, 768)).toBe(700)
    expect(listEnd(800, 768)).toBe(768)
  })

  it('skips the rows the switch hides when it looks for the next laid-out row', () => {
    document.body.innerHTML = '<table><tbody><tr id="a"></tr><tr data-dt-hidden></tr><tr id="c"></tr></tbody></table>'
    expect(nextLaidOut(document.getElementById('a')!)?.id).toBe('c')
    expect(nextLaidOut(document.getElementById('c')!)).toBeNull()
  })
})

describe('recordMeasure: what a windowed table knows about each record', () => {
  it('signs a record’s fields to a depth, deeper objects by identity', () => {
    const nested = { deep: { x: 1 } }
    const a = shallowSig({ id: 1, user: nested }, 1)
    expect(shallowSig({ id: 1, user: nested }, 1)).toBe(a)
    expect(shallowSig({ id: 1, user: { deep: { x: 1 } } }, 1)).not.toBe(a)
    expect(shallowSig({ id: 2, user: nested }, 1)).not.toBe(a)
  })

  it('re-signs a record only when a field it read changed, with the page’s own signature appended', () => {
    const extra = vi.fn((row: any) => `w${row.width}`)
    const sigOf = createRecordSig(() => extra)
    const row = reactive({ id: 1, width: 3 })
    const first = sigOf(row)
    expect(first.endsWith('\u0002w3')).toBe(true)
    expect(sigOf(row)).toBe(first)
    expect(extra).toHaveBeenCalledTimes(1)
    row.width = 4
    expect(sigOf(row)).not.toBe(first)
    expect(extra).toHaveBeenCalledTimes(2)
  })

  it('picks per column the record widest by min- and by max-content; the sizing rows change only with them', () => {
    const m = (min: number[], max: number[], idTall = false): RecordMeasure => ({ sig: '', gen: 0, hsig: '', h: 40, min, max, wraps: new Map(), idTall })
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    const measures = new Map([['a', m([10, 50], [20, 80])], ['b', m([30, 40], [25, 60], true)]])
    const pick = pickSizer(rows, (row) => measures.get(row.id), 2)
    expect(pick.minRow.map((r) => r?.id)).toEqual(['b', 'a'])
    expect(pick.maxRow.map((r) => r?.id)).toEqual(['b', 'a'])
    expect(pick.idTall).toBe(true)
    expect(sameSizer([pick.minRow, pick.maxRow], pick.minRow, pick.maxRow)).toBe(true)
    expect(sameSizer([pick.minRow, pick.maxRow], [rows[0], rows[0]], pick.maxRow)).toBe(false)
    expect(sameSizer([], pick.minRow, pick.maxRow)).toBe(false)
    expect(medianHeight([40, 80, 60])).toBe(60)
    expect(medianHeight([])).toBe(0)
  })
})

describe('rowFocus: focus in a row a refresh takes away (decision 2)', () => {
  const table = () => {
    document.body.innerHTML = `<table><tbody>
      <tr data-row-id="1"><td>a</td><td><button>x</button><button class="two">y</button></td></tr>
      <tr data-row-id="2"><td>b</td><td><button>x</button><button class="two">y</button></td></tr>
      <tr data-row-id="3"><td>c</td><td><button>x</button></td></tr>
    </tbody></table>`
    // jsdom has no layout: a control is "rendered" when it has client rects.
    for (const el of document.querySelectorAll('button')) el.getClientRects = () => [{}] as unknown as DOMRectList
    return document.querySelector('tbody') as HTMLElement
  }

  it('captures the focused control by its cell and place, and finds the same control in another row', () => {
    const body = table()
    const control = body.querySelector<HTMLElement>('tr[data-row-id="1"] .two')!
    control.focus()
    const focus = captureRowFocus(body)!
    expect(focus).toEqual({ key: '1', cell: 1, nth: 1, self: false })
    expect(sameControl(body.querySelector('tr[data-row-id="2"]')!, focus)?.className).toBe('two')
    expect(sameControl(body.querySelector('tr[data-row-id="3"]')!, focus)).toBeNull()
  })

  it('moves focus to the same control on the last row, else to the table (one programmatic stop), never scrolling', () => {
    const body = table()
    const focus = { key: '1', cell: 1, nth: 0, self: false }
    const rows = body.querySelectorAll<HTMLElement>('tr')
    const tableEl = body.parentElement as HTMLElement
    expect(moveFocusToLast(rows[2], tableEl, focus)).toBe('row')
    expect(document.activeElement).toBe(rows[2].querySelector('button'))
    const spy = vi.spyOn(tableEl, 'focus')
    expect(moveFocusToLast(rows[2], tableEl, { ...focus, nth: 1 })).toBe('table')
    expect(tableEl.getAttribute('tabindex')).toBe('-1')
    expect(spy).toHaveBeenCalledWith({ preventScroll: true })
    expect(captureRowFocus(body)).toBeNull()
  })
})

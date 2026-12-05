/**
 * The table's widths. Round 12 gave one column (Column.flex) the room the others left; round 18 (G2, the owner's choice
 * 乙) retires that: every column is as wide as its content (from 768px its header cell is 1px wide in the table's
 * sizing, so the column is its widest cell), and the table's spare width goes first to the gaps between data columns
 * (evenly, at most 40px each, as extra side padding) and then to a blank cell before the frozen actions (or after the
 * last column), the one column without a width. `flex` gives no one width any more; a former flex column of text wraps
 * inside 480px. `width` still gives a column its width. The widths themselves are measured in a browser (the round-18
 * table audit); this guards the markup, the gap arithmetic and the production stylesheet that produce them.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import DataTable from '../DataTable.vue'
import type { Column } from '../types'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

const root = resolve(__dirname, '../../../..')
const fromVite = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))
const fromVue = createRequire(createRequire(resolve(root, 'package.json')).resolve('vue/package.json'))
const lightningcss = fromVite('lightningcss') as typeof import('lightningcss')
const { compileStyle, parse } = fromVue('@vue/compiler-sfc') as typeof import('@vue/compiler-sfc')
const ID = 'data-v-r12fill'

/** DataTable's style blocks as production ships them (scoped with an id, then minified for the build's CSS target). */
function productionCss(): string {
  const file = resolve(root, 'src/components/common/DataTable.vue')
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8')
  const queries = [...(config.match(/cssTarget:\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, b, v]) => `${b} ${v}`)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  return descriptor.styles
    .map((block) => {
      const source = block.content.replace(/@reference[^;]*;/g, '').replace(/theme\('[^']*'\)/g, 'currentColor')
      const out = compileStyle({ source, filename: file, id: ID, scoped: block.scoped })
      expect(out.errors).toEqual([])
      return lightningcss.transform({ filename: 'DataTable.css', code: Buffer.from(out.code), minify: true, targets: lightningcss.browserslistToTargets(queries), errorRecovery: true }).code.toString()
    })
    .join('\n')
}
/** The minified 768px block that holds the given text. */
function wideBlock(css: string, marker: string): string {
  const at = [...css.matchAll(/@media\((?:min-width:768px|width>=768px)\)\{/g)].map((m) => m.index!).find((i) => css.slice(i, css.indexOf('}}', i)).includes(marker)) ?? -1
  expect(at, `a 768px block with ${marker}`).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}}', at) + 2)
}

const rows = [
  { id: 1, name: 'alpha', status: 'on', notes: 'a note that wraps', amount: 12 },
  { id: 2, name: 'beta', status: 'off', notes: '', amount: 3 }
]
const table = (columns: Column[], extra: Record<string, unknown> = {}) => mount(DataTable, { props: { columns, data: rows, rowKey: 'id', ...extra } })
const cellsOf = (tr: { findAll: (s: string) => Array<{ element: Element }> }, selector: string) => tr.findAll(selector).map((c) => c.element as HTMLElement)
const kinds = (cells: HTMLElement[]) => cells.map((c) => (c.classList.contains('dt-filler') ? 'blank' : c.classList.contains('sticky-col-right') ? 'actions' : c.textContent?.trim() || '·'))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('DataTable widths (round 18, G2)', () => {
  it('gives no column the room: every column is sized to its content, flex or not, and no fill classes remain', () => {
    const wrapper = table([
      { key: 'name', label: 'Name', flex: true },
      { key: 'status', label: 'Status' },
      { key: 'notes', label: 'Notes', width: 240 },
      { key: 'actions', label: 'Actions' }
    ])
    expect(wrapper.get('.table-wrapper').classes()).not.toContain('dt-fill')
    // The table stays at least as wide as all its content: a column sized to it is never squeezed below it.
    expect(wrapper.get('table').classes()).toEqual(expect.arrayContaining(['w-full', 'min-w-max']))
    const heads = cellsOf(wrapper, 'thead th').filter((th) => !th.classList.contains('dt-filler'))
    for (const th of heads) {
      expect(th.classList.contains('dt-col')).toBe(true)
      expect(th.className).not.toMatch(/\bdt-(flex|hug)\b/)
    }
    // `width` keeps working, flex table or not.
    expect(heads[2].classList.contains('dt-fixed')).toBe(true)
    expect(heads[2].getAttribute('style')).toContain('--dt-w: 240px')
    expect(heads[0].getAttribute('style') ?? '').not.toContain('--dt-w')
    const plain = table([{ key: 'name', label: 'Name' }, { key: 'notes', label: 'Notes', width: 240 }])
    expect(plain.findAll('thead th')[1].attributes('style')).toContain('--dt-w: 240px')
  })

  it('puts the blank right before the frozen actions, header, rows, skeleton and empty row alike', async () => {
    const columns: Column[] = [
      { key: 'name', label: 'Name' },
      { key: 'status', label: 'Status' },
      { key: 'actions', label: 'Actions' }
    ]
    const wrapper = table(columns, { selectable: true })
    const head = cellsOf(wrapper, 'thead th')
    expect(head.map((th) => th.classList.contains('dt-filler'))).toEqual([false, false, false, true, false])
    const blank = head[3]
    expect(blank.getAttribute('aria-hidden')).toBe('true')
    expect(blank.textContent).toBe('')
    expect(head[4].classList.contains('sticky-col-right')).toBe(true)
    for (const tr of wrapper.findAll('tbody tr')) expect(kinds(cellsOf(tr, 'td')).slice(3)).toEqual(['blank', 'actions'])
    // The empty row spans every column: the check boxes, the three columns and the blank.
    await wrapper.setProps({ data: [] })
    expect(wrapper.get('tbody td').attributes('colspan')).toBe('5')
    // The skeleton keeps the same grid.
    await wrapper.setProps({ loading: true })
    expect(cellsOf(wrapper.get('tbody tr'), 'td').map((td) => td.classList.contains('dt-filler'))).toEqual([false, false, false, true, false])
  })

  it('puts the blank after the last column when the actions are not frozen, and that column keeps the row-end inset', () => {
    const wrapper = table([{ key: 'name', label: 'Name' }, { key: 'actions', label: 'Actions' }], { stickyActionsColumn: false })
    const head = cellsOf(wrapper, 'thead th')
    expect(head.map((th) => th.classList.contains('dt-filler'))).toEqual([false, false, true])
    expect(head[1].classList.contains('dt-end')).toBe(true)
    for (const tr of wrapper.findAll('tbody tr')) {
      const tds = cellsOf(tr, 'td')
      expect(tds[2].classList.contains('dt-filler')).toBe(true)
      expect(tds[1].classList.contains('dt-end')).toBe(true)
    }
  })

  it('puts the blank of a grouped header in its first row across both rows', () => {
    const wrapper = table([
      { key: 'name', label: 'Name' },
      { key: 'in', label: 'In', group: 'tokens' },
      { key: 'out', label: 'Out', group: 'tokens' },
      { key: 'actions', label: 'Actions' }
    ])
    const [top, bottom] = wrapper.findAll('thead tr')
    const blank = top.get('th.dt-filler')
    expect(blank.attributes('rowspan')).toBe('2')
    expect(blank.element.nextElementSibling?.classList.contains('sticky-col-right')).toBe(true)
    expect(bottom.findAll('th.dt-filler')).toHaveLength(0)
  })

  it('marks the gaps between data columns only: the actions and an explicit check box column take none', () => {
    const wrapper = table([
      { key: 'select', label: '' },
      { key: 'name', label: 'Name' },
      { key: 'status', label: 'Status' },
      { key: 'amount', label: 'Amount', align: 'right' },
      { key: 'actions', label: 'Actions' }
    ])
    const gaps = (el: HTMLElement) => `${el.classList.contains('dt-gl') ? 'L' : '-'}${el.classList.contains('dt-gr') ? 'R' : '-'}`
    const head = cellsOf(wrapper, 'thead th').filter((th) => !th.classList.contains('dt-filler'))
    expect(head.map(gaps)).toEqual(['--', '-R', 'LR', 'L-', '--'])
    for (const tr of wrapper.findAll('tbody tr')) expect(cellsOf(tr, 'td').filter((td) => !td.classList.contains('dt-filler')).map(gaps)).toEqual(['--', '-R', 'LR', 'L-', '--'])
  })

  it('wraps a former flex column of text inside 480px and a `wrap` column inside its cap, on its aligned side', () => {
    const wrapper = table([
      { key: 'name', label: 'Name', flex: true },
      { key: 'notes', label: 'Notes', wrap: 200 },
      { key: 'amount', label: 'Amount', align: 'right', wrap: 120 },
      { key: 'status', label: 'Status' },
      { key: 'actions', label: 'Actions', flex: true }
    ])
    const tr = wrapper.get('tbody tr')
    const tds = cellsOf(tr, 'td')
    const box = (td: HTMLElement) => td.querySelector<HTMLElement>(':scope > .dt-wrap')
    // The cap, plus the one-line room fitGaps may give the column (--dt-boost on that column’s wrap boxes).
    expect(box(tds[0])?.style.maxWidth).toBe('calc(480px + var(--dt-boost, 0px))')
    expect(box(tds[0])?.dataset.wcol).toBe('0')
    expect(box(tds[0])?.textContent).toBe('alpha')
    expect(box(tds[1])?.style.maxWidth).toBe('calc(200px + var(--dt-boost, 0px))')
    expect(box(tds[2])?.classList.contains('dt-wrap--end')).toBe(true)
    expect(box(tds[2])?.style.maxWidth).toBe('calc(120px + var(--dt-boost, 0px))')
    // A column without `wrap` (and the actions, flex or not) stays one line, its content straight in the cell.
    expect(box(tds[3])).toBeNull()
    expect(tds[3].classList.contains('whitespace-nowrap')).toBe(true)
    expect(box(tds[5])).toBeNull()
  })

  it('gives a wrapped column its one-line width before any extra gap, smallest need first and only whole', async () => {
    const callbacks: ResizeObserverCallback[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb)
      }
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    })
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width: 768px'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    const wrapper = mount(DataTable, {
      attachTo: document.body,
      props: {
        rowKey: 'id',
        data: [{ id: 1, name: 'Claude Code - MacBook Pro', notes: 'a long note that wraps', amount: 3 }],
        columns: [
          { key: 'name', label: 'Name', wrap: 130 },
          { key: 'notes', label: 'Notes', wrap: 200 },
          { key: 'amount', label: 'Amount', align: 'right' },
          { key: 'actions', label: 'Actions' }
        ]
      }
    })
    await nextTick()
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const tableEl = box.querySelector('table')!
    const blank = box.querySelector<HTMLElement>('thead th.dt-filler')!
    // One line: the name 180px (50 over its 130 cap), the notes 290px (90 over its 200). Round 19: the one-line widths
    // are read from copies of the wrap boxes in the table's probe, never by switching the live rows to one line.
    const real = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.closest('.dt-probe')) return { width: this.dataset.wcol === '0' ? 180 : 290 } as DOMRect
      return real.call(this)
    })
    let view = 1000
    let tableWidth = 1000
    let blankWidth = 300
    Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => view })
    tableEl.getBoundingClientRect = () => ({ width: tableWidth }) as DOMRect
    blank.getBoundingClientRect = () => ({ width: blankWidth }) as DOMRect
    const report = () => callbacks.forEach((cb) => cb([{ target: box } as ResizeObserverEntry], {} as ResizeObserver))
    const boost = (i: number) => getComputedStyle(box.querySelector(`.dt-wrap[data-wcol="${i}"]`)!).getPropertyValue('--dt-boost')
    const gap = () => getComputedStyle(box.querySelector('th.dt-col')!).getPropertyValue('--dt-gap-half')
    // 300px of room: 50 to the name, 90 to the notes (both whole), the 160 left → two gaps of 40 (the cap), the rest blank.
    report()
    expect(boost(0)).toBe('50px')
    expect(boost(1)).toBe('90px')
    expect(gap()).toBe('20px')
    expect(box.style.getPropertyValue('--dt-gap-half')).toBe('')
    expect(box.classList.contains('dt-measure')).toBe(false)
    // The layout now shows the boosts and the gaps taken from the blank: the same answer.
    blankWidth = 300 - 50 - 90 - 2 * 40
    report()
    expect(boost(0)).toBe('50px')
    expect(boost(1)).toBe('90px')
    expect(gap()).toBe('20px')
    // Round 19: after a shrink an applied cap may take less than its nominal width. Release the old
    // boosts before paint, then measure the clean layout and distribute its actual 200px of room.
    view = 900
    tableWidth = 1000
    blankWidth = 80
    report()
    expect(boost(0)).toBe('')
    expect(boost(1)).toBe('')
    expect(gap()).toBe('0px')
    tableWidth = 900
    blankWidth = 200
    report()
    expect(boost(0)).toBe('50px')
    expect(boost(1)).toBe('90px')
    expect(gap()).toBe('15px')
    view = 760
    tableWidth = 900
    blankWidth = 0
    report()
    expect(boost(0)).toBe('')
    tableWidth = 760
    blankWidth = 60
    report()
    // There are 60px of room: the name's 50 fits whole, the notes' 90 does not; 10 left → 5 a gap.
    expect(boost(0)).toBe('50px')
    expect(boost(1)).toBe('')
    expect(gap()).toBe('2.5px')
    // No room at all: no boost, no gap.
    view = 600
    tableWidth = 800
    blankWidth = 0
    report()
    tableWidth = 700
    report()
    expect(boost(0)).toBe('')
    expect(gap()).toBe('0px')
    wrapper.unmount()
  })

  it('works the extra gap out of what the layout shows: the blank plus the gaps applied, evenly, at most 40px', async () => {
    const callbacks: ResizeObserverCallback[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb)
      }
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    })
    let wide = true
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: wide && query.includes('min-width: 768px'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    const wrapper = mount(DataTable, {
      attachTo: document.body,
      props: {
        rowKey: 'id',
        data: rows,
        columns: [
          { key: 'name', label: 'Name' },
          { key: 'status', label: 'Status' },
          { key: 'notes', label: 'Notes' },
          { key: 'amount', label: 'Amount' },
          { key: 'actions', label: 'Actions' }
        ]
      }
    })
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const tableEl = box.querySelector('table')!
    const blank = box.querySelector<HTMLElement>('thead th.dt-filler')!
    let view = 1000
    let tableWidth = 1000
    let blankWidth = 300
    Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => view })
    tableEl.getBoundingClientRect = () => ({ width: tableWidth }) as DOMRect
    blank.getBoundingClientRect = () => ({ width: blankWidth }) as DOMRect
    const report = () => callbacks.forEach((cb) => cb([{ target: box } as ResizeObserverEntry], {} as ResizeObserver))
    const gap = () => getComputedStyle(box.querySelector('th.dt-col')!).getPropertyValue('--dt-gap-half')
    // Four data columns, three gaps; 300px of room: 40px each (the cap), the rest stays the blank.
    report()
    expect(gap()).toBe('20px')
    // The layout now shows the blank less the three gaps: the same answer, nothing moves.
    blankWidth = 300 - 3 * 40
    report()
    expect(gap()).toBe('20px')
    // A narrower box: 60px of room in all (the blank 0 + the gaps applied 120 - 60 lost): 20px a gap.
    view = 940
    tableWidth = 940
    blankWidth = 0
    report()
    // need = 940 - 0 - 120 = 820; spare = 120 → 40 each: still fits exactly.
    expect(gap()).toBe('20px')
    view = 880
    tableWidth = 940 // the content (with its gaps) is wider than the box now
    report()
    // need = 940 - 0 - 120 = 820; spare = 880 - 820 = 60 → 20px a gap (10px a side).
    expect(gap()).toBe('10px')
    // Content wider than the box even without gaps: no gap, the table scrolls as before.
    view = 700
    tableWidth = 880
    report()
    expect(gap()).toBe('0px')
    // A phone keeps its layout: no gap.
    view = 1000
    tableWidth = 1000
    blankWidth = 400
    report()
    expect(gap()).toBe('20px')
    wide = false
    report()
    expect(gap()).toBe('0px')
    // A table the page lays out itself (table-layout: fixed): no gap, and the blank takes nothing.
    wide = true
    const realStyle = window.getComputedStyle
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => (el === tableEl ? ({ ...realStyle(el, pseudo), tableLayout: 'fixed' } as CSSStyleDeclaration) : realStyle(el, pseudo)))
    report()
    expect(gap()).toBe('0px')
    expect(box.classList.contains('dt-fixed-layout')).toBe(true)
    vi.mocked(window.getComputedStyle).mockRestore()
    report()
    expect(box.classList.contains('dt-fixed-layout')).toBe(false)
    expect(gap()).toBe('20px')
    // No rows (the skeleton, the empty state): no gap, so the first rows never arrive into a gap worked out from the
    // header alone.
    report()
    expect(gap()).toBe('20px')
    await wrapper.setProps({ data: [], loading: true })
    report()
    expect(gap()).toBe('0px')
    wrapper.unmount()
    await nextTick()
  })

  it('sizes every column to its content from 768px only, headers on one line, wrapping blocks whole', () => {
    const css = productionCss().replace(/\s+/g, '')
    const S = `[${ID}]`
    const block = wideBlock(css, 'th.dt-col')
    expect(block).toContain(`th.dt-col${S}{white-space:nowrap;width:1px}`)
    expect(block).toContain(`th.dt-col.dt-fixed${S}{width:var(--dt-w)}`)
    // The outermost wrapping block of a cell (two-line cells, capped e-mails, identity boxes) is as wide as its content,
    // up to its own cap: at 1px its column would size to the block's narrowest wrap. Not inside a wrap box, which caps it.
    expect(block).toMatch(/td\.dt-col:not\(\.dt-fixed\):is\(\.ld-c,\.cd-wrap,\.table-identity,\.table-identity-box,\[class\*=max-w-\]\):not\(:is\(\.ld-c,\.cd-wrap,\.table-identity,\.table-identity-box,:where\(:nth-child\(nof\[class\*=max-w-\]\)\),\.dt-wrap\)\*\)\{width:max-content\}/)
    // A block capped by a max-w-* class wraps inside its cap instead of running past it over the next column (G4).
    expect(block).toMatch(/td\.dt-col:not\(\.dt-fixed\)\[class\*=max-w-\]:not\(\.truncate,\.whitespace-nowrap,[^{]*\{white-space:normal\}/)
    // Anything else directly in a cell is at least as wide as its whole line (no collapse to its narrowest wrap), light.
    // Round 20 (xb): a sizing row's content sits in a zero-height carrier (DataTableSizerRow), so the rule reaches
    // through it to the content, as in a real row.
    expect(block).toMatch(/:where\(td\.dt-col:not\(\.dt-fixed\)>:not\(\.ld-c,\.cd-wrap,\.table-identity,\.table-identity-box,\[class\*=max-w-\],\.dt-wrap,\.dt-sz-carrier\)\),[^{]*:where\(td\.dt-col:not\(\.dt-fixed\)>\.dt-sz-carrier>:not\(\.ld-c,\.cd-wrap,\.table-identity,\.table-identity-box,\[class\*=max-w-\],\.dt-wrap\)\)\{min-width:max-content\}/)
    // A <wbr> (Chromium breaks there even under nowrap) does nothing in a one-line column; a wrap box keeps it.
    expect(block).toMatch(/td\.dt-col:not\(\.dt-fixed\)wbr:not\(:is\(\.dt-wrap,\.ld-c,\.cd-wrap,\.table-identity,\.table-identity-box,:where\(:nth-child\(nof\[class\*=max-w-\]\)\)\)\*\)\{display:none\}/)
    // Round 19: fitGaps measures the one-line widths on copies in the table's probe (a contained, hidden, empty-when-idle
    // box), never by switching the live table to one line: no dt-measure rule is left.
    expect(css).not.toContain('dt-measure')
    expect(css).toMatch(/\.dt-probe\[data-v-r12fill\]\{(?=[^}]*position:absolute)(?=[^}]*visibility:hidden)(?=[^}]*contain:strict)[^}]*\}/)
    // Nothing of the column sizing outside that query: a phone keeps its frozen columns as they are.
    const rest = css.replace(block, '')
    expect(rest).not.toMatch(/th\.dt-col[^{]*\{[^}]*width:1px/)
    expect(rest).not.toMatch(/\bdt-(hug|fill|flex)\b/)
    // A wrap column's box, at every width (fix pass, R-render #2: a phone keeps the cap — with display: contents the
    // prompt audit's capped preview ran on one line, 3,198px at 412px): its content's width up to the cap, never
    // narrower than its longest piece, wrapping inside.
    expect(rest).toMatch(/\.dt-wrap\{(?=[^}]*width:max-content)(?=[^}]*min-width:min-content)(?=[^}]*white-space:normal)[^}]*\}/)
    expect(rest).toMatch(/\.dt-wrap--end\{margin-left:auto\}/)
    expect(css).not.toMatch(/\.dt-wrap\{display:contents\}/)
  })

  it('gives the blank no padding, whatever padding a page gives its cells, and the gaps their extra padding', () => {
    const css = productionCss().replace(/\s+/g, '')
    expect(css).toMatch(/\.dt-filler\{padding-left:0!important;padding-right:0!important\}/)
    // A new gap applies at once, reduced motion or not (a 0.01ms transition would leave the old one in the frame read).
    expect(css).toMatch(/:where\(\.dt-gl,\.dt-gr,\.dt-end,\.dt-filler\)\{transition-property:none\}/)
    expect(css).toMatch(/\.table-wrapper\.dt-fixed-layout\[[^\]]+\]\.dt-filler\{width:0\}/)
    expect(css).toMatch(/\.dt-px\.dt-gl\)\{padding-left:calc\(var\(--dt-pad-x\)\+var\(--dt-gap-half,0px\)\)\}/)
    expect(css).toMatch(/\.dt-px\.dt-gr\)\{padding-right:calc\(var\(--dt-pad-x\)\+var\(--dt-gap-half,0px\)\)\}/)
    // The list desk adds the gap on its own cell padding too.
    const desk = readFileSync(resolve(root, 'src/components/desk/list/listDesk.css'), 'utf8').replace(/\s+/g, '')
    expect(desk).toContain('.ld-layout.ld-tabletheadth.dt-gl,.ld-layout.ld-tabletbodytd.dt-gl{padding-left:calc(var(--dt-pad-x,12px)+var(--dt-gap-half,0px));}')
    expect(desk).toContain('.ld-layout.ld-tabletheadth.dt-gr,.ld-layout.ld-tabletbodytd.dt-gr{padding-right:calc(var(--dt-pad-x,12px)+var(--dt-gap-half,0px));}')
  })

  // Round 12 review (Astra must-fix 1): a promo code's note of 185 characters without a break made its frozen column
  // 1573px of a 1626px view at 1920 (the flex column made the cell's two-line block as wide as its content), and the
  // five columns between it and the frozen actions never came into view.
  it('caps a frozen column’s two-line cell at 40% of the visible width from 768px, its text wrapping anywhere', () => {
    const css = productionCss()
    const rule = /:where\(\.table-wrapper \.sticky-col\)\s*\.ld-c:where\(:not\(\.cd-wrap\)\)\s*\{([^}]*)\}/.exec(css)
    expect(rule, 'the frozen two-line cell rule').not.toBeNull()
    const body = rule![1].replace(/\s+/g, '')
    expect(body).toContain('max-width:calc(var(--dt-view-w,100vw)*.4)')
    expect(body).toContain('overflow-wrap:anywhere')
    // From 768px: a phone's frozen identity column already has its own width.
    const media = css.lastIndexOf('@media', rule!.index)
    expect(css.slice(media, rule!.index).replace(/\s+/g, '')).toMatch(/^@media\((?:min-width:768px|width>=768px)\)\{$/)
  })

  // Measured on the production build: at 1024 the proxies' name (11em) and the subscriptions' user (280px) widened to
  // the 40% cap while the rule weighed five classes. Unscoped, it weighs one (.ld-c), less than any page's scoped class.
  it('weighs no more than one class, so a page’s own narrower cap on the cell wins', () => {
    const css = productionCss()
    const selector = /([^{}]*\.ld-c:where\(:not\(\.cd-wrap\)\))\s*\{[^}]*max-width:\s*calc\(var\(--dt-view-w/.exec(css)![1].trim()
    expect(selector).not.toMatch(/\[data-v-/)
    expect(selector.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, '').trim()).toBe('.ld-c')
  })
})

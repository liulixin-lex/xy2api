import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { columnKeys, usePaperList } from '../usePaperList'

/** A scroll box whose content is `content` px wide in a box of `box` px. */
const scrollBox = (box: number, content: number) => {
  const el = document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => box })
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => Math.max(box, content) })
  return el
}

const host = (box: HTMLElement, desktop = true) => {
  let api!: ReturnType<typeof usePaperList>
  const area = ref<HTMLElement | null>(document.createElement('div'))
  const wrapper = mount(defineComponent({
    setup() {
      api = usePaperList({ area, scrollBox: () => box, desktop: ref(desktop) })
      return () => h('div')
    }
  }))
  return { wrapper, api: () => api }
}
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
/** Round 20: an overflow is acted on once the browser is idle (here a 250 ms timer) and a frame later. */
const settle = async () => {
  await new Promise<void>((resolve) => setTimeout(resolve, 300))
  await frame()
}

describe('usePaperList', () => {
  it('lets the page scroll while the table fits its paper, and keeps the region once it overflows', async () => {
    const box = scrollBox(1200, 1100)
    const { wrapper, api } = host(box)
    await nextTick()
    await frame()
    expect(api().pageScroll.value).toBe(true)
    expect(api().layoutClass.value).toMatchObject({ 'ld-page': true })

    Object.defineProperty(box, 'scrollWidth', { configurable: true, get: () => 1300 })
    api().remeasure()
    await frame()
    await settle()
    expect(api().pageScroll.value).toBe(false)
    wrapper.unmount()
  })

  // Round 20 (the accounts page's flip-flop): the region windows its rows and keeps its own gutter, so its table can
  // fit where the page mode's (every row drawn) did not; and a table can be wider for a moment while rows mount.
  describe('the switches (round 20)', () => {
    /** A scroll box holding a table; `windowed` adds DataTable's spacer row (rows not drawn). */
    const tableBox = (box: number, content: number, windowed = false) => {
      const el = scrollBox(box, content)
      let boxWidth = box
      let drawn = content
      const table = document.createElement('table')
      table.createTHead().insertRow().insertCell().textContent = 'Name'
      const body = table.createTBody()
      const setWindowed = (on: boolean) => {
        // A record's row, as DataTable marks it (data-row-id): a header with no record under it is another case.
        const row = document.createElement('tr')
        row.setAttribute('data-row-id', '1')
        body.replaceChildren(row)
        if (on) {
          const spacer = document.createElement('tr')
          spacer.setAttribute('aria-hidden', 'true')
          body.append(spacer)
        }
      }
      setWindowed(windowed)
      const setContent = (next: number) => {
        drawn = next
        Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => Math.max(boxWidth, next) })
        Object.defineProperty(table, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, Math.max(boxWidth, next), 100) })
      }
      setContent(content)
      el.append(table)
      /** The box's own width: the region's is the paper less its scrollbar gutter, the page mode's the paper's. */
      const setBox = (next: number) => {
        boxWidth = next
        Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => next })
        setContent(drawn)
      }
      return { el, table, setWindowed, setContent, setBox }
    }
    const paperHost = (box: HTMLElement, paper: { width: number }, columns?: () => string) => {
      let api!: ReturnType<typeof usePaperList>
      const el = document.createElement('div')
      Object.defineProperty(el, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, paper.width, 600) })
      const area = ref<HTMLElement | null>(el)
      const wrapper = mount(defineComponent({
        setup() {
          api = usePaperList({ area, scrollBox: () => box, desktop: ref(true), columns })
          return () => h('div')
        }
      }))
      return { wrapper, api: () => api }
    }

    it('leaves the page mode only for an overflow that lasts until the browser is idle', async () => {
      const t = tableBox(1200, 1100)
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      // Wider for a moment (a status folds its reason after the first layout): no switch.
      t.setContent(1290)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      t.setContent(1150)
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(true)
      // Wider for good: the region, once idle.
      t.setContent(1290)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      await settle()
      expect(api().pageScroll.value).toBe(false)
      wrapper.unmount()
    })

    it('stays in the region while the paper is the same, though the windowed region fits', async () => {
      const t = tableBox(1200, 1290)
      const paper = { width: 1240 }
      const { wrapper, api } = paperHost(t.el, paper)
      await nextTick()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(false)
      // The region draws its first rows only: its table now fits (the old rule switched back here, and looped).
      t.setWindowed(true)
      t.setContent(1150)
      for (let i = 0; i < 3; i++) {
        api().remeasure()
        await frame()
        expect(api().pageScroll.value).toBe(false)
      }
      // A paper wider by less than the overflow (90px): still the region.
      paper.width = 1300
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // Wider by the overflow: the page mode again.
      paper.width = 1330
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      wrapper.unmount()
    })

    it('goes back to the page mode once the region draws every row and they fit', async () => {
      const t = tableBox(1200, 1290)
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(false)
      // Windowed and fitting: no.
      t.setWindowed(true)
      t.setContent(1150)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // Every row drawn (a filter, or rows grown in) and fitting a box no wider than the page mode's: the page mode.
      t.setWindowed(false)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      // And it stays there: the same table fits.
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(true)
      wrapper.unmount()
    })

    it('reads the table itself: edge shades sticking out past a table that fits are no overflow', async () => {
      const t = tableBox(1200, 1200)
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      // DataTable's edge shades (14px, left on from a moment it scrolled) past the table: the box's scrollWidth reads more.
      Object.defineProperty(t.el, 'scrollWidth', { configurable: true, get: () => 1214 })
      for (let i = 0; i < 2; i++) {
        api().remeasure()
        await frame()
        await settle()
        expect(api().pageScroll.value).toBe(true)
      }
      wrapper.unmount()
    })

    it("reads what the columns need: a table wider only by DataTable's gaps and one-line room, not yet fitted, fits", async () => {
      const t = tableBox(1200, 1100)
      const head = t.el.querySelector('thead tr') as HTMLTableRowElement
      for (let i = 0; i < 10; i++) head.insertCell().classList.add('dt-gl', 'dt-gr')
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      // A wider value arrives into the gaps fitted to the one before (20 sides × 4px) and a 30px one-line room: the
      // table is 1300px for a moment, its columns 1190px.
      t.el.style.setProperty('--dt-gap-half', '4px')
      t.el.style.setProperty('--dt-boost-2', '30px')
      t.setContent(1300)
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(true)
      // DataTable fits again with no room to give: the columns need 1300px, the region.
      t.el.style.removeProperty('--dt-gap-half')
      t.el.style.removeProperty('--dt-boost-2')
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(false)
      wrapper.unmount()
    })

    it('gives DataTable 2 s to fit its gaps to the columns, then takes the region', async () => {
      const t = tableBox(1200, 1100)
      const head = t.el.querySelector('thead tr') as HTMLTableRowElement
      for (let i = 0; i < 10; i++) head.insertCell().classList.add('dt-gl', 'dt-gr')
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      // Wider only by gaps (columns 1180px) that DataTable never fits again: the page mode waits for it.
      t.el.style.setProperty('--dt-gap-half', '6px')
      t.setContent(1300)
      api().remeasure()
      await frame()
      await new Promise<void>((resolve) => setTimeout(resolve, 1500))
      await frame()
      expect(api().pageScroll.value).toBe(true)
      // 2 s on: the region, whose box makes DataTable fit again.
      await new Promise<void>((resolve) => setTimeout(resolve, 700))
      await frame()
      expect(api().pageScroll.value).toBe(false)
      wrapper.unmount()
    })

    // The follow-up (2026-12-05, accounts at 1920px): DataTable's fit left the page mode's table wider than its box by its
    // gaps alone and never fitted again. The region taken at the deadline draws every row in its first frames (its window
    // of rows comes a frame later), and their columns fit the page mode's box: it went straight back, and again 2 s later.
    it('keeps a region taken at the gap deadline, though it draws every row and they fit, until the paper grows by the overflow', async () => {
      const t = tableBox(1200, 1100)
      const head = t.el.querySelector('thead tr') as HTMLTableRowElement
      for (let i = 0; i < 10; i++) head.insertCell().classList.add('dt-gl', 'dt-gr')
      const paper = { width: 1240 }
      const { wrapper, api } = paperHost(t.el, paper)
      await nextTick()
      await frame()
      // 100px over the box by gaps DataTable never fits again (20 sides × 6px): the columns need 1180px.
      t.el.style.setProperty('--dt-gap-half', '6px')
      t.setContent(1300)
      api().remeasure()
      await frame()
      await new Promise<void>((resolve) => setTimeout(resolve, 2100))
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // The region's first frames: its box narrower by the gutter, every row still drawn, the columns within the page
      // mode's 1200px box. Then its rows windowed, and every row drawn again (a filter): the region all along.
      t.setBox(1188)
      for (let i = 0; i < 3; i++) {
        api().remeasure()
        await frame()
        expect(api().pageScroll.value).toBe(false)
      }
      t.setWindowed(true)
      api().remeasure()
      await frame()
      t.setWindowed(false)
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(false)
      // The paper 99px wider: the region still.
      paper.width = 1339
      t.setBox(1287)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // Wider by the overflow (100px): the page mode, and it stays there (the table as drawn fits its box).
      paper.width = 1340
      t.setBox(1288)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      t.setBox(1300)
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(true)
      wrapper.unmount()
    })

    it('keeps a region taken for columns that overflow through its first frames, every row still drawn', async () => {
      const t = tableBox(1200, 1202)
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(false)
      // The same rows, the same columns (2px over the page mode's box) in the region's narrower box: the region.
      t.setBox(1188)
      for (let i = 0; i < 3; i++) {
        api().remeasure()
        await frame()
        expect(api().pageScroll.value).toBe(false)
      }
      wrapper.unmount()
    })

    // Review #2: hiding the column that overflowed can leave the box and the table their sizes (the blank takes its room),
    // so no observer reports it; and two sets of columns whose headers read the same differ by their keys.
    it('measures again when the columns change, by their keys, and leaves the region for other columns that fit', async () => {
      const t = tableBox(1200, 1290)
      const paper = { width: 1240 }
      const keys = ref(['name', 'note', 'wide'])
      const { wrapper, api } = paperHost(t.el, paper, () => columnKeys(keys.value.map((key) => ({ key }))))
      await nextTick()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(false)
      // The region (its box narrower by a 12px gutter) windows its rows; the wide value is not drawn, the blank fills the box.
      t.setBox(1188)
      t.setWindowed(true)
      t.setContent(1188)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // Other columns still wider than the page mode's box (1200px): the region, now for them.
      keys.value = ['name', 'other']
      t.setContent(1230)
      await nextTick()
      await frame()
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // The wide column hidden, the header's text and every size as they were, nothing remeasured by hand: the page mode.
      t.setContent(1188)
      keys.value = ['name', 'note']
      await nextTick()
      await frame()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      wrapper.unmount()
    })

    // Review #3: grown by the overflow, the table can still overflow the region's box (narrower by its gutter) while it fits
    // the page mode's. Before, that took an early return and kept the region.
    it("goes back once the paper has grown by the overflow, though the table still overflows the region's narrower box", async () => {
      const t = tableBox(1200, 1205)
      const paper = { width: 1240 }
      const { wrapper, api } = paperHost(t.el, paper)
      await nextTick()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(false)
      t.setBox(1188)
      t.setWindowed(true)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // Grown by 4px, less than the overflow (5px): the region.
      paper.width = 1244
      t.setBox(1192)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // Grown by 6px (the overflow + 1px) while the table grew too, past the page mode's box (1206px): the region.
      paper.width = 1246
      t.setBox(1194)
      t.setContent(1210)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // The same table: 11px over the region's box, within the page mode's: the page mode, and it stays there.
      t.setContent(1205)
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      t.setBox(1206)
      t.setWindowed(false)
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(true)
      wrapper.unmount()
    })

    // Where the page's scrollbar is wider than the region's gutter (bars not reserved, 15–17 px), the region's box is the
    // wider one, and a table that fits it is as wide as that box (DataTable's blank fills it): the way back reads what the
    // drawn rows' columns need, for other columns and for a wider paper alike.
    it("reads what the region's columns need on the way back, not a table stretched to a box wider than the page mode's", async () => {
      const t = tableBox(1200, 1290)
      const filler = t.table.tHead!.rows[0].insertCell()
      filler.classList.add('dt-filler')
      let blank = 0
      Object.defineProperty(filler, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, blank, 40) })
      const paper = { width: 1240 }
      const keys = ref(['name', 'note', 'wide'])
      const { wrapper, api } = paperHost(t.el, paper, () => columnKeys(keys.value.map((key) => ({ key }))))
      const boxed = async () => {
        await nextTick()
        await frame()
        await settle()
        expect(api().pageScroll.value).toBe(false)
        // The region, 3px wider than the page mode's box; its drawn rows' columns need 1150px, the blank fills the rest.
        t.setBox(1203)
        t.setWindowed(true)
        t.setContent(1203)
        blank = 53
        api().remeasure()
        await frame()
        expect(api().pageScroll.value).toBe(false)
      }
      await boxed()
      // The wide column hidden: these columns fit the page mode's box (1200px), though the table as drawn is 1203px.
      keys.value = ['name', 'note']
      await nextTick()
      await frame()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      // Wider columns again, every row drawn: the region (by 90px).
      t.setBox(1200)
      t.setWindowed(false)
      t.setContent(1290)
      blank = 0
      keys.value = ['name', 'note', 'wide']
      await boxed()
      // The paper 89px wider (the region's box 1292px, the table stretched to it): the region.
      paper.width = 1329
      t.setBox(1292)
      t.setContent(1292)
      blank = 142
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(false)
      // 91px wider: the page mode, the table as drawn 3px wider than the page mode's box (1291px).
      paper.width = 1331
      t.setBox(1294)
      t.setContent(1294)
      blank = 144
      api().remeasure()
      await frame()
      expect(api().pageScroll.value).toBe(true)
      wrapper.unmount()
    })

    // Review #5: one deadline for the gap-only wait, from the first time it was seen; a width that keeps moving (a live
    // value while DataTable's fit waits for the scrolling to stop) does not put it off.
    it('takes the region 2 s after a gap-only overflow was first seen, however its width moves meanwhile', async () => {
      const t = tableBox(1200, 1100)
      const head = t.el.querySelector('thead tr') as HTMLTableRowElement
      for (let i = 0; i < 10; i++) head.insertCell().classList.add('dt-gl', 'dt-gr')
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      t.el.style.setProperty('--dt-gap-half', '6px')
      // Columns 1180–1182px all along (120px of gaps), the drawn width moving every 0.5 s.
      for (const width of [1300, 1302, 1300]) {
        t.setContent(width)
        api().remeasure()
        await frame()
        expect(api().pageScroll.value).toBe(true)
        await new Promise<void>((resolve) => setTimeout(resolve, 500))
      }
      // 2 s from the first: the region (a wait restarted by the last change would run until 3 s).
      await new Promise<void>((resolve) => setTimeout(resolve, 700))
      await frame()
      expect(api().pageScroll.value).toBe(false)
      wrapper.unmount()
    })

    // Review #6: a box drawn scaled (a dialog's entrance at 0.98) reads its layout: drawn, the table looks narrower than
    // the box it overflows.
    it('reads a box drawn scaled from its layout, scrollWidth against clientWidth', async () => {
      const t = tableBox(1200, 1100)
      const { wrapper, api } = paperHost(t.el, { width: 1240 })
      await nextTick()
      await frame()
      // Laid out 1209px in a 1200px box; drawn at 0.98, the table reads 1185px and the box 1176px.
      Object.defineProperty(t.el, 'offsetWidth', { configurable: true, get: () => 1200 })
      Object.defineProperty(t.el, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, 1176, 600) })
      Object.defineProperty(t.el, 'scrollWidth', { configurable: true, get: () => 1209 })
      Object.defineProperty(t.table, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, 1185, 100) })
      api().remeasure()
      await frame()
      await settle()
      expect(api().pageScroll.value).toBe(false)
      wrapper.unmount()
    })

    // Follow-up 2 (2026-12-06): the idle wait also held a header that overflowed over the loading skeleton. The first
    // answer landed during the wait, so the first page was drawn in the page mode and then moved to the region (accounts,
    // 1920, all 31 columns, 4x: first rows +0.6-0.7 s). Records only widen columns: a header that alone overflows lasts.
    describe('a header that alone overflows (no record drawn yet)', () => {
      /** The browser never idle until told: `idle()` runs what was asked so far. */
      let idleQueue: Array<() => void> = []
      const idle = () => {
        const queued = idleQueue
        idleQueue = []
        queued.forEach((run) => run())
      }
      afterEach(() => {
        vi.unstubAllGlobals()
      })
      const neverIdle = () => {
        idleQueue = []
        vi.stubGlobal('requestIdleCallback', (run: IdleRequestCallback) => idleQueue.push(() => run({ didTimeout: false, timeRemaining: () => 50 })))
        vi.stubGlobal('cancelIdleCallback', () => {})
      }
      /** DataTable's bodies with no record: its loading skeleton (5 placeholder rows) or its empty state (one row). */
      const skeleton = (t: { table: HTMLTableElement }) => t.table.tBodies[0].replaceChildren(...Array.from({ length: 5 }, () => document.createElement('tr')))
      const emptyState = (t: { table: HTMLTableElement }) => {
        const row = document.createElement('tr')
        row.insertCell().colSpan = 9
        t.table.tBodies[0].replaceChildren(row)
      }

      it('takes the region in the next frame over the skeleton, without the idle, and keeps it once the records come', async () => {
        neverIdle()
        const t = tableBox(1200, 1100)
        skeleton(t)
        const { wrapper, api } = paperHost(t.el, { width: 1240 })
        await nextTick()
        await frame()
        expect(api().pageScroll.value).toBe(true)
        t.setContent(1290)
        api().remeasure()
        await frame()
        expect(api().pageScroll.value).toBe(false)
        // The first answer: every record drawn, the table wider; then the region's gutter and its window.
        t.setWindowed(false)
        t.setContent(1320)
        api().remeasure()
        await frame()
        idle()
        await frame()
        expect(api().pageScroll.value).toBe(false)
        t.setBox(1188)
        t.setWindowed(true)
        api().remeasure()
        await frame()
        t.setWindowed(false)
        api().remeasure()
        await frame()
        expect(api().pageScroll.value).toBe(false)
        wrapper.unmount()
      })

      it('with a record drawn, the same overflow still waits for the browser to be idle', async () => {
        neverIdle()
        const t = tableBox(1200, 1100)
        const { wrapper, api } = paperHost(t.el, { width: 1240 })
        await nextTick()
        await frame()
        t.setContent(1290)
        api().remeasure()
        await frame()
        await frame()
        expect(api().pageScroll.value).toBe(true)
        idle()
        await frame()
        expect(api().pageScroll.value).toBe(false)
        wrapper.unmount()
      })

      it('takes the region at once for an empty result, and a later result with records stays there (no bounce)', async () => {
        neverIdle()
        const t = tableBox(1200, 1100)
        emptyState(t)
        const { wrapper, api } = paperHost(t.el, { width: 1240 })
        await nextTick()
        await frame()
        t.setContent(1260)
        api().remeasure()
        await frame()
        expect(api().pageScroll.value).toBe(false)
        // The region's box; then a result with records, its window first, then every row drawn: the region throughout.
        t.setBox(1188)
        api().remeasure()
        await frame()
        for (const windowed of [true, false, false]) {
          t.setWindowed(windowed)
          t.setContent(1275)
          api().remeasure()
          await frame()
          idle()
          await frame()
          expect(api().pageScroll.value).toBe(false)
        }
        wrapper.unmount()
      })
    })
  })

  it('never lets the page scroll below 1024px', async () => {
    const { wrapper, api } = host(scrollBox(900, 600), false)
    await frame()
    expect(api().pageScroll.value).toBe(false)
    wrapper.unmount()
  })

  it("brings the list's head under the bar in the page mode, or scrolls the region to its top", async () => {
    const { wrapper, api } = host(scrollBox(1200, 1100))
    await frame()
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -200, 800, 500))
    const regionTop = vi.fn()
    api().scrollToList(regionTop)
    expect(scrollBy).toHaveBeenCalledWith({ top: -268, behavior: 'auto' })
    expect(regionTop).not.toHaveBeenCalled()
    rect.mockRestore()
    scrollBy.mockRestore()
    wrapper.unmount()
  })

  // Round 19 (P1): nothing runs while the page scrolls. The stuck header comes from an IntersectionObserver on the band
  // above the bar's line (no box or style read in a scroll event); a resize makes the band again.
  describe('the stuck header (round 19)', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    })

    it('watches the band above the bar line with an IntersectionObserver, and reads nothing on scroll', async () => {
      const observers: Array<{ cb: IntersectionObserverCallback; opts?: IntersectionObserverInit; targets: Element[]; disconnect: () => void }> = []
      vi.stubGlobal('IntersectionObserver', class {
        entry: (typeof observers)[number]
        constructor(cb: IntersectionObserverCallback, opts?: IntersectionObserverInit) {
          this.entry = { cb, opts, targets: [], disconnect: vi.fn() }
          observers.push(this.entry)
        }
        observe = (el: Element) => this.entry.targets.push(el)
        disconnect = () => this.entry.disconnect()
      })
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900)
      const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      const { wrapper, api } = host(scrollBox(1200, 1100))
      await nextTick()
      await frame()
      await nextTick()
      expect(api().pageScroll.value).toBe(true)
      const live = observers.at(-1)!
      // The line: 12 (--bar-stick-top) + 48 (--bar-h) + 8 = 68px; the band is the viewport's top 67px.
      expect(live.opts?.rootMargin).toBe('0px 0px -833px 0px')
      expect(live.targets).toHaveLength(1)
      // The area's top passes above the line: stuck; back below it: not.
      live.cb([{ boundingClientRect: new DOMRect(0, 20, 800, 500), isIntersecting: true } as unknown as IntersectionObserverEntry], {} as IntersectionObserver)
      expect(api().headStuck.value).toBe(true)
      expect(api().headClass.value).toBe('is-head-stuck')
      expect(api().layoutClass.value).toEqual({ 'ld-page': true })
      live.cb([{ boundingClientRect: new DOMRect(0, 300, 800, 500), isIntersecting: false } as unknown as IntersectionObserverEntry], {} as IntersectionObserver)
      expect(api().headStuck.value).toBe(false)
      // Scrolling reads no box.
      rect.mockClear()
      window.dispatchEvent(new Event('scroll'))
      await frame()
      expect(rect).not.toHaveBeenCalled()
      wrapper.unmount()
      expect(live.disconnect).toHaveBeenCalled()
    })
  })
})

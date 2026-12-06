import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

// Round 20: a page table windowed against the document is opt-in (windowScroll). A new result set is first rendered in
// full, as any table renders it (the first rows paint when the full table's would), and only then switched to the window
// (that needs layout: the browser probes cover it). jsdom has no layout: these check the opt-in and the first render.
const columns = [
  { key: 'name', label: 'Name' },
  { key: 'note', label: 'Note' }
]
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `row-${i + 1}`, note: `note ${i + 1}` }))
const bodyRows = () => document.querySelectorAll('tbody.table-body > tr[data-row-id]')

afterEach(() => {
  delete (window as { __dtNoWindow?: boolean }).__dtNoWindow
  document.body.innerHTML = ''
})

describe('DataTable windowScroll (round 20)', () => {
  it('renders a new result set in full first, and gives a screen reader the page’s row count', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(60), windowScroll: true, virtualizeThreshold: 40 }, attachTo: document.body })
    await nextTick()
    expect(bodyRows()).toHaveLength(60)
    // One header row and the page's sixty records, most of which the window will not mount.
    expect(w.get('table').attributes('aria-rowcount')).toBe('61')
    w.unmount()
  })

  it('changes nothing for a table that does not opt in', async () => {
    const w = mount(DataTable, { props: { columns, data: rows(60), virtualizeThreshold: 40 }, attachTo: document.body })
    await nextTick()
    expect(bodyRows()).toHaveLength(60)
    expect(w.get('table').attributes('aria-rowcount')).toBeUndefined()
    expect(document.querySelector('tbody.dt-sizer')).toBeNull()
    w.unmount()
  })

  it('does not observe <html> while every row is rendered (no loop notices from a fit that changes the page’s height)', async () => {
    // <html> is the shallowest node: observed, any other observer's callback that changes the page's height in the
    // same delivery (the fit narrowing a short table, its rows wrapping) left its report undelivered and Chromium logged
    // "ResizeObserver loop completed with undelivered notifications" (5 records at 1440-1480px, 15px scrollbars).
    const observed: Element[] = []
    class RecordingResizeObserver {
      observe(target: Element) {
        observed.push(target)
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', RecordingResizeObserver)
    try {
      for (const n of [5, 60]) {
        observed.length = 0
        const w = mount(DataTable, { props: { columns, data: rows(n), windowScroll: true, virtualizeThreshold: 40 }, attachTo: document.body })
        await nextTick()
        expect(bodyRows()).toHaveLength(n)
        expect(observed.length).toBeGreaterThan(0)
        expect(observed).not.toContain(document.documentElement)
        w.unmount()
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('renders as any other table for a parity probe’s reference (window.__dtNoWindow)', async () => {
    ;(window as { __dtNoWindow?: boolean }).__dtNoWindow = true
    const w = mount(DataTable, { props: { columns, data: rows(60), windowScroll: true, virtualizeThreshold: 40 }, attachTo: document.body })
    await nextTick()
    expect(bodyRows()).toHaveLength(60)
    expect(w.get('table').attributes('aria-rowcount')).toBeUndefined()
    w.unmount()
  })
})

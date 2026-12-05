/**
 * Round 20, review 3 (#11): a column whose wrap cap is fixed (Column.wrapFixed: the accounts' status in the phone
 * layout, also on a touch tablet from 768px) keeps its cap whatever room the table has. The fit gives it no one-line
 * room, and its need takes no part in sharing the room: the room goes to the other wrapped columns and the gaps.
 */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('DataTable: a fixed wrap cap (review 3, #11)', () => {
  const mountWide = (fixed: boolean) => {
    const callbacks: ResizeObserverCallback[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb)
      }
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    })
    // From 768px (a touch tablet at 900px is as wide).
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width: 768px'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    const wrapper = mount(DataTable, {
      attachTo: document.body,
      props: {
        rowKey: 'id',
        data: [{ id: 1, status: 'Error · upstream returned 401: invalid key', notes: 'a long note that wraps' }],
        columns: [
          { key: 'status', label: 'Status', wrap: 150, ...(fixed ? { wrapFixed: true } : {}) },
          { key: 'notes', label: 'Notes', wrap: 200 },
          { key: 'actions', label: 'Actions' }
        ]
      }
    })
    return { wrapper, callbacks }
  }

  it('never boosts the fixed cap, and gives the room to the others', async () => {
    for (const fixed of [false, true]) {
      const { wrapper, callbacks } = mountWide(fixed)
      await nextTick()
      const box = wrapper.get('.table-wrapper').element as HTMLElement
      // One line: the status 220px (70 over its cap), the notes 290px (90 over its 200); the table has 300px of room.
      const probed: string[] = []
      const real = HTMLElement.prototype.getBoundingClientRect
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.closest('.dt-probe') && this.dataset.wcol !== undefined) {
          probed.push(this.dataset.wcol)
          return { width: this.dataset.wcol === '0' ? 220 : 290 } as DOMRect
        }
        return real.call(this)
      })
      Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => 1000 })
      box.querySelector('table')!.getBoundingClientRect = () => ({ width: 1000 }) as DOMRect
      box.querySelector<HTMLElement>('thead th.dt-filler')!.getBoundingClientRect = () => ({ width: 300 }) as DOMRect
      callbacks.forEach((cb) => cb([{ target: box } as ResizeObserverEntry], {} as ResizeObserver))
      const status = box.querySelector<HTMLElement>('tbody td .dt-wrap[data-wcol="0"]')!
      const notes = box.querySelector<HTMLElement>('tbody td .dt-wrap[data-wcol="1"]')!
      expect(getComputedStyle(notes).getPropertyValue('--dt-boost')).toBe('90px')
      if (fixed) {
        // Its cap is the cap, not the cap plus a boost, and it is never boosted nor measured on one line.
        expect(status.style.maxWidth).toBe('150px')
        expect(getComputedStyle(status).getPropertyValue('--dt-boost')).toBe('')
        expect(probed).not.toContain('0')
      } else {
        // As before: the smaller need first (the status's 70), then the notes' 90.
        expect(status.style.maxWidth).toBe('calc(150px + var(--dt-boost, 0px))')
        expect(getComputedStyle(status).getPropertyValue('--dt-boost')).toBe('70px')
      }
      vi.restoreAllMocks()
      wrapper.unmount()
    }
  })
})

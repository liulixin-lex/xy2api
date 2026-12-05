import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref, type PropType } from 'vue'

import AccountsView from '../AccountsView.vue'
import { PageBarStub } from './accountsViewStubs'

// Round 20 (the accounts page's flip-flop), review #2: the page's own copy of the page/region rule measures again when
// its columns change. Hiding the column that overflowed can leave the box and the table their sizes (the blank takes its
// room), so no observer reports it: the page mode came back only after some later change from outside.

vi.mock('@/api/admin/schedQuality', () => ({ backendSummary: vi.fn().mockResolvedValue({ at: '', stale: false, global_enabled: true, accounts: [] }), default: {} }))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    accounts: {
      list: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, pages: 0 }),
      getBatchTodayStats: vi.fn().mockResolvedValue({ stats: {} }),
      getBatchUsage: vi.fn().mockResolvedValue({ usage: {}, errors: {} }),
      getUpstreamBillingProbeSettings: vi.fn().mockResolvedValue({ enabled: true, interval_minutes: 30 }),
      getUpstreamBalances: vi.fn().mockResolvedValue({ items: [] })
    },
    proxies: { getAll: vi.fn().mockResolvedValue([]) },
    groups: { getAll: vi.fn().mockResolvedValue([]) }
  }
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn() }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ token: 'test-token', isSimpleMode: false }) }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

/** The region windows its rows: DataTable's spacer row below the drawn ones. */
const windowed = ref(false)
/** DataTable's stand-in: its scroll box (exposed as DataTable does) around a table with the given columns. */
const DataTableStub = defineComponent({
  props: { columns: { type: Array as PropType<Array<{ key: string; label: string }>>, required: true } },
  setup(props, { expose }) {
    const box = ref<HTMLElement | null>(null)
    expose({ tableWrapperEl: box })
    return () =>
      h('div', { ref: box, class: 'table-wrapper' }, [
        h('table', [
          h('thead', [h('tr', [...props.columns.map((column) => h('th', { key: column.key }, column.label)), h('th', { key: 'dt-filler', class: 'dt-filler' })])]),
          h('tbody', windowed.value ? [h('tr'), h('tr', { 'aria-hidden': 'true' })] : [h('tr')])
        ])
      ])
  }
})
/** The column settings' stand-in: shows or hides the ID column. */
const ToolsMenuStub = defineComponent({
  props: ['showColumns'],
  emits: ['toggle-column'],
  setup(props, { emit }) {
    return () => (props.showColumns ? h('button', { 'data-test': 'toggle-id', onClick: () => emit('toggle-column', 'id') }) : null)
  }
})

function mountView() {
  return mount(AccountsView, {
    attachTo: document.body,
    global: {
      stubs: {
        AppLayout: { template: '<div><slot /></div>' },
        PageBar: PageBarStub,
        TablePageLayout: {
          props: ['pageScroll'],
          template: '<div data-test="layout" :data-page-scroll="String(pageScroll)"><slot name="filters" /><slot name="table" /><slot name="pagination" /></div>'
        },
        DataTable: DataTableStub,
        AccountsToolbar: { template: '<div><slot name="more-actions" /><slot name="tools" /></div>' },
        AccountsToolRow: { template: '<div><slot name="tools" /></div>' },
        AccountToolsMenu: ToolsMenuStub,
        AccountBulkActionsBar: true,
        Pagination: true,
        Icon: true,
        Teleport: true
      }
    }
  })
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
/** The column watch, its frame, and the browser's idle (the test setup's 1 ms requestIdleCallback) with a frame after. */
const settle = async () => {
  await nextTick()
  await frame()
  await new Promise<void>((resolve) => setTimeout(resolve, 20))
  await frame()
  await frame()
}

/** DataTable's blank before the actions: the room a table that fits its box does not need. */
let blank = 0
beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
  windowed.value = false
  blank = 0
  const rect = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('dt-filler') ? new DOMRect(0, 0, blank, 40) : rect.call(this)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('AccountsView: the page mode and the region (round 20)', () => {
  it('measures again when a column is shown or hidden, and leaves the region once the hidden one was the overflow', async () => {
    const wrapper = mountView()
    await flushPromises()
    const layout = () => wrapper.get('[data-test="layout"]').attributes('data-page-scroll')
    expect(layout()).toBe('true')
    const box = wrapper.get('.table-wrapper').element as HTMLElement
    const table = box.querySelector('table')!
    let boxWidth = 1200
    let tableWidth = 1200
    Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => boxWidth })
    Object.defineProperty(box, 'scrollWidth', { configurable: true, get: () => Math.max(boxWidth, tableWidth) })
    Object.defineProperty(table, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, tableWidth, 400) })
    const area = wrapper.get('.account-table').element as HTMLElement
    Object.defineProperty(area, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(0, 0, 1240, 600) })

    // The ID column shown: the table needs 1290px of the page mode's 1200px, measured again with no resize reported.
    tableWidth = 1290
    await wrapper.get('[data-test="toggle-id"]').trigger('click')
    await settle()
    expect(layout()).toBe('false')

    // The region (15px bars, no reserved page gutter: its box 3px wider than the page mode's), its rows windowed, the drawn
    // ones fitting: the table is as wide as the box, the blank (53px) filling it.
    boxWidth = 1203
    tableWidth = 1203
    blank = 53
    windowed.value = true
    await settle()
    expect(layout()).toBe('false')

    // The ID column hidden again: the box and the table keep their sizes (the blank grows), and the page mode comes back:
    // the columns need less than the page mode's box, though the table as drawn is wider than it.
    blank = 120
    await wrapper.get('[data-test="toggle-id"]').trigger('click')
    await settle()
    expect(layout()).toBe('true')
    wrapper.unmount()
  })
})

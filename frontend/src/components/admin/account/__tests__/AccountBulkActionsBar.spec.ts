import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import AccountBulkActionsBar from '../AccountBulkActionsBar.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key
  })
}))

enableAutoUnmount(afterEach)

const base = { selectedIds: [1], totalResults: 45, selectingAll: false, allResultsSelected: false }
const mountBar = (props: Record<string, unknown> = {}) =>
  mount(AccountBulkActionsBar, { props: { ...base, ...props }, attachTo: document.body, global: { stubs: { Icon: true } } })
const menuItems = () => Array.from(document.body.querySelectorAll<HTMLElement>('[data-test="bulk-more-menu"] [role="menuitem"]'))

describe('AccountBulkActionsBar', () => {
  it('disables both scheduling actions during a pending selected-account update', async () => {
    const wrapper = mountBar({ totalResults: 1, allResultsSelected: true, schedulingBusy: true })
    const buttons = wrapper.findAll('button').filter(button => /enableScheduling|disableScheduling/.test(button.text()))
    expect(buttons).toHaveLength(2)
    for (const button of buttons) {
      expect(button.attributes('disabled')).toBeDefined()
      expect(button.attributes('aria-busy')).toBe('true')
      await button.trigger('click')
    }
    expect(wrapper.emitted('toggle-schedulable')).toBeUndefined()
    await wrapper.setProps({ schedulingBusy: false })
    await buttons[0].trigger('click')
    expect(wrapper.emitted('toggle-schedulable')).toEqual([[true]])
  })

  it('selects all results from a partial selection', async () => {
    const wrapper = mountBar()
    const button = wrapper.findAll('button').find(item => item.text().includes('admin.accounts.bulkActions.selectAllResults'))
    expect(button).toBeDefined()
    await button!.trigger('click')
    expect(wrapper.emitted('select-all-results')).toHaveLength(1)
  })

  // 后排 and 测试 went with backend 0.6.5 (no demote override, no small tests).
  it('groups the actions as 恢复 豁免 | 启用调度 停止调度 | 编辑 更多, without 批量更新', () => {
    const wrapper = mountBar()
    const actions = wrapper.findAll('[data-test="bulk-actions"] > *').map(el => (el.element.tagName === 'SPAN' ? '|' : el.text()))
    expect(actions).toEqual([
      'admin.schedQuality.action.reset', 'admin.schedQuality.action.exempt', '|',
      'admin.accounts.bulkActions.enableScheduling', 'admin.accounts.bulkActions.disableScheduling', '|',
      'admin.accounts.bulkActions.edit', 'common.more'
    ])
    expect(wrapper.text()).not.toContain('admin.accounts.bulkEdit.submit')
  })

  it('keeps 选择本页, 重置状态, 刷新令牌, 探测上游倍率, 智商检测 and 删除 under 更多', async () => {
    const wrapper = mountBar()
    expect(menuItems()).toEqual([])
    await wrapper.get('[data-test="bulk-more"]').trigger('click')
    expect(wrapper.get('[data-test="bulk-more"]').attributes('aria-expanded')).toBe('true')
    expect(menuItems().map(item => item.textContent)).toEqual([
      'admin.accounts.bulkActions.selectCurrentPage', 'admin.accounts.bulkActions.resetStatus', 'admin.accounts.bulkActions.refreshToken',
      'admin.accounts.bulkActions.probeUpstreamBilling', 'admin.accounts.bulkActions.iqCheck', 'admin.accounts.bulkActions.delete'
    ])
    const events = ['select-page', 'reset-status', 'refresh-token', 'probe-upstream-billing', 'run-iq-check', 'delete']
    for (const [index, event] of events.entries()) {
      menuItems()[index].click()
      await wrapper.vm.$nextTick()
      expect(wrapper.emitted(event)).toHaveLength(1)
      // A pick closes the menu.
      expect(menuItems()).toEqual([])
      await wrapper.get('[data-test="bulk-more"]').trigger('click')
    }
  })

  it('greys only 恢复 while a recovery runs, and both quality actions while a quality batch runs', async () => {
    const wrapper = mountBar({ recoverBusy: true })
    const disabled = () => ['reset', 'exempt'].map(action => wrapper.get(`[data-test="bulk-sched-${action}"]`).attributes('disabled') !== undefined)
    expect(disabled()).toEqual([true, false])
    expect(wrapper.get('[data-test="bulk-sched-reset"]').attributes('aria-busy')).toBe('true')
    await wrapper.setProps({ recoverBusy: false, schedBusy: true })
    expect(disabled()).toEqual([true, true])
    expect(wrapper.find('[data-test="bulk-sched-demote"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="bulk-sched-test"]').exists()).toBe(false)
  })

  // Round 10: at 980px (a phone showing the desktop site) the bar cut its buttons off. Too narrow, the quality and
  // scheduling buttons fold under "More", first there; edit and "More" stay in the bar.
  it('folds the quality and scheduling buttons under 更多 when the bar is too narrow for them', async () => {
    // The bar gives the row `room`: the row is as wide as its buttons (600 unfolded, 188 folded) or the room, whichever
    // is less; the spacer before ✕ takes what is left.
    const sizes = { room: 400 }
    const content = (acts: HTMLElement) => (acts.querySelector('[data-test="bulk-sched-reset"]') ? 600 : 188)
    const callbacks: (() => void)[] = []
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { callbacks.push(cb) } observe() { callbacks.at(-1)!() } unobserve() {} disconnect() {} })
    const actsOf = (el: HTMLElement) => (el.classList.contains('acct-bulk__acts') ? el : null)
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) { const acts = actsOf(this); return acts ? content(acts) : 0 })
    const client = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      const acts = actsOf(this)
      if (acts) return Math.min(content(acts), sizes.room)
      if (this.classList.contains('cbar__spacer')) { const row = this.parentElement!.querySelector<HTMLElement>('.acct-bulk__acts')!; return Math.max(0, sizes.room - Math.min(content(row), sizes.room)) }
      return 0
    })
    try {
      const wrapper = mountBar()
      await flushPromises()
      const bar = wrapper.get('[data-test="bulk-actions"]')
      expect(bar.find('[data-test="bulk-sched-reset"]').exists()).toBe(false)
      expect(bar.text()).toContain('admin.accounts.bulkActions.edit')
      await wrapper.get('[data-test="bulk-more"]').trigger('click')
      expect(menuItems().slice(0, 4).map((item) => item.textContent?.trim())).toEqual([
        'admin.schedQuality.action.reset', 'admin.schedQuality.action.exempt',
        'admin.accounts.bulkActions.enableScheduling', 'admin.accounts.bulkActions.disableScheduling'
      ])
      menuItems()[0].click()
      expect(wrapper.emitted('sched-action')?.[0]?.[0]).toBe('reset')
      // Folded, the row is as wide as edit and "More"; a wider window widens the bar's free space only. Once the row
      // and that space hold the buttons, they come back to the bar.
      sizes.room = 500
      callbacks.forEach((cb) => cb())
      await flushPromises()
      expect(wrapper.find('[data-test="bulk-actions"] [data-test="bulk-sched-reset"]').exists()).toBe(false)
      sizes.room = 620
      callbacks.forEach((cb) => cb())
      await flushPromises()
      expect(wrapper.find('[data-test="bulk-actions"] [data-test="bulk-sched-reset"]').exists()).toBe(true)
    } finally {
      scroll.mockRestore()
      client.mockRestore()
      vi.unstubAllGlobals()
    }
  })
})

// Astra round-10 review #1: on a phone's landscape screen showing the desktop site (980×480, touch) the folded menu was
// 556px tall under "More": IQ check and delete lay below the screen and nothing scrolled. It opens on the side with more
// room in the visible viewport, as tall as that room, its list scrolling inside; where it fits under "More" (a desktop,
// a tall screen) it is as before, and the phone shell keeps its own bottom sheet.
describe('AccountBulkActionsBar: the "More" menu within the visible viewport', () => {
  /** The panel's padding and border around its list (4px and 1px a side). */
  const CHROME = 10
  type Layout = { view: { height: number; offsetTop?: number }; trigger: { top: number; bottom: number }; list: number; phone?: boolean }
  const layout: Layout = { view: { height: 480 }, trigger: { top: 22, bottom: 50 }, list: 548 }
  const listOf = (el: HTMLElement) => el.matches('[data-test="bulk-more-list"]')
  const roomOf = (list: HTMLElement) => {
    const room = list.closest<HTMLElement>('[data-test="bulk-more-menu"]')?.style.getPropertyValue('--acct-bulk-menu-h')
    return room ? Math.min(layout.list, parseFloat(room)) : layout.list
  }
  const spies: { mockRestore(): void }[] = []
  const visualViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport')
  const matchMedia = window.matchMedia
  function stubLayout(next: Layout) {
    Object.assign(layout, { phone: false, ...next })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: { offsetTop: layout.view.offsetTop ?? 0, height: layout.view.height, addEventListener() {}, removeEventListener() {} } })
    window.matchMedia = ((query: string) => ({ matches: query.startsWith('not all') ? !layout.phone : !!layout.phone, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
    spies.push(
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const r = this.matches('[data-test="bulk-more"]') ? { ...layout.trigger, left: 350, right: 420 } : { top: 0, bottom: 0, left: 0, right: 0 }
        return { ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, toJSON() {} } as DOMRect
      }),
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return listOf(this) ? layout.list : 0 }),
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) { return listOf(this) ? roomOf(this) : 0 }),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
        const list = this.matches('[data-test="bulk-more-menu"]') ? this.querySelector<HTMLElement>('[data-test="bulk-more-list"]') : null
        return list ? roomOf(list) + CHROME : 0
      })
    )
  }
  afterEach(() => {
    spies.splice(0).forEach((spy) => spy.mockRestore())
    if (visualViewport) Object.defineProperty(window, 'visualViewport', visualViewport)
    else delete (window as { visualViewport?: unknown }).visualViewport
    window.matchMedia = matchMedia
  })
  const menu = () => document.body.querySelector<HTMLElement>('[data-test="bulk-more-menu"]')!
  const room = () => menu().style.getPropertyValue('--acct-bulk-menu-h')

  it('at 980×480 opens under "More" as tall as the room down to the screen\'s foot, the last item in reach', async () => {
    stubLayout({ view: { height: 480 }, trigger: { top: 22, bottom: 50 }, list: 548 })
    const wrapper = mountBar()
    await wrapper.get('[data-test="bulk-more"]').trigger('click')
    await flushPromises()
    // 480 − 50 − 6 (gap) − 8 (edge) = 416 for the panel, 406 of it for the list: it ends 8px above the foot.
    expect({ top: menu().style.top, room: room(), above: menu().classList.contains('is-above') }).toEqual({ top: '56px', room: '406px', above: false })
    expect(56 + roomOf(menu().querySelector('[data-test="bulk-more-list"]')!) + CHROME).toBeLessThanOrEqual(480 - 8)
    // The list scrolls (stylesheet: max-height from the room, overflow-y auto), the last item takes focus and acts.
    const last = menuItems().at(-1)!
    expect(last.textContent).toContain('admin.accounts.bulkActions.delete')
    last.focus()
    expect(document.activeElement).toBe(last)
    last.click()
    expect(wrapper.emitted('delete')).toHaveLength(1)
  })

  it('opens above "More" when there is more room there, inside a zoomed-in visible viewport', async () => {
    // Pinch-zoomed: the visible part of the page starts 100px down and is 300px tall; "More" sits near its foot.
    stubLayout({ view: { offsetTop: 100, height: 300 }, trigger: { top: 340, bottom: 368 }, list: 548 })
    const wrapper = mountBar()
    await wrapper.get('[data-test="bulk-more"]').trigger('click')
    await flushPromises()
    // Above: 340 − 100 − 6 − 8 = 226 (below only 400 − 368 − 14 = 18); the panel ends 6px over the button.
    expect({ room: room(), above: menu().classList.contains('is-above'), top: menu().style.top }).toEqual({ room: '216px', above: true, top: `${340 - 6 - 226}px` })
  })

  it('stays as it was where it fits under "More", and leaves the phone shell\'s bottom sheet alone', async () => {
    stubLayout({ view: { height: 900 }, trigger: { top: 22, bottom: 50 }, list: 226 })
    const desktop = mountBar()
    await desktop.get('[data-test="bulk-more"]').trigger('click')
    await flushPromises()
    expect({ top: menu().style.top, room: room(), above: menu().classList.contains('is-above') }).toEqual({ top: '56px', room: '', above: false })
    desktop.unmount()

    stubLayout({ view: { height: 320 }, trigger: { top: 252, bottom: 304 }, list: 548, phone: true })
    const phone = mountBar()
    await phone.get('[data-test="bulk-more"]').trigger('click')
    await flushPromises()
    expect({ room: room(), above: menu().classList.contains('is-above') }).toEqual({ room: '', above: false })
  })
})

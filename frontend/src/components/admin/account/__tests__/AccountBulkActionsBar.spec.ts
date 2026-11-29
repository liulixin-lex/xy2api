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

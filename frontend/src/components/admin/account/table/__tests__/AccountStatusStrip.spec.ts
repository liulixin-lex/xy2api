import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import AccountStatusStrip from '../AccountStatusStrip.vue'
import type { StatusCounts } from '../useAccountStatusCounts'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }
})

const counts = (patch: Partial<StatusCounts> = {}): StatusCounts => ({
  active: 114, error: 3, rate_limited: 3, temp_unschedulable: 2, unschedulable: 0, inactive: 3, disabled: 0, ...patch
})
const mountStrip = (props: Record<string, unknown> = {}) =>
  mount(AccountStatusStrip, { props: { status: '', total: 128, counts: counts(), overload: 2, ...props } })

describe('AccountStatusStrip', () => {
  it('shows the total, one segment per list status and the site-wide overload apart', () => {
    const wrapper = mountStrip({ scope: 'OpenAI' })
    expect(wrapper.findAll('.aseg[data-status]').map((seg) => seg.attributes('data-status'))).toEqual([
      '', 'active', 'error', 'rate_limited', 'temp_unschedulable', 'unschedulable', 'inactive'
    ])
    expect(wrapper.get('.aseg--total').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('.aseg--total .aseg__scope').text()).toBe('· OpenAI')
    expect(wrapper.get('.aseg[data-status="error"] .aseg__v').text()).toBe('3')
    // The overload count is not a filter: no button.
    expect(wrapper.get('[data-test="strip-overload"]').element.tagName).toBe('DIV')
    expect(wrapper.get('[data-test="strip-overload"] .aseg__v').text()).toBe('2')
  })

  it('marks zero and abnormal counts, and reads "—" for a count it could not read', () => {
    const wrapper = mountStrip({ counts: counts({ error: null, unschedulable: 0 }), overload: null })
    expect(wrapper.get('.aseg[data-status="error"] .aseg__v').text()).toBe('—')
    expect(wrapper.get('.aseg[data-status="unschedulable"]').attributes('data-zero')).toBe('')
    expect(wrapper.get('.aseg[data-status="rate_limited"]').attributes('data-tone')).toBe('warn')
    expect(wrapper.get('[data-test="strip-overload"] .aseg__v').text()).toBe('—')
  })

  it('selects a status, and the chosen one again goes back to all', async () => {
    const wrapper = mountStrip({ status: 'error' })
    expect(wrapper.get('.aseg[data-status="error"]').classes()).toContain('is-selected')
    expect(wrapper.get('.aseg--total').attributes('aria-pressed')).toBe('false')
    await wrapper.get('.aseg[data-status="rate_limited"]').trigger('click')
    await wrapper.get('.aseg[data-status="error"]').trigger('click')
    await wrapper.get('.aseg--total').trigger('click')
    expect(wrapper.emitted('select')).toEqual([['rate_limited'], [''], ['']])
  })

  it('shows the disabled segment only while it has accounts or is chosen', async () => {
    const wrapper = mountStrip()
    expect(wrapper.find('.aseg[data-status="disabled"]').exists()).toBe(false)
    await wrapper.setProps({ counts: counts({ disabled: 2 }) })
    expect(wrapper.get('.aseg[data-status="disabled"] .aseg__v').text()).toBe('2')
    expect(wrapper.get('.acct-strip').classes()).toContain('has-disabled')
    await wrapper.setProps({ counts: counts({ disabled: 0 }), status: 'disabled' })
    expect(wrapper.find('.aseg[data-status="disabled"]').exists()).toBe(true)
  })

  // Found by the English sweep after Astra's round-10 review: at 1024 beside the navigation "Unschedulable" ran into
  // "Inactive" and the overload's "Site" tag was cut at the paper's edge (the tag was glued to its name: no space
  // between them, so the segment could not be narrower than both). The overload's name and its tag are now separate
  // pieces that wrap apart; the segments' labels carry the dot class their layout hangs on (measured in the browser:
  // 报告-F1, sweep-strip).
  it('lets the overload\'s "site" tag wrap apart from its name, and marks the dotted labels', () => {
    const wrapper = mountStrip()
    const label = wrapper.get('[data-test="strip-overload"] .aseg__lab')
    expect(label.classes()).toEqual(expect.arrayContaining(['aseg__lab--tagged', 'aseg__lab--dot']))
    expect(label.element.children).toHaveLength(2)
    expect(label.get('.aseg__name').text()).toBe('admin.accountsDesk.strip.overload')
    expect(label.get('.aseg__name .aseg__dot').exists()).toBe(true)
    expect(label.element.children[1].className).toBe('scope-tag')
    expect(wrapper.findAll('.aseg[data-status]:not(.aseg--total) .aseg__lab').every((lab) => lab.classes('aseg__lab--dot'))).toBe(true)
  })
})


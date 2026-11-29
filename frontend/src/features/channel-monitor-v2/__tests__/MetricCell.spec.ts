import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import MetricCell from '../MetricCell.vue'

describe('MetricCell', () => {
  it('renders label/value/detail as a KPI band cell, a healthy value in the ok ink with the ok dot', () => {
    const wrapper = mount(MetricCell, {
      props: {
        label: '请求',
        value: '1,234',
        detail: '12.5 RPM',
        state: 'healthy',
      },
    })

    expect(wrapper.classes()).toContain('v2-kpi')
    expect(wrapper.text()).toContain('请求')
    expect(wrapper.text()).toContain('1,234')
    expect(wrapper.text()).toContain('12.5 RPM')
    expect(wrapper.find('strong').classes()).toContain('text-emerald-600')
    expect(wrapper.find('strong').attributes('data-band')).toBe('ok')
    expect(wrapper.find('strong .v2-dot').classes()).toContain('bg-emerald-500')
  })

  it('keeps a value without a state in body ink and without a dot', () => {
    const wrapper = mount(MetricCell, { props: { label: 'RPM', value: '12', detail: '' } })
    expect(wrapper.find('strong').classes()).toEqual(['v2-kpi__v'])
    expect(wrapper.find('strong .v2-dot').exists()).toBe(false)
  })

  it('does not paint missing first-token dash as critical red', () => {
    const wrapper = mount(MetricCell, {
      props: {
        label: '首 Token P50',
        value: '-',
        detail: '-',
        state: 'critical',
      },
    })
    expect(wrapper.find('strong').classes()).not.toContain('text-red-600')
    expect(wrapper.find('strong').classes()).toContain('is-none')
    expect(wrapper.find('strong .v2-dot').exists()).toBe(false)
  })

  it('maps warning and critical health states to the amber and red inks and dots', () => {
    const warning = mount(MetricCell, {
      props: { label: '错误', value: '10%', detail: '1 次', state: 'warning' },
    })
    expect(warning.find('strong').classes()).toContain('text-amber-600')
    expect(warning.find('strong .v2-dot').classes()).toContain('bg-amber-500')

    const critical = mount(MetricCell, {
      props: { label: '错误', value: '50%', detail: '5 次', state: 'critical' },
    })
    expect(critical.find('strong').classes()).toContain('text-red-600')
    expect(critical.find('strong .v2-dot').classes()).toContain('bg-red-500')
  })

  it('renders multi-part detail as non-truncated chips (AVG · P90 fully visible)', () => {
    const wrapper = mount(MetricCell, {
      props: {
        label: '首 Token P50',
        value: '400ms',
        detail: 'AVG 475ms · P90 800ms',
        state: 'healthy',
      },
    })
    expect(wrapper.find('.truncate').exists()).toBe(false)
    expect(wrapper.findAll('.v2-kpi__part')).toHaveLength(2)
    expect(wrapper.text()).toContain('AVG 475ms')
    expect(wrapper.text()).toContain('P90 800ms')
    expect(wrapper.text()).not.toContain('…')
  })
})

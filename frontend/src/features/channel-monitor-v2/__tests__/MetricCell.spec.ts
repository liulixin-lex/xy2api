import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import MetricCell from '../MetricCell.vue'

describe('MetricCell', () => {
  it('renders label/value/detail as a KPI band cell, a healthy value in body ink with the ok dot', () => {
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
    expect(wrapper.find('strong').classes()).not.toContain('is-err')
    expect(wrapper.find('strong .status-dot--ok').exists()).toBe(true)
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
    expect(wrapper.find('strong').classes()).not.toContain('is-err')
    expect(wrapper.find('strong').classes()).toContain('is-none')
    expect(wrapper.find('strong .status-dot').exists()).toBe(false)
  })

  it('maps warning and critical health states to the warning and error inks', () => {
    const warning = mount(MetricCell, {
      props: { label: '错误', value: '10%', detail: '1 次', state: 'warning' },
    })
    expect(warning.find('strong').classes()).toContain('is-warn')

    const critical = mount(MetricCell, {
      props: { label: '错误', value: '50%', detail: '5 次', state: 'critical' },
    })
    expect(critical.find('strong').classes()).toContain('is-err')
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

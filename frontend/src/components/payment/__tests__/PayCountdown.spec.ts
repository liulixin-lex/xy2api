import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import PayCountdown from '../PayCountdown.vue'
import HBar from '@/components/viz/HBar.vue'

describe('PayCountdown', () => {
  it('writes the time left as mm:ss and starts its bar full', () => {
    const wrapper = mount(PayCountdown, { props: { seconds: 1799, label: 'Time left' } })
    expect(wrapper.get('[role="timer"]').text()).toBe('29:59')
    const bar = wrapper.getComponent(HBar)
    expect(bar.props('value')).toBe(1799)
    expect(bar.props('max')).toBe(1799)
    expect(wrapper.classes()).not.toContain('is-low')
  })

  it('shortens the bar as time passes and turns to the warning ink in the last minute', async () => {
    const wrapper = mount(PayCountdown, { props: { seconds: 300, label: 'Time left' } })
    await wrapper.setProps({ seconds: 59 })
    expect(wrapper.get('[role="timer"]').text()).toBe('00:59')
    expect(wrapper.getComponent(HBar).props()).toMatchObject({ value: 59, max: 300, tone: 'warn' })
    expect(wrapper.classes()).toContain('is-low')
  })

  it('never reads below zero', () => {
    const wrapper = mount(PayCountdown, { props: { seconds: -5, label: 'Time left' } })
    expect(wrapper.get('[role="timer"]').text()).toBe('00:00')
    expect(wrapper.classes()).not.toContain('is-low')
  })
})

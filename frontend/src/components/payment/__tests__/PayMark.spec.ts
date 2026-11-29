import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import PayMark from '../PayMark.vue'

describe('PayMark', () => {
  it.each(['ok', 'err', 'warn', 'off'] as const)('draws the %s glyph in its ring, no turning arc', (tone) => {
    const wrapper = mount(PayMark, { props: { tone } })
    expect(wrapper.classes()).toContain(`pd-mark--${tone}`)
    expect(wrapper.find('.pd-mark__glyph').exists()).toBe(true)
    expect(wrapper.find('.pd-mark__arc').exists()).toBe(false)
  })

  it('draws waiting as an arc turning round the ring, without a glyph', () => {
    const wrapper = mount(PayMark, { props: { tone: 'wait' } })
    expect(wrapper.find('.pd-mark__arc').exists()).toBe(true)
    expect(wrapper.find('.pd-mark__glyph').exists()).toBe(false)
  })

  it('is an image with a name when labelled, hidden from assistive tech otherwise', () => {
    const named = mount(PayMark, { props: { tone: 'ok', label: 'Paid' } })
    expect(named.attributes('role')).toBe('img')
    expect(named.attributes('aria-label')).toBe('Paid')
    const plain = mount(PayMark, { props: { tone: 'ok', size: 32 } })
    expect(plain.attributes('aria-hidden')).toBe('true')
    expect(plain.attributes('style')).toContain('--pd-mark-size: 32px')
  })
})

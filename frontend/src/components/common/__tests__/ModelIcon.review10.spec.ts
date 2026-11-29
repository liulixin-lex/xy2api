/**
 * Round 10 (T8): ModelIcon's fallback for a model with no icon of its own. It used to write the model's first letter at
 * half the tile (7px in a 14px tile, 9px in 18px) on a violet-to-indigo gradient: text under the 12px floor and the
 * purple-blue gradient the design bans. Now a tile too small for a 12px letter shows a neutral dot; a big enough tile
 * shows the letter at 12px or more on a neutral tint.
 */
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import ModelIcon from '../ModelIcon.vue'

describe('ModelIcon fallback (round 10)', () => {
  it.each(['14px', '18px'])('a %s tile shows a dot, no letter', (size) => {
    const wrapper = mount(ModelIcon, { props: { model: 'zz-synthetic-model', size } })
    const el = wrapper.get('.model-icon-fallback')
    expect(el.text()).toBe('')
    expect(el.classes()).toContain('model-icon-fallback--dot')
    expect(el.attributes('aria-hidden')).toBe('true')
  })

  it('a 28px tile shows the letter at 12px or more', () => {
    const wrapper = mount(ModelIcon, { props: { model: 'zz-synthetic-model', size: '28px' } })
    const el = wrapper.get('.model-icon-fallback')
    expect(el.text()).toBe('Z')
    expect(el.classes()).not.toContain('model-icon-fallback--dot')
    expect(parseFloat((el.element as HTMLElement).style.fontSize)).toBeGreaterThanOrEqual(12)
  })

  it('the default 18px tile has no letter either', () => {
    const wrapper = mount(ModelIcon, { props: { model: 'zz-synthetic-model' } })
    expect(wrapper.get('.model-icon-fallback').text()).toBe('')
  })

  it('a known model still draws its own icon', () => {
    const wrapper = mount(ModelIcon, { props: { model: 'claude-sonnet', size: '14px' } })
    expect(wrapper.find('svg.model-icon').exists()).toBe(true)
    expect(wrapper.find('.model-icon-fallback').exists()).toBe(false)
  })

  it('the fallback is neutral: no gradient, no hex colours', () => {
    const source = readFileSync(resolve(__dirname, '../ModelIcon.vue'), 'utf8')
    const style = source.slice(source.indexOf('<style'))
    expect(style).not.toMatch(/linear-gradient/)
    expect(style).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(style).not.toMatch(/color:\s*white/)
  })
})

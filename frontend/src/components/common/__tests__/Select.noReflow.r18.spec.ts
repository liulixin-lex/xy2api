/**
 * Round 18 (G7): choosing an option moves no text. Every option keeps the check's 16px place (only the chosen one shows
 * the mark), and the chosen option keeps the others' weight (until round 18 the check was inserted and the label set
 * bolder, so a long option wrapped onto one more line once chosen). The group options (GroupOptionItem) keep theirs too.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import Select from '../Select.vue'
import GroupOptionItem from '../GroupOptionItem.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('Select keeps its options still when one is chosen (round 18)', () => {
  it('gives every option the check’s place, the mark only on the chosen one', async () => {
    const wrapper = mount(Select, {
      attachTo: document.body,
      props: { modelValue: 'b', options: [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }, { value: 'c', label: 'Gamma' }] }
    })
    await wrapper.get('button').trigger('click')
    await nextTick()
    const options = [...document.body.querySelectorAll<HTMLElement>('.select-option')]
    expect(options).toHaveLength(3)
    for (const option of options) expect(option.querySelectorAll('.select-option-check-slot')).toHaveLength(1)
    expect(options.map((option) => !!option.querySelector('.select-option-check'))).toEqual([false, true, false])
    wrapper.unmount()
  })

  it('keeps the chosen option at the others’ weight and the check slot at a fixed size', () => {
    const sfc = readFileSync(resolve(__dirname, '../Select.vue'), 'utf8')
    const chosen = /\.select-dropdown-portal \.select-option-selected \{([^}]*)\}/.exec(sfc)![1]
    expect(chosen).not.toMatch(/font-weight/)
    const slot = /\.select-dropdown-portal \.select-option-check-slot \{([^}]*)\}/.exec(sfc)![1]
    expect(slot).toMatch(/flex: none;/)
    expect(slot).toMatch(/width: 16px;/)
    expect(slot).toMatch(/height: 16px;/)
  })

  it('keeps a group option’s check in place too, hidden until chosen', () => {
    const group = { id: 1, name: 'GPT-企业专线（不降智）', platform: 'openai', rate_multiplier: 1, subscription_type: 'standard' }
    const off = mount(GroupOptionItem, { props: { name: group.name, platform: 'openai', selected: false } as never })
    const on = mount(GroupOptionItem, { props: { name: group.name, platform: 'openai', selected: true } as never })
    const mark = (w: ReturnType<typeof mount>) => w.findAll('svg').find((svg) => svg.classes().includes('h-4') && svg.classes().includes('w-4') && svg.attributes('aria-hidden') === 'true')
    expect(mark(off)?.classes()).toContain('invisible')
    expect(mark(on)?.classes()).not.toContain('invisible')
  })
})

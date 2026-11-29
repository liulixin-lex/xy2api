import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

import AccountBarChips from '../AccountBarChips.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }
})

/** jsdom has no layout: a chip is 100px wide, the bar's filter slot has `room`. */
let room = 250
const saved = {
  offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth'),
  clientWidth: Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')
}
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return (this as HTMLElement).classList.contains('chip') ? 100 : 0 } })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return (this as HTMLElement).classList.contains('slot') ? room : 0 } })
})
afterAll(() => {
  if (saved.offsetWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', saved.offsetWidth)
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth
  if (saved.clientWidth) Object.defineProperty(Element.prototype, 'clientWidth', saved.clientWidth)
})

const chips = [
  { key: 'platform', label: '平台', value: 'OpenAI' },
  { key: 'status', label: '状态', value: '限流' },
  { key: 'group', label: '分组', value: '团队' }
]
/** The bar's filter slot around the chips. */
const Slot = defineComponent({ setup: (_, { slots }) => () => h('div', { class: 'slot' }, slots.default?.()) })
const mountChips = () => mount(defineComponent({
  emits: ['remove'],
  setup: (_, { emit }) => () => h(Slot, null, () => h(AccountBarChips, { chips, onRemove: (key: string) => emit('remove', key) }))
}), { attachTo: document.body })
/** The chips measure in the next animation frame. */
const settle = async () => {
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
  await flushPromises()
}
const shown = (wrapper: ReturnType<typeof mountChips>) =>
  wrapper.findAll('.chip[data-key]').filter((chip) => (chip.element as HTMLElement).style.display !== 'none').map((chip) => chip.attributes('data-key'))

describe('AccountBarChips', () => {
  it('shows the chips that fit and folds the rest into "+N", whose popover lists them removable', async () => {
    room = 250
    const wrapper = mountChips()
    await settle()
    // The second chip and room for "+N" (100 + 6 + 100 + 6 + 40 = 252) pass 250: one fits, "+2" after it.
    expect(shown(wrapper)).toEqual(['platform'])
    expect(wrapper.get('[data-test="bar-chips-more"]').text()).toBe('+2')
    await wrapper.get('[data-test="bar-chips-more"]').trigger('click')
    await flushPromises()
    const rest = Array.from(document.querySelectorAll<HTMLElement>('.acct-chips__rest .chip'))
    expect(rest.map((chip) => chip.querySelector('.chip__v')!.textContent)).toEqual(['限流', '团队'])
    rest[1].querySelector<HTMLElement>('.chip__x')!.click()
    expect(wrapper.emitted('remove')).toEqual([['group']])
    wrapper.unmount()
  })

  it('shows every chip without "+N" when they all fit', async () => {
    room = 400
    const wrapper = mountChips()
    await settle()
    expect(shown(wrapper)).toEqual(['platform', 'status', 'group'])
    expect(wrapper.find('[data-test="bar-chips-more"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

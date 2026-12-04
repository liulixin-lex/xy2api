import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, provide } from 'vue'

import AccountBarChips from '../AccountBarChips.vue'
import { createShellBar, SHELL_BAR_KEY } from '@/components/layout/shellBar'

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
    expect(wrapper.get('[data-test="bar-chips-more"]').isVisible()).toBe(false)
    wrapper.unmount()
  })

  // Round 15: in the floating bar the bar gives way first (the stamp's label, the switch's label, the buttons' labels, the
  // stamp); folding on their own, the chips hid one platform behind "+1" while another of the same width stayed whole.
  describe('in the floating bar', () => {
    const mountInBar = (fitClass: string) => {
      const bar = createShellBar()
      const wrapper = mount(defineComponent({
        setup() {
          provide(SHELL_BAR_KEY, bar)
          return () => h('div', { class: ['cbar', fitClass] }, [h(Slot, null, () => h(AccountBarChips, { chips }))])
        }
      }), { attachTo: document.body })
      return { wrapper, bar }
    }

    it('keeps every chip while the bar still has labels to fold', async () => {
      room = 120
      const { wrapper, bar } = mountInBar('fit-2')
      await settle()
      expect(shown(wrapper)).toEqual(['platform', 'status', 'group'])
      expect(wrapper.get('[data-test="bar-chips-more"]').isVisible()).toBe(false)
      // The bar runs this fit at each level it tries
      expect(typeof bar.state.fitChips).toBe('function')
      wrapper.unmount()
      expect(bar.state.fitChips).toBeNull()
    })

    // Round 19: "updated at" goes (fit-6) before the tools leave for the account menu; the chips wait for both.
    it('keeps every chip while the tools can still leave the bar (fit-6 without fit-tools)', async () => {
      room = 120
      const { wrapper } = mountInBar('fit-6')
      await settle()
      expect(shown(wrapper)).toEqual(['platform', 'status', 'group'])
      wrapper.unmount()
    })

    // Round 19: the bar no longer wraps to a second row (fit-wrap is gone with it).
    it('folds into "+N" once the bar has moved its tools into the account menu (fit-tools) or opened on a phone shell (768–820px)', async () => {
      room = 250
      for (const level of ['fit-tools', 'm-open']) {
        const { wrapper } = mountInBar(level)
        await settle()
        expect(shown(wrapper), level).toEqual(['platform'])
        expect(wrapper.get('[data-test="bar-chips-more"]').text()).toBe('+2')
        wrapper.unmount()
      }
    })

    // Review (round 15): a resize made the bar try its levels, the trial unfolded the chips, and the open popover closed
    // under the user's focus although the bar settled where it was.
    it('holds still while the "+N" popover is open, and lets a chip removed from it leave', async () => {
      room = 250
      const { wrapper, bar } = mountInBar('fit-tools')
      await settle()
      await wrapper.get('[data-test="bar-chips-more"]').trigger('click')
      await flushPromises()
      const cbar = wrapper.get('.cbar').element
      cbar.classList.replace('fit-tools', 'fit-1')
      await bar.state.fitChips!()
      await flushPromises()
      expect(shown(wrapper)).toEqual(['platform'])
      expect(wrapper.get('[data-test="bar-chips-more"]').attributes('aria-expanded')).toBe('true')
      expect(document.querySelectorAll('.acct-chips__rest .chip')).toHaveLength(2)
      wrapper.unmount()
    })

    // Final review (round 15): Escape gave the focus back to "+N", the refit after a widening resize hid "+N", and the
    // focus fell to the page. It goes to the last chip's ✕, the control that took "+N"'s place.
    it('moves the focus to the last chip\'s ✕ when the refit after closing the popover hides "+N"', async () => {
      room = 250
      const { wrapper } = mountInBar('fit-tools')
      await settle()
      await wrapper.get('[data-test="bar-chips-more"]').trigger('click')
      await flushPromises()
      document.querySelector<HTMLElement>('.acct-chips__rest .chip__x')!.focus()
      // the window widens: the bar unfolds its labels; the chips held still while the popover was open
      wrapper.get('.cbar').element.classList.replace('fit-tools', 'fit-1')
      await wrapper.get('[data-test="bar-chips-more"]').trigger('click')
      await settle()
      await settle()
      expect(shown(wrapper)).toEqual(['platform', 'status', 'group'])
      expect(document.activeElement).toBe(wrapper.findAll('.chip[data-key]').at(-1)!.get('.chip__x').element)
      wrapper.unmount()
    })
  })
})

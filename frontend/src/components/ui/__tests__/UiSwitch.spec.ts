import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

const liquid = vi.hoisted(() => ({ moveSwitchKnob: vi.fn() }))
vi.mock('@/utils/liquidGlass', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/liquidGlass')>()),
  moveSwitchKnob: liquid.moveSwitchKnob
}))

import UiSwitch from '../UiSwitch.vue'

const wrappers: VueWrapper[] = []

/** A switch bound like v-model. */
function vmodel(props: Record<string, unknown> = {}) {
  const w = mount(UiSwitch, {
    props: { modelValue: false, ...props, 'onUpdate:modelValue': (v: boolean) => w.setProps({ modelValue: v }) },
    attachTo: document.body
  })
  wrappers.push(w)
  return w
}

afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  liquid.moveSwitchKnob.mockClear()
  document.body.innerHTML = ''
})

describe('UiSwitch', () => {
  it('is a switch button carrying its state in aria-checked', () => {
    const w = vmodel({ ariaLabel: 'Auto refresh' })
    expect(w.element.tagName).toBe('BUTTON')
    expect(w.attributes('type')).toBe('button')
    expect(w.attributes('role')).toBe('switch')
    expect(w.attributes('aria-checked')).toBe('false')
    expect(w.attributes('aria-label')).toBe('Auto refresh')
  })

  it('toggles through v-model on click', async () => {
    const w = vmodel()
    await w.trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([[true]])
    expect(w.attributes('aria-checked')).toBe('true')
    await w.trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([[true], [false]])
    expect(w.attributes('aria-checked')).toBe('false')
  })

  it('a disabled switch does not change', async () => {
    const w = vmodel({ modelValue: true, disabled: true })
    expect(w.attributes('disabled')).toBeDefined()
    ;(w.element as HTMLButtonElement).click()
    // even a synthetic click that reaches the listener is ignored
    w.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(w.emitted('update:modelValue')).toBeUndefined()
    expect(w.attributes('aria-checked')).toBe('true')
  })

  it('renders its label and variants', () => {
    const w = vmodel({ label: 'Notify', tone: 'neutral', size: 'sm' })
    expect(w.get('.tgl__label').text()).toBe('Notify')
    expect(w.classes()).toEqual(expect.arrayContaining(['tgl', 'tgl--neutral', 'tgl--sm']))
    expect(vmodel().find('.tgl__label').exists()).toBe(false)
  })

  it('runs the knob droplet after every state change, from a click or from outside', async () => {
    const w = vmodel()
    await w.trigger('click')
    await nextTick()
    expect(liquid.moveSwitchKnob).toHaveBeenLastCalledWith(w.element, true)

    await w.setProps({ modelValue: false })
    await nextTick()
    expect(liquid.moveSwitchKnob).toHaveBeenLastCalledWith(w.element, false)
    expect(liquid.moveSwitchKnob).toHaveBeenCalledTimes(2)
  })
})

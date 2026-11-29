import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string, values?: Record<string, unknown>) => (values ? `${key}:${JSON.stringify(values)}` : key) })
}))

import UiChip from '../UiChip.vue'

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
})

function chip(props: Record<string, unknown>) {
  const w = mount(UiChip, { props: props as never })
  wrappers.push(w)
  return w
}

describe('UiChip', () => {
  it('writes the label and the value', () => {
    const w = chip({ label: 'Status', value: 'active' })
    expect(w.get('.chip__k').text()).toBe('Status')
    expect(w.get('.chip__v').text()).toBe('active')
  })

  it('omits the label part when there is none', () => {
    const w = chip({ value: '5xx' })
    expect(w.find('.chip__k').exists()).toBe(false)
    expect(w.get('.chip__v').text()).toBe('5xx')
  })

  it.each([
    ['neutral', []],
    ['accent', ['chip--accent']],
    ['warn', ['chip--warn']]
  ])('tone %s', (tone, classes) => {
    const w = chip({ value: 'x', tone })
    expect(w.classes().filter((c) => c.startsWith('chip--'))).toEqual(classes)
  })

  it('is removable by default, with a descriptive name', () => {
    const w = chip({ label: 'Status', value: 'active' })
    expect(w.get('button.chip__x').attributes('aria-label')).toBe('common.remove Status active')
    expect(chip({ value: '5xx' }).get('button.chip__x').attributes('aria-label')?.replace(/\s+/g, ' ')).toBe('common.remove 5xx')
  })

  it('emits remove without the click reaching the bar', async () => {
    const onBar = vi.fn()
    const onRemove = vi.fn()
    const w = mount(defineComponent({ setup: () => () => h('div', { onClick: onBar }, [h(UiChip, { value: 'x', onRemove })]) }))
    wrappers.push(w)
    await w.get('button.chip__x').trigger('click')
    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(onBar).not.toHaveBeenCalled()
  })

  it('has no ✕ when not removable', () => {
    expect(chip({ value: 'x', removable: false }).find('button').exists()).toBe(false)
  })
})

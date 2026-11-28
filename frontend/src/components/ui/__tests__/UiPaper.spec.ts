import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import UiPaper from '../UiPaper.vue'
import { useCurrentShellMetric } from '@/composables/useShellMetric'

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
})

function paper(props: Record<string, unknown> = {}, slot = '') {
  const w = mount(UiPaper, { props: props as never, slots: slot ? { default: slot } : {} })
  wrappers.push(w)
  return w
}

describe('UiPaper', () => {
  it('is a plain section without a metric', () => {
    const w = paper({}, '<p class="inside">Body</p>')
    expect(w.element.tagName).toBe('SECTION')
    expect(w.classes()).toContain('paper')
    expect(w.attributes('data-metric')).toBeUndefined()
    expect((w.element as HTMLElement).style.getPropertyValue('--metric')).toBe('')
    expect(w.get('.inside').text()).toBe('Body')
  })

  it('carries data-metric and --metric for its metric', () => {
    const w = paper({ metric: 'cost' })
    expect(w.attributes('data-metric')).toBe('cost')
    expect((w.element as HTMLElement).style.getPropertyValue('--metric')).toBe('var(--m-cost)')
  })

  it('tells the shell its metric, follows changes and releases it on unmount', async () => {
    const current = useCurrentShellMetric()
    const w = mount(UiPaper, { props: { metric: 'token' } })
    expect(current.value).toBe('token')

    await w.setProps({ metric: 'cache' })
    expect(current.value).toBe('cache')
    expect(w.attributes('data-metric')).toBe('cache')

    await w.setProps({ metric: null })
    expect(current.value).toBeNull()
    expect(w.attributes('data-metric')).toBeUndefined()

    w.unmount()
    expect(current.value).toBeNull()
  })

  it('a plain paper mounted after a metric paper leaves the metric alone', () => {
    const current = useCurrentShellMetric()
    const a = mount(UiPaper, { props: { metric: 'token' } })
    const b = mount(UiPaper)
    expect(current.value).toBe('token')
    b.unmount()
    a.unmount()
    expect(current.value).toBeNull()
  })
})

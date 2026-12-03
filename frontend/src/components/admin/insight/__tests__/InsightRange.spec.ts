import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import InsightRange from '../InsightRange.vue'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (k: string) => k })
}))

/** A viewport `width` px wide for matchMedia's max-width queries. */
function viewport(width: number) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    const max = /max-width:\s*(\d+)px/.exec(query)
    return { matches: !max || width <= +max[1], media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() } as unknown as MediaQueryList
  })
}

const wrappers: VueWrapper[] = []
const mountRange = (props: Record<string, unknown> = {}) => {
  const w = mount(InsightRange, { props: { modelValue: 'today', custom: null, max: '2026-11-28', ...props } as never, attachTo: document.body })
  wrappers.push(w)
  return w
}
const $ = (sel: string) => document.querySelector<HTMLElement>(sel)
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('InsightRange', () => {
  it('offers the ranges as a segmented control; custom changes the range only on apply', async () => {
    viewport(1440)
    const w = mountRange()
    await flushPromises()
    expect(w.findAll('.seg__opt').map((o) => o.attributes('data-value'))).toEqual(['today', 'h24', 'd7', 'd30', 'custom'])
    await w.get('.seg__opt[data-value="d7"]').trigger('click')
    expect(w.emitted('update:modelValue')?.[0]).toEqual(['d7'])

    await w.get('.seg__opt[data-value="custom"]').trigger('click')
    await flushPromises()
    const form = $('[data-testid="insight-custom-range"]')!
    const [from, to] = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="date"]'))
    from.value = '2026-11-20'
    from.dispatchEvent(new Event('input'))
    to.value = '2026-11-10'
    to.dispatchEvent(new Event('input'))
    form.dispatchEvent(new Event('submit'))
    await flushPromises()
    expect(w.emitted('apply-custom')?.[0]).toEqual([{ start: '2026-11-10', end: '2026-11-20' }])
    expect(w.emitted('update:modelValue')).toHaveLength(1)
  })

  // Round 17: the usage pages' "last 24 hours" rolls back from now; the dashboard's is the last 24 whole hours.
  it('says which "last 24 hours" it is in the option\'s title', async () => {
    viewport(1440)
    const dash = mountRange()
    expect(dash.get('.seg__opt[data-value="h24"]').attributes('title')).toBe('admin.insight.range.h24Title')
    const usage = mountRange({ rolling: true, modelValue: 'h24', ranges: ['today', 'h24', 'd7', 'd30', 'custom'] })
    expect(usage.get('.seg__opt[data-value="h24"]').attributes('title')).toBe('admin.insight.range.h24RollingTitle')
    expect(usage.get('.seg__opt[data-value="today"]').attributes('title')).toBeUndefined()
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import InsightRange from '../InsightRange.vue'
import InsightPhoneTools from '../InsightPhoneTools.vue'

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
  it('on a desktop offers the ranges as a segmented control; custom changes the range only on apply', async () => {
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

  it('on a phone is one pill naming the range, with the ranges in a menu', async () => {
    viewport(390)
    const w = mountRange({ modelValue: 'd30', ranges: ['today', 'd7', 'd30', 'custom'] })
    await flushPromises()
    expect(w.find('.seg').exists()).toBe(false)
    const pill = w.get('[data-testid="insight-range-pill"]')
    expect(pill.text()).toBe('admin.insight.range.d30')
    await pill.trigger('click')
    await flushPromises()
    const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'))
    expect(items.map((i) => i.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true', 'false'])
    items[1].click()
    expect(w.emitted('update:modelValue')?.[0]).toEqual(['d7'])
    await pill.trigger('click')
    await flushPromises()
    Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'))[3].click()
    await flushPromises()
    expect($('[data-testid="insight-custom-range"]')).not.toBeNull()
  })
})

describe('InsightPhoneTools', () => {
  it('draws the range slot, the stamp, auto-refresh, refresh and the end slot, and reports the switch and refresh', async () => {
    const w = mount(InsightPhoneTools, {
      props: { stamp: '06:52', auto: false, interval: 30000 },
      slots: { default: '<button class="the-range">today</button>', end: '<button class="the-more">⋯</button>' }
    })
    wrappers.push(w)
    const kids = w.get('[data-testid="insight-phone-tools"]').element.children
    expect(kids[0].className).toBe('the-range')
    expect(kids[kids.length - 1].className).toBe('the-more')
    expect(w.get('[data-testid="insight-phone-stamp"]').text()).toBe('06:52')
    await w.get('[role="switch"]').trigger('click')
    expect(w.emitted('update:auto')?.[0]).toEqual([true])
    await w.get('[data-testid="insight-phone-refresh"]').trigger('click')
    expect(w.emitted('refresh')).toHaveLength(1)
    await w.setProps({ refreshing: true, stamp: null })
    expect(w.get('[data-testid="insight-phone-refresh"]').classes()).toContain('is-busy')
    expect(w.find('[data-testid="insight-phone-stamp"]').exists()).toBe(false)
  })
})

import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import SupportedModelList from '../SupportedModelList.vue'
import type { UserSupportedModel } from '@/api/channels'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, values?: Record<string, unknown>) => (values ? `${key}:${JSON.stringify(values)}` : key) }) }
})

/*
 * Round 18 (review R-rules F12 / R-render #10): the available-channels model cell is as wide as its chips on at most two
 * lines inside the budget the table gives it; the chips past two lines fold into a "+N" button whose list keeps every
 * model's pricing entry. jsdom has no layout, so the chips are given widths: a model chip 100px, the "+N" 30px.
 */
function stubWidths() {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = this.classList.contains('ac-more') ? 30 : this.classList.contains('ac-chip') ? 100 : 0
    return { width, height: 24, top: 0, left: 0, right: width, bottom: 24, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
  })
}

const model = (name: string): UserSupportedModel => ({ name, platform: 'anthropic', pricing: null })
const models = ['m-1', 'm-2', 'm-3', 'm-4', 'm-5'].map(model)

function mountList(budget: number, list = models) {
  return mount(SupportedModelList, {
    attachTo: document.body,
    props: { models: list, platform: 'anthropic', pricingKeyPrefix: 'availableChannels.pricing', noPricingLabel: '-', budget }
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('SupportedModelList', () => {
  it('keeps two lines inside the budget and folds the rest into an accessible "+N" that keeps the pricing entries', async () => {
    stubWidths()
    // 220px: two chips a line; the "+N" takes the fourth chip's place on the second line.
    const wrapper = mountList(220)
    await nextTick()
    const shown = wrapper.findAll('.ac-models:not(.ac-models--expanded) > *')
    expect(shown.map((el) => el.text())).toEqual(['m-1', 'm-2', 'm-3', '+2'])
    // Sized to its content (two 100px chips), not to the room it was given.
    expect((wrapper.find('.ac-models').element as HTMLElement).style.width).toBe('200px')
    expect(wrapper.emitted('fit')).toBeTruthy()

    const more = wrapper.get('button.ac-more')
    expect(more.attributes('aria-expanded')).toBe('false')
    expect(more.attributes('aria-label')).toContain('availableChannels.moreModels')
    expect(more.attributes('aria-label')).toContain('"count":2')
    await more.trigger('click')
    await nextTick()
    expect(more.attributes('aria-expanded')).toBe('true')
    const expanded = document.body.querySelector('.ac-models--expanded')
    expect(Array.from(expanded?.children ?? [], (el) => el.textContent?.trim())).toEqual(['m-4', 'm-5'])
    // The folded models are the same chips as the visible ones: each keeps its keyboard-reachable pricing entry.
    expect(expanded?.querySelectorAll('[tabindex="0"]').length).toBe(2)
  })

  it('shows every chip on one line and no "+N" when the budget holds them, and re-fits when the budget changes', async () => {
    stubWidths()
    const wrapper = mountList(600)
    await nextTick()
    expect(wrapper.find('button.ac-more').exists()).toBe(false)
    expect((wrapper.find('.ac-models').element as HTMLElement).style.width).toBe('500px')

    await wrapper.setProps({ budget: 220 })
    await nextTick()
    expect(wrapper.get('button.ac-more').text()).toBe('+2')
  })

  it('never cuts a chip: a budget under the widest chip still shows it whole on its line', async () => {
    stubWidths()
    const wrapper = mountList(40, models.slice(0, 2))
    await nextTick()
    expect(wrapper.findAll('.ac-models:not(.ac-models--expanded) .ac-chip').map((el) => el.text())).toEqual(['m-1', 'm-2'])
    expect(wrapper.find('button.ac-more').exists()).toBe(false)
    expect((wrapper.find('.ac-models').element as HTMLElement).style.width).toBe('100px')
  })
})

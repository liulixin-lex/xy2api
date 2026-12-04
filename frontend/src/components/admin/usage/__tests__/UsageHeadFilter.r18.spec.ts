// Round 18 (owner decision 1, 表头筛选): a filterable column's header carries a funnel that opens a picker under the header
// cell — type to narrow, Enter picks the first, Esc closes, "clear" for that column; the funnel's box never changes (G7).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import UsageHeadFilter from '../UsageHeadFilter.vue'
import type { HeadFilterSpec } from '../headFilter'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }),
}))

const PopoverStub = {
  name: 'UiPopover',
  props: ['open', 'anchor', 'placement', 'panelClass', 'ariaLabel'],
  emits: ['update:open'],
  template: '<div v-if="open" class="pop-stub"><slot /></div>',
}

const mounted: ReturnType<typeof mount>[] = []
afterEach(() => mounted.splice(0).forEach((w) => w.unmount()))

function mountHead(filter: HeadFilterSpec, extra: Record<string, unknown> = {}) {
  const w = mount(
    { components: { UsageHeadFilter }, template: '<table><thead><tr><th><UsageHeadFilter v-bind="$attrs" /></th></tr></thead></table>' },
    { props: { columnKey: 'model', label: 'Model', filter, ...extra }, global: { stubs: { UiPopover: PopoverStub } }, attachTo: document.body }
  )
  mounted.push(w)
  return w
}
const options = [
  { value: 'gpt-5.1', label: 'gpt-5.1' },
  { value: 'claude-opus-4-1', label: 'claude-opus-4-1' },
  { value: 'gemini-2.5-flash', label: 'gemini-2.5-flash' },
]

describe('UsageHeadFilter', () => {
  it('opens the picker under the header cell, narrows by what is typed, and picks the first on Enter', async () => {
    const w = mountHead({ active: false, options })
    await w.get('[data-testid="usage-head-filter-model"]').trigger('click')
    const pop = w.findComponent(PopoverStub)
    expect(pop.props('open')).toBe(true)
    expect(pop.props('anchor')).toBe(w.get('th').element)
    expect(w.findAll('[data-testid="usage-head-picker-option"]')).toHaveLength(3)
    const input = w.get('[data-testid="usage-head-picker-input"]')
    await input.setValue('clau')
    expect(w.findAll('[data-testid="usage-head-picker-option"]').map((o) => o.text())).toEqual(['claude-opus-4-1'])
    // The option keys belong to the text box (R18 fix: Enter on "clear" is that button's own)
    await input.trigger('keydown', { key: 'Enter' })
    const head = w.findComponent(UsageHeadFilter)
    expect(head.emitted('pick')).toEqual([[options[1]]])
    expect(w.findComponent(PopoverStub).props('open')).toBe(false)
  })

  it('closes on Escape without picking, and offers "clear" only while the column is filtered', async () => {
    const w = mountHead({ active: false, options })
    await w.get('[data-testid="usage-head-filter-model"]').trigger('click')
    expect(w.get('[data-testid="usage-head-picker-clear"]').attributes('disabled')).toBeDefined()
    await w.get('.uhf-pick').trigger('keydown', { key: 'Escape' })
    expect(w.findComponent(PopoverStub).props('open')).toBe(false)
    expect(w.findComponent(UsageHeadFilter).emitted('pick')).toBeUndefined()

    const on = mountHead({ active: true, value: 'gpt-5.1', activeText: 'gpt-5.1', options })
    await on.get('[data-testid="usage-head-filter-model"]').trigger('click')
    expect(on.get('.uhf-pick__opt.is-current').text()).toBe('gpt-5.1')
    await on.get('[data-testid="usage-head-picker-clear"]').trigger('click')
    expect(on.findComponent(UsageHeadFilter).emitted('clear')).toHaveLength(1)
  })

  it('asks a search column for matches as the text changes, the id once on the right', async () => {
    vi.useFakeTimers()
    const search = vi.fn(async (q: string) => (q ? [{ value: 7, label: 'zhang@example.com', hint: '#7' }] : []))
    const w = mountHead({ active: false, search })
    await w.get('[data-testid="usage-head-filter-model"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="usage-head-picker-empty"]').text()).toBe('admin.usage.headFilter.typeToSearch')
    await w.get('[data-testid="usage-head-picker-input"]').setValue('zh')
    await vi.advanceTimersByTimeAsync(260)
    await flushPromises()
    expect(search).toHaveBeenLastCalledWith('zh')
    const option = w.get('[data-testid="usage-head-picker-option"]')
    expect(option.get('.uhf-pick__name').text()).toBe('zhang@example.com')
    expect(option.get('.uhf-pick__hint').text()).toBe('#7')
    vi.useRealTimers()
  })

  // G7: the funnel is the same box whether its column is filtered or not; only its colour changes. In a right-aligned
  // column it sits before the label, so the label's right edge stays the figures' edge.
  it('keeps the funnel the same element and size when it turns active, before the label in a right-aligned column', async () => {
    const w = mountHead({ active: false, options })
    const funnel = w.get('[data-testid="usage-head-filter-model"]')
    const element = funnel.element
    const classesBefore = funnel.classes()
    const iconBefore = funnel.get('svg').attributes('class')
    await w.setProps({ filter: { active: true, value: 'gpt-5.1', activeText: 'gpt-5.1', options } })
    const after = w.get('[data-testid="usage-head-filter-model"]')
    expect(after.element).toBe(element)
    expect(after.classes()).toContain('is-on')
    expect(after.classes().filter((c) => c !== 'is-on')).toEqual(classesBefore)
    expect(after.get('svg').attributes('class')).toBe(iconBefore)
    expect(after.attributes('aria-label')).toBe('admin.usage.headFilter.activeName:{"label":"Model","value":"gpt-5.1"}')
    const right = mountHead({ active: false, options }, { align: 'right' })
    expect(right.get('.uhf').classes()).toContain('uhf--end')
  })

  // R18 fix (R-logic #1 / R-rules F2): Enter or a click take only an answer to the text typed now — not the previous
  // query's, neither while the new search waits for its debounce nor while an older request is still in flight.
  it('never picks the previous query\'s result: typing drops it at once, a late answer to old text is ignored', async () => {
    vi.useFakeTimers()
    const pending: Array<{ q: string; resolve: (v: { value: number; label: string }[]) => void }> = []
    const search = vi.fn((q: string) => new Promise<{ value: number; label: string }[]>((resolve) => pending.push({ q, resolve })))
    const w = mountHead({ active: false, search })
    await w.get('[data-testid="usage-head-filter-model"]').trigger('click')
    const input = w.get('[data-testid="usage-head-picker-input"]')
    await input.setValue('alice')
    await vi.advanceTimersByTimeAsync(260)
    pending.find((p) => p.q === 'alice')!.resolve([{ value: 101, label: 'alice@example.com' }])
    await flushPromises()
    expect(w.findAll('[data-testid="usage-head-picker-option"]').map((o) => o.text())).toEqual(['alice@example.com'])

    // during the debounce: the old list is gone, Enter picks nothing
    await input.setValue('bob')
    expect(w.findAll('[data-testid="usage-head-picker-option"]')).toHaveLength(0)
    await input.trigger('keydown', { key: 'Enter' })
    expect(w.findComponent(UsageHeadFilter).emitted('pick')).toBeUndefined()

    // in flight: the search for "bob" has started; typing again before it answers makes its answer stale
    await vi.advanceTimersByTimeAsync(260)
    await input.setValue('carol')
    pending.find((p) => p.q === 'bob')!.resolve([{ value: 202, label: 'bob@example.com' }])
    await flushPromises()
    expect(w.findAll('[data-testid="usage-head-picker-option"]')).toHaveLength(0)
    await input.trigger('keydown', { key: 'Enter' })
    expect(w.findComponent(UsageHeadFilter).emitted('pick')).toBeUndefined()

    // the current text's answer is the one Enter takes
    await vi.advanceTimersByTimeAsync(260)
    pending.find((p) => p.q === 'carol')!.resolve([{ value: 303, label: 'carol@example.com' }])
    await flushPromises()
    await input.trigger('keydown', { key: 'Enter' })
    expect(w.findComponent(UsageHeadFilter).emitted('pick')).toEqual([[{ value: 303, label: 'carol@example.com' }]])
    vi.useRealTimers()
  })

  // R18 fix (R-logic #7 / R-rules F6): Enter on the focused "clear" button is the button's own activation — the picker
  // neither cancels it nor picks the option under the cursor; the keyboard clears the filter.
  it('clears from the keyboard: Enter on "clear" is not taken as an option pick', async () => {
    const w = mountHead({ active: true, value: 'gpt-5.1', activeText: 'gpt-5.1', options })
    await w.get('[data-testid="usage-head-filter-model"]').trigger('click')
    const clear = w.get('[data-testid="usage-head-picker-clear"]')
    ;(clear.element as HTMLButtonElement).focus()
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    clear.element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(w.findComponent(UsageHeadFilter).emitted('pick')).toBeUndefined()
    // (the browser turns that Enter into the button's click)
    await clear.trigger('click')
    expect(w.findComponent(UsageHeadFilter).emitted('clear')).toHaveLength(1)
    expect(w.findComponent(PopoverStub).props('open')).toBe(false)
  })

  // R18 fix (R-logic #13): the arrow keys keep the keyboard's option inside the list's view.
  it('scrolls the list so the option the arrow keys reach stays in view', async () => {
    const many = Array.from({ length: 18 }, (_, i) => ({ value: `m${i}`, label: `model-${i}` }))
    const w = mountHead({ active: false, options: many })
    await w.get('[data-testid="usage-head-filter-model"]').trigger('click')
    const list = w.get('.uhf-pick__list').element as HTMLElement
    // a 280px list of 32px rows, laid out by hand (jsdom has no layout)
    list.getBoundingClientRect = () => ({ top: 100, bottom: 380, left: 0, right: 300, width: 300, height: 280, x: 0, y: 100, toJSON() {} }) as DOMRect
    w.findAll('[data-testid="usage-head-picker-option"]').forEach((o, i) => {
      ;(o.element as HTMLElement).getBoundingClientRect = () => {
        const top = 100 + i * 32 - list.scrollTop
        return { top, bottom: top + 32, left: 0, right: 300, width: 300, height: 32, x: 0, y: top, toJSON() {} } as DOMRect
      }
    })
    const input = w.get('[data-testid="usage-head-picker-input"]')
    for (let i = 0; i < 17; i++) await input.trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(list.scrollTop).toBe(17 * 32 + 32 - 280)
    await input.trigger('keydown', { key: 'ArrowDown' }) // wraps to the first
    await flushPromises()
    expect(list.scrollTop).toBe(0)
  })

  // R18 fix (R-logic #6 / R-render #4): when the popover is capped to the viewport's room only the list gives up height;
  // the search box and the footer with "clear" never shrink (the panel is a column, the list the flexible part).
  it('lets only the results list shrink when the panel is capped', async () => {
    const src = readFileSync(resolve(__dirname, '../UsageHeadFilter.vue'), 'utf8')
    const rule = (sel: string) => src.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? ''
    expect(rule('.uhf-pop.pop')).toMatch(/display: flex; flex-direction: column/)
    expect(rule('.uhf-pick')).toMatch(/flex: 1 1 auto; min-height: 0/)
    expect(rule('.uhf-pick__list')).toMatch(/flex: 0 1 auto; min-height: 0/)
    expect(rule('.uhf-pick__search')).toMatch(/flex: none/)
    expect(rule('.uhf-pick__foot')).toMatch(/flex: none/)
    // the fixed list's opening height is its height (it may shrink under a cap), not a min-height that would push the foot out
    expect(src).not.toMatch(/minHeight: `\$\{lockedHeight\}px`/)
  })

  it('keeps a sortable column\'s sort beside the funnel (two buttons, never one inside the other)', async () => {
    const w = mountHead({ active: false, options }, { sortable: true, sortKey: 'model', sortOrder: 'desc' })
    const sort = w.get('[data-test="sort-model"]')
    expect(sort.find('button').exists()).toBe(false)
    await sort.trigger('click')
    expect(w.findComponent(UsageHeadFilter).emitted('sort')).toEqual([['model', 'asc']])
  })

  it('round 19: a touch-opened sheet leaves the keyboard closed and gives the modal its real opener', async () => {
    const base = window.matchMedia('(max-width: 820px)')
    const media = vi.spyOn(window, 'matchMedia').mockImplementation((q) => ({ ...base, media: q, matches: false }))
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => { fn(0); return 0 })
    try {
      const w = mountHead({ active: false, options })
      const funnel = w.get('[data-testid="usage-head-filter-model"]')
      funnel.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
      await flushPromises()
      const input = w.get('[data-testid="usage-head-picker-input"]')
      expect(document.activeElement).not.toBe(input.element)
      expect(w.findComponent(PopoverStub).props('anchor')).toBe(funnel.element)
      await input.trigger('keydown', { key: 'Tab', shiftKey: true })
      expect(w.findComponent(PopoverStub).props('open')).toBe(true)
    } finally {
      frame.mockRestore()
      media.mockRestore()
    }
  })
})

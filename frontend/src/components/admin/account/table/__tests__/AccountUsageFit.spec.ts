import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { h, nextTick, ref } from 'vue'

import AccountUsageFit from '../AccountUsageFit.vue'
import UsageProgressBar from '@/components/account/UsageProgressBar.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }
})

const count = ref(0)
const mountWith = (n: number) => {
  count.value = n
  return mount(AccountUsageFit, {
    attachTo: document.body,
    slots: { default: () => Array.from({ length: count.value }, (_, i) => h(UsageProgressBar, { key: i, label: `W${i + 1}`, utilization: 10 * (i + 1), color: 'indigo' })) }
  })
}
/** The labels of the windows shown. */
const shown = (wrapper: ReturnType<typeof mountWith>) =>
  wrapper.findAll('[data-usage-window]:not([data-usage-folded])').map((el) => el.findAll('span')[0].text())

// The usage windows column keeps to two lines (round 18, F22): up to two windows show, else one and "+N" (never three
// or four stacked windows); every window stays in the tip and the drawer's usage tab.
describe('AccountUsageFit', () => {
  it('shows up to two windows in full, with no "+N"', async () => {
    const wrapper = mountWith(2)
    await nextTick()
    expect(shown(wrapper)).toHaveLength(2)
    expect(wrapper.find('[data-test="usage-more"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the first window of more than two, counts the rest in "+N", lists every window in the tip, and follows the count', async () => {
    const wrapper = mountWith(7)
    await nextTick()
    expect(shown(wrapper)).toEqual(['W1'])
    expect(wrapper.get('[data-test="usage-more"]').text()).toBe('admin.accounts.table.usageMore:{"n":6}')

    await wrapper.get('[data-test="usage-more"]').trigger('click')
    expect(wrapper.emitted('detail')).toEqual([[]])
    const box = wrapper.get('[data-test="usage-fit"]').element as HTMLElement
    vi.useFakeTimers()
    box.dispatchEvent(new Event('mouseenter'))
    vi.advanceTimersByTime(400)
    vi.useRealTimers()
    // Each window's texts apart, not run together into "W110%" (7i-7).
    expect(document.getElementById('sq-tip')!.textContent!.split('\n')).toEqual(Array.from({ length: 7 }, (_, i) => `W${i + 1} · ${10 * (i + 1)}%`))

    count.value = 2
    await nextTick()
    await nextTick()
    expect(shown(wrapper)).toHaveLength(2)
    expect(wrapper.find('[data-test="usage-more"]').exists()).toBe(false)
    wrapper.unmount()
  })

  // Astra review #9: a single window's chips are in the tip too, and touch has no hover. A tap shows the tip at once
  // (no hover delay), keyboard focus too; a tap on a control inside does that control's job only.
  it('shows the details at once on a tap and on keyboard focus, with any number of windows', async () => {
    const wrapper = mountWith(1)
    await nextTick()
    const box = wrapper.get('[data-test="usage-fit"]')
    expect(box.attributes('tabindex')).toBe('0')
    await box.trigger('click')
    expect(document.getElementById('sq-tip')!.hidden).toBe(false)
    expect(document.getElementById('sq-tip')!.textContent).toBe('W1 · 10%')
    wrapper.unmount()
    expect(mountWith(0).get('[data-test="usage-fit"]').attributes('tabindex')).toBeUndefined()
  })

  it('never stacks three or four windows: four show one window and "+3", which opens the usage detail', async () => {
    for (const n of [3, 4]) {
      const wrapper = mountWith(n)
      await nextTick()
      expect(shown(wrapper)).toEqual(['W1'])
      expect(wrapper.get('[data-test="usage-more"]').text()).toBe(`admin.accounts.table.usageMore:{"n":${n - 1}}`)
      await wrapper.get('[data-test="usage-more"]').trigger('click')
      expect(wrapper.emitted('detail')).toHaveLength(1)
      wrapper.unmount()
    }
  })

  // A provider panel without window bars (Vertex: a badge, request chips and a status = three lines) does not grow the
  // row: past two lines it is measured off-screen and the cell links to the drawer's usage tab instead.
  describe('provider panels without windows', () => {
    let height = 0
    beforeEach(() => {
      vi.stubGlobal('ResizeObserver', class {
        constructor(private cb: ResizeObserverCallback) {}
        observe() { this.cb([{ contentRect: { height } } as ResizeObserverEntry], this as unknown as ResizeObserver) }
        unobserve() {}
        disconnect() {}
      })
    })
    afterEach(() => vi.unstubAllGlobals())
    const mountPanel = () => mount(AccountUsageFit, { slots: { default: () => h('div', { class: 'panel' }, ['Vertex', '0 req', '无限流']) } })

    it('shows a panel of up to two lines as it is (two lines of 20px controls included)', async () => {
      height = 44
      const wrapper = mountPanel()
      await nextTick()
      expect(wrapper.find('.usage-fit__probe').exists()).toBe(false)
      expect(wrapper.find('button').exists()).toBe(false)
    })

    it('moves a taller panel to the usage detail: the panel is inert off-screen, a link opens the drawer', async () => {
      height = 60
      const wrapper = mountPanel()
      await nextTick()
      const inner = wrapper.get('.usage-fit__inner')
      expect(inner.classes()).toContain('usage-fit__probe')
      expect(inner.attributes('inert')).toBeDefined()
      const link = wrapper.get('button')
      expect(link.text()).toBe('admin.accountsDesk.drawer.tabs.usage')
      await link.trigger('click')
      expect(wrapper.emitted('detail')).toEqual([[]])
    })
  })

  it('keeps only the window lines in the table when windows exist (the provider controls are in the drawer)', () => {
    const file = '../AccountUsageFit.vue'
    const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
    expect(source).toMatch(/\.usage-fit__windows :deep\(:not\(\[data-usage-window\], \[data-usage-window\] \*, :has\(\[data-usage-window\]\)\)\) \{\s*display: none;/)
    expect(source).toMatch(/\.usage-fit__probe \{\s*position: absolute;\s*visibility: hidden;\s*width: max-content;/)
  })

  it('writes the windows at the small size (13px) in the table, each on one line', () => {
    const file = '../AccountUsageFit.vue'
    const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
    expect(source).toMatch(/\.usage-fit__inner :deep\(\[class\*='text-\[10px\]'\]\),\s*\.usage-fit__inner :deep\(\[class\*='text-\[11px\]'\]\),\s*\.usage-fit__inner :deep\(\[class\*='text-\[12px\]'\]\) \{\s*font-size: var\(--font-size-small\);/)
    expect(source).toMatch(/:deep\(\[data-usage-window\] \.w-\\\[32px\\\]\) \{\s*width: auto;\s*min-width: 32px;\s*white-space: nowrap;/)
  })
})

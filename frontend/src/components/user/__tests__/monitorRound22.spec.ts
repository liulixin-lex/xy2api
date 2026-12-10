import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { enableAutoUnmount, flushPromises, mount, shallowMount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, withDirectives } from 'vue'

import type { UserMonitorView } from '@/api/channelMonitor'
import MonitorRow from '../monitor/MonitorRow.vue'
import MonitorRows from '../monitor/MonitorRows.vue'
import { blurIn } from '@/utils/interactionSpring'
import { vBlurSwap } from '@/utils/swapIn'
import ChannelStatusV1View from '@/views/user/ChannelStatusV1View.vue'

/*
 * Round 22 (the owner: 「只要出现一点黄色/红色，就会显得整个状态不太好」; direction 1 「静带」): the record of a status row
 * is calm at rest (strip tones, an oldest end fading out, multiply in light) and shows its full colours on intent; its
 * blocks are one height at the page's pitch; the provider's name heads its panel's header row; 分组 and 倍率 leave the
 * grid when nobody fills them; a changed figure comes into focus once (模糊切换), never with reduced motion; the shell,
 * the empty page and the detail dialog take the dynamic viewport with a 100vh fallback.
 */

const mocks = vi.hoisted(() => ({ list: vi.fn(), status: vi.fn() }))
vi.mock('@/api/channelMonitor', () => ({ list: mocks.list, status: mocks.status }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ cachedPublicSettings: { channel_monitor_enabled: true }, showError: vi.fn() }) }))
vi.mock('@/api/groups', () => ({ userGroupsAPI: { getAvailable: vi.fn(async () => []), getUserGroupRates: vi.fn(async () => ({})) } }))
vi.mock('@/utils/featureFlags', () => ({ isChannelMonitorQuotaVisible: () => false }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, named?: Record<string, unknown>) => (named && 'n' in named ? `${key}:${named.n}` : key), te: () => true, locale: { value: 'en' } }),
}))
enableAutoUnmount(afterEach)

const here = dirname(fileURLToPath(import.meta.url))
const read = (path: string) => readFileSync(resolve(here, path), 'utf8')
const desk = read('../monitor/monitorDesk.css')
const category = read('../../../styles/category.css')
const shell = read('../../../styles/theme/shell.css')
const kit = read('../../../styles/theme/kit.css')
/** A rule's body by its exact selector at a line's start (top level) or after indentation (inside an at-rule). */
const rule = (css: string, selector: string) => {
  const m = new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)
  expect(m, selector).not.toBeNull()
  return m![1]
}
/** The body of an at-rule block, by its prelude (to its closing brace at the line's start). */
const block = (css: string, prelude: string) => {
  const at = css.indexOf(`${prelude} {`)
  expect(at, prelude).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('\n}', at))
}

function item(overrides: Partial<UserMonitorView> = {}): UserMonitorView {
  return {
    id: 1,
    name: 'Synthetic fast',
    provider: 'anthropic',
    group_name: 'Synthetic fast',
    primary_model: 'synthetic-model-1',
    primary_status: 'operational',
    primary_latency_ms: 480,
    primary_ping_latency_ms: 20,
    availability_7d: 99.2,
    extra_models: [],
    timeline: [],
    ...overrides,
  }
}

const animate = vi.fn(() => ({ cancel() {} }) as unknown as Animation)
beforeEach(() => {
  animate.mockClear()
  ;(HTMLElement.prototype as unknown as { animate: unknown }).animate = animate
  document.documentElement.dataset.motion = 'full'
  document.documentElement.removeAttribute('data-static')
})
afterEach(() => {
  delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate
  delete document.documentElement.dataset.motion
})

describe('the record at rest and on intent (calm strip tones, 边缘渐隐, 正片叠底)', () => {
  it('defines the calm tones for the strip alone, in light and in dark, and leaves --probe-* to the dots and the detail', () => {
    const dark = category.slice(category.indexOf('--probe-fail: #ec5b5c;'))
    for (const token of ['--strip-ok', '--strip-warn', '--strip-fail', '--strip-empty']) {
      expect(category.indexOf(`${token}:`), token).toBeLessThan(category.indexOf('--probe-fail: #ec5b5c;')) // light (:root)
      expect(dark, token).toMatch(new RegExp(`${token}: [^;]+;`)) // dark (:root.dark)
    }
    // only a status row's strip reads them; the shared strip (detail, admin drawer) keeps the full probe colours
    const shared = rule(desk, '.mc-tl__bars')
    expect(shared).toMatch(/--bar-warn: var\(--probe-slow\);/)
    const row = rule(desk, '.mr .mc-tl__bars')
    expect(row).toMatch(/--bar-ok: var\(--strip-ok\);\s*--bar-warn: var\(--strip-warn\);\s*--bar-err: var\(--strip-fail\);\s*--bar-none: var\(--strip-empty\);/)
    expect(desk.match(/var\(--strip-(ok|warn|fail|empty)\)/g)).toHaveLength(4)
  })

  it('keeps the strip colours uniform without a left-to-right fade or interaction colour change', () => {
    const row = rule(desk, '.mr .mc-tl__bars')
    expect(row).toMatch(/--bar-warn: var\(--strip-warn\);\s*--bar-err: var\(--strip-fail\);/)
    expect(row).toMatch(/width: 100%;/)
    expect(desk).not.toMatch(/--strip-fade|mask-image: linear-gradient\(90deg/)
    expect(desk).not.toMatch(/\.mr:hover \.mc-tl__bars\s*\{\s*--bar-ok: var\(--probe-ok\)/)
    // reduced motion: no transition on the row, the strip or its blocks
    expect(desk).toMatch(/:root:is\(\[data-motion="reduce"\], \[data-static\]\) :is\(\.mr, \.mr \.mc-tl__bars, \.mr \.mc-tl__bar\) \{ transition: none; \}/)
  })

  it('multiplies the blocks into their row in light only, painted inside each block (no backdrop blend: ClearType), and draws the focus ring outside the mask', () => {
    const bar = rule(desk, ':root:not(.dark) .mr .mc-tl__bar')
    expect(bar).toMatch(/background-color: var\(--surface-base\);/)
    expect(bar).toMatch(/background-image: linear-gradient\(var\(--bar-c\), var\(--bar-c\)\), linear-gradient\(var\(--row-wash\), var\(--row-wash\)\);/)
    expect(bar).toMatch(/background-blend-mode: multiply, normal;/)
    expect(rule(desk, ':root:not(.dark) .mr:not(.mr-skel):hover')).toMatch(/--row-wash: var\(--surface-hover\);/)
    // a backdrop blend lifts the app into a non-opaque layer and greys every row's text on Windows
    expect(desk).not.toMatch(/mix-blend-mode\s*:/)
    expect(rule(desk, '.mr .mc-tl__bars:focus-visible')).toMatch(/outline: none;/)
    expect(rule(desk, '.mr .mc-tl:has(> .mc-tl__bars:focus-visible)')).toMatch(/outline: 2px solid var\(--focus-ring\);/)
  })
})

describe('the record’s blocks: one height, the page’s pitch', () => {
  it('expands sixty blocks across the strip column, 2px apart and 18px high, on the state icon’s first line', () => {
    const row = rule(desk, '.mr .mc-tl__bars')
    expect(row).toMatch(/grid-template-columns: repeat\(var\(--n, 60\), minmax\(0, 1fr\)\);/)
    expect(row).toMatch(/gap: var\(--strip-gap\);/)
    expect(row).toMatch(/height: 18px;/)
    const cell = rule(desk, '.mr > .mr-c--strip')
    expect(cell).toMatch(/align-self: start;/)
    expect(cell).toMatch(/margin-top: 1px;/)
    expect(cell).toMatch(/container-type: normal;/)
    expect(rule(desk, '.mr-icon')).toMatch(/margin-top: 1px;/)
  })

  it('grows the pitch with the main column: 4px, 6px from 1100px (1280px with 分组 or 倍率), 7px from 1560px, 8px from 1800px', () => {
    expect(rule(desk, '.mg')).toMatch(/--strip-w: 4px;\s*--strip-gap: 2px;/)
    expect(block(desk, '@container maincol (min-width: 1100px)')).toMatch(/\.mg:where\(:not\(\.mg--group, \.mg--rate\)\) \{\s*--strip-w: 6px;/)
    expect(block(desk, '@container maincol (min-width: 1280px)')).toMatch(/\.mg \{\s*--strip-w: 6px;/)
    expect(block(desk, '@container maincol (min-width: 1560px)')).toMatch(/\.mg \{\s*--strip-w: 7px;/)
    expect(block(desk, '@container maincol (min-width: 1800px)')).toMatch(/\.mg \{\s*--strip-w: 8px;/)
    // the steps come in order, so a wider step wins over a narrower one (same specificity)
    const at = (w: number) => desk.indexOf(`@container maincol (min-width: ${w}px)`)
    expect(at(1100)).toBeLessThan(at(1280))
    expect(at(1280)).toBeLessThan(at(1560))
    expect(at(1560)).toBeLessThan(at(1800))
  })
})

describe('分组 and 倍率 leave the grid when no row fills them, on every panel alike', () => {
  const rows = (items: UserMonitorView[], rates: Record<string, number> | null = null, window: '7d' | '15d' | '30d' = '7d') =>
    mount(MonitorRows, { props: { items, window, loading: false, detailCache: {}, rates } })
  const words = (w: ReturnType<typeof rows>) =>
    w.findAll('[data-testid="monitor-panel-head"]').map((head) => head.findAll('.mp-h').map((h) => h.classes()[1]))

  it('drops both when every group is the channel’s own name and no rate is known', () => {
    const w = rows([item({ id: 1 }), item({ id: 2, provider: 'openai', name: 'Other', group_name: '' })])
    expect(w.get('.mg').classes()).not.toContain('mg--group')
    expect(w.get('.mg').classes()).not.toContain('mg--rate')
    for (const head of words(w)) expect(head).toEqual(['mp-h--name', 'mp-h--model', 'mp-h--strip', 'mp-h--availability', 'mp-h--response', 'mp-h--ping'])
    expect(w.find('.mr-c--group').exists()).toBe(false)
    expect(w.find('.mr-c--rate').exists()).toBe(false)
  })

  it('keeps 分组 on every panel when one row shows a group, and 倍率 when one row has the user’s rate', () => {
    const items = [item({ id: 1, group_name: 'Synthetic group' }), item({ id: 2, provider: 'openai', name: 'Other', group_name: '' })]
    const w = rows(items, { 'Synthetic group': 1.5 })
    expect(w.get('.mg').classes()).toEqual(expect.arrayContaining(['mg--group', 'mg--rate']))
    for (const head of words(w)) expect(head).toEqual(['mp-h--name', 'mp-h--model', 'mp-h--group', 'mp-h--rate', 'mp-h--strip', 'mp-h--availability', 'mp-h--response', 'mp-h--ping'])
    expect(w.findAll('.mr-c--group')).toHaveLength(1)
    expect(w.findAll('.mr-c--rate')).toHaveLength(1)
    // a rate the user does not have: the column stays out
    expect(rows(items, { Elsewhere: 2 }).get('.mg').classes()).not.toContain('mg--rate')
  })

  it('uses the selected window average from the list response without loading detail', () => {
    const channel = item({ avg_latency_7d_ms: 700, avg_latency_15d_ms: 1500, avg_latency_30d_ms: 3000 })
    for (const [window, expected] of [['7d', '700'], ['15d', '1500'], ['30d', '3000']] as const) {
      const w = rows([channel], null, window)
      expect(w.get('[data-testid="monitor-latency"]').text()).toContain(expected)
    }
  })

  it('changes the row marker only when the newest ten statuses all match', () => {
    const statuses = Array.from({ length: 10 }, () => ({ status: 'degraded' as const, latency_ms: null, ping_latency_ms: null, checked_at: '' }))
    const degraded = rows([item({ timeline: statuses })])
    expect(degraded.get('[data-testid="monitor-state"]').attributes('data-band')).toBe('warn')

    const errors = statuses.map(() => ({ ...statuses[0], status: 'error' as const }))
    const error = rows([item({ timeline: errors })])
    expect(error.get('[data-testid="monitor-state"]').attributes('data-band')).toBe('err')

    const mixed = rows([item({ timeline: [...statuses.slice(0, 9), { ...statuses[0], status: 'error' as const }] })])
    expect(mixed.get('[data-testid="monitor-state"]').attributes('data-band')).toBe('ok')
  })
})

describe('模糊切换: a changed figure comes into focus once, and nothing stays on the text', () => {
  it('blurs in from .3 and 3px over 220ms and leaves nothing behind (no fill)', () => {
    const el = document.createElement('span')
    blurIn(el)
    expect(animate).toHaveBeenCalledTimes(1)
    const [frames, opts] = animate.mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions]
    expect(frames).toEqual([{ opacity: 0.3, filter: 'blur(3px)' }, { opacity: 1, filter: 'blur(0px)' }])
    expect(opts.duration).toBe(220)
    expect(opts.fill ?? 'none').toBe('none')
    expect(el.getAttribute('style')).toBeNull()
  })

  it('does nothing with reduced motion or on a static page', () => {
    document.documentElement.dataset.motion = 'reduce'
    expect(blurIn(document.createElement('span'))).toEqual([])
    document.documentElement.dataset.motion = 'full'
    document.documentElement.setAttribute('data-static', '')
    expect(blurIn(document.createElement('span'))).toEqual([])
    expect(animate).not.toHaveBeenCalled()
  })

  it('v-blur-swap swaps only when the value changes: not on mount, not on a re-render with the same value', async () => {
    const value = ref('99.20%')
    const tick = ref(0)
    const Probe = defineComponent({ setup: () => () => withDirectives(h('span', { 'data-tick': tick.value }, value.value), [[vBlurSwap, value.value]]) })
    mount(Probe)
    expect(animate).not.toHaveBeenCalled()
    tick.value++
    await nextTick()
    expect(animate).not.toHaveBeenCalled()
    value.value = '98.10%'
    await nextTick()
    expect(animate).toHaveBeenCalledTimes(1)
  })

  it('swaps a row’s availability when its window changes, and only that figure', async () => {
    const w = mount(MonitorRow, { props: { item: item(), availabilityValue: 99.2 } })
    await w.setProps({ availabilityValue: 99.2 })
    expect(animate).not.toHaveBeenCalled()
    await w.setProps({ availabilityValue: 97.5 })
    expect(animate).toHaveBeenCalledTimes(1)
    expect((animate.mock.contexts[0] as unknown as HTMLElement).dataset.testid).toBe('monitor-availability')
  })

  it('brings the first list in with one blur-in after the skeleton, and none with reduced motion', async () => {
    const w = mount(MonitorRows, { props: { items: [], window: '7d', loading: true, detailCache: {} } })
    expect(w.findAll('.mr-skel')).toHaveLength(4)
    await w.setProps({ items: [item()], loading: false })
    await flushPromises()
    expect(animate).toHaveBeenCalledTimes(1)
    expect((animate.mock.contexts[0] as unknown as HTMLElement).classList.contains('mg')).toBe(true)
    // a refresh (loading again with rows on screen) does not blur the page
    await w.setProps({ loading: true })
    await w.setProps({ loading: false })
    expect(animate).toHaveBeenCalledTimes(1)

    animate.mockClear()
    document.documentElement.dataset.motion = 'reduce'
    const still = mount(MonitorRows, { props: { items: [], window: '7d', loading: true, detailCache: {} } })
    await still.setProps({ items: [item()], loading: false })
    await flushPromises()
    expect(animate).not.toHaveBeenCalled()
  })

  it('keeps the old window’s figures until the new window’s are in, so each figure changes once', async () => {
    let release: (v: unknown) => void = () => {}
    mocks.list.mockResolvedValue({ items: [item()] })
    mocks.status.mockReturnValue(new Promise((r) => (release = r)))
    const w = shallowMount(ChannelStatusV1View, { global: { stubs: { AppLayout: { template: '<div><slot /></div>' } } } })
    await flushPromises()
    const shown = () => w.findComponent(MonitorRows).props('window')
    expect(shown()).toBe('7d')
    w.findComponent({ name: 'MonitorHero' }).vm.$emit('update:window', '30d')
    await flushPromises()
    expect(shown()).toBe('7d') // the details are still loading: no flash through the empty mark
    release({ id: 1, name: 'x', provider: 'anthropic', group_name: '', models: [] })
    await flushPromises()
    expect(shown()).toBe('30d')
  })
})

describe('动态视口高度: the dynamic viewport, 100vh kept before it as the fallback', () => {
  it('sizes the shell (body, .app, the placeholder paper) in dvh after a 100vh line', () => {
    expect(shell).toMatch(/body \{ min-height: 100vh; min-height: 100dvh;/)
    expect(shell).toMatch(/\.app \{ position: relative; z-index: var\(--z-app\); min-height: 100vh; min-height: 100dvh; \}/)
    expect(shell).toMatch(/\.paper--placeholder \{ min-height: calc\(100vh - [^;]+\); min-height: calc\(100dvh - [^;]+\);/)
  })

  it('centres the empty page in the dynamic viewport, and limits the detail dialog by it (kit.css’s vh as the fallback)', () => {
    expect(rule(desk, '.mg-empty')).toMatch(/min-height: max\(240px, calc\(100vh - [^;]+\)\);\s*min-height: max\(240px, calc\(100dvh - [^;]+\)\);/)
    expect(rule(desk, '.modal-content:not(.modal-content--sheet):has(.md-hist)')).toMatch(/max-height: 95dvh;/)
    expect(block(desk, '@media (min-width: 640px)')).toMatch(/max-height: 90dvh;/)
    expect(rule(kit, '.modal-content')).toMatch(/max-height: 95vh;/)
    expect(kit).toMatch(/\.modal-content \{ max-height: 90vh; \}/)
  })
})

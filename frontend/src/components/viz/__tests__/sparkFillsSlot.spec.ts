/**
 * A KPI spark is as tall as the slot it sits in. Spark's own SVG is 44px tall (Spark.vue, unlayered); a slot that is
 * shorter has to make the spark fill it, or the curve runs past the cell's bottom and the cell (overflow: hidden, no
 * bottom padding) cuts it off. The account drawer's overview cells showed only the curves' peaks: their 30px slot is
 * border-box under the page's preflight, 22px of content, under a 44px spark. The ops band's 40px slot lost 4px.
 *
 * This mounts the real components and lets jsdom cascade the stylesheets as production orders them (Tailwind's
 * preflight in layer base, the theme kit in layer xy, Spark's and the pages' own styles unlayered, the drawer's scoped
 * with the component's own id). The pixels themselves are measured on the production build (设计规划/开发/R12/报告.md).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'

vi.mock('@/api/admin', () => ({ adminAPI: { accounts: { getStats: vi.fn() } } }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

import { adminAPI } from '@/api/admin'
import AccountDrawerOverview from '@/components/admin/account/drawer/AccountDrawerOverview.vue'
import KpiBand from '@/components/ui/KpiBand.vue'
import Spark from '../Spark.vue'

const root = resolve(__dirname, '../../../..')
const fromVue = createRequire(createRequire(resolve(root, 'package.json')).resolve('vue/package.json'))
const { compileStyle, parse } = fromVue('@vue/compiler-sfc') as typeof import('@vue/compiler-sfc')
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')

/** A component's style blocks, scoped ones with the id its mounted elements carry. */
function sfcCss(path: string, id = '') {
  const file = resolve(root, path)
  const { descriptor } = parse(read(path), { filename: file })
  return descriptor.styles
    .map((block) => {
      const out = compileStyle({ source: block.content, filename: file, id, scoped: block.scoped })
      expect(out.errors).toEqual([])
      return out.code
    })
    .join('\n')
}

function useStyles(scopeId: string) {
  // The whole kit, so a later rule for the same slot (a box-sizing, a height) cascades as it does in production.
  const kit = read('src/styles/theme/kit.css')
  expect(kit).toMatch(/^\.kpi__spark \{/m)
  const style = document.createElement('style')
  style.textContent = [
    '@layer theme, base, xy, components, utilities;',
    // Tailwind's preflight
    '@layer base { *, ::before, ::after { box-sizing: border-box; } }',
    `@layer xy { ${kit} }`,
    sfcCss('src/components/viz/Spark.vue'),
    sfcCss('src/components/admin/account/drawer/AccountDrawerOverview.vue', scopeId),
    read('src/views/admin/ops/ops.css')
  ].join('\n')
  document.head.appendChild(style)
}

/** The slot's content height and the spark's height in it, in px. */
function fit(slot: Element) {
  const svg = slot.querySelector('svg.xy-spark')
  expect(svg).not.toBeNull()
  const s = getComputedStyle(slot)
  const g = getComputedStyle(svg!)
  const px = (v: string) => Number.parseFloat(v)
  const content = px(s.height) - (s.boxSizing === 'border-box' ? px(s.paddingTop) + px(s.paddingBottom) : 0)
  return { content, spark: g.height.endsWith('%') ? (content * px(g.height)) / 100 : px(g.height) }
}

const day = (i: number) => {
  const d = new Date(Date.UTC(2026, 10, 1 + i))
  return { date: d.toISOString().slice(0, 10), label: '', requests: 100 + 40 * (i % 5), tokens: 3000 * (i + 1), cost: 1 + i / 10, actual_cost: 0.7 + i / 10, user_cost: 1 + i / 10 }
}

afterEach(() => {
  vi.useRealTimers()
  document.head.innerHTML = ''
  document.body.innerHTML = ''
})

describe('a KPI spark fills its slot, so its cell never cuts the curve', () => {
  it('draws the account drawer’s overview sparks 30px tall, the whole slot under its 8px gap', async () => {
    // The drawer shows the 30 days up to today: the clock on the sample's last day keeps every day in the window.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.UTC(2026, 10, 30, 12))
    const history = Array.from({ length: 30 }, (_, i) => day(i))
    vi.mocked(adminAPI.accounts.getStats).mockResolvedValue({
      history,
      summary: { today: null } as never,
      models: [],
      endpoints: [],
      upstream_endpoints: []
    })
    const wrapper = mount(AccountDrawerOverview, { attachTo: document.body, props: { accountId: 1 }, global: { stubs: { AreaChart: true } } })
    await flushPromises()
    const slots = [...document.querySelectorAll('.ad-kpi__sp')]
    expect(slots).toHaveLength(3)
    const scopeId = [...slots[0].attributes].find((a) => a.name.startsWith('data-v-'))?.name ?? ''
    expect(scopeId).not.toBe('')
    useStyles(scopeId)
    for (const slot of slots) {
      expect(getComputedStyle(slot).paddingTop).toBe('8px')
      expect(fit(slot)).toEqual({ content: 30, spark: 30 })
      // A curve is drawn: every day of the sample is in the window, so the line runs on past its first point.
      expect(slot.querySelector('path.xy-line--spark')?.getAttribute('d') ?? '').toMatch(/^M[^M]*[CL]/)
    }
    wrapper.unmount()
  })

  it('draws the ops band’s sparks 40px tall, its whole slot', () => {
    const wrapper = mount(KpiBand, {
      attachTo: document.body,
      attrs: { class: 'ops-band' },
      props: { cells: [{ id: 'qps', label: 'QPS' }, { id: 'tps', label: 'TPS' }] },
      slots: {
        'spark-qps': () => h(Spark, { data: { values: [0, 3, 1, 5, 0, 2], slots: 6 } }),
        'spark-tps': () => h(Spark, { data: { values: [4, 0, 6, 2, 7, 1], slots: 6 } })
      }
    })
    useStyles('')
    const slots = [...document.querySelectorAll('.ops-band .kpi__spark')]
    expect(slots).toHaveLength(2)
    for (const slot of slots) expect(fit(slot)).toEqual({ content: 40, spark: 40 })
    wrapper.unmount()
  })
})

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'

/*
 * Round 11 D2 (界面减噪): one separation where there were two, a figure or a word said once, the rare things folded
 * away. Components are mounted where the behaviour lives in them; rules that live only in CSS are read as source, as the
 * earlier rounds' specs do (jsdom applies no media queries or stylesheet layout).
 */
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}:${JSON.stringify(p)}` : key), te: () => true, locale: ref('zh') })
}))

import UserUsageInsight from '@/components/user/usage/UserUsageInsight.vue'

const src = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const read = (path: string) => readFileSync(resolve(src, path), 'utf8')
/** The body of the first rule whose selector is exactly `selector`. */
const rule = (css: string, selector: string) => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}

describe('the range is said once, in the bar', () => {
  const stats = {
    total_requests: 352, total_input_tokens: 2_000_000, total_output_tokens: 452_000, total_cache_tokens: 0, total_cache_read_tokens: 0,
    total_cache_creation_tokens: 10_800, total_tokens: 2_568_000, total_cost: 3.89, total_actual_cost: 3.89, average_duration_ms: 10_800,
    endpoints: []
  }
  const insight = (range: 'today' | 'd7') =>
    mount(UserUsageInsight, {
      props: {
        stats: stats as never, trend: [], yesterday: null, range, span: { start: '2026-11-23', end: '2026-11-29' }, gran: 'hour',
        now: Date.now(), rangeText: '近 7 天', models: [], modelsLoading: false, groups: [] as never, endpoints: [] as never,
        filters: {}, metric: 'tokens', mode: 'none'
      }
    })

  it('the usage page’s KPI cells name no moment at rest (was "Today" or the range in every cell)', () => {
    for (const range of ['today', 'd7'] as const) {
      const w = insight(range)
      const ats = w.findAll('.kpi__at')
      expect(ats.length).toBeGreaterThan(0)
      for (const at of ats) expect(at.text()).toBe('')
    }
  })

  it('the user dashboard’s blocks write their days only on the last 24 hours (whole dates), never the bar’s range again', () => {
    const view = read('views/user/DashboardView.vue')
    expect(view).toMatch(/<span v-if="dayText" class="dash-days num" data-testid="ud-models-days">\{\{ dayText \}\}<\/span>/)
    expect(view).toMatch(/<UserRecentList :rows="d\.recent\.value" :range-text="dayText"/)
    expect(view).not.toMatch(/dayText \|\| rangeText/)
  })
})

describe('the keys list', () => {
  it('"⋯" is the glyph alone with its name in the tip; use and edit keep their word', () => {
    const view = read('views/user/KeysView.vue')
    const more = view.slice(view.indexOf('data-test="row-more"') - 400, view.indexOf('data-test="row-more"') + 300)
    expect(more).toMatch(/v-tip="t\('common\.more'\)"/)
    expect(more).toMatch(/kd-op--glyph/)
    expect(more).not.toMatch(/kd-op__t/)
    expect(rule(read('components/user/keys/keysDesk.css'), '.ld-op.kd-op--glyph')).toMatch(/align-content: start/)
  })

  it('the copy beside the key’s capsule draws no frame of its own', () => {
    const css = rule(read('components/user/keys/keysDesk.css'), '.kd-copy')
    expect(css).toMatch(/border: 0;/)
    expect(css).not.toMatch(/border: 1px/)
  })
})

describe('tables keep their horizontal lines only', () => {
  it('the available channels table draws no column rule beside the channel’s name', () => {
    const css = read('components/channels/channelsDesk.css')
    expect(css).not.toMatch(/\.ac-name \{[^}]*border-right/)
    expect(css).not.toMatch(/border-right: 1px/)
  })

  it('the plaza’s price table draws no rules between its zones', () => {
    const sfc = read('components/modelPlaza/PlazaModelPricingTable.vue')
    const style = sfc.slice(sfc.indexOf('<style'))
    expect(style).not.toMatch(/border-(?:left|right): 1px/)
  })
})

describe('the list desk', () => {
  const css = read('components/desk/list/listDesk.css')
  it('from 1024px the tool row does not repeat the range the pager writes in full', () => {
    const at = css.indexOf('@media (min-width: 1024px) {\n  .ld-layout:has(.pager-bar) :is(.ld-tools__range, .pd-tools__range)')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(css.slice(at, css.indexOf('}', at))).toMatch(/display: none/)
  })

  it('the pager’s recessed band at the paper’s foot takes no rule on top of its tint', () => {
    expect(css).not.toMatch(/\.ld-pager \{[^}]*border-top/)
  })
})

describe('one line, one place', () => {
  it('the flow list’s row glyph waits for the pointer (mouse only): not a column of the same funnel', () => {
    const sfc = read('components/viz/FlowList.vue')
    const at = sfc.indexOf('@media (hover: hover) and (pointer: fine) {\n  .mrow__go { opacity: 0; }')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(sfc.slice(at, sfc.indexOf('}\n}', at))).toMatch(/button\.mrow:hover \.mrow__go, \.mrow:focus-visible \.mrow__go, \.mrow\.is-on \.mrow__go/)
  })

  it('the profile’s three figures stand apart by air, not rules', () => {
    expect(rule(read('components/user/profile/profileDesk.css'), '.pf-figs > div + div')).not.toMatch(/box-shadow|border/)
  })

  it('the sidebar’s version is quiet mono text, its frame only under the pointer', () => {
    const css = read('styles/theme/shell.css')
    const ver = css.slice(css.indexOf('.brand__ver {'), css.indexOf('}', css.indexOf('.brand__ver {')))
    expect(ver).toMatch(/border: 1px solid transparent/)
    // round 14 (the owner: "borders faint, gradient transitions"): the frame under the pointer is a soft mix of the
    // quiet ink and the strong line, not a full --ink-4 border
    const hover = /\.version-badge:hover \{([^}]*)\}/.exec(read('components/common/VersionBadge.vue'))
    expect(hover, '.version-badge:hover').not.toBeNull()
    const m = /border-color: color-mix\(in oklab, var\(--ink-4\) (\d+)%, var\(--line(?:-strong)?\)\)/.exec(hover![1])
    expect(m, hover![1]).not.toBeNull()
    expect(Number(m![1])).toBeGreaterThan(0)
    expect(Number(m![1])).toBeLessThanOrEqual(60)
  })
})

describe('a heading speaks for itself', () => {
  it('the legal page’s title has no small label above it', () => {
    const sfc = read('views/public/LegalDocumentView.vue')
    expect(sfc).not.toMatch(/legal-kicker/)
    expect(sfc).toMatch(/<header class="legal-head">\s*<h1 class="legal-title">/)
  })
})

describe('the purchase desk’s lists', () => {
  it('from 1024px their tool row does not repeat the range the pager writes in full either', () => {
    expect(read('components/desk/list/listDesk.css')).toMatch(/\.ld-layout:has\(\.pager-bar\) :is\(\.ld-tools__range, \.pd-tools__range\)/)
  })

  it('the orders list writes no "0 / 0" over an empty list', () => {
    const view = read('views/user/UserOrdersView.vue')
    expect(view).toMatch(/<span v-if="pagination\.total" class="pd-tools__range ld-num" data-test="orders-range">/)
    expect(view).not.toMatch(/'0 \/ 0'/)
  })
})

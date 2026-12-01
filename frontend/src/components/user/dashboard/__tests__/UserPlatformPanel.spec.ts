import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { applyAppStyles, parseColor, sameColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
    })
  }
})

import UserPlatformPanel from '../UserPlatformPanel.vue'
import { platformCards } from '../platformCards'
import type { UserDashboardStats, PlatformDashboardStats } from '@/api/usage'
import type { PlatformQuotaItem } from '@/types'

function makeStats(over: Partial<UserDashboardStats> = {}): UserDashboardStats {
  return {
    total_api_keys: 1, active_api_keys: 1, total_requests: 0, total_input_tokens: 0, total_output_tokens: 0,
    total_cache_creation_tokens: 0, total_cache_read_tokens: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0,
    today_requests: 0, today_input_tokens: 0, today_output_tokens: 0, today_cache_creation_tokens: 0,
    today_cache_read_tokens: 0, today_tokens: 0, today_cost: 0, today_actual_cost: 0, average_duration_ms: 0, rpm: 0, tpm: 0,
    by_platform: [],
    ...over
  }
}
const usage = (platform: string, cost: number): PlatformDashboardStats => ({
  platform, total_requests: 1, total_tokens: 10, total_actual_cost: cost, today_requests: 1, today_tokens: 10, today_actual_cost: cost
})
const quota = (over: Partial<PlatformQuotaItem> & { platform: string }): PlatformQuotaItem =>
  ({ daily_limit_usd: null, weekly_limit_usd: null, monthly_limit_usd: null, daily_usage_usd: 0, weekly_usage_usd: 0, monthly_usage_usd: 0, ...over }) as PlatformQuotaItem

const order = (stats: UserDashboardStats, quotas: PlatformQuotaItem[] | null = null) => platformCards(stats, quotas).map((c) => c.platform)
const mountPanel = (stats: UserDashboardStats, quotas: PlatformQuotaItem[] | null = null) =>
  mount(UserPlatformPanel, { props: { cards: platformCards(stats, quotas) } })
const rendered = (w: VueWrapper) => w.findAll('[data-testid="platform-card"]').map((c) => c.attributes('data-platform'))

describe('platformCards', () => {
  it('只有用量的平台产生一行；三档全空的限额记录不产生', () => {
    const stats = makeStats({ total_actual_cost: 0.03, today_actual_cost: 0.03, by_platform: [usage('grok', 0.03)] })
    expect(order(stats, [quota({ platform: 'anthropic' }), quota({ platform: 'grok' })])).toEqual(['grok'])
  })

  it('配置了限额但没有用量的平台也产生一行，按固定顺序排', () => {
    const stats = makeStats({ total_actual_cost: 0.03, today_actual_cost: 0.03, by_platform: [usage('grok', 0.03)] })
    expect(order(stats, [quota({ platform: 'openai', daily_limit_usd: 10, daily_usage_usd: 2.5 })])).toEqual(['openai', 'grok'])
  })

  it('固定顺序之外的平台排在后面，TypeSafe 在未知平台之前', () => {
    const stats = makeStats({ total_actual_cost: 0.5, by_platform: [usage('kimi', 0.3), usage('typesafe', 0.2)] })
    expect(order(stats)).toEqual(['typesafe', 'kimi'])
  })

  it('总值大于各平台之和时追加「其他」行', () => {
    expect(order(makeStats({ total_actual_cost: 1, by_platform: [usage('anthropic', 0.4)] }))).toEqual(['anthropic', '__other__'])
  })

  it('没有用量也没有限额时没有行（页面不显示这一格）', () => {
    expect(order(makeStats(), [quota({ platform: 'anthropic' })])).toEqual([])
  })
})

describe('UserPlatformPanel', () => {
  it('名称用平台标签；头部不再写「N 个平台」（第十一轮 D2：行数一眼可见，计数是重复）', () => {
    const w = mountPanel(makeStats({ total_actual_cost: 1, by_platform: [usage('anthropic', 0.4)] }))
    expect(rendered(w)).toEqual(['anthropic', '__other__'])
    expect(w.text()).toContain('Claude')
    expect(w.text()).toContain('dashboard.platformOther')
    expect(w.text()).not.toContain('dashboard.platformCount')
    expect(w.find('.cell-head .dash-days').exists()).toBe(false)
  })

  it('有限额的窗口各画一条，写出已用与上限', () => {
    const w = mountPanel(makeStats({ total_actual_cost: 1, by_platform: [usage('openai', 1)] }), [
      quota({ platform: 'openai', daily_limit_usd: 10, daily_usage_usd: 2.5, monthly_limit_usd: 100, monthly_usage_usd: 1 })
    ])
    const rows = w.findAll('[data-testid="platform-quota"] .ud-quota__row')
    expect(rows.map((r) => r.attributes('data-window'))).toEqual(['daily', 'monthly'])
    expect(rows[0].text()).toContain('$2.50 / $10.00')
  })

  it('上限为 0 的窗口显示已禁用', () => {
    const w = mountPanel(makeStats(), [quota({ platform: 'gemini', weekly_limit_usd: 0 })])
    expect(rendered(w)).toEqual(['gemini'])
    expect(w.find('.ud-quota__v.is-off').text()).toBe('dashboard.platformQuota.disabled')
  })

  it('a row wears two colours: the platform on its name, the charge on its total; the line under them is body ink (round 11 F2)', () => {
    const w = mountPanel(makeStats({ total_actual_cost: 1, by_platform: [usage('openai', 1)] }))
    const row = w.get('[data-platform="openai"]')
    expect(row.get('.ud-plat__nm').attributes('data-pf')).toBe('openai')
    expect(row.get('.ud-plat__v').text()).toBe('$1.0000')
    // today's charge, the requests and the Token: three figures, none carrying a meaning's colour class
    const figures = row.findAll('.ud-plat__meta b')
    expect(figures.map((b) => b.text())).toEqual(['$1.0000', '1', '10'])
    expect(figures.flatMap((b) => b.classes())).toEqual([])
    expect(row.findAll('.ud-plat__meta [data-pf], .ud-plat__meta [class*="is-"]')).toHaveLength(0)
    const css = readFileSync(resolve(__dirname, '../userDashboard.css'), 'utf8').replace(/\s+/g, ' ')
    expect(css).toContain('.ud-plat__nm[data-pf] { color: var(--pf-ink); }')
    expect(css).toMatch(/\.ud-plat__v \{[^}]*color: var\(--amt-paid\)/)
    expect(css).toMatch(/\.ud-plat__meta b \{[^}]*color: var\(--ink-2\)/)
    // no rule paints a figure of that line in a meaning's colour
    expect(css).not.toMatch(/ud-plat__meta[^{]*b\.is-/)
    // the KPI context lines and the recent list keep theirs (round 10)
    expect(css).toContain('.ud .dash-ctx b.is-req { color: var(--m-request-ink); }')
    expect(css).toContain('.ud .dash-ctx b.is-tok { color: var(--m-token-ink); }')
    expect(css).toContain('.ud .dash-ctx b.is-paid { color: var(--amt-paid); }')
    expect(css).toMatch(/\.ud-rec__tok \{[^}]*color: var\(--m-token-ink\)/)
    expect(css).toMatch(/\.ud-rec__cost b \{[^}]*color: var\(--amt-paid\)/)
  })
})

// Round 11 F2 with the real stylesheet (jsdom resolves the cascade and var()): in a dashboard (.ud) a platform row shows
// two colours, its platform on the name and the charge on the total; today's charge, the requests and the Token are
// the body ink, as the rest of the line.
describe('UserPlatformPanel colours with the real styles (round 11 F2)', () => {
  let remove: (() => void) | undefined
  afterEach(() => {
    remove?.()
    document.body.innerHTML = ''
    setTheme('light')
  })

  it.each<Theme>(['light', 'dark'])('%s: name in the platform ink, total in the charge ink, the three figures under them in the body ink', async (theme) => {
    setTheme(theme)
    const host = document.createElement('div')
    host.className = 'ud'
    document.body.appendChild(host)
    const w = mount(UserPlatformPanel, { props: { cards: platformCards(makeStats({ total_actual_cost: 2, by_platform: [usage('anthropic', 1), usage('openai', 1)] })) }, attachTo: host })
    remove = await applyAppStyles({ files: ['components/user/dashboard/userDashboard.css'] })
    const root = getComputedStyle(document.documentElement)
    const ink2 = parseColor(root.getPropertyValue('--ink-2'))
    const paid = parseColor(root.getPropertyValue('--amt-paid'))
    for (const p of ['anthropic', 'openai']) {
      const row = w.get(`[data-platform="${p}"]`)
      const name = row.get('.ud-plat__nm').element
      expect(sameColor(textColor(name), parseColor(getComputedStyle(name).getPropertyValue('--pf-ink'), name)), `${p} name`).toBe(true)
      expect(sameColor(textColor(row.get('.ud-plat__v').element), paid), `${p} total`).toBe(true)
      const colours = new Set([textColor(name), textColor(row.get('.ud-plat__v').element)].map(String))
      for (const b of row.findAll('.ud-plat__meta b')) {
        const got = textColor(b.element)
        expect(sameColor(got, ink2), `${p} ${b.text()}: ${got} is not the body ink ${ink2}`).toBe(true)
      }
      expect(colours.size, `${p}: two colours`).toBe(2)
    }
    w.unmount()
  })
})

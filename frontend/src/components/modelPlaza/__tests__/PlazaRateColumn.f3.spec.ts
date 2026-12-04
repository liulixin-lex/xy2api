/**
 * Round 11 F3: a price table whose every row is at the group's rate draws no rate column. The card's head badge
 * (PlazaGroupBadge, fed the same group fields) already writes that rate, the default struck through under a user's own;
 * the screen reader keeps it in the table's caption. A row off the group's rate (a time window, an image or video rate
 * of its own that differs) keeps the column, each row writing its own rate.
 *
 * Mounted as the plaza mounts it: the group section with its badge and table. Colours and paddings are read from the
 * app's real CSS (applyAppStyles); widths in a browser are measured on the production build (设计规划/开发/F3/报告.md).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PlazaGroupSection from '../PlazaGroupSection.vue'
import PlazaGroupBadge from '../PlazaGroupBadge.vue'
import PlazaModelPricingTable from '../PlazaModelPricingTable.vue'
import type { ModelPlazaGroup, PlazaModel } from '@/api/modelPlaza'
import { applyAppStyles, contrast, MEASURED_PAPER, over, parseColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
  }
})
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ cachedPublicSettings: null }) }))

function tokenModel(name: string, extra: Partial<PlazaModel> = {}): PlazaModel {
  return {
    name,
    platform: 'gemini',
    pricing: {
      billing_mode: 'token', input_price: 3e-6, output_price: 1.5e-5, cache_write_price: null, cache_read_price: 3e-7,
      image_input_price: null, image_output_price: null, per_request_price: null, intervals: []
    },
    official_pricing: { input_price: 3e-6, output_price: 1.5e-5, cache_write_price: null, cache_read_price: 3e-7 },
    ...extra
  }
}
const imageModel = (name: string): PlazaModel =>
  tokenModel(name, { pricing: { ...tokenModel(name).pricing!, billing_mode: 'image', per_request_price: 0.04 }, official_pricing: null })

function group(overrides: Partial<ModelPlazaGroup> = {}): ModelPlazaGroup {
  return {
    id: 1, name: 'Gemini Pro', description: '', platform: 'gemini', subscription_type: 'standard', rate_multiplier: 0.65,
    peak_rate_enabled: false, peak_start: '', peak_end: '', peak_rate_multiplier: 1, is_exclusive: false,
    image_rate_independent: false, image_rate_multiplier: 1, video_rate_independent: false, video_rate_multiplier: 1,
    long_context_pricing_enabled: true, models: [tokenModel('a'), tokenModel('b'), tokenModel('c')],
    ...overrides
  }
}

let wrappers: VueWrapper[] = []
let removeStyles: (() => void) | undefined
const card = (g: ModelPlazaGroup) => {
  const w = mount(PlazaGroupSection, { props: { group: g }, global: { stubs: { Icon: true, PlatformIcon: true } }, attachTo: document.body })
  wrappers.push(w)
  return w
}
afterEach(() => {
  wrappers.forEach((w) => w.unmount())
  wrappers = []
  removeStyles?.()
  removeStyles = undefined
  setTheme('light')
})

const rowRates = (w: VueWrapper) => w.findAll('tbody tr').map((tr) => tr.find('.pz-td--rate').text())

describe('every row at the group’s rate: the badge writes it, the table draws no rate column (round 11 F3)', () => {
  it('drops the column from the colgroup, the head and every row; no rate figure is left in the table', () => {
    const w = card(group())
    expect(w.get('[data-plaza-group-badge] .pz-badge__rate').text()).toBe('0.65×')
    const table = w.get('table')
    // model + 3 paid + 3 official, then (round 18, G2) the blank filler column that takes the card's spare width
    expect(table.findAll('colgroup col')).toHaveLength(8)
    expect(table.find('th.pz-th--rate').exists()).toBe(false)
    expect(table.findAll('thead tr:first-child th:not(.pz-fill)')).toHaveLength(3)
    for (const tr of table.findAll('tbody tr')) {
      expect(tr.findAll('td:not(.pz-fill)')).toHaveLength(7)
      expect(tr.find('.pz-td--rate').exists()).toBe(false)
    }
    expect(table.find('.pz-rate').exists()).toBe(false)
    expect(table.get('thead').text() + table.get('tbody').text()).not.toContain('0.65×')
    // the prices still carry it: 3 × 0.65
    expect(table.text()).toContain('$1.95')
  })

  it('keeps the rate for a screen reader in the table’s caption, which stays inside the sideways scroller', async () => {
    const w = card(group())
    const caption = w.get('table > caption')
    expect(caption.element.parentElement!.firstElementChild).toBe(caption.element)
    expect(caption.classes()).toContain('sr-only')
    expect(caption.text()).toBe('modelPlaza.table.rateCaption:{"rate":"0.65×"}')
    removeStyles = await applyAppStyles({ sfc: [['components/modelPlaza/PlazaModelPricingTable.vue', PlazaModelPricingTable]] })
    // .sr-only is absolutely placed: the scroller is its containing block, so it cannot widen the page (F2's lesson)
    expect(getComputedStyle(caption.element).position).toBe('absolute')
    expect(getComputedStyle(w.get('.plaza-pricing-table').element).position).toBe('relative')
  })

  // Round 14 (the owner: "capsule rate part: no white window, a shaded ground like upstream"): the own rate is in the
  // capsule's own ink, bold, not in a rate band's colour
  it('a user rate of its own: the badge strikes the default and writes the own rate in the capsule\'s ink; the caption says both', () => {
    const w = card(group({ rate_multiplier: 0.85, user_rate_multiplier: 0.7 }))
    const badge = w.get('[data-plaza-group-badge]')
    expect(badge.get('s').text()).toBe('0.85×')
    expect(badge.get('.pz-badge__own').text()).toBe('0.7×')
    expect(badge.get('.pz-badge__own').classes()).toEqual(['pz-badge__own'])
    expect(badge.html()).not.toMatch(/rate-t\d|data-tier/)
    expect(w.find('th.pz-th--rate').exists()).toBe(false)
    expect(w.get('caption').text()).toBe('modelPlaza.table.rateCaptionWas:{"rate":"0.7×","was":"0.85×"}')
    // the table's prices are at the badge's own rate: 3 × 0.7
    expect(w.get('tbody').text()).toContain('$2.10')
  })

  it('an image rate of its own equal to the group’s: still the group’s rate, no column', () => {
    const w = card(group({ models: [tokenModel('a'), imageModel('img')], image_rate_independent: true, image_rate_multiplier: 0.65 }))
    expect(w.find('th.pz-th--rate').exists()).toBe(false)
    // model, billing mode (round 18: its own column, an image model being in the group), 3 paid, 3 official, the filler
    expect(w.findAll('colgroup col')).toHaveLength(9)
  })

  // Round 14: the rate sits in the capsule's window, a shade of its own hue over the capsule's wash (--cap-window), in the
  // capsule's own ink (a Tailwind -600 step, the owner: "words light, not too deep"). The struck default keeps the full
  // ink (no opacity) and reads as the capsule's words do on the window: 2.7:1 or more in light, 4.5:1 in dark.
  it.each<Theme>(['light', 'dark'])('%s: the struck default in the badge is not faded (full ink on the capsule\'s window)', async (theme) => {
    setTheme(theme)
    const w = card(group({ rate_multiplier: 0.85, user_rate_multiplier: 0.7 }))
    removeStyles = await applyAppStyles({ sfc: [['components/modelPlaza/PlazaGroupBadge.vue', PlazaGroupBadge]] })
    const badge = w.get('[data-plaza-group-badge]').element
    const struck = w.get('[data-plaza-group-badge] s').element
    const win = w.get('[data-plaza-group-badge] .pz-badge__rate').element
    const wash = over(parseColor(getComputedStyle(badge).backgroundColor, badge), MEASURED_PAPER[theme])
    const winBg = parseColor(getComputedStyle(win).backgroundColor, win)
    // the window is a see-through shade of the capsule's hue (no white patch), deeper than the wash in light
    expect(winBg[3], 'the window is a shade, not an opaque patch').toBeLessThan(0.5)
    expect(winBg[3], 'the window is drawn').toBeGreaterThan(0)
    const fill = over(winBg, wash)
    const ink = textColor(struck)
    expect(ink[3], 'no opacity on the struck rate').toBe(1)
    // the struck default is in the same ink as the capsule's own words
    expect(ink).toEqual(textColor(badge))
    expect(contrast(ink, fill), `${ink} on ${fill}`).toBeGreaterThanOrEqual(theme === 'light' ? 2.7 : 4.5)
  })

  it('without the rate column the official zone ends the row on the card’s 20px edge; with it, the column keeps that edge', async () => {
    const w = card(group())
    const withRate = card(group({ models: [tokenModel('a', { time_pricing: { timezone: 'UTC', periods: [{ start_time: '00:00', end_time: '08:00', multiplier: 0.5 }] } })] }))
    removeStyles = await applyAppStyles({ sfc: [['components/modelPlaza/PlazaModelPricingTable.vue', PlazaModelPricingTable]] })
    const pad = (el: Element) => getComputedStyle(el).paddingRight
    const lastSubhead = (x: VueWrapper) => x.findAll('.pz-subhead th').at(-1)!.element
    // no rate column: the official cache column is last, its head and cells at 20px, the zone's rule stopping 20px short
    // (round 18: the blank filler cell that takes the card's spare width follows; it is not a column of figures)
    expect(pad(w.findAll('tbody tr td:not(.pz-fill)').at(-1)!.element)).toBe('20px')
    expect(pad(lastSubhead(w))).toBe('20px')
    expect(getComputedStyle(w.findAll('.pz-zone').at(-1)!.element).marginRight).toBe('20px')
    // with it: the rate column takes the edge, the official cache head stays aligned with its 12px cells
    expect(pad(withRate.findAll('tbody tr:first-child td:not(.pz-fill)').at(-1)!.element)).toBe('20px')
    expect(pad(lastSubhead(withRate))).toBe('12px')
    expect(pad(withRate.findAll('tbody tr:first-child td:not(.pz-fill)').at(-2)!.element)).toBe('12px')
    expect(getComputedStyle(withRate.findAll('.pz-zone').at(-1)!.element).marginRight).toBe('0px')
  })
})

describe('a row off the group’s rate keeps the column, each row writing its own (round 11 F3)', () => {
  it('a time window', () => {
    const timed = tokenModel('timed', { time_pricing: { timezone: 'UTC', periods: [{ start_time: '00:30', end_time: '08:30', multiplier: 0.5 }] } })
    const w = card(group({ rate_multiplier: 0.8, models: [tokenModel('a'), timed] }))
    // model, time window (round 18: its own column), 3 paid, 3 official, rate, the filler
    expect(w.findAll('colgroup col')).toHaveLength(10)
    expect(w.find('th.pz-th--rate').exists()).toBe(true)
    expect(w.find('caption').exists()).toBe(false)
    // same price, names descending: timed, its window row, a
    expect(rowRates(w)).toEqual(['0.8×', '0.4×', '0.8×'])
  })

  it('an image rate of its own that differs from the group’s', () => {
    const w = card(group({ rate_multiplier: 1.1, models: [tokenModel('a'), imageModel('img')], image_rate_independent: true, image_rate_multiplier: 0.5 }))
    expect(rowRates(w)).toEqual(['1.1×', '0.5×'])
    expect(w.get('[data-plaza-group-badge] .pz-badge__rate').text()).toBe('1.1×')
  })

  it('a video rate of its own that differs from the group’s', () => {
    const video = tokenModel('vid', { pricing: { ...tokenModel('vid').pricing!, billing_mode: 'video', per_request_price: 2 }, official_pricing: null })
    const w = card(group({ rate_multiplier: 0.15, models: [tokenModel('a'), video], video_rate_independent: true, video_rate_multiplier: 0.5 }))
    expect(rowRates(w)).toEqual(['0.15×', '0.5×'])
  })
})

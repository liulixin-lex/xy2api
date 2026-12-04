import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'

import UserRecentList from '@/components/user/dashboard/UserRecentList.vue'
import { RECENT_ROWS } from '@/components/user/dashboard/useUserDashboard'
import GroupBadge from '@/components/common/GroupBadge.vue'
import SettingsDesk from '@/components/desk/settings/SettingsDesk.vue'
import { STAMP_PENDING } from '@/components/user/pagePending'

/*
 * Round 11 (P1): regressions for A0's list and the owner's reference on the user pages. Layout that lives in CSS and
 * whole pages too heavy to mount are read as source, as the earlier rounds' specs do.
 */
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, te: () => true, locale: { value: 'en' } }) }
})

const src = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const read = (path: string) => readFileSync(resolve(src, path), 'utf8')
const rule = (css: string, selector: string) => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThanOrEqual(0)
  return css.slice(at, css.indexOf('}', at))
}

describe('first load does not move the page (A0 P1-01, 980t CLS 0.69; /keys 0.31; /usage 0.18)', () => {
  it('the newest records hold their rows open before they arrive, invisibly, and show the rows once they do', () => {
    const pending = mount(UserRecentList, { props: { rows: null } })
    const hold = pending.get('[data-testid="ud-recent-hold"]')
    expect(hold.attributes('aria-hidden')).toBe('true')
    expect(hold.findAll('.ud-rec__row')).toHaveLength(RECENT_ROWS)
    expect(read('components/user/dashboard/userDashboard.css')).toMatch(/\.ud-rec__rows--hold \{ visibility: hidden; \}/)
    const empty = mount(UserRecentList, { props: { rows: [] } })
    expect(empty.find('[data-testid="ud-recent-hold"]').exists()).toBe(false)
  })

  it('the dashboard holds the model flow’s room on its first load and lays the bar out with the stamp from the start', () => {
    const view = read('views/user/DashboardView.vue')
    expect(view).toMatch(/v-else-if="d\.loading\.first" class="ud-models-hold"/)
    expect(view).toMatch(/STAMP_PENDING/)
    expect(view).not.toMatch(/const stamp = computed\(\(\) => \(d\.generatedAt\.value \? .* : null\)\)/)
    expect(rule(read('components/user/dashboard/userDashboard.css'), '.ud-models-hold')).toMatch(/height: calc\(6 \* 46px \+ 2 \* 6px \+ 12px\)/)
    expect(STAMP_PENDING).toBe('--:--')
  })

  // Round 18 (owner decision 5, G7): the token reading no longer takes two lines (one fixed line, InsightReadRow), so its
  // head holds none: the shared 50px.
  it('the usage page holds the distribution’s room and the band’s second lines; the reading is one fixed line', () => {
    expect(read('components/user/usage/UserUsageInsight.vue')).toMatch(/class="uu-dist-hold"/)
    const css = read('components/user/usage/userUsage.css')
    expect(css).toMatch(/\.uu-dist-hold \{ height: calc\(6 \* 46px \+ 2 \* 4px \+ 12px\); \}/)
    expect(css).toMatch(/@container maincol \(max-width: 1215px\)[\s\S]*min-height: calc\(2lh \+ 2px\)/)
    expect(css).not.toMatch(/\.ux-trend__head \{ min-height: 82px; \}/)
    expect(read('components/user/usage/UserUsageInsight.vue')).toMatch(/<InsightReadRow\s/)
    expect(read('views/user/UsageView.vue')).toMatch(/STAMP_PENDING/)
  })

  it('the keys page starts from the settings the app already holds, so the endpoints are in the tool row at once', () => {
    expect(read('views/user/KeysView.vue')).toMatch(/const publicSettings = ref<PublicSettings \| null>\(appStore\.cachedPublicSettings \?/)
  })

  it('the plaza’s loading sheet takes the screen’s height, so the footer is not pushed down when groups arrive', () => {
    const plaza = read('components/modelPlaza/ModelPlazaContent.vue')
    expect(plaza).toMatch(/plaza__state--busy/)
    expect(plaza).toMatch(/\.plaza__state--busy \.plaza__state-body \{ min-height: max\(200px, calc\(100dvh - 120px\)\); \}/)
  })
})

describe('one sheet per task (A0 P1-04, P1-06, P1-07)', () => {
  it('the usage figures and records are one sheet: one shadow outside, none on the two parts, a fading rule between', () => {
    const view = read('views/user/UsageView.vue')
    const sheet = view.indexOf('<div class="uu-sheet">')
    expect(sheet).toBeGreaterThan(0)
    expect(view.indexOf('<UserUsageInsight', sheet)).toBeGreaterThan(sheet)
    expect(view.indexOf('class="paper ux-list"', sheet)).toBeGreaterThan(sheet)
    const css = read('components/user/usage/userUsage.css')
    expect(css).toMatch(/\.uu-sheet \{ position: relative; border-radius: var\(--r-struct\); box-shadow: var\(--sp-paper-shadow, var\(--paper-shadow\)\); \}/)
    expect(css).toMatch(/\.uu-sheet > \.paper \{ box-shadow: none; \}/)
    expect(css).toMatch(/:root \.uu-sheet > \.uu\.paper \+ \.ux-list\.paper \{ margin-top: 0; \}/)
  })

  it('the settings desk can lay its sections on one sheet, and the profile and MCP pages do', () => {
    const desk = mount(SettingsDesk, { props: { sheet: true }, slots: { default: '<section class="paper set-sec">a</section><section class="paper set-sec">b</section>' } })
    expect(desk.classes()).toContain('set-desk--sheet')
    expect(mount(SettingsDesk).classes()).not.toContain('set-desk--sheet')
    const css = read('components/desk/settings/desk.css')
    expect(css).toMatch(/\.set-desk--sheet > \.set-desk__main \{[^}]*box-shadow: var\(--sp-paper-shadow, var\(--paper-shadow\)\);/)
    expect(css).toMatch(/:root \.set-desk--sheet > \.set-desk__main \.set-sec\.paper \{[^}]*box-shadow: none;/)
    expect(css).toMatch(/\.set-sec\.paper ~ \.set-sec\.paper::before \{[^}]*linear-gradient\(90deg, transparent, var\(--line\) 8%, var\(--line\) 92%, transparent\)/)
    expect(read('views/user/ProfileView.vue')).toMatch(/<SettingsDesk[^>]* sheet /)
    expect(read('views/user/MCPView.vue')).toMatch(/<SettingsDesk[^>]* sheet /)
  })

  it('a settings panel is a block of its section’s sheet under a fading hairline; code, tables and editors keep a frame', () => {
    const css = read('components/desk/settings/desk.css')
    const base = rule(css, '.set-panel')
    expect(base).not.toMatch(/border:/)
    expect(base).toMatch(/padding: 6px 0 4px/)
    expect(rule(css, '.set-panel::after')).toMatch(/linear-gradient\(90deg, transparent, var\(--line-strong\) 10%, var\(--line-strong\) 90%, transparent\)/)
    expect(rule(css, '.set-panel:is(.set-panel--recessed, .set-panel--flush, .set-editor)')).toMatch(/border: 1px solid var\(--line\)/)
  })

  it('no subscription is one light row with its action, and the bar’s button steps aside meanwhile (A0 P1-09)', () => {
    const view = read('views/user/SubscriptionsView.vue')
    expect(view).toMatch(/<UiButton v-if="!emptyLoaded"[^>]*data-test="subs-buy"/)
    expect(view).toMatch(/<div class="sb-empty">[\s\S]*data-test="subs-empty"[\s\S]*data-test="subs-empty-buy"/)
    expect(view).not.toMatch(/class="pd-empty" data-test="subs-empty"/)
  })

  it('the plaza’s note is the heading’s lead, not a tall card of its own', () => {
    const plaza = read('components/modelPlaza/ModelPlazaContent.vue')
    expect(plaza).not.toMatch(/class="paper plaza__note"/)
    expect(plaza).toMatch(/<header v-if="!embedded \|\| descriptionHtml" class="plaza__head">[\s\S]*class="plaza__lead/)
  })
})

describe('alignment and fit (A0 P1-08, P1-10, the profile’s state capsule, the batch filters)', () => {
  it('the dashboard’s platform name and amount share one centre line', () => {
    expect(rule(read('components/user/dashboard/userDashboard.css'), '.ud-plat__top')).toMatch(/align-items: center/)
  })

  it('the key usage tools share the shell tool’s height, and the eye matches the query button', () => {
    const css = read('components/user/keyUsage/keyUsage.css')
    expect(rule(css, '.kq-icon')).toMatch(/width: 34px; height: 34px/)
    expect(css).toMatch(/\.kq-top__tools \.tool \{ height: 44px; \}/)
    expect(rule(css, '.kq-search__eye')).toMatch(/width: 44px; height: 44px/)
  })

  it('a sign-in method’s state capsule is as wide as its word, not drawn across the row', () => {
    expect(rule(read('components/user/profile/profileDesk.css'), '.pf-bind__main')).toMatch(/justify-items: start/)
  })

  it('a settings row’s value sits on its label’s centre line (both 36px boxes; a switch row 32px both)', () => {
    const row = read('components/desk/settings/SettingsRow.vue')
    expect(rule(row, '.set-row__v')).toMatch(/min-height: 36px/)
    expect(rule(row, '.set-row--switch .set-row__v')).toMatch(/min-height: 32px/)
  })

  it('orders give the number and type separate columns, while a provider’s count aligns with its name', () => {
    const orders = read('components/payment/OrderTable.vue')
    expect(orders).toContain('#cell-out_trade_no')
    expect(orders).toContain('#cell-order_type')
    // Round 11, the third reference: the count is a small block now; its figure still sits on the name's baseline
    const monitor = read('components/user/monitor/monitorDesk.css')
    expect(rule(monitor, '.mg-head')).toMatch(/align-items: baseline/)
    expect(rule(monitor, '.mg-head__n')).toMatch(/place-items: center/)
  })

  it('a batch filter grows to its chosen words instead of folding them onto two lines', () => {
    const css = rule(read('components/user/batchImage/batchDesk.css'), '.bd-filter')
    expect(css).toMatch(/width: max-content/)
    expect(css).toMatch(/min-width: 128px/)
  })
})

describe('the keys list after the owner’s reference', () => {
  it('writes the usage as two labelled lines and the row’s buttons as an icon over a word', () => {
    const view = read('views/user/KeysView.vue')
    expect(view).toMatch(/kd-usage__k">\{\{ t\('keys\.today'\) \}\}/)
    expect(view).toMatch(/kd-usage__k">\{\{ t\('keys\.total'\) \}\}/)
    // Use and edit keep their word; "⋯" is the glyph alone with its name in the tip (round 11 D2)
    expect(view.match(/class="kd-op__t"/g)?.length).toBe(2)
    // round 14 (the owner: "simplify the key column"): the masked key is one chip, its value in the code face
    const css = read('components/user/keys/keysDesk.css')
    expect(css).toMatch(/\.kd-key__v \{[^}]*font-family: var\(--tp-code, var\(--font-mono\)\)/)
    expect(view).toMatch(/<code class="kd-key__v">\{\{ keyMask\(value\) \}\}<\/code>/)
  })

  // Round 14 (the owner: "capsule rate part: no white window, a shaded ground like upstream (bg-black/10)"): the rate is
  // still a small block inside the capsule, but a shade of the capsule's own hue in its own ink, not a rate band's
  it('draws a group’s rate as a small block inside the capsule, in the capsule’s own hue', () => {
    setActivePinia(createPinia())
    const badge = mount(GroupBadge, { props: { name: 'G', platform: 'openai', rateMultiplier: 0.85 } })
    expect(badge.classes()).toContain('group-badge--tagged')
    expect(badge.attributes('data-pf')).toBe('openai')
    expect(badge.get('.group-badge__label').text()).toBe('0.85x')
    expect(badge.get('.group-badge__label').attributes('data-tier')).toBeUndefined()
    expect(badge.get('.group-badge__label').classes()).toEqual(['group-badge__label'])
    const sub = mount(GroupBadge, { props: { name: 'S', platform: 'openai', subscriptionType: 'subscription', daysRemaining: 20 } })
    expect(sub.get('.group-badge__label').attributes('data-tier')).toBeUndefined()
  })
})

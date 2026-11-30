// Round 10 (T4): the admin pages A (dashboard, ops, usage, users, groups, channels with pricing and monitor,
// subscriptions, proxies, audit log, plugins) read at their source for the layout rules the production sweep measured.
// The browser measurements on the production build are in the T4 report; these keep the rules from coming back out.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// The paths only (vitest serves a CSS file's ?raw as an empty string), read from disk.
const paths = import.meta.glob(
  [
    '../DashboardView.vue',
    '../UsageView.vue',
    '../UsersView.vue',
    '../GroupsView.vue',
    '../ChannelsView.vue',
    '../ChannelMonitorView.vue',
    '../SubscriptionsView.vue',
    '../ProxiesView.vue',
    '../AuditLogView.vue',
    '../PluginsView.vue',
    '../ops/**/*.{vue,css}',
    '../../../components/admin/{dashboard,usage,user,group,channel,monitor,subscription,proxy,audit,insight}/**/*.{vue,css}',
    '!**/__tests__/**',
  ],
  { query: '?raw', import: 'default' },
)
const pages: Record<string, string> = Object.fromEntries(Object.keys(paths).map((p) => [p, readFileSync(resolve(__dirname, p), 'utf8')]))

const file = (suffix: string) => {
  const hit = Object.entries(pages).find(([name]) => name.endsWith(suffix))
  if (!hit) throw new Error(`not read: ${suffix}`)
  return hit[1]
}

/** The body of every block opened by `at` (an at-rule's prelude), braces balanced. */
function blocks(css: string, at: RegExp): string[] {
  const out: string[] = []
  for (const m of css.matchAll(new RegExp(at.source, 'g'))) {
    let i = css.indexOf('{', m.index!)
    let depth = 0
    const start = i + 1
    for (; i < css.length; i++) {
      if (css[i] === '{') depth++
      else if (css[i] === '}' && --depth === 0) break
    }
    out.push(css.slice(start, i))
  }
  return out
}

describe('admin pages A: round 10 layout rules', () => {
  it('reads every page it should, CSS included', () => {
    expect(file('/ops/ops.css').length).toBeGreaterThan(1000)
    for (const name of ['DashboardView.vue', 'UsageView.vue', 'UsersView.vue', 'GroupsView.vue', 'ChannelsView.vue', 'ChannelMonitorView.vue', 'SubscriptionsView.vue', 'ProxiesView.vue', 'AuditLogView.vue', 'PluginsView.vue', 'ops/ops.css', 'OpsDashboard.vue', 'UsageTable.vue', 'dashboard.css', 'GroupSchedPerformance.vue']) {
      expect(Object.keys(pages).some((p) => p.endsWith(`/${name}`)), name).toBe(true)
    }
  })

  // Any visible text at least 12px (round 10 type floor; chart axes are SVG attributes, not matched here).
  it.each(Object.entries(pages))('no text under 12px: %s', (_name, source) => {
    expect(source).not.toMatch(/text-\[(?:\d|1[01])(?:\.\d+)?px\]|text-2xs|font-size:\s*(?:\d|1[01])(?:\.\d+)?px/)
  })

  it('ops alerts: the recovery time\'s <small> keeps the line\'s 12px, not the browser\'s "smaller" (9.6px)', () => {
    expect(file('/ops/ops.css')).toMatch(/\.ops-al__time small \{[^}]*font-size: inherit;/)
  })

  it('dashboard and usage: a phone\'s 22px KPI figure keeps its unit at 12px or more (22 x .56)', () => {
    for (const [name, sel] of [['/dashboard/dashboard.css', '.dash .dash-kpis > .kpi .kpi__val'], ['/usage/usage.css', '.ux .ux-kpis > [role="tab"] .kpi__val']]) {
      const phone = blocks(file(name), /@media \(max-width: 820px\)/).join('\n')
      const rule = phone.slice(phone.indexOf(sel))
      expect(rule, name).toMatch(/^[^}]*font-size: 22px;[^}]*--hero-unit-scale: \.56;/)
      expect(22 * 0.56).toBeGreaterThanOrEqual(12)
    }
  })

  it('ops: the 8 | 4 rows stack on the main column (container maincol), not on the viewport', () => {
    const css = file('/ops/ops.css')
    const stacked = blocks(css, /@container maincol \(max-width: 999px\)/).join('\n')
    expect(stacked).toMatch(/\.ops-row\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\)/)
    // the viewport query left 1024-1255 (sidebar open, column < 1000px) split into a crushed third
    for (const body of blocks(css, /@media \(max-width: 1023\.98px\)/)) expect(body).not.toMatch(/\.ops-row\s*\{/)
    // the chart heights follow the rows' real column count, not the viewport
    // (round 11: fit() first waits for the board's first data, then the rows' real column count decides)
    expect(file('/ops/OpsDashboard.vue')).toMatch(/function stacked\(\)[\s\S]*gridTemplateColumns[\s\S]*function fit\(\) \{[\s\S]{0,300}if \(!hasLoadedOnce\.value\) return\s*if \(stacked\(\)\)/)
  })

  // Round 11: a health row's key takes its words' baseline (not the empty dot's edge), so it sits on the value's line
  it('ops: the health keys sit on their values\' baseline', () => {
    const css = file('/ops/ops.css')
    expect(css).toMatch(/\.ops-health__k \{ display: inline-flex; align-items: baseline;/)
    expect(css).toMatch(/\.ops-health__k > \.ops-dot \{ align-self: center; \}/)
  })

  // Round 11 (load shift): the board opens on the heights its loaded rows usually fit, and the throughput split keeps
  // its line until the first data, so nothing below them moves when the data lands.
  it('ops: the first frame holds the loaded layout (no load shift)', () => {
    const vue = file('/ops/OpsDashboard.vue')
    expect(vue).toMatch(/STACKED_AT_START \? \{ thr: 232, err: 220, sw: 200 \} : \{ thr: 340, err: 200, sw: 200 \}/)
    expect(vue).toContain(':pending="!hasLoadedOnce"')
    const cell = readFileSync(resolve(__dirname, '../ops/components/OpsThroughputCell.vue'), 'utf8')
    expect(cell).toMatch(/v-if="breakdown\.length \|\| pending"/)
    expect(file('/ops/ops.css')).toMatch(/\.ops-thr__split\.is-pending \{ min-height: 40px; \}/)
  })

  // T8: the phone actions square's padding is the list desk's own rule now (listDesk.css), not each page's.
  it('the phone actions square has no right padding (the list desk, for every page)', () => {
    const desk = readFileSync(resolve(__dirname, '../../../components/desk/list/listDesk.css'), 'utf8')
    const phone = blocks(desk, /@media \(max-width: 767px\)/).join('\n')
    expect(phone).toMatch(/tbody td\.sticky-col-right \{\s*padding-inline: 0;/)
    for (const name of ['/AuditLogView.vue', '/UsersView.vue', '/GroupsView.vue']) expect(file(name), name).not.toMatch(/td\.sticky-col-right:last-child\)/)
  })

  // The table cells are nowrap (DataTable): a name column's own break-anywhere needs normal white space, or a long name
  // without breaks runs out of its column (synthetic long names on the production build, round 10).
  // T8: the list desk's .ld-c wraps for every page; each name cell keeps its own cap.
  it.each([
    ['/SubscriptionsView.vue', 'sv-user__name'],
    ['/UsersView.vue', 'ud-identity'],
    ['/ChannelsView.vue', 'cv-name'],
    ['/ChannelMonitorView.vue', 'cm-name'],
  ])('%s: the name cell (.%s) wraps inside its column', (name, cls) => {
    const desk = readFileSync(resolve(__dirname, '../../../components/desk/list/listDesk.css'), 'utf8')
    expect(desk).toMatch(/\.ld-c \{[^}]*white-space: normal;/)
    expect(file(name)).toMatch(new RegExp(`class="ld-c ${cls}`))
    expect(file(name)).toMatch(new RegExp(`\\.${cls} \\{[^}]*max-width: \\d+px`))
  })

  it('groups: the frozen name wraps and takes the frozen-identity cap (40% from 1024px, 240px below)', () => {
    const groups = file('/GroupsView.vue')
    expect(groups).toMatch(/class="ld-c gd-identity table-identity-box"/)
    expect(readFileSync(resolve(__dirname, '../../../components/desk/list/listDesk.css'), 'utf8')).toMatch(/\.ld-c \{[^}]*white-space: normal;/)
    expect(blocks(groups, /@media \(max-width: 1023\.98px\)/).join('\n')).toMatch(/\.gd-identity \{\s*max-width: 240px;/)
  })

  it('groups: the phone name\'s touch area stays inside its row (6px, the cell padding)', () => {
    const groups = file('/GroupsView.vue')
    expect(groups).not.toMatch(/\[@media\(pointer:coarse\)\]:-my-2\.5/)
    expect(blocks(groups, /@media \(pointer: coarse\)/).join('\n')).toMatch(/\.gd-ident\s*\{\s*margin-block:\s*-6px;\s*padding-block:\s*6px/)
  })

  it('channels: each platform word carries its platform (data-pf) and is written in the platform ink', () => {
    const channels = file('/ChannelsView.vue')
    expect(channels).toMatch(/<span class="cv-pf" :data-pf="pf">\{\{ platformWord\(pf\) \}\}<\/span>/)
    expect(channels).toMatch(/\.cv-pf \{\s*color: var\(--pf-ink\);/)
  })

  it('usage request drawer: the lifted latency label clears its neighbour by a whole line', () => {
    const css = file('/usage/usage.css')
    expect(css).toMatch(/\.uq-tl__mk em \{[^}]*line-height: 16px/)
    // 9px for the lower label + its 16px line + 2px
    expect(css).toMatch(/\.uq-tl__mk\.is-near em \{ bottom: 27px; \}/)
    expect(css).toMatch(/\.uq-tl\.is-near \{ padding-top: 44px; \}/)
  })

  it('usage request drawer: the subtitle is three whole pieces (time, user, record)', () => {
    const drawer = file('/UsageRequestDrawer.vue')
    expect(drawer.match(/<span class="uq-sub[ "]/g)?.length).toBe(3)
    expect(file('/usage/usage.css')).toMatch(/\.uq-sub \{ display: inline-block; max-width: 100%; overflow-wrap: anywhere; \}/)
  })

  it('ops alert rules: a reading never breaks inside itself, and P0 / P1 carry their severity colours', () => {
    const rules = file('/OpsAlertRulesCard.vue')
    expect(rules).toMatch(/\.ar-cond__s > span \{\s*white-space: nowrap;/)
    expect(rules).toMatch(/class="ar-sev" :data-sev="row\.severity"/)
    expect(rules).toMatch(/\.ar-sev\[data-sev='P0'\] \{\s*color: var\(--err-ink\)/)
    expect(rules).toMatch(/\.ar-sev\[data-sev='P1'\] \{\s*color: var\(--warn-ink\)/)
  })

  it('users: the search box is wide enough for its placeholder, and "Deposit" shows on the row under the mouse', () => {
    const users = file('/UsersView.vue')
    // T8: ListToolRow sizes the search from its placeholder; the page no longer widens it by hand.
    expect(users).not.toMatch(/:deep\(\.ld-search\)\s*\{\s*width:/)
    const fine = blocks(users, /@media \(hover: hover\) and \(pointer: fine\)/).join('\n')
    expect(fine).toMatch(/tr:not\(:hover\):not\(:focus-within\)\)\s*\.ud-mini\[data-test='user-deposit'\]\s*\{\s*opacity:\s*0/)
  })
})

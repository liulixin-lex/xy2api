// Round 11 (A0 P2-01 and the load table): what arrives after a page's first frame keeps its place from the start, so
// nothing under it moves when it comes. jsdom does no layout and skips @media/@container, so these read the rules the
// browser measurements (P2 report) were taken against.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8')

describe('groups page (980t load shift 0.55 → 0.03)', () => {
  const vue = src('views/admin/GroupsView.vue')
  it('puts the platform segments on the tool row\'s second line on a narrower main column, from the first frame', () => {
    expect(vue).toMatch(/<div class="gd-plat">\s*<UiSegmented/)
    expect(vue).toMatch(/@container maincol \(max-width: 1040px\) \{\s*\.gd-plat \{\s*order: 10;\s*flex-basis: 100%;/)
  })
  it('keeps the capacity and usage cells at their loaded height before their data comes', () => {
    expect(vue).toMatch(/<div class="gd-slot gd-slot--cap">\s*<GroupCapacityBadge/)
    expect(vue).toMatch(/<div class="gd-slot gd-slot--usage">\s*<CellEmpty v-if="!row\.usage_summary" \/>/)
    expect(vue).toMatch(/\.gd-slot--cap \{\s*min-height: 48px;/)
    expect(vue).toMatch(/\.gd-slot--usage \{\s*min-height: 36px;/)
  })
})

describe('dashboard (980t load shift 0.17 → 0.01)', () => {
  it('holds the models list\'s usual height while its first data loads', () => {
    expect(src('views/admin/DashboardView.vue')).toMatch(/<div v-else class="dash-models__wait" aria-hidden="true"/)
    expect(src('components/admin/dashboard/dashboard.css')).toMatch(/\.dash-models__wait \{ height: calc\(6 \* 46px \+ 12px\); \}/)
  })
})

describe('usage page', () => {
  it('keeps the chart reading\'s loaded height from the start', () => {
    const css = src('components/admin/usage/usage.css')
    expect(css).toMatch(/\.ux-trend__head \{ min-height: 64px; \}/)
    expect(css).toMatch(/@container maincol \(min-width: 1000px\) and \(max-width: 1060px\) \{ \.ux-trend__head \{ min-height: 90px; \} \}/)
    expect(css).toMatch(/@container maincol \(min-width: 1500px\) \{ \.ux-trend__head \{ min-height: 50px; \} \}/)
  })
})

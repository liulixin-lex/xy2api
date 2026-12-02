/**
 * Structure contracts: channel-monitor-v2 + studio shells must use project
 * design-system utility classes rather than isolated flat RGB skins.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')

function read(rel: string) {
  return readFileSync(resolve(root, rel), 'utf8')
}

describe('channel-monitor-v2 design system structure', () => {
  // Batch 4 · 4D: the user page sits on the redesign's papers and floating bar, not the old rounded ring shells.
  // Round 9 · R4: state colour is back, in the Tailwind ramps (tuned in one place), never as raw values.
  const RETIRED = /rounded-3xl|ring-gray-900\/5|rounded-2xl|\btruncate\b/

  it('user ChannelStatus V2: the range and refresh in the floating bar, an overview paper and a breakdown paper', () => {
    const src = read('views/user/ChannelStatusV2View.vue')
    expect(src).toContain('<PageBar')
    expect(src).toContain('class="paper v2-main"')
    expect(src).toContain('class="paper v2-tabs-paper"')
    expect(src).toContain('clearFilters')
    expect(src).toContain('healthModeOptions')
    expect(src).toContain("'cache'")
    expect(src).not.toMatch(RETIRED)
    expect(src).not.toMatch(/#[0-9a-fA-F]{6}\b|rgba?\(/)
    // Overview-first KPI band before the primary viz
    expect(src.indexOf('summaryAria')).toBeLessThan(src.indexOf('MonitorTrendChart'))
    // No page-level fixed min-width that forces viewport horizontal scroll
    expect(src).not.toMatch(/min-width:\s*980px/)
    expect(src).not.toMatch(/min-w-\[980px\]/)
    // Trend view toggle (pulse matrix / line chart) + default platform/group dimension
    expect(src).toContain('trendView')
    expect(src).toContain("'platform_group'")
    expect(src).toContain('MonitorTrendChart')
  })

  it('user ChannelStatus V2: dense tables scroll inside their paper', () => {
    const css = read('features/channel-monitor-v2/statusV2.css')
    expect(css).toMatch(/\.v2-tabbody \{[^}]*max-height: min\(52vh/)
    expect(css).toMatch(/\.v2-tabbody \{[^}]*overflow: auto/)
  })

  it('RelayPulseMatrix: matrix scroll, hover tooltips (no click modal), the score scale in the state ramps', () => {
    const src = read('features/channel-monitor-v2/RelayPulseMatrix.vue')
    expect(src).toContain('matrix-scroll')
    expect(src).toMatch(/max-h-\[min\(42vh/)
    expect(src).toContain('overflow-auto')
    expect(src).toContain('pulse-tooltip')
    expect(src).not.toContain('modal-overlay')
    expect(src).not.toContain('modal-content')
    expect(src).not.toMatch(RETIRED)
    expect(src).not.toMatch(/#[0-9a-fA-F]{6}\b|rgb\(/)
    expect(src).toContain('healthFillClass(')
    // the bucket tag is in the head's own face (the number face put it 1px off the scale's words in detect-align)
    expect(src).toContain('<span class="v2-tag">{{ bucketLabel }}</span>')
    // round 14 (the owner: "keep each module's colour pure"; "bring back light yellow and light red"): the legend was the
    // matrix's three pure hues in three hard stops. Round 16: the legend and the no-score block read the --health tokens
    // (styles/category.css), and (the owner, on the matrix: "the colours can take gradients and smooth transitions") the
    // legend is one smooth gradient in both themes, from the deepest red at 0% to the healthiest green at 100%: light
    // through its failing red, slow yellow and healthy green; dark through its own score steps in order
    expect(src).toContain('<i class="score-legend"></i>')
    expect(src).toMatch(/\.score-legend \{[^}]*background: var\(--health-legend\);/)
    expect(src).toMatch(/\.health-unknown \{ background: var\(--health-unknown\); \}/)
    const category = read('styles/category.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const legendIn = (head: string) => {
      const at = category.indexOf(head)
      const m = /--health-legend: linear-gradient\(90deg, (.+)\);/.exec(category.slice(at, category.indexOf('\n}', at)))
      expect(m, `${head} the score legend is a linear gradient`).not.toBeNull()
      // every stop is a token at one position (no hard stops), the positions rising from 0% to 100%
      const stops = m![1].split(/,(?![^(]*\))/).map((stop) => /^\s*var\(--([a-z0-9-]+)\) ([\d.]+)%$/.exec(stop))
      expect(stops.every(Boolean), m![1]).toBe(true)
      const at2 = stops.map((x) => Number(x![2]))
      expect(at2[0]).toBe(0)
      expect(at2.at(-1)).toBe(100)
      for (let i = 1; i < at2.length; i++) expect(at2[i], m![1]).toBeGreaterThan(at2[i - 1])
      return stops.map((x) => x![1])
    }
    expect(legendIn(':root {')).toEqual(['health-0', 'probe-fail', 'probe-slow', 'probe-ok'])
    const dark = legendIn(':root.dark {')
    expect(dark[0]).toBe('health-0')
    expect(dark.at(-1)).toBe('health-10')
    const steps = dark.map((name) => Number(/^health-(\d+)$/.exec(name)?.[1]))
    for (let i = 1; i < steps.length; i++) expect(steps[i], dark.join(' ')).toBeGreaterThan(steps[i - 1])
    // a bucket is a small tile: the probe records' small radius (round 11, the third reference), a touch rounder in
    // round 16 (3px), glazed, shading toward its neighbours, lifting under the pointer with no ring
    expect(src).toMatch(/\.pulse-cell \{[^}]*border-radius: 3px;/)
    expect(src).toMatch(/\.pulse-cell\.has-data \{[^}]*color-mix\(in oklch, var\(--t-prev\) 25%, var\(--t\)\) 0%/)
    expect(src).toMatch(/\.pulse-cell\.has-data \{[^}]*color-mix\(in oklch, var\(--t-next\) 25%, var\(--t\)\) 100%/)
    expect(src).toMatch(/\.pulse-cell\.is-empty \{[^}]*background: var\(--health-tile-well\);/)
    expect(src).not.toMatch(/\.pulse-cell\.has-data:hover[^{]*\{[^}]*outline/)
    expect(src).toMatch(/\.pulse-cell\.has-data:focus-visible \{[^}]*outline: 2px solid var\(--focus-ring\);/)
  })

  it('MetricCell is a KPI band cell: label, value, detail; no card shell', () => {
    const src = read('features/channel-monitor-v2/MetricCell.vue')
    expect(src).toContain('v2-kpi__k')
    expect(src).toContain('v2-kpi__v')
    expect(src).not.toMatch(RETIRED)
  })

  it('MonitorTrendChart draws with the redesign charts in the theme tokens (no chart.js)', () => {
    const src = read('features/channel-monitor-v2/MonitorTrendChart.vue')
    expect(src).toContain('EmptyState')
    expect(src).toContain('min-h-[360px]')
    expect(src).toContain("from '@/components/viz'")
    expect(src).toContain("'var(--err)'")
    expect(src).not.toMatch(/chart\.js|vue-chartjs/)
    expect(src).not.toMatch(RETIRED)
    expect(src).not.toMatch(/#[0-9a-fA-F]{6}'|rgba\(/)
  })

  it('FilterMultiSelect: the redesign control and its list on the popover material', () => {
    const src = read('features/channel-monitor-v2/FilterMultiSelect.vue')
    expect(src).toContain('dropdown')
    expect(src).toContain('dropdown-item')
    expect(src).toContain('var(--r-ctl)')
    expect(src).not.toMatch(RETIRED)
  })

  it('MonitorSettingsPanel sits on the settings desk, saved from the floating bar', () => {
    const src = read('features/channel-monitor-v2/MonitorSettingsPanel.vue')
    expect(src).toContain('<SettingsDesk')
    expect(src).toContain('<SettingsSection')
    expect(src).toContain('<SettingsRow')
    expect(src).toContain(':id="formId"')
    // No page header or save button of its own: the page's bar holds them.
    expect(src).not.toContain('page-header')
    expect(src).not.toContain('btn btn-primary')
  })

  it('admin ChannelMonitorView switches V2 / V1 in the floating bar', () => {
    const src = read('views/admin/ChannelMonitorView.vue')
    expect(src).toContain('<PageBar')
    expect(src).toContain('data-test="monitor-tabs"')
    expect(src).toContain('SettingsSaveBar')
    expect(src).toContain('MonitorSettingsPanel')
  })
})

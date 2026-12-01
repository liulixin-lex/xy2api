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
    // round 14 (the owner: "keep each module's colour pure"; "bring back light yellow and light red"): the legend is
    // the matrix's three pure hues in three hard stops — light red, light yellow, light green — with no smooth blend
    // between them (a smooth red-to-green ramp passes through orange and olive)
    const legend = /score-legend bg-\[linear-gradient\(90deg,([^\]]+)\)\]/.exec(src)
    expect(legend, 'the score legend is a linear gradient').not.toBeNull()
    const stops = legend![1].split(/,(?![^(]*\))/).map((stop) => /^var\(--([a-z-]+)\)((?:_[\d.]+%?)*)$/.exec(stop))
    expect(stops.every(Boolean), legend![1]).toBe(true)
    expect(stops.map((m) => m![1])).toEqual(['probe-fail', 'probe-slow', 'probe-ok'])
    // each colour holds a band of its own: every boundary is a hard stop (where one ends the next begins)
    const bounds = stops.map((m) => (m![2].match(/[\d.]+/g) ?? []).map(Number))
    expect(bounds[0].at(-1)).toBe(bounds[1][0])
    expect(bounds[1].at(-1)).toBe(bounds[2][0])
    // three roughly equal thirds
    for (const w of [bounds[0].at(-1)! - 0, bounds[1].at(-1)! - bounds[1][0], 100 - bounds[2][0]]) expect(Math.abs(w - 100 / 3)).toBeLessThan(2)
    // a bucket is a block with the probe records' small radius, as everywhere (round 11, the third reference)
    expect(src).toMatch(/\.pulse-cell \{[^}]*border-radius: var\(--r-probe, 2px\);/)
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

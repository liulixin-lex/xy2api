import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import AvailableChannelsTable from '../AvailableChannelsTable.vue'
import type { UserAvailableChannel } from '@/api/channels'
import { platformLabel } from '@/utils/platformColors'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key }),
  }
})

const componentPath = resolve(dirname(fileURLToPath(import.meta.url)), '../AvailableChannelsTable.vue')
const componentSource = readFileSync(componentPath, 'utf8')

describe('AvailableChannelsTable scroll integration', () => {
  it('keeps hidden exclusive groups visible without a public or exclusive classification', () => {
    const hiddenRows = structuredClone(rows)
    hiddenRows[0].platforms[0].groups = [{ ...hiddenRows[0].platforms[0].groups[0], name: 'Neutral group', show_exclusive_badge: false }]
    const wrapper = mountTable({ rows: hiddenRows })
    expect(wrapper.text()).toContain('Neutral group')
    expect(wrapper.text()).not.toContain('availableChannels.exclusive')
    expect(wrapper.text()).not.toContain('availableChannels.public')
    expect(wrapper.find('[data-icon="shield"]').exists()).toBe(false)
  })
  // #4555：根元素必须是 TablePageLayout 滚动链约定的 .table-wrapper，
  // 否则内容超出视口高度时被外层 overflow-hidden 裁剪且没有滚动条。
  it('mounts the table on the .table-wrapper scroll hook', () => {
    expect(componentSource).toMatch(/<div class="table-wrapper">\s*<table/)
  })

  it('does not clip content with its own overflow-hidden card wrapper', () => {
    expect(componentSource).not.toMatch(/<div class="card overflow-hidden">/)
  })
})

const rows: UserAvailableChannel[] = [
  {
    name: 'Primary channel',
    description: 'Fast and reliable access',
    platforms: [
      {
        platform: 'anthropic',
        groups: [
          {
            id: 1,
            name: 'Exclusive Pro',
            platform: 'anthropic',
            subscription_type: 'standard',
            rate_multiplier: 1.2,
            peak_rate_enabled: true,
            peak_start: '08:00',
            peak_end: '10:00',
            peak_rate_multiplier: 1.5,
            is_exclusive: true,
          },
          {
            id: 2,
            name: 'Public',
            platform: 'anthropic',
            subscription_type: 'standard',
            rate_multiplier: 1,
            peak_rate_enabled: false,
            peak_start: '',
            peak_end: '',
            peak_rate_multiplier: 1,
            is_exclusive: false,
          },
        ],
        supported_models: [{ name: 'claude-test', platform: 'anthropic', pricing: null }],
      },
    ],
  },
]

const baseProps = {
  columns: {
    name: 'Channel',
    description: 'Description',
    platform: 'Platform',
    groups: 'Groups and rates',
    supportedModels: 'Models and pricing',
  },
  rows,
  loading: false,
  pricingKeyPrefix: 'availableChannels.pricing',
  noPricingLabel: 'No pricing',
  noModelsLabel: 'No models',
  emptyLabel: 'No channels',
  userGroupRates: { 1: 0.8 },
}

function mountTable(props = {}) {
  return mount(AvailableChannelsTable, {
    props: { ...baseProps, ...props },
    global: {
      plugins: [createPinia()],
      stubs: {
        Icon: { props: ['name'], template: '<i :data-icon="name" />' },
        PlatformIcon: { template: '<i data-platform-icon />' },
        GroupBadge: {
          props: ['name', 'rateMultiplier', 'userRateMultiplier'],
          template:
            '<span data-group-badge>{{ name }}:{{ rateMultiplier }}:{{ userRateMultiplier }}</span>',
        },
        SupportedModelChip: {
          props: ['model', 'noPricingLabel'],
          template: '<span data-model-chip>{{ model.name }}:{{ noPricingLabel }}</span>',
        },
      },
    },
  })
}

describe('AvailableChannelsTable responsive surfaces', () => {
  it('never shows a fallback group to users, even if an older server still sends one', () => {
    // Fallback is internal routing: users see and are billed for their own group only.
    const fallbackRows = structuredClone(rows) as unknown as Array<{ platforms: Array<{ groups: Array<Record<string, unknown>> }> }>
    fallbackRows[0].platforms[0].groups[0].availability_fallback = { id: 9, name: 'Backup', rate_multiplier: 1.5 }
    const wrapper = mountTable({ rows: fallbackRows })
    expect(wrapper.find('[data-testid="group-availability-fallback"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Backup')
    expect(wrapper.text()).not.toContain('availableChannels.availabilityFallback')
    expect(wrapper.html()).not.toContain('availableChannels.availabilityFallbackTooltip')
  })

  it('keeps the table as the desktop-only surface: one field per column, the description and peak optional (round 18)', () => {
    const wrapper = mountTable()
    const desktop = wrapper.get('[data-testid="desktop-channels"]')

    // TablePageLayout has a more-specific `display: table` rule for descendants,
    // so these display utilities must remain important at both breakpoints.
    expect(desktop.get('thead th:last-child').classes()).toContain('ac-fill')
    expect(desktop.classes()).toContain('!hidden')
    expect(desktop.classes()).toContain('lg:!table')
    // 渠道名 | 平台 | 分组 (the capsule, one field) | 可见性 | 支持模型; the description and the peak window are optional
    // columns, hidden by default
    expect(desktop.findAll('thead th:not(.ac-fill)')).toHaveLength(5)
    expect(desktop.find('[data-col="description"]').exists()).toBe(false)
    expect(desktop.find('[data-col="peak"]').exists()).toBe(false)
    expect(desktop.text()).toContain('Primary channel')
    expect(desktop.text()).not.toContain('Fast and reliable access')
    // a row per group, its visibility in its own cell
    expect(desktop.findAll('[data-testid="channel-row"]')).toHaveLength(2)
    expect(desktop.findAll('td.ac-vcell').map((td) => td.text())).toEqual(['availableChannels.exclusive', 'availableChannels.public'])
    expect(desktop.findAll('[data-group-badge]')).toHaveLength(2)
    expect(desktop.get('[data-model-chip]').text()).toContain('claude-test:No pricing')
  })

  it('sizes the model column to its folded chips and gives the spare width to capped gaps and the end blank (round 18 G2)', () => {
    const desktop = mountTable().get('[data-testid="desktop-channels"]')
    // the models go through the two-line list (with its "+N" fold), told the room the one-line columns leave
    expect(desktop.find('td.ac-mcell .ac-model-list').exists()).toBe(true)
    expect(componentSource).toMatch(/<SupportedModelList[^>]*:budget="modelBudget"[^>]*@fit="scheduleFit"/)
    // no remaining-width grab: every data header is 1px (content-sized), only the blank end cell is auto
    const css = readFileSync(resolve(dirname(componentPath), 'channelsDesk.css'), 'utf8')
    expect(css).toMatch(/\.ac-table thead th:not\(\.ac-fill\)\s*\{\s*width: 1px;/)
    expect(css).toMatch(/:is\(th, td\)\.ac-fill \{ width: auto;/)
    // the gap is capped at 40px and measured with the current gap taken out: the fit never writes a 0 gap to measure
    // (that resized the scroll box and the fit oscillated between 0 and 40px every frame at 1280px)
    expect(componentSource).toMatch(/Math\.min\(40,/)
    expect(componentSource).not.toMatch(/setProperty\('--ac-gap', '0px'\)/)
  })

  it('shows the description and the peak window as their own columns when the user turns them on (round 18)', () => {
    const desktop = mountTable({ hiddenColumns: [] }).get('[data-testid="desktop-channels"]')
    expect(desktop.findAll('thead th:not(.ac-fill)')).toHaveLength(7)
    expect(desktop.get('td.ac-desc-cell').text()).toBe('Fast and reliable access')
    // the name cell holds the name alone
    expect(desktop.get('td.ac-name').text()).toBe('Primary channel')
    expect(desktop.find('td.ac-pcell .ac-peak').exists()).toBe(true)
    // the capsule does not append the peak window itself
    expect(desktop.get('td.ac-gcell').text()).not.toContain('08:00')
  })

  it('renders a mobile-only readable surface with groups, rates, peaks, and model pricing chips', () => {
    const wrapper = mountTable()
    const mobile = wrapper.get('[data-testid="mobile-channels"]')

    expect(mobile.classes()).toContain('lg:hidden')
    expect(mobile.classes()).toContain('overflow-x-hidden')
    expect(mobile.text()).toContain('Primary channel')
    expect(mobile.text()).toContain('Fast and reliable access')
    expect(mobile.text()).toContain('Groups and rates')
    expect(mobile.text()).toContain('Models and pricing')
    expect(mobile.text()).toContain('availableChannels.exclusive')
    expect(mobile.text()).toContain('availableChannels.public')
    expect(mobile.get('[data-group-badge]').text()).toBe('Exclusive Pro:1.2:0.8')
    expect(mobile.findAll('[data-group-badge]')).toHaveLength(2)
    expect(mobile.get('[data-icon="clock"]')).toBeTruthy()
    expect(mobile.text()).toContain('08:00')
    expect(mobile.text()).toContain('10:00')
    expect(mobile.text()).toContain('×1.5')
    expect(mobile.get('[data-model-chip]').text()).toBe('claude-test:No pricing')
    expect(mobile.findAll('.max-w-full')).not.toHaveLength(0)
  })

  it('keeps the mobile placeholders when a platform has no groups or models', () => {
    const wrapper = mountTable({
      rows: [
        {
          name: 'Fallback channel',
          description: '',
          platforms: [{ platform: 'openai', groups: [], supported_models: [] }],
        },
      ],
    })
    const mobile = wrapper.get('[data-testid="mobile-channels"]')

    expect(mobile.text()).toContain('Fallback channel')
    expect(mobile.text()).toContain('OpenAI')
    expect(mobile.text()).toContain('No models')
    expect(mobile.findAll('dd')[0].text()).toBe('-')
  })

  it('provides loading and empty states on both responsive surfaces', async () => {
    const wrapper = mountTable({ loading: true, rows: [] })

    expect(wrapper.get('[data-testid="desktop-channels"] [data-icon="refresh"]')).toBeTruthy()
    expect(wrapper.get('[data-testid="mobile-loading"] [data-icon="refresh"]')).toBeTruthy()

    await wrapper.setProps({ loading: false })

    expect(wrapper.get('[data-testid="desktop-channels"]').text()).toContain('No channels')
    expect(wrapper.get('[data-testid="mobile-empty"]').text()).toContain('No channels')
  })

  // Round 10: the platform in its identity colour on both surfaces. Round 13: a capsule with the platform's name as the
  // other pages write it (the uppercase key ran past the column: ANTIGRAVITY, OPENCODE_GO).
  it('names each platform in its identity colour on both surfaces, by its display name', () => {
    const wrapper = mountTable()
    const tags = wrapper.findAll('.ac-platform')
    expect(tags.length).toBeGreaterThan(0)
    for (const tag of tags) {
      expect(tag.classes()).toContain('capsule')
      expect(tag.text().trim()).toBe(platformLabel(tag.attributes('data-pf')!))
    }
    expect(tags.map((t) => t.text().trim())).toContain('Anthropic')
  })
})


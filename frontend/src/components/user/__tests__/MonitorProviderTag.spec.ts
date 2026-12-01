import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineComponent } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ChannelMonitor } from '@/api/admin/channelMonitor'
import ChannelMonitorView from '@/views/admin/ChannelMonitorView.vue'
import GroupBadge from '@/components/common/GroupBadge.vue'
import MonitorCard from '../monitor/MonitorCard.vue'

const { listMonitors } = vi.hoisted(() => ({ listMonitors: vi.fn() }))
vi.mock('@/utils/featureFlags', () => ({
  isChannelMonitorQuotaVisible: () => false,
  isChannelMonitorV1Mode: () => true,
  isChannelMonitorV2Mode: () => false,
  getChannelMonitorMode: () => 'v1' as const,
}))
vi.mock('@/features/channel-monitor-v2/MonitorSettingsPanel.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/api/admin', () => ({
  adminAPI: { channelMonitor: { list: listMonitors, duplicate: vi.fn(), update: vi.fn(), runNow: vi.fn(), del: vi.fn() } },
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, te: () => true }),
}))
enableAutoUnmount(afterEach)

const src = resolve(__dirname, '../../..')
const read = (rel: string) => readFileSync(resolve(src, rel), 'utf8')

/** What the page's stylesheets declare on this element for a property, in source order. */
function declared(el: Element, files: string[], prop: string): string[] {
  const out: string[] = []
  for (const file of files) {
    const style = document.createElement('style')
    style.textContent = read(file)
    document.head.appendChild(style)
    for (const rule of Array.from(style.sheet!.cssRules)) {
      if (!(rule instanceof CSSStyleRule)) continue
      const value = rule.style.getPropertyValue(prop)
      let hit = false
      try { hit = el.matches(rule.selectorText) } catch { /* not a selector jsdom reads */ }
      if (hit && value) out.push(value.trim())
    }
    style.remove()
  }
  return out
}

/** The platform token a platform's row in the shared table points at (theme/accents.css → styles/category.css). */
function ramp(platform: string) {
  const rule = new RegExp(`\\[data-pf='${platform}'\\]\\s*\\{([^}]*)\\}`).exec(read('styles/theme/accents.css'))
  return rule?.[1].match(/--pf:\s*var\(--plat-([a-z_]+)\)/)?.[1]
}

const HUE_UTILITY = /^(dark:)?(bg|text)-(emerald|orange|sky|zinc|purple|fuchsia|pink|indigo|teal|rose|amber|green|gray)-/

const card = (provider: string) =>
  mount(MonitorCard, {
    props: {
      item: { id: 1, name: 'n', provider, group_name: '', primary_model: 'm', primary_status: 'operational', primary_latency_ms: 400, primary_ping_latency_ms: 20, availability_7d: 99.5, extra_models: [], timeline: [] },
      window: '7d', availabilityValue: 99.5, countdownSeconds: 30,
    },
  })

describe('monitor provider tag: the shared platform colours, as the group badge', () => {
  it('marks a card’s provider in a block with data-pf, painted from --pf-ink / --pf-fill, no ramp of its own', () => {
    const tag = card('antigravity').get('.mc-mark')
    expect(tag.attributes('data-pf')).toBe('antigravity')
    expect(tag.classes().filter((c) => HUE_UTILITY.test(c))).toEqual([])
    expect(declared(tag.element, ['components/user/monitor/monitorDesk.css'], 'color').at(-1)).toBe('var(--pf-ink, var(--ink-2))')
    expect(declared(tag.element, ['components/user/monitor/monitorDesk.css'], 'background').at(-1)).toBe('var(--pf-fill, var(--tone-neutral-fill))')
  })

  it('reads the same tokens as the group badge, so Antigravity is its own platform colour on both', () => {
    const tag = card('antigravity').get('.mc-mark')
    const badge = mount(GroupBadge, { props: { name: 'AG', platform: 'antigravity' } }).get('.group-badge')
    expect(badge.attributes('data-pf')).toBe(tag.attributes('data-pf'))
    expect(ramp('antigravity')).toBe('antigravity')
    expect(ramp('openai')).toBe('openai')
    // the token exists in both themes
    const category = read('styles/category.css')
    expect(category.match(/--plat-antigravity: #[0-9a-f]{6};/g)?.length).toBe(2)
  })

  it('tags the admin list’s provider the same way', async () => {
    listMonitors.mockResolvedValue({
      items: [{ id: 9, name: 'x', provider: 'antigravity', check_mode: 'probe', primary_status: 'operational', availability_7d: 99, extra_models: [], extra_models_status: [] } as unknown as ChannelMonitor],
      total: 1, page: 1, page_size: 20, pages: 1,
    })
    const DataTable = defineComponent({
      props: { data: { type: Array, default: () => [] } },
      template: '<div><div v-for="row in data" :key="row.id"><slot name="cell-provider" :row="row" /></div></div>',
    })
    const wrapper = mount(ChannelMonitorView, {
      global: {
        stubs: {
          AppLayout: { template: '<main><slot /></main>' },
          TablePageLayout: { template: '<section><slot name="table" /></section>' },
          DataTable, MonitorFiltersBar: true, Pagination: true, ConfirmDialog: true, EmptyState: true, HelpTooltip: true, Toggle: true,
          MonitorFormDialog: true, MonitorTemplateManagerDialog: true, MonitorRunResultDialog: true, MonitorPrimaryModelCell: true, MonitorDrawer: true,
        },
      },
    })
    await flushPromises()
    const tag = wrapper.get('.mprov')
    expect(tag.attributes('data-pf')).toBe('antigravity')
    expect(tag.classes().filter((c) => HUE_UTILITY.test(c))).toEqual([])
  })
})

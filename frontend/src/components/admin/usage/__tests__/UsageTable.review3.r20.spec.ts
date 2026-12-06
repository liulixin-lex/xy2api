import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import UsageTable from '../UsageTable.vue'
import DataTable from '@/components/common/DataTable.vue'
import { adminUsageColumns } from '../usageColumns'
import type { AdminUsageLog } from '@/types'

vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: vi.fn(), showError: vi.fn() }) }))
// A language that can change while the page is open: every word reads it.
const lang = vi.hoisted(() => ({ current: null as unknown as { value: string } }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  const { ref } = await import('vue')
  lang.current = ref('en')
  return { ...actual, useI18n: () => ({ t: (key: string) => `${lang.current.value}:${key}`, locale: lang.current }) }
})

/*
 * Round 20, review 3, the usage list's side of the window.
 * #5: what a cell shows besides its record's fields (the language, the display settings) is part of each record's
 *     measure signature, so the window measures the page's records again when it changes, off screen too.
 * #7: the list says which records it shows, in its order (the page's drawer steps through those).
 */
const record = (id: number): AdminUsageLog =>
  ({
    id, source: 'usage', result: 1, switches: 0, request_id: `r-${id}`, created_at: '2026-11-20T06:54:11Z',
    user_id: 12, user: { id: 12, email: 'a@example.com' }, api_key: { id: 3, name: 'key' }, model: 'gpt-6.1-sol',
    account: { id: 1, name: 'acc-1' }, input_tokens: 12345, output_tokens: 678, cache_read_tokens: 0, cache_creation_tokens: 0,
    cache_creation_5m_tokens: 0, cache_creation_1h_tokens: 0, cache_ttl_overridden: false, input_cost: 0.01, output_cost: 0.002,
    cache_creation_cost: 0, cache_read_cost: 0, actual_cost: 0.012, total_cost: 0.012, rate_multiplier: 1, account_rate_multiplier: 1,
    account_stats_cost: 0.005, billing_mode: 'token', image_count: 0, duration_ms: 3000, first_token_ms: 900,
    inbound_endpoint: '/v1/messages', group_id: 8, group: { id: 8, name: 'Main' }
  }) as unknown as AdminUsageLog
const records = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => record(from + i))
const columns = adminUsageColumns((k) => k, { tokenSpeed: false }).filter((c) => ['email', 'model', 'tokens', 'cost', 'created_at'].includes(c.key))

const mountTable = (props: Record<string, unknown>) =>
  mount(UsageTable, {
    props: { data: records(1, 3), columns, viewer: 'admin', resultKey: 'q1', ...props },
    global: { stubs: { Icon: true, Teleport: true } },
    attachTo: document.body
  })
const sigOf = (w: ReturnType<typeof mountTable>, row: AdminUsageLog) => (w.findComponent(DataTable).props('measureSig') as (row: AdminUsageLog) => string)(row)

beforeEach(() => {
  lang.current.value = 'en'
})
afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('UsageTable measure signature (review 3, #5)', () => {
  it('changes for a record whose fields did not change when the cache hit rate is shown', async () => {
    const w = mountTable({})
    const row = w.props('data')[0] as AdminUsageLog
    const before = sigOf(w, row)
    await w.setProps({ showCacheHitRate: true })
    expect(sigOf(w, row)).not.toBe(before)
    w.unmount()
  })

  it('changes with the language', async () => {
    const w = mountTable({})
    const row = w.props('data')[0] as AdminUsageLog
    const before = sigOf(w, row)
    lang.current.value = 'zh'
    await nextTick()
    expect(sigOf(w, row)).not.toBe(before)
    w.unmount()
  })
})

describe('UsageTable shown rows (review 3, #7)', () => {
  it('are the rows the table shows while a refresh waits, not the page’s newer answer', async () => {
    vi.useFakeTimers()
    const w = mountTable({ data: records(1, 60) })
    await nextTick()
    const shown = () => (w.vm as unknown as { shownRows: AdminUsageLog[] }).shownRows.map((row) => row.id)
    expect(shown()).toEqual(records(1, 60).map((row) => row.id))
    // The reader scrolls; the same query's next answer trims row 60 and brings row 61: the table holds it until the
    // scroll ends (decision 6), and so do the rows it says it shows.
    document.dispatchEvent(new Event('scroll'))
    await w.setProps({ data: [record(61), ...records(1, 59)] })
    expect(shown()).toContain(60)
    expect(shown()).not.toContain(61)
    document.dispatchEvent(new Event('scrollend'))
    await vi.advanceTimersByTimeAsync(1100)
    expect(shown()[0]).toBe(61)
    expect(shown()).not.toContain(60)
    w.unmount()
  })
})

// The drawer's list as the page hands it (views/*/UsageView), from these rows: see the views' specs.

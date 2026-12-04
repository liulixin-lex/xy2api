import { describe, expect, it, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'

const getMyApiKeyDailyUsage = vi.hoisted(() => vi.fn())
vi.mock('@/api/usage', async () => ({ ...(await vi.importActual<typeof import('@/api/usage')>('@/api/usage')), usageAPI: { getMyApiKeyDailyUsage } }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key, locale: ref('zh') })
}))

import KeyDrawer from '../KeyDrawer.vue'
import { keyMask, keyStatusTone, keyWindows } from '../keyRows'
import { AreaChart } from '@/components/viz'
import type { ApiKey } from '@/types'

const key = {
  id: 24, user_id: 1, key: 'sk-local-demo-key-ey04', name: 'Backup', group_id: 3, group: { name: 'GPT fast' }, status: 'active',
  ip_whitelist: ['10.0.0.0/8'], ip_blacklist: [], last_used_at: '2026-11-28T02:21:15Z', last_used_ip: '127.0.0.1',
  quota: 200, quota_used: 73, expires_at: null, created_at: '2026-11-01T02:33:15Z', updated_at: '2026-11-01T02:33:15Z',
  current_concurrency: 0, rate_limit_5h: 10, rate_limit_1d: 0, rate_limit_7d: 50, usage_5h: 2, usage_1d: 0, usage_7d: 0,
  window_5h_start: null, window_1d_start: null, window_7d_start: null, reset_5h_at: null, reset_1d_at: null, reset_7d_at: null
} as unknown as ApiKey

const mountDrawer = () =>
  mount(KeyDrawer, {
    props: { row: key, stats: { api_key_id: 24, today_actual_cost: 0.5046, total_actual_cost: 5.0515 }, list: [21, 24], index: 1 },
    global: { stubs: { Teleport: true, transition: false } }
  })

describe('keyRows', () => {
  it('masks with dots, never "..."', () => {
    expect(keyMask('sk-local-demo-key-ey04')).toBe('sk-loc••••ey04')
    expect(keyMask('sk-short')).toBe('sk-s••••')
  })
  it('reads the state as a status dot and keeps the windows that have a limit', () => {
    expect(['active', 'inactive', 'quota_exhausted', 'expired'].map(keyStatusTone)).toEqual(['ok', 'off', 'back', 'error'])
    expect(keyWindows(key).map((w) => w.id)).toEqual(['5h', '7d'])
  })
})

describe('KeyDrawer', () => {
  beforeEach(() => {
    getMyApiKeyDailyUsage.mockReset()
    getMyApiKeyDailyUsage.mockResolvedValue({
      items: [{ date: '2026-11-28', requests: 12, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_write_tokens: 0, total_tokens: 2, cost: 0.9, actual_cost: 0.9 }],
      days: 30,
      start_date: '2026-10-31',
      end_date: '2026-11-29'
    })
  })

  it('reads the key\'s last 30 days on opening and draws the charge', async () => {
    const w = mountDrawer()
    await flushPromises()
    expect(getMyApiKeyDailyUsage).toHaveBeenCalledWith(24, 30)
    const data = w.findComponent(AreaChart).props('data') as { values: Array<number | null>; slots: number }
    expect(data.slots).toBe(30)
    expect(data.values).toContain(0.9)
  })

  it('shows the quota, the windows with a limit, and the settings', async () => {
    const w = mountDrawer()
    await flushPromises()
    expect(w.text()).toContain('$73.00 / $200.00')
    expect(w.get('[data-testid="kd-rate"]').text()).toContain('5h')
    expect(w.get('[data-testid="kd-rate"]').text()).not.toContain('1d')
    expect(w.text()).toContain('10.0.0.0/8')
    expect(w.text()).toContain('sk-loc••••ey04')
  })

  // Round 18 (G1): the last use, its IP, the creation and the ID each in a row of its own (they were joined with " · ")
  it('writes the last use, its IP, the creation time and the ID each under its own name', async () => {
    const w = mountDrawer()
    await flushPromises()
    expect(w.get('[data-testid="kd-last-used"] dd').text()).not.toContain('127.0.0.1')
    expect(w.get('[data-testid="kd-last-ip"] dd').text()).toBe('127.0.0.1')
    expect(w.get('[data-testid="kd-created"] dd').text()).not.toContain('#')
    expect(w.get('[data-testid="kd-id"] dd').text()).toBe('#24')
    // no peak window on this group: no row for it
    expect(w.find('[data-testid="kd-peak"]').exists()).toBe(false)
  })

  it('hands its actions to the page', async () => {
    const w = mountDrawer()
    await flushPromises()
    for (const [id, event] of [['kd-use', 'use'], ['kd-edit', 'edit'], ['kd-toggle', 'toggle'], ['kd-delete', 'delete'], ['kd-copy', 'copy'], ['kd-reset-quota', 'reset-quota'], ['kd-reset-rate', 'reset-rate']]) {
      await w.get(`[data-testid="${id}"]`).trigger('click')
      expect(w.emitted(event)?.[0]?.[0]).toMatchObject({ id: 24 })
    }
  })
})

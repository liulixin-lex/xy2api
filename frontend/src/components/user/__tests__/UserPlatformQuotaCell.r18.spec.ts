import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, n?: unknown) => (typeof n === 'number' ? `${key}:${n}` : key) }) }
})

import UserPlatformQuotaCell from '../UserPlatformQuotaCell.vue'
import type { PlatformQuotaItem } from '@/api/admin/users'

const item = (platform: string, over: Partial<PlatformQuotaItem> = {}) => ({
  platform, daily_limit_usd: null, weekly_limit_usd: null, monthly_limit_usd: null,
  daily_usage_usd: 0, weekly_usage_usd: 0, monthly_usage_usd: 0, ...over
}) as PlatformQuotaItem

// Round 18 (inventory /admin/users 6, G5): one line — how many platforms have a limit; the windows in the tip.
describe('UserPlatformQuotaCell (round 18)', () => {
  it('writes one line, the count of platforms with a limit, whatever their number', () => {
    const wrapper = mount(UserPlatformQuotaCell, {
      props: { quotas: [item('anthropic', { daily_limit_usd: 10 }), item('openai', { monthly_limit_usd: 5 }), item('gemini')] }
    })
    const cell = wrapper.get('[data-test="platform-quota-count"]')
    expect(cell.get('.pq-cell__n').text()).toBe('admin.users.platformQuota.cellPlatforms:2')
    expect(wrapper.findAll('.pq-cell')).toHaveLength(1)
    // The details are for the tip and screen readers only.
    expect(cell.get('.sr-only').text()).toContain('anthropic')
    expect(cell.find('.w-20').exists()).toBe(false)
  })
})

import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import GroupBadge from '../GroupBadge.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

const mountBadge = (props: Record<string, unknown>) => {
  setActivePinia(createPinia())
  return mount(GroupBadge, { props: { name: 'Main', ...props }, global: { stubs: { PlatformIcon: true } } })
}

describe('GroupBadge', () => {
  // Round 9: the badge takes its platform's colour (data-pf, theme/accents.css); the platform also reads from its icon.
  it('marks the badge with its platform for the platform colour, none without a platform', () => {
    for (const platform of ['openai', 'anthropic', 'gemini', 'antigravity']) {
      const w = mountBadge({ platform, rateMultiplier: 1 })
      expect(w.attributes('data-pf')).toBe(platform)
      expect(w.find('platform-icon-stub').exists()).toBe(true)
    }
    expect(mountBadge({ rateMultiplier: 1 }).attributes('data-pf')).toBeUndefined()
  })

  it('colours the rate by its band, cool to warm (round 11): 0.001× blue, 0.1× cyan, 1× green, 1.2× amber, 1.25× coral', () => {
    const label = (props: Record<string, unknown>) => mountBadge({ platform: 'openai', ...props }).get('.group-badge__label').classes()
    expect(label({ rateMultiplier: 0.001 })).toContain('rate-t1')
    expect(label({ rateMultiplier: 0.1 })).toContain('rate-t2')
    expect(label({ rateMultiplier: 1 })).toContain('rate-t3')
    expect(label({ rateMultiplier: 1.2 })).toContain('rate-t4')
    expect(label({ rateMultiplier: 1.25 })).toContain('rate-t5')
    // A user's own rate: the struck default stays plain, the own rate takes its band
    const own = mountBadge({ platform: 'openai', rateMultiplier: 1.5, userRateMultiplier: 0.9 })
    expect(own.get('.group-badge__own').classes()).toContain('rate-t2')
    expect(own.get('.group-badge__label').classes()).toEqual(['group-badge__label'])
  })

  it('keeps a status ink only for a subscription close to its end', () => {
    const tone = (daysRemaining: number | null) => mountBadge({ platform: 'openai', subscriptionType: 'subscription', daysRemaining }).get('.group-badge__label').classes()
    expect(tone(2)).toContain('group-badge__label--err')
    expect(tone(5)).toContain('group-badge__label--warn')
    expect(tone(30)).toEqual(['group-badge__label'])
    expect(tone(null)).toEqual(['group-badge__label'])
  })
})

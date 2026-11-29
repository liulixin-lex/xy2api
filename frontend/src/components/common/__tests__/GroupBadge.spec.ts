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
  // 4E: one neutral label for every platform; the platform reads from its icon and the name only.
  it('draws every platform the same neutral label, the platform only as its icon', () => {
    const classes = ['openai', 'anthropic', 'gemini', 'antigravity', undefined].map((platform) => {
      const w = mountBadge({ platform, rateMultiplier: 1.5 })
      expect(w.find('platform-icon-stub').exists()).toBe(platform !== undefined)
      return [w.classes().join(' '), w.get('.group-badge__label').classes().join(' ')]
    })
    expect(new Set(classes.map((c) => c.join('|'))).size).toBe(1)
    expect(classes[0]!.join(' ')).not.toMatch(/\b(bg|text)-[a-z]+-\d/)
  })

  it('keeps a status ink only for a subscription close to its end', () => {
    const tone = (daysRemaining: number | null) => mountBadge({ platform: 'openai', subscriptionType: 'subscription', daysRemaining }).get('.group-badge__label').classes()
    expect(tone(2)).toContain('group-badge__label--err')
    expect(tone(5)).toContain('group-badge__label--warn')
    expect(tone(30)).toEqual(['group-badge__label'])
    expect(tone(null)).toEqual(['group-badge__label'])
  })
})

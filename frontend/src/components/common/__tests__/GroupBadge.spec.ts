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

  // Round 14 (the owner: "capsule rate part: no white window, a shaded ground like upstream (bg-black/10)"): the rate
  // sits in a shade of the capsule's own hue (--cap-window, styles/capsule.css) in the capsule's own ink — no rate band
  // class and no data-tier on the window, so a 0.1× and a 1.25× rate in one platform's capsule read the same colour
  it('writes the rate in the capsule\'s own ink on its window, not in a rate band colour (round 14)', () => {
    for (const rateMultiplier of [0.001, 0.1, 1, 1.2, 1.25]) {
      const label = mountBadge({ platform: 'openai', rateMultiplier }).get('.group-badge__label')
      expect(label.classes(), `${rateMultiplier}x`).toEqual(['group-badge__label'])
      expect(label.attributes('data-tier'), `${rateMultiplier}x`).toBeUndefined()
      expect(label.text()).toBe(`${rateMultiplier}x`)
    }
    // A user's own rate: the struck default beside the own rate, both in the capsule's ink (no band on either)
    const own = mountBadge({ platform: 'openai', rateMultiplier: 1.5, userRateMultiplier: 0.9 })
    expect(own.get('.group-badge__own').classes()).toEqual(['group-badge__own'])
    expect(own.get('.group-badge__was').text()).toBe('1.5x')
    expect(own.get('.group-badge__label').classes()).toEqual(['group-badge__label'])
    expect(own.get('.group-badge__label').attributes('data-tier')).toBeUndefined()
    // nothing in the badge carries a rate band any more
    expect(own.html()).not.toMatch(/rate-t\d|data-tier/)
  })

  it('paints the window from the capsule\'s own --cap-window with its inset edge (round 14)', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const sfc = readFileSync(resolve(__dirname, '../GroupBadge.vue'), 'utf8')
    const rule = /\.group-badge__label \{([^}]*)\}/.exec(sfc)![1]
    expect(rule).toMatch(/background: var\(--cap-window\);/)
    expect(rule).toMatch(/box-shadow: var\(--cap-window-edge\);/)
    // no white (surface-coloured) patch and no colour of its own: the ink is inherited from the capsule
    expect(rule).not.toMatch(/--surface-|#fff\b|:\s*white\b/)
    expect(rule).not.toMatch(/(^|[^-])color:/)
  })

  it('keeps a status ink only for a subscription close to its end', () => {
    const tone = (daysRemaining: number | null) => mountBadge({ platform: 'openai', subscriptionType: 'subscription', daysRemaining }).get('.group-badge__label').classes()
    expect(tone(2)).toContain('group-badge__label--err')
    expect(tone(5)).toContain('group-badge__label--warn')
    expect(tone(30)).toEqual(['group-badge__label'])
    expect(tone(null)).toEqual(['group-badge__label'])
  })
})

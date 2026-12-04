import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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
  // Round 18 (G4): the name never breaks inside a word or a bracket; (G1) a list can leave out the peak window the capsule
  // appends (its own column shows it), the capsule itself staying icon, name and rate pocket in one piece.
  it('writes the name in pieces that break only before a bracket, after a "-" or at a space', () => {
    const w = mountBadge({ name: 'GPT-企业专线（不降智）', platform: 'openai', rateMultiplier: 1.1 })
    const name = w.get('.group-badge__name')
    expect(name.classes()).toEqual(expect.arrayContaining(['bt', 'bt--name']))
    expect(name.findAll('.bt-seg').map((seg) => seg.text())).toEqual(['GPT-', '企业专线', '（不降智）'])
    expect(name.classes()).not.toContain('wrap-anywhere')
    expect(name.text()).toBe('GPT-企业专线（不降智）')
  })

  it('appends the peak window by default and leaves it out with secondLine false', () => {
    const peak = { platform: 'openai', rateMultiplier: 1, peakRateEnabled: true, peakStart: '09:00', peakEnd: '18:00', peakRateMultiplier: 1.5 }
    const withPeak = mountBadge(peak)
    expect(withPeak.findAll('.group-badge__label')).toHaveLength(2)
    expect(withPeak.find('.group-badge__label--warn').exists()).toBe(true)
    const listed = mountBadge({ ...peak, secondLine: false })
    expect(listed.findAll('.group-badge__label')).toHaveLength(1)
    expect(listed.find('.group-badge__label--warn').exists()).toBe(false)
    expect(listed.get('.group-badge__label').text()).toBe('1x')
    // Without any label left the capsule drops its tagged end padding.
    expect(mountBadge({ ...peak, rateMultiplier: undefined, secondLine: false }).classes()).not.toContain('group-badge--tagged')
  })

  it('never lets the name shrink below its longest piece nor the rate pocket shrink at all', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const sfc = readFileSync(resolve(__dirname, '../GroupBadge.vue'), 'utf8')
    expect(sfc).toMatch(/\.group-badge \.group-badge__name \{\s*min-width: min-content;\s*\}/)
    expect(/\.group-badge__label \{([^}]*)\}/.exec(sfc)![1]).toMatch(/flex: none;/)
  })

  // Round 18 fix pass (R-rules F7): a list shows a subscription group's RATE in the pocket (the personal rate if any);
  // the subscription and its days are the capsule's tip and read text, not the pocket.
  it('shows a subscription group’s rate in the pocket in list mode, the subscription as its tip', () => {
    const sub = { platform: 'openai', subscriptionType: 'subscription', rateMultiplier: 1.25, alwaysShowRate: true, secondLine: false }
    const plain = mountBadge(sub)
    expect(plain.get('.group-badge__label').text()).toBe('1.25x')
    expect(plain.attributes('title')).toBe('groups.subscription')
    expect(plain.get('.sr-only').text()).toBe('groups.subscription')
    const own = mountBadge({ ...sub, userRateMultiplier: 0.8 })
    expect(own.get('.group-badge__own').text()).toBe('0.8x')
    expect(own.get('.group-badge__was').text()).toBe('1.25x')
    expect(own.attributes('title')).toBe('groups.subscription')
    const days = mountBadge({ ...sub, daysRemaining: 5 })
    expect(days.get('.group-badge__label').text()).toBe('1.25x')
    expect(days.attributes('title')).toBe('admin.users.daysRemaining')
    // No rate known: the pocket is never empty, it says subscription (and no tip repeats it).
    const noRate = mountBadge({ ...sub, rateMultiplier: undefined })
    expect(noRate.get('.group-badge__label').text()).toBe('groups.subscription')
    expect(noRate.attributes('title')).toBeUndefined()
    // A standard group has no tip.
    expect(mountBadge({ rateMultiplier: 1, alwaysShowRate: true }).attributes('title')).toBeUndefined()
  })

  it('is used in rate-pocket mode by the /keys list and the monitor key picker', () => {
    for (const file of ['../../../views/user/KeysView.vue', '../../admin/monitor/MonitorKeyPickerDialog.vue']) {
      const src = readFileSync(resolve(__dirname, file), 'utf8')
      const badge = /<GroupBadge\b[^>]*?:subscription-type="(?:row|k)\.group\.subscription_type"[^>]*?\/>/s.exec(src)![0]
      expect(badge).toMatch(/always-show-rate/)
      expect(badge).toMatch(/:second-line="false"/)
    }
    // The picker's key name has no inner cap (R-render #9): the table gives it its one-line width when it has room.
    expect(readFileSync(resolve(__dirname, '../../admin/monitor/MonitorKeyPickerDialog.vue'), 'utf8')).not.toMatch(/max-width:\s*150px/)
  })
})

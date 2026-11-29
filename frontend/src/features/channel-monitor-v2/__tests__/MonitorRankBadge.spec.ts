import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import MonitorRankBadge from '../MonitorRankBadge.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

describe('MonitorRankBadge', () => {
  it('writes the top three in a faint gold, silver and bronze, the rest quiet', () => {
    const cls = (rank: number) => mount(MonitorRankBadge, { props: { rank } }).classes()
    expect(cls(1)).toEqual(expect.arrayContaining(['is-top', 'text-amber-600']))
    expect(cls(2)).toEqual(expect.arrayContaining(['is-top', 'text-zinc-500']))
    expect(cls(3)).toEqual(expect.arrayContaining(['is-top', 'text-orange-700']))
    expect(cls(4)).not.toContain('is-top')
    expect(cls(4).some((c) => c.startsWith('text-'))).toBe(false)
    expect(mount(MonitorRankBadge, { props: { rank: 0 } }).text()).toBe('—')
  })
})

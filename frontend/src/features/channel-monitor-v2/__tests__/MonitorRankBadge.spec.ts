import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import MonitorRankBadge from '../MonitorRankBadge.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

describe('MonitorRankBadge', () => {
  it('marks the top three for the faint gold, silver and bronze of every ranking, the rest quiet', () => {
    const badge = (rank: number) => mount(MonitorRankBadge, { props: { rank } })
    for (const rank of [1, 2, 3]) {
      expect(badge(rank).classes()).toContain('is-top')
      expect(badge(rank).attributes('data-rank')).toBe(String(rank))
    }
    expect(badge(4).classes()).not.toContain('is-top')
    expect(badge(4).attributes('data-rank')).toBeUndefined()
    expect(badge(4).classes().some((c) => c.startsWith('text-'))).toBe(false)
    expect(mount(MonitorRankBadge, { props: { rank: 0 } }).text()).toBe('—')
  })
})

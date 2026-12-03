import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import AccountStreamOnlyBadge from '../AccountStreamOnlyBadge.vue'
import en from '@/i18n/locales/en'
import zh from '@/i18n/locales/zh'

const mocks = vi.hoisted(() => ({ clear: vi.fn(), showSuccess: vi.fn(), showError: vi.fn(), manage: true }))
vi.mock('@/composables/useAdminPermission', () => ({ useAdminPermission: () => ({ canManage: computed(() => mocks.manage) }) }))
vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
}))
vi.mock('@/api/client', () => ({ apiClient: { delete: mocks.clear } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: mocks.showSuccess, showError: mocks.showError }) }))

const NOW = Date.parse('2026-10-21T02:00:00Z')
const at = (ms: number) => new Date(NOW + ms).toISOString()
const H = 3_600_000

describe('account stream-only badge', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.clearAllMocks()
    mocks.manage = true
  })
  afterEach(() => { vi.useRealTimers() })

  it('shows the learned state with the hours left and the protocols in the title', () => {
    const w = mount(AccountStreamOnlyBadge, { props: { account: { id: 7, capability_learned: [
      { protocol: 'responses', mode: 'stream_only', expires_at: at(5 * H + 20 * 60_000) },
      { protocol: 'chat', mode: 'stream_only', expires_at: at(2 * H) }
    ] } } })
    const badge = w.get('[data-test="stream-only-badge"]')
    expect(badge.text()).toContain('admin.resilience.capability.badge')
    expect(badge.text()).toContain('admin.resilience.capability.hours:{\\"n\\":5}')
    expect(badge.attributes('title')).toContain('responses, chat')
  })

  it('counts minutes in the last hour and hides expired or unknown entries', () => {
    const soon = mount(AccountStreamOnlyBadge, { props: { account: { id: 7, capability_learned: [
      { protocol: 'responses', mode: 'stream_only', expires_at: at(25 * 60_000) }
    ] } } })
    expect(soon.text()).toContain('admin.resilience.capability.minutes:{\\"n\\":25}')

    for (const learned of [undefined, [], [{ protocol: 'responses', mode: 'stream_only', expires_at: at(-1000) }], [{ protocol: 'responses', mode: 'other', expires_at: at(H) }]]) {
      const w = mount(AccountStreamOnlyBadge, { props: { account: { id: 7, capability_learned: learned } } })
      expect(w.find('[data-test="stream-only-badge"]').exists()).toBe(false)
    }
  })

  it('clears the learned state and hands back the account without it', async () => {
    mocks.clear.mockResolvedValue(undefined)
    const account = { id: 7, name: 'a', capability_learned: [{ protocol: 'responses', mode: 'stream_only', expires_at: at(H) }] }
    const w = mount(AccountStreamOnlyBadge, { props: { account } })
    await w.get('[data-test="stream-only-clear"]').trigger('click'); await flushPromises()
    expect(mocks.clear).toHaveBeenCalledWith('/admin/accounts/7/capability-learning')
    expect(w.emitted('cleared')?.[0]).toEqual([{ id: 7, name: 'a', capability_learned: [] }])
    expect(mocks.showSuccess).toHaveBeenCalledWith('admin.resilience.capability.cleared')
  })

  it('keeps the state and reports the error when clearing fails', async () => {
    mocks.clear.mockRejectedValue({ message: 'boom' })
    const w = mount(AccountStreamOnlyBadge, { props: { account: { id: 7, capability_learned: [{ protocol: 'chat', mode: 'stream_only', expires_at: at(H) }] } } })
    await w.get('[data-test="stream-only-clear"]').trigger('click'); await flushPromises()
    expect(w.emitted('cleared')).toBeUndefined()
    expect(mocks.showError).toHaveBeenCalledWith('boom')
    expect(w.get('[data-test="stream-only-clear"]').attributes('disabled')).toBeUndefined()
  })

  it('counts down while shown and disappears when the state expires', async () => {
    const w = mount(AccountStreamOnlyBadge, { props: { account: { id: 7, capability_learned: [
      { protocol: 'responses', mode: 'stream_only', expires_at: at(25 * 60_000) }
    ] } } })
    expect(w.text()).toContain('admin.resilience.capability.minutes:{\\"n\\":25}')
    vi.advanceTimersByTime(5 * 60_000); await flushPromises()
    expect(w.text()).toContain('admin.resilience.capability.minutes:{\\"n\\":20}')
    vi.advanceTimersByTime(20 * 60_000); await flushPromises()
    expect(w.find('[data-test="stream-only-badge"]').exists()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    w.unmount()
  })

  it('runs no timer for an account without learned state', () => {
    const w = mount(AccountStreamOnlyBadge, { props: { account: { id: 7, capability_learned: [] } } })
    expect(vi.getTimerCount()).toBe(0)
    w.unmount()
  })

  // Round 17 (#5): the one-line label "仅流式（自动学习，剩余 3 小时）" took the cell's nowrap and ran over the scheduling and
  // groups columns. Now two short lines in the faint ink — what was learned, then the time left and the clear button —
  // that wrap within the status column (white-space: normal, overflow-wrap: anywhere), never past it; the tip has both.
  it('writes two short lines, what was learned then the time left with the clear button, wrapping within the column', () => {
    const w = mount(AccountStreamOnlyBadge, { props: { account: { id: 7, capability_learned: [{ protocol: 'chat', mode: 'stream_only', expires_at: at(3 * H) }] } } })
    const badge = w.get('[data-test="stream-only-badge"]')
    expect(w.get('[data-test="stream-only-label"]').text()).toBe('admin.resilience.capability.badge')
    const left = w.get('[data-test="stream-only-left"]')
    expect(left.text()).toContain('admin.resilience.capability.left:{"time":"admin.resilience.capability.hours:{\\"n\\":3}"}')
    // The clear button ends the second line (it goes under it whole when the line is too long).
    expect(left.find('[data-test="stream-only-clear"]').exists()).toBe(true)
    expect(badge.attributes('title')).toContain('admin.resilience.capability.badge · admin.resilience.capability.left')
    const css = readFileSync(resolve(__dirname, '../AccountStreamOnlyBadge.vue'), 'utf8').split('<style scoped>')[1]
    const block = css.slice(css.indexOf('.stream-only {'), css.indexOf('}', css.indexOf('.stream-only {')))
    expect(block).toMatch(/flex-direction: column;/)
    expect(block).toMatch(/max-width: 100%;/)
    expect(block).toMatch(/color: var\(--ink-3\);/)
    expect(block).toMatch(/white-space: normal;/)
    expect(block).toMatch(/overflow-wrap: anywhere;/)
    // No tag: no fill, no hairline (round 15 dropped the hairlines, round 17 the tag).
    expect(css).not.toMatch(/background: var\(--surface|box-shadow: inset/)
    expect(css.slice(css.indexOf('.stream-only__clear {'))).toMatch(/white-space: nowrap;/)
  })

  // The two lines are short enough for the 102px status column (accountColumns.ts): zh "仅流式 · 自动学习" (96px) /
  // "剩余 45 分钟 清除" (102px), en "Stream only, auto" (98px) / "45 min left Clear" (97px).
  it.each([
    ['zh', zh, '仅流式 · 自动学习', '剩余 {time}'],
    ['en', en, 'Stream only, auto', '{time} left']
  ])('%s says it in two short lines', (_, messages, badge, left) => {
    const capability = (messages as { admin: { resilience: { capability: Record<string, string> } } }).admin.resilience.capability
    expect(capability.badge).toBe(badge)
    expect(capability.left).toBe(left)
  })

  it('shows a read-only operator the state without the clear button', () => {
    mocks.manage = false
    const w = mount(AccountStreamOnlyBadge, { props: { account: { id: 7, capability_learned: [{ protocol: 'chat', mode: 'stream_only', expires_at: at(H) }] } } })
    expect(w.find('[data-test="stream-only-badge"]').exists()).toBe(true)
    expect(w.find('[data-test="stream-only-clear"]').exists()).toBe(false)
  })
})

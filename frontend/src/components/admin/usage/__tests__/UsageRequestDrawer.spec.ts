import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import UsageRequestDrawer from '../UsageRequestDrawer.vue'

const api = vi.hoisted(() => ({ get: vi.fn(), showSuccess: vi.fn(), showError: vi.fn() }))
vi.mock('@/api/client', () => ({ apiClient: { get: api.get } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showSuccess: api.showSuccess, showError: api.showError }) }))
vi.mock('@/utils/ipGeoLookup', () => ({ getEntry: vi.fn(() => ({ status: 'idle' })), fetchOne: vi.fn(), fetchBatch: vi.fn() }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k) })
}))

const row = {
  id: 42, source: 'usage', result: 2, switches: 1, request_id: 'req-1', upstream_request_id: 'up-1', gateway_request_id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  created_at: '2026-11-28T06:31:55Z', user_id: 5, user: { id: 5, email: 'a@example.com' }, api_key: { id: 1, name: 'prod' },
  model: 'claude-x', model_mapping_chain: 'claude-x→claude-x-stable→claude-x-2026', account: { id: 2, name: 'acc-2' }, group: { id: 3, name: 'Main' }, group_id: 3,
  input_tokens: 100, output_tokens: 20, cache_read_tokens: 50, cache_creation_tokens: null,
  actual_cost: 0.01, total_cost: 0.012, rate_multiplier: 1, account_rate_multiplier: 0.6, billing_mode: 'token',
  duration_ms: 2400, first_token_ms: 300, end_to_end_first_output_ms: 350, inbound_endpoint: '/v1/messages', upstream_endpoint: '/v1/messages',
  has_attempts: true, image_count: 0
}

const wrappers: VueWrapper[] = []
const mountDrawer = (r: unknown = row) => {
  const w = mount(UsageRequestDrawer, { props: { row: r as never, list: ['usage:41', 'usage:42', 'usage:43'], index: 1 }, attachTo: document.body })
  wrappers.push(w)
  return w
}
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  document.body.innerHTML = ''
  api.get.mockReset()
})

describe('UsageRequestDrawer', () => {
  // Round 18 (G1): the chain is the model's stages only; the account, its group and rate, the endpoints are key-values
  // of their own, and the identifiers list the e-mail, the user id and the user's state as three rows.
  it('draws the model chain in order, the account apart, and marks the subtotal when a token kind is missing', async () => {
    api.get.mockResolvedValue({ data: [] })
    mountDrawer()
    await flushPromises()
    const nodes = Array.from(document.querySelectorAll('.uq-node .uq-node__v')).map((n) => n.textContent)
    expect(nodes).toEqual(['claude-x', 'claude-x-stable', 'claude-x-2026'])
    expect(document.querySelector('[data-testid="usage-detail-account"] dd')?.textContent?.trim()).toBe('acc-2')
    expect(document.querySelector('[data-testid="usage-detail-group"] dt')?.textContent).toBe('admin.insight.usage.drawer.group')
    expect(document.querySelector('.uq-node__s')).toBeNull()
    expect(document.querySelector('[data-testid="usage-detail-user-id"] .uq-id__v')?.textContent).toBe(String(row.user_id))
    expect(document.querySelector('[data-testid="usage-detail-user-status"]')).not.toBeNull()
    expect(document.body.textContent).toContain('admin.insight.usage.drawer.subtotal:{"n":"170"}')
    expect(document.querySelector('.drawer__pos')?.textContent).toBe('2 / 3')
  })

  // R18 fix (R-logic #3): the user's real state — deleted when recorded, else the status the row carries (active,
  // disabled, any other value as it is), the empty mark when there is none; never "active" for everyone.
  it.each([
    [{ id: 5, email: 'a@example.com', status: 'active', deleted_at: null }, 'admin.usage.cols.userActive', false],
    [{ id: 5, email: 'a@example.com', status: 'disabled', deleted_at: null }, 'admin.usage.cols.userDisabled', true],
    [{ id: 5, email: 'a@example.com', status: 'disabled', deleted_at: '2026-11-01T00:00:00Z' }, 'admin.usage.userDeletedBadge', true],
    [{ id: 5, email: 'a@example.com', status: 'suspended' }, 'suspended', true],
    [{ id: 5, email: 'a@example.com' }, '—', false],
    [undefined, '—', false],
  ])('reads the user state of %o as %s', async (user, text, warn) => {
    api.get.mockResolvedValue({ data: [] })
    mountDrawer({ ...row, user })
    await flushPromises()
    const value = document.querySelector('[data-testid="usage-detail-user-status-value"]')!
    expect(value.textContent).toBe(text)
    expect(value.classList.contains('uq-warn')).toBe(warn)
  })

  it('looks the attempt chain up for a request that has one, at the row\'s time, and orders it by start', async () => {
    api.get.mockResolvedValue({
      data: [
        { attempt_id: 'b', account_id: 2, account_name: 'acc-2', started_at: '2026-11-28T06:31:56Z', ttfo_ms: 300, duration_ms: 1000, outcome: 1, error_class: null },
        { attempt_id: 'a', account_id: 1, account_name: 'acc-1', started_at: '2026-11-28T06:31:55Z', ttfo_ms: null, duration_ms: 500, outcome: 3, error_class: 'rate_limit' }
      ]
    })
    mountDrawer()
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith('/admin/usage/attempts', { params: { gateway_request_id: row.gateway_request_id, at: row.created_at } })
    const who = Array.from(document.querySelectorAll('[data-testid="attempt-account"]')).map((n) => n.textContent)
    expect(who).toEqual(['acc-1', 'acc-2'])
    expect(document.querySelector('.uq-wf__row[data-tone="err"]')).not.toBeNull()
    // the result a track of its own; its error class is its tip (G1: not appended to the account)
    const failed = document.querySelector('[data-testid="attempt-result"]') as HTMLElement
    expect(failed.getAttribute('title')).toBe('rate_limit')
    expect(failed.textContent).not.toContain('rate_limit')
  })

  it('asks for no attempts when the request has none, and says an unbilled request is unbilled', async () => {
    mountDrawer({ ...row, has_attempts: false, source: 'unbilled', actual_cost: null, result: 3 })
    await flushPromises()
    expect(api.get).not.toHaveBeenCalled()
    expect(document.querySelector('[data-testid="usage-detail-unbilled"]')?.textContent).toContain('usage.requestDetail.unbilled')
  })

  it('copies a request ID', async () => {
    api.get.mockResolvedValue({ data: [] })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
    mountDrawer()
    await flushPromises()
    ;(document.querySelector('[data-testid="usage-detail-request_id"] button') as HTMLButtonElement).click()
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('req-1')
  })

  // Round 19: touch detail actions provide the same filters as hover cell actions and close after applying.
  it('offers only-this actions for the filterable identity fields and emits the selected row', async () => {
    api.get.mockResolvedValue({ data: [] })
    const w = mount(UsageRequestDrawer, {
      props: {
        row: { ...row, account_id: 2, origin_group_id: 6, origin_group_name: 'Original' } as never,
        list: ['usage:42'],
        index: 0,
        picks: { user: { value: undefined }, account: { value: undefined }, model: { value: undefined }, group: { value: 3 } },
      },
      attachTo: document.body,
    })
    wrappers.push(w)
    await flushPromises()
    expect(Array.from(document.querySelectorAll('[data-pick]'), (b) => b.getAttribute('data-pick')).sort())
      .toEqual(['account', 'group', 'model', 'user'])
    expect(document.querySelector('[data-testid="usage-detail-group"] button')).toBeNull()
    expect(document.querySelector('[data-testid="usage-detail-fallback"] button')?.textContent).toBe('admin.usage.pick.clear')
    ;(document.querySelector('[data-pick="model"]') as HTMLButtonElement).click()
    expect(w.emitted('cellPick')).toEqual([['model', w.props('row')]])
    expect(w.emitted('close')).toHaveLength(1)
  })

  // Review item 21: a lookup that fails is not "expired"; expired only past the server's 7-day window.
  describe('attempt chain states', () => {
    const attemptsText = () => document.querySelector('[data-testid="usage-detail-attempts"]')!.textContent ?? ''
    afterEach(() => vi.useRealTimers())

    it('says a failed lookup failed and retries it, never calling it expired', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-11-28T08:00:00Z'))
      api.get.mockRejectedValueOnce({ status: 403 })
      mountDrawer()
      await flushPromises()
      expect(document.querySelector('[data-testid="usage-attempts-failed"]')).not.toBeNull()
      expect(attemptsText()).not.toContain('admin.insight.usage.drawer.attemptsExpired')
      api.get.mockResolvedValueOnce({ data: [{ attempt_id: 'a', account_id: 1, account_name: 'acc-1', started_at: '2026-11-28T06:31:55Z', ttfo_ms: null, duration_ms: 500, outcome: 1, error_class: null }] })
      ;(document.querySelector('[data-testid="usage-attempts-retry"]') as HTMLButtonElement).click()
      await flushPromises()
      expect(api.get).toHaveBeenCalledTimes(2)
      expect(document.querySelector('[data-testid="attempt-account"]')?.textContent).toBe('acc-1')
    })

    it('says a recent request has no samples, and an old one is past retention', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-11-28T08:00:00Z'))
      api.get.mockResolvedValue({ data: [] })
      mountDrawer()
      await flushPromises()
      expect(attemptsText()).toContain('admin.insight.usage.drawer.attemptsNone')
      wrappers.splice(0).forEach((w) => w.unmount())
      vi.setSystemTime(new Date('2026-12-08T08:00:00Z'))
      mountDrawer()
      await flushPromises()
      expect(attemptsText()).toContain('admin.insight.usage.drawer.attemptsExpired')
    })

    it('shows a loading line with a status role while the lookup is out', async () => {
      api.get.mockReturnValue(new Promise(() => {}))
      mountDrawer()
      await flushPromises()
      const p = document.querySelector('[data-testid="usage-detail-attempts"] [role="status"]')
      expect(p?.textContent).toBe('admin.insight.usage.kpi.loading')
    })
  })
})


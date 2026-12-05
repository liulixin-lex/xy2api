import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'

import AccountStatusCell from '../AccountStatusCell.vue'

// Round 20, decision 4: on a touch-primary device a tap on a status that has a tip shows the tip only (its node carries
// data-stop, which the accounts page's row click skips); a tap on a status without a tip opens the drawer as before.
// With a mouse nothing changes: hovering shows the tip, a click opens the drawer. The temporarily-unschedulable
// state's own button keeps its dialog.
const { coarse, showTipNow } = vi.hoisted(() => ({ coarse: { value: null as unknown as { value: boolean } }, showTipNow: vi.fn() }))
vi.mock('@/composables/usePointerCoarse', () => ({ usePointerCoarse: () => coarse.value }))
vi.mock('@/utils/tip', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/utils/tip')>()), showTipNow }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
}))

const later = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()
const cell = (patch: Record<string, unknown>, touch: boolean) => {
  coarse.value = ref(touch)
  const account = { id: 1, name: 'acc-1', status: 'active', schedulable: true, extra: {}, ...patch }
  return mount(AccountStatusCell, { attachTo: document.body, props: { account: account as never } })
}
afterEach(() => {
  showTipNow.mockReset()
  document.body.innerHTML = ''
})

describe('AccountStatusCell: a tap on a touch screen', () => {
  const withTip: Array<[string, Record<string, unknown>]> = [
    ['an error with its reason', { status: 'error', error_message: 'Upstream returned 401: invalid_api_key — the key was revoked' }],
    ['a rate limit with its countdown', { rate_limit_reset_at: later(30) }],
    ['a model rate limit', { extra: { model_rate_limits: { 'gpt-5': { rate_limit_reset_at: later(30) } } } }],
    ['a learned stream-only limit', { capability_learned: [{ protocol: 'openai', mode: 'stream_only', expires_at: later(60) }] }]
  ]
  for (const [what, patch] of withTip) {
    it(`shows the tip only for ${what}`, async () => {
      const w = cell(patch, true)
      const status = w.get('[data-test="account-status"]')
      expect(status.attributes('data-stop')).toBe('')
      await status.trigger('click')
      expect(showTipNow).toHaveBeenCalledWith(status.element)
      w.unmount()
    })
  }

  it('leaves a status without a tip to the row (the drawer opens as before)', async () => {
    const w = cell({}, true)
    const status = w.get('[data-test="account-status"]')
    expect(status.attributes('data-stop')).toBeUndefined()
    await status.trigger('click')
    expect(showTipNow).not.toHaveBeenCalled()
    w.unmount()
  })

  it('keeps the temporarily-unschedulable button on its dialog', async () => {
    const w = cell({ temp_unschedulable_until: later(10), temp_unschedulable_reason: 'too many 5xx' }, true)
    await w.get('button.account-status__label').trigger('click')
    expect(w.emitted('show-temp-unsched')).toHaveLength(1)
    expect(showTipNow).not.toHaveBeenCalled()
    // the rest of the status still shows the tip (reason, countdown)
    await w.get('[data-test="account-status"]').trigger('click')
    expect(showTipNow).toHaveBeenCalledTimes(1)
    w.unmount()
  })
})

describe('AccountStatusCell: with a mouse', () => {
  it('changes nothing: no data-stop, a click goes to the row', async () => {
    const w = cell({ status: 'error', error_message: 'Upstream returned 401' }, false)
    const status = w.get('[data-test="account-status"]')
    expect(status.attributes('data-stop')).toBeUndefined()
    await status.trigger('click')
    expect(showTipNow).not.toHaveBeenCalled()
    w.unmount()
  })
})

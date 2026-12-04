import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import UpstreamBillingRateCell from '../UpstreamBillingRateCell.vue'
import { formatShortTime } from '@/components/admin/account/table/accountTime'
import type { Account } from '@/types'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}:${Object.values(params).join(',')}` : key
    })
  }
})

const makeAccount = (overrides: Partial<Account> = {}): Account => ({
  id: 1,
  name: 'upstream',
  platform: 'openai',
  type: 'apikey',
  proxy_id: null,
  concurrency: 1,
  priority: 1,
  status: 'active',
  error_message: null,
  last_used_at: null,
  expires_at: null,
  auto_pause_on_expired: false,
  created_at: '2026-07-13T00:00:00Z',
  updated_at: '2026-07-13T00:00:00Z',
  schedulable: true,
  rate_limited_at: null,
  rate_limit_reset_at: null,
  overload_until: null,
  temp_unschedulable_until: null,
  temp_unschedulable_reason: null,
  session_window_start: null,
  session_window_end: null,
  session_window_status: null,
  ...overrides
})

const billingData = {
  object: 'sub2api.key_billing' as const,
  schema_version: 1 as const,
  billing_scope: 'token' as const,
  group_rate_multiplier: 0.8,
  resolved_rate_multiplier: 0.6,
  peak_rate_enabled: true,
  peak_start: '09:00',
  peak_end: '18:00',
  peak_rate_multiplier: 1.5,
  applied_peak_multiplier: 1.5,
  effective_rate_multiplier: 0.9,
  timezone: 'Asia/Shanghai',
  observed_at: '2026-07-13T00:00:00Z'
}

/** The value's plain tip as hovering shows it, line by line. */
const tipLines = (el: Element) => {
  el.dispatchEvent(new Event('mouseenter'))
  vi.advanceTimersByTime(400)
  const tip = document.getElementById('sq-tip')
  const text = tip && !tip.hidden ? tip.textContent ?? '' : ''
  el.dispatchEvent(new Event('mouseleave'))
  return text.split('\n')
}

describe('UpstreamBillingRateCell', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-13T00:30:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('recomputes the current effective rate and keeps the icon-only probe action', async () => {
    const wrapper = mount(UpstreamBillingRateCell, {
      props: {
        account: makeAccount({
          extra: {
            upstream_billing_probe_enabled: true,
            upstream_billing_probe: {
              status: 'ok',
              data: billingData,
              received_at: '2026-07-13T00:00:00Z',
              fresh_until: '2026-07-14T00:00:00Z',
              last_attempt_at: '2026-07-13T00:00:00Z',
              next_probe_at: '2026-07-13T00:30:00Z'
            }
          }
        }),
        now: Date.now()
      }
    })

    const rate = wrapper.get('[data-testid="upstream-billing-rate"]')
    expect(rate.classes()).toContain('rate-t2')
    expect(rate.classes()).not.toContain('ratio__v--plain')
    expect(wrapper.text()).toContain('0.6x')
    await wrapper.setProps({ now: Date.parse('2026-07-13T01:00:00Z') })
    expect(wrapper.text()).toContain('0.9x')
    await wrapper.setProps({ now: Date.parse('2026-07-13T10:00:00Z') })
    expect(wrapper.text()).toContain('0.6x')
    expect(wrapper.text()).not.toContain('admin.accounts.upstreamBilling.latest')
    expect(wrapper.get('[data-testid="upstream-billing-probe"]').text()).toBe('')
    expect(wrapper.get('[data-testid="upstream-billing-probe"]').attributes('aria-label')).toBe(
      'admin.accounts.upstreamBilling.manualProbe'
    )
  })

  it('uses retained failed data only while it is still fresh', async () => {
    const account = makeAccount({
      extra: {
        upstream_billing_probe: {
          status: 'ok',
          data: billingData,
          received_at: '2026-07-12T22:00:00Z',
          fresh_until: '2026-07-12T23:00:00Z',
          last_attempt_at: '2026-07-12T22:00:00Z',
          next_probe_at: '2026-07-12T22:30:00Z'
        }
      }
    })
    const wrapper = mount(UpstreamBillingRateCell, { props: { account, now: Date.now() } })
    // Stale (spec 4.5, 7e-10): the value by the same rule as a fresh one (the rate in force now), greyed; no "expired" word.
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('0.6x')
    expect(wrapper.classes()).toContain('ratio--stale')
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').classes()).toContain('ratio__v--plain')

    await wrapper.setProps({
      account: makeAccount({
        extra: {
          upstream_billing_probe: {
            status: 'failed',
            data: billingData,
            received_at: '2026-07-13T00:00:00Z',
            fresh_until: '2026-07-13T01:00:00Z',
            last_attempt_at: '2026-07-13T00:00:00Z',
            next_probe_at: '2026-07-13T01:00:00Z',
            last_error: 'http_error'
          }
        }
      })
    })
    expect(wrapper.text()).toContain('0.6x')
    expect(wrapper.classes()).not.toContain('ratio--stale')
    expect(wrapper.text()).not.toContain('admin.accounts.upstreamBilling.failed')

    await wrapper.setProps({ now: Date.parse('2026-07-13T01:00:00Z') })
    expect(wrapper.text()).toContain('0.9x')
    expect(wrapper.text()).not.toContain('admin.accounts.upstreamBilling.stale')

    await wrapper.setProps({ now: Date.parse('2026-07-13T01:00:00.001Z') })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('0.9x')
    expect(wrapper.classes()).toContain('ratio--stale')

    await wrapper.setProps({
      now: Date.now(),
      account: makeAccount({
        extra: {
          upstream_billing_probe: {
            status: 'failed',
            data: billingData,
            received_at: '2026-07-12T22:00:00Z',
            fresh_until: '2026-07-12T23:00:00Z',
            last_attempt_at: '2026-07-13T00:00:00Z',
            next_probe_at: '2026-07-13T01:00:00Z',
            last_error: 'http_error'
          }
        }
      })
    })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('0.6x')
    expect(wrapper.classes()).toContain('ratio--stale')
  })

  // Mobile list plan: touch has no hover, so a tap on the value shows the same tip at once (the old card's notes).
  it('shows the tip at once on a tap: when a stale probe last succeeded and why it failed', async () => {
    const wrapper = mount(UpstreamBillingRateCell, {
      attachTo: document.body,
      props: {
        now: Date.now(),
        account: makeAccount({
          extra: {
            upstream_billing_probe_enabled: true,
            upstream_billing_probe: {
              status: 'failed',
              last_error: 'timeout',
              data: billingData,
              received_at: '2026-07-12T22:00:00Z',
              fresh_until: '2026-07-12T23:00:00Z',
              last_attempt_at: '2026-07-13T00:20:00Z',
              next_probe_at: '2026-07-13T01:00:00Z'
            }
          }
        })
      }
    })
    await wrapper.get('[data-testid="upstream-billing-rate"]').trigger('click')
    const tip = document.querySelector('[role="tooltip"]')!.textContent ?? ''
    expect(tip).toContain('admin.accounts.upstreamBilling.lastDetectedAt:')
    expect(tip).toContain('admin.accounts.table.ratioFailure:')
    wrapper.unmount()
  })

  // 7i-6: information only, so the app's plain tip; failures in words; times as the tip cards give them (12.12-13).
  it('tells a stale snapshot, the next probe and both probe switches in the plain tip', async () => {
    const wrapper = mount(UpstreamBillingRateCell, {
      attachTo: document.body,
      props: {
        account: makeAccount({
          extra: {
            upstream_billing_probe_enabled: true,
            upstream_billing_probe: {
              status: 'ok',
              data: billingData,
              received_at: '2026-07-12T22:00:00Z',
              fresh_until: '2026-07-12T23:00:00Z',
              last_attempt_at: '2026-07-12T22:00:00Z',
              next_probe_at: '2026-07-13T01:00:00Z'
            }
          }
        }),
        now: Date.now()
      }
    })
    const lines = tipLines(wrapper.get('[data-testid="upstream-billing-rate"]').element)
    expect(lines.slice(0, 3)).toEqual([
      'admin.accounts.upstreamBilling.lastDetectedRate:0.6',
      `admin.accounts.upstreamBilling.lastDetectedAt:${formatShortTime('2026-07-12T22:00:00Z')}`,
      'admin.accounts.upstreamBilling.elapsedSince:admin.accounts.upstreamBilling.hoursAgo:2'
    ])
    expect(lines.join('\n')).not.toMatch(/AM|PM/)
    expect(lines.slice(3)).toEqual([
      `admin.accounts.upstreamBilling.nextProbeAt:${formatShortTime('2026-07-13T01:00:00Z')}`,
      'admin.accounts.upstreamBilling.accountProbeStateadmin.accounts.upstreamBilling.enabled'
    ])

    await wrapper.setProps({ globalProbeEnabled: false })
    expect(tipLines(wrapper.get('[data-testid="upstream-billing-rate"]').element).slice(-2)).toEqual([
      'admin.accounts.upstreamBilling.accountProbeStateadmin.accounts.upstreamBilling.enabled',
      'admin.accounts.upstreamBilling.globalProbeStateadmin.accounts.upstreamBilling.disabled'
    ])
    wrapper.unmount()
  })

  it.each([
    ['http_error', 503, 'admin.accounts.table.ratioFailure:HTTP 503'],
    ['invalid_response', 200, 'admin.accounts.table.ratioFailure:admin.accounts.upstreamBilling.failures.withStatus:admin.accounts.upstreamBilling.failures.invalid_response,200'],
    ['request_failed', 0, 'admin.accounts.table.ratioFailure:admin.accounts.upstreamBilling.failures.request_failed'],
    ['something_new', 0, 'admin.accounts.table.ratioFailure:admin.accounts.upstreamBilling.failures.other']
  ])('words the failure %s (HTTP %s) instead of showing its code', (code, status, line) => {
    const wrapper = mount(UpstreamBillingRateCell, {
      attachTo: document.body,
      props: {
        now: Date.now(),
        account: makeAccount({
          extra: {
            upstream_billing_probe: {
              status: 'failed',
              last_error: code,
              http_status: status,
              last_attempt_at: '2026-07-13T00:20:00Z',
              next_probe_at: '2026-07-13T01:00:00Z'
            }
          }
        })
      }
    })
    expect(tipLines(wrapper.get('[data-testid="upstream-billing-rate"]').element)).toContain(line)
    wrapper.unmount()
  })

  it('emits manual probe commands only for eligible accounts', async () => {
    const wrapper = mount(UpstreamBillingRateCell, {
      props: { account: makeAccount(), now: Date.now() }
    })
    await wrapper.get('[data-testid="upstream-billing-probe"]').trigger('click')
    expect(wrapper.emitted('probe')).toHaveLength(1)

    // 探测已放宽到全部 API-key 平台：grok API-key 账号同样可探测。
    await wrapper.setProps({ account: makeAccount({ platform: 'grok' }) })
    await wrapper.get('[data-testid="upstream-billing-probe"]').trigger('click')
    expect(wrapper.emitted('probe')).toHaveLength(2)

    await wrapper.setProps({ account: makeAccount({ type: 'oauth' }) })
    expect(wrapper.findAll('button')).toHaveLength(0)
    expect(wrapper.text()).toBe('—')
  })

  it('shows a successful snapshot\'s rate fresh and stale alike, whatever fields it carries (7e-10)', async () => {
    // The shape the acceptance data had: no peak flag, another scope; the probe's rate is still a rate.
    const seeded = (fresh: boolean) => makeAccount({
      extra: {
        upstream_billing_probe: {
          status: 'ok',
          data: { object: 'billing_rate', schema_version: 1, billing_scope: 'api_key', group_rate_multiplier: 1.2, resolved_rate_multiplier: 1.2, effective_rate_multiplier: 1.2, observed_at: '2026-07-13T00:00:00Z' } as never,
          received_at: '2026-07-13T00:00:00Z',
          fresh_until: fresh ? '2026-07-13T04:00:00Z' : '2026-07-13T00:10:00Z',
          last_attempt_at: '2026-07-13T00:00:00Z',
          next_probe_at: '2026-07-20T00:00:00Z'
        }
      }
    })
    const wrapper = mount(UpstreamBillingRateCell, { props: { account: seeded(true), now: Date.now() } })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('1.2x')
    expect(wrapper.classes()).not.toContain('ratio--stale')

    await wrapper.setProps({ account: seeded(false) })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('1.2x')
    expect(wrapper.classes()).toContain('ratio--stale')
  })

  it('fails neutral for malformed data and timestamps', async () => {
    const malformedAccount = (
      dataOverrides: Partial<typeof billingData> = {},
      snapshotOverrides: Record<string, unknown> = {}
    ) => makeAccount({
      extra: {
        upstream_billing_probe: {
          status: 'ok',
          data: { ...billingData, ...dataOverrides },
          received_at: '2026-07-13T00:00:00Z',
          fresh_until: '2026-07-13T01:00:00Z',
          last_attempt_at: '2026-07-13T00:00:00Z',
          next_probe_at: '2026-07-13T01:00:00Z',
          ...snapshotOverrides
        }
      }
    })
    const wrapper = mount(UpstreamBillingRateCell, {
      props: {
        account: malformedAccount({
          resolved_rate_multiplier: -1,
          peak_rate_enabled: false,
          effective_rate_multiplier: -1
        }),
        now: Date.now()
      }
    })

    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('—')
    await wrapper.setProps({ account: malformedAccount({ billing_scope: 'request' as 'token' }) })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('0.9x')
    await wrapper.setProps({ account: malformedAccount({}, { received_at: 'not-a-time' }) })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('0.6x')
    await wrapper.setProps({ account: malformedAccount({}, { received_at: '2026-07-13T00:31:00Z' }) })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('0.6x')
    await wrapper.setProps({ account: malformedAccount({}, { received_at: '2026-07-13T00:36:00Z' }) })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('0.6x')
    await wrapper.setProps({ account: malformedAccount({}, { fresh_until: '2026-07-12T23:59:00Z' }) })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('0.6x')

    await wrapper.setProps({
      account: makeAccount({
        extra: {
          upstream_billing_probe: {
            status: 'failed',
            last_attempt_at: '2026-07-13T00:00:00Z',
            next_probe_at: '2026-07-13T01:00:00Z',
            last_error: 'network_error'
          }
        }
      })
    })
    // A probe that never succeeded has no value to keep: a dash, the failure is in the tip.
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe('—')
    expect(wrapper.text()).not.toContain('admin.accounts.upstreamBilling.stale')
  })

  it('uses unsupported as the primary tooltip trigger without a dash', () => {
    const wrapper = mount(UpstreamBillingRateCell, {
      props: {
        account: makeAccount({
          extra: {
            upstream_billing_probe: {
              status: 'unsupported',
              last_attempt_at: '2026-07-13T00:00:00Z',
              next_probe_at: '2026-07-13T00:30:00Z',
              last_error: 'unsupported'
            }
          }
        }),
        now: Date.now()
      }
    })

    expect(wrapper.get('[data-testid="upstream-billing-rate"]').text()).toBe(
      'admin.accounts.upstreamBilling.unsupported'
    )
    expect(wrapper.text()).not.toContain('-admin.accounts.upstreamBilling.unsupported')
  })

  // Round 10: the rate in force in its tier's colour (utils/rateTier.ts), under 1× green, over 1× amber; a stale one
  // stays faint, without a tier.
  it('colours the rate in force by its band (round 11: five bands), a stale one not', async () => {
    const probe = (resolved: number) => ({
      upstream_billing_probe_enabled: true,
      upstream_billing_probe: {
        status: 'ok',
        data: { ...billingData, peak_rate_enabled: false, resolved_rate_multiplier: resolved, effective_rate_multiplier: resolved },
        received_at: '2026-07-13T00:00:00Z',
        fresh_until: '2026-07-14T00:00:00Z',
        last_attempt_at: '2026-07-13T00:00:00Z',
        next_probe_at: '2026-07-13T00:30:00Z'
      }
    })
    const wrapper = mount(UpstreamBillingRateCell, { props: { account: makeAccount({ extra: probe(0.6) }), now: Date.now() } })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').classes()).toContain('rate-t2')
    await wrapper.setProps({ account: makeAccount({ extra: probe(1.5) }) })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').classes()).toContain('rate-t5')
    await wrapper.setProps({ now: Date.parse('2026-07-15T00:00:00Z') })
    expect(wrapper.get('[data-testid="upstream-billing-rate"]').classes()).not.toContain('rate-t5')
  })
})

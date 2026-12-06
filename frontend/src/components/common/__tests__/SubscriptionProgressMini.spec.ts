import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SubscriptionProgressMini from '../SubscriptionProgressMini.vue'
const store = vi.hoisted(() => ({ activeSubscriptions: [] as unknown[], hasActiveSubscriptions: true, fetchActiveSubscriptions: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/stores', () => ({ useSubscriptionStore: () => store, useAuthStore: () => ({ user: { id: 1 } }) }))
vi.mock('@/utils/featureFlags', () => ({ FeatureFlags: { subscription: 'subscription' }, isFeatureFlagEnabled: () => true }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
enableAutoUnmount(afterEach)
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 8, 22, 12)) })
afterEach(() => vi.useRealTimers())
describe('subscription expiry calendar labels', () => {
  it.each([
    [new Date(2026, 8, 22, 18), 'expiresToday'],
    [new Date(2026, 8, 23, 18), 'expiresTomorrow'],
    [new Date(2026, 8, 22, 12), 'expired'],
    [new Date(2026, 8, 25, 12), 'daysRemaining'],
  ])('labels %s as %s', async (expires, label) => {
    store.activeSubscriptions = [{ id: 1, group_id: 1, expires_at: expires.toISOString(), group: { name: 'Plan' } }]
    const w = mount(SubscriptionProgressMini, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: true } } })
    await w.get('button').trigger('click')
    // Round 18 (G6): the panel is teleported to <body>.
    expect(document.body.querySelector('[data-test="sub-mini-panel"]')?.textContent).toContain('subscriptionProgress.' + label)
  })
})

// Round 18 (G6): the panel is placed in the viewport by its button: its right edge on the button's, shifted inside the
// screen, below the button or above it when the room below is short (until round 18: absolute right-0 under the button,
// so a button less than 340px from the left edge pushed the panel off the screen).
describe('subscription panel placement', () => {
  const rect = (left: number, top: number) => () => ({ left, top, right: left + 60, bottom: top + 32, width: 60, height: 32, x: left, y: top, toJSON: () => ({}) }) as DOMRect
  const openAt = async (left: number, top: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    store.activeSubscriptions = [{ id: 1, group_id: 1, expires_at: new Date(2026, 9, 22).toISOString(), group: { name: 'Plan' } }]
    const w = mount(SubscriptionProgressMini, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: true } } })
    w.get('button').element.getBoundingClientRect = rect(left, top)
    await w.get('button').trigger('click')
    return Object.assign(document.body.querySelector<HTMLElement>('[data-test="sub-mini-panel"]')!, { unmount: () => w.unmount() })
  }

  it('lives in <body>, fixed, its right edge on the button’s and above the floating bar', async () => {
    const panel = await openAt(1000, 10)
    expect(panel.parentElement).toBe(document.body)
    expect(panel.classList.contains('fixed')).toBe(true)
    expect(panel.style.left).toBe(`${1060 - 340}px`)
    expect(panel.style.width).toBe('340px')
    expect(panel.style.top).toBe(`${10 + 32 + 8}px`)
    expect(panel.style.zIndex).toBe('var(--z-pop, 80)')
  })

  it('shifts inside the screen near its left edge and opens above near the bottom', async () => {
    const near = await openAt(100, 10)
    expect(near.style.left).toBe('8px')
    near.unmount()
    const low = await openAt(1000, 740)
    expect(low.style.top).toBe('')
    expect(low.style.bottom).toBe(`${800 - 740 + 8}px`)
    expect(low.classList.contains('is-above')).toBe(true)
  })
})

// Fix pass (R-logic #16): the teleported panel is reachable from the keyboard and gives the focus back.
describe('subscription panel keyboard', () => {
  const open = async () => {
    store.activeSubscriptions = [{ id: 1, group_id: 1, expires_at: new Date(2026, 9, 22).toISOString(), group: { name: 'Plan' } }]
    const w = mount(SubscriptionProgressMini, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: { template: '<a href="/subscriptions"><slot /></a>' } } } })
    const button = w.get('button')
    expect(button.attributes('aria-expanded')).toBe('false')
    ;(button.element as HTMLElement).focus()
    // Enter on a button: a click with no pointer (detail 0).
    button.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    await vi.runAllTimersAsync()
    const panel = document.body.querySelector<HTMLElement>('[data-test="sub-mini-panel"]')!
    return { w, button, panel }
  }

  it('moves the focus into the panel on a keyboard open and marks the button expanded', async () => {
    const { button, panel } = await open()
    expect(button.attributes('aria-expanded')).toBe('true')
    expect(button.attributes('aria-controls')).toBe(panel.id)
    expect(document.activeElement).toBe(panel.querySelector('a'))
  })

  it('returns the focus to the button on Escape and on Shift+Tab out of the panel', async () => {
    const first = await open()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.runAllTimersAsync()
    expect(document.activeElement).toBe(first.button.element)
    expect(first.button.attributes('aria-expanded')).toBe('false')
    first.w.unmount()
    const second = await open()
    second.panel.querySelector('a')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }))
    await vi.runAllTimersAsync()
    expect(document.activeElement).toBe(second.button.element)
    expect(document.body.querySelector('[data-test="sub-mini-panel"]')).toBeNull()
  })

  it('keeps the focus where it is on a pointer open', async () => {
    store.activeSubscriptions = [{ id: 1, group_id: 1, expires_at: new Date(2026, 9, 22).toISOString(), group: { name: 'Plan' } }]
    const w = mount(SubscriptionProgressMini, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: { template: '<a href="/subscriptions"><slot /></a>' } } } })
    ;(w.get('button').element as HTMLElement).focus()
    w.get('button').element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await vi.runAllTimersAsync()
    expect(document.activeElement).toBe(w.get('button').element)
  })
})

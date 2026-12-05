import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import SubscriptionProgressMini from '../SubscriptionProgressMini.vue'
import { useSubscriptionStore } from '@/stores/subscriptions'
import { recallShellAnswers, rememberShellAnswers, resetShellAnswersCache } from '@/components/layout/shellMemory'
import type { UserSubscription } from '@/types'

// Round 20 review #1 and #10: the badge, its rows and what it remembers belong to the signed-in user. A direct switch to
// another user (another tab signs in as them, and this tab's user refresh brings their id) keeps the app signed in.
const getActive = vi.hoisted(() => vi.fn())
const auth = vi.hoisted(() => ({ value: null as null | { isAuthenticated: boolean; user: { id: number } | null } }))
vi.mock('@/api/subscriptions', () => ({ default: { getActiveSubscriptions: getActive } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth.value }))
vi.mock('@/stores', async () => {
  const { useSubscriptionStore } = await import('@/stores/subscriptions')
  return { useSubscriptionStore, useAuthStore: () => auth.value }
})
vi.mock('@/utils/featureFlags', () => ({ FeatureFlags: { subscription: 'subscription' }, isFeatureFlagEnabled: () => true }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
enableAutoUnmount(afterEach)

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
  return { promise, resolve, reject }
}

const plan = (id: number, used = 1, limit = 10) =>
  ({
    id,
    group_id: id,
    expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
    group: { name: `Plan ${id}`, daily_limit_usd: limit },
    daily_usage_usd: used
  }) as unknown as UserSubscription

const mountBadge = () => mount(SubscriptionProgressMini, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: true } } })
const panel = () => document.body.querySelector('[data-test="sub-mini-panel"]')
const switchTo = (id: number) => {
  auth.value!.user = { id }
}

beforeEach(() => {
  setActivePinia(createPinia())
  getActive.mockReset()
  localStorage.clear()
  resetShellAnswersCache()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  auth.value = reactive({ isAuthenticated: true, user: { id: 7 } })
})
afterEach(() => {
  useSubscriptionStore().stopPolling()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe("the subscription badge never shows or remembers another user's subscriptions", () => {
  it("drops user 7's answer that arrives after user 8 became current, then shows and remembers user 8's", async () => {
    const store = useSubscriptionStore()
    store.startPolling() // the app keeps the subscriptions in step (App.vue)
    const seven = deferred<UserSubscription[]>()
    const eight = deferred<UserSubscription[]>()
    getActive.mockReturnValueOnce(seven.promise).mockReturnValueOnce(eight.promise)
    const w = mountBadge()
    expect(getActive).toHaveBeenCalledTimes(1)

    switchTo(8)
    await nextTick()
    // the new user's request goes out without anything else asking
    expect(getActive).toHaveBeenCalledTimes(2)
    seven.resolve([plan(1), plan(2), plan(3, 9.5)])
    await flushPromises()
    expect(store.activeSubscriptions).toEqual([])
    expect(w.find('button').exists()).toBe(false)
    expect(recallShellAnswers(8)).toBeNull()
    expect(recallShellAnswers(7)).toBeNull()

    eight.resolve([plan(4)])
    await flushPromises()
    expect(store.owner).toBe(8)
    expect(w.get('.sub-mini-count').text()).toBe('1')
    expect(recallShellAnswers(8)).toEqual({ sub: { count: 1, tones: ['ok'] } })
    expect(recallShellAnswers(7)).toBeNull()
  })

  it("clears user 7's badge at once on the switch, and closes its open panel", async () => {
    const store = useSubscriptionStore()
    store.startPolling()
    getActive.mockResolvedValueOnce([plan(1), plan(2)])
    const w = mountBadge()
    await flushPromises()
    expect(w.get('.sub-mini-count').text()).toBe('2')
    await w.get('button').trigger('click')
    expect(panel()).not.toBeNull()

    const eight = deferred<UserSubscription[]>()
    getActive.mockReturnValueOnce(eight.promise)
    switchTo(8)
    // synchronously: nothing reads user 7's rows any more
    expect(store.activeSubscriptions).toEqual([])
    expect(store.loaded).toBe(false)
    await nextTick()
    expect(w.find('button').exists()).toBe(false)
    expect(panel()).toBeNull()
    eight.resolve([])
    await flushPromises()
    expect(w.find('button').exists()).toBe(false)
    expect(recallShellAnswers(8)).toEqual({ sub: null })
    expect(recallShellAnswers(7)).toEqual({ sub: { count: 2, tones: ['ok', 'ok'] } })
  })
})

describe('a click on the remembered badge that waits for the subscriptions', () => {
  async function waitingClick() {
    rememberShellAnswers(7, { sub: { count: 1, tones: ['ok'] } })
    const reply = deferred<UserSubscription[]>()
    getActive.mockReturnValueOnce(reply.promise)
    const w = mountBadge()
    const trigger = w.get('button').element as HTMLButtonElement
    trigger.focus()
    // Enter on the focused button: a click without a pointer (detail 0)
    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    await nextTick()
    expect(panel()).toBeNull()
    return { w, trigger, reply }
  }

  it('opens once they are in, and moves the focus into the panel (the control case)', async () => {
    const { reply } = await waitingClick()
    reply.resolve([plan(1)])
    await flushPromises()
    expect(panel()).not.toBeNull()
    expect(panel()!.contains(document.activeElement)).toBe(true)
  })

  it('is cancelled by Escape', async () => {
    const { trigger, reply } = await waitingClick()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    reply.resolve([plan(1)])
    await flushPromises()
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('is cancelled when the focus leaves the button', async () => {
    const { reply } = await waitingClick()
    const elsewhere = document.createElement('button')
    document.body.appendChild(elsewhere)
    elsewhere.focus()
    reply.resolve([plan(1)])
    await flushPromises()
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(elsewhere)
  })

  it('is cancelled by another user', async () => {
    const { reply } = await waitingClick()
    getActive.mockResolvedValueOnce([plan(2)])
    switchTo(8)
    reply.resolve([plan(1)])
    await flushPromises()
    await useSubscriptionStore().fetchActiveSubscriptions()
    await flushPromises()
    expect(useSubscriptionStore().activeSubscriptions).toHaveLength(1)
    expect(panel()).toBeNull()
  })
})

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, reactive } from 'vue'
import SubscriptionProgressMini from '../SubscriptionProgressMini.vue'
import { recallShellAnswers, rememberShellAnswers, resetShellAnswersCache } from '@/components/layout/shellMemory'

// Round 20 (review p2 §3.2, option 甲): the top bar's subscription badge showed only once the subscriptions were in and
// pushed the tools 65px aside. Until this visit's answer is in, it draws what this browser last drew for this user.
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
  return { promise, resolve, reject }
}

type Sub = { id: number; group_id: number; expires_at: string; group: Record<string, unknown>; daily_usage_usd?: number }
const state = vi.hoisted(() => ({ store: null as null | Record<string, unknown>, auth: null as null | { user: { id: number } | null } }))
vi.mock('@/stores', () => ({ useSubscriptionStore: () => state.store, useAuthStore: () => state.auth }))
vi.mock('@/utils/featureFlags', () => ({ FeatureFlags: { subscription: 'subscription' }, isFeatureFlagEnabled: () => true }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
enableAutoUnmount(afterEach)

/** A store whose request is answered by the test */
function makeStore() {
  let reply = deferred<Sub[]>()
  const store = reactive({
    activeSubscriptions: [] as Sub[],
    /** the user the rows belong to (the real store binds it to the signed-in user) */
    owner: null as number | null,
    loaded: false,
    loading: true,
    hasActiveSubscriptions: computed((): boolean => store.activeSubscriptions.length > 0),
    fetchActiveSubscriptions: vi.fn(() => reply.promise),
    answer(subs: Sub[]) {
      store.owner = state.auth?.user?.id ?? null
      store.activeSubscriptions = subs
      store.loaded = true
      store.loading = false
      reply.resolve(subs)
    },
    fail() {
      store.loading = false
      reply.reject(new Error('offline'))
      reply = deferred<Sub[]>()
    }
  })
  return store
}

const plan = (id: number, used: number, limit = 10): Sub => ({
  id,
  group_id: id,
  expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
  group: { name: `Plan ${id}`, daily_limit_usd: limit },
  daily_usage_usd: used
})

const mountBadge = () => mount(SubscriptionProgressMini, { attachTo: document.body, global: { stubs: { Icon: true, RouterLink: true } } })
const dots = (w: ReturnType<typeof mountBadge>) => w.findAll('.rounded-full').map((d) => d.classes().find((c) => c.startsWith('bg-')))

beforeEach(() => {
  localStorage.clear()
  resetShellAnswersCache()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  state.auth = reactive({ user: { id: 7 } })
})
afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('the subscription badge on a repeat visit', () => {
  it('draws the remembered dots and count at once; the same live answer changes nothing', async () => {
    rememberShellAnswers(7, { sub: { count: 2, tones: ['warn', 'ok'] } })
    const store = makeStore()
    state.store = store
    const w = mountBadge()
    expect(w.find('button').exists()).toBe(true)
    expect(dots(w)).toEqual(['bg-[var(--warn)]', 'bg-[var(--ok)]'])
    expect(w.get('.sub-mini-count').text()).toBe('2')
    const before = w.html()
    store.answer([plan(1, 1), plan(2, 8)])
    await flushPromises()
    expect(w.html()).toBe(before)
  })

  it('changes only where the live answer differs', async () => {
    rememberShellAnswers(7, { sub: { count: 1, tones: ['ok'] } })
    const store = makeStore()
    state.store = store
    const w = mountBadge()
    expect(w.get('.sub-mini-count').text()).toBe('1')
    store.answer([plan(1, 9.5), plan(2, 1)])
    await flushPromises()
    expect(dots(w)).toEqual(['bg-[var(--err)]', 'bg-[var(--ok)]'])
    expect(w.get('.sub-mini-count').text()).toBe('2')
    expect(recallShellAnswers(7)).toEqual({ sub: { count: 2, tones: ['err', 'ok'] } })
  })

  it('goes when the live answer is "no subscription", and remembers that', async () => {
    rememberShellAnswers(7, { sub: { count: 1, tones: ['ok'] } })
    const store = makeStore()
    state.store = store
    const w = mountBadge()
    expect(w.find('button').exists()).toBe(true)
    store.answer([])
    await flushPromises()
    expect(w.find('button').exists()).toBe(false)
    expect(recallShellAnswers(7)).toEqual({ sub: null })
  })

  it('draws as before when the request ends without an answer', async () => {
    rememberShellAnswers(7, { sub: { count: 1, tones: ['ok'] } })
    const store = makeStore()
    state.store = store
    const w = mountBadge()
    expect(w.find('button').exists()).toBe(true)
    store.fail()
    await flushPromises()
    expect(w.find('button').exists()).toBe(false)
  })

  it("draws as before on a first visit, and never another user's badge", async () => {
    rememberShellAnswers(8, { sub: { count: 3, tones: ['ok', 'ok', 'ok'] } })
    const store = makeStore()
    state.store = store
    const w = mountBadge()
    expect(w.find('button').exists()).toBe(false)
    store.answer([plan(1, 1)])
    await flushPromises()
    expect(w.get('.sub-mini-count').text()).toBe('1')
    expect(recallShellAnswers(7)).toEqual({ sub: { count: 1, tones: ['ok'] } })

    state.auth = reactive({ user: null })
    const signedOut = mountBadge()
    expect(signedOut.find('button').exists()).toBe(store.activeSubscriptions.length > 0)
  })

  it('opens its panel on a click before the answer once the subscriptions are in', async () => {
    rememberShellAnswers(7, { sub: { count: 1, tones: ['ok'] } })
    const store = makeStore()
    state.store = store
    const w = mountBadge()
    await w.get('button').trigger('click')
    expect(document.body.querySelector('[data-test="sub-mini-panel"]')).toBeNull()
    store.answer([plan(1, 1)])
    await flushPromises()
    const panel = document.body.querySelector('[data-test="sub-mini-panel"]')
    expect(panel?.textContent).toContain('Plan 1')
  })
})

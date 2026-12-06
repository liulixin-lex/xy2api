/**
 * Subscription Store
 * Global state management for user subscriptions with caching and deduplication
 */

import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import subscriptionsAPI from '@/api/subscriptions'
import type { UserSubscription } from '@/types'
import { useAuthStore } from './auth'

// Cache TTL: 60 seconds
const CACHE_TTL_MS = 60_000

// Request generation counter to invalidate stale in-flight responses
let requestGeneration = 0

export const useSubscriptionStore = defineStore('subscriptions', () => {
  const authStore = useAuthStore()

  // State
  const activeSubscriptions = ref<UserSubscription[]>([])
  const loading = ref(false)
  const loaded = ref(false)
  const lastFetchedAt = ref<number | null>(null)
  /**
   * Round 20 (review #1): the signed-in user the rows, and the request in flight, belong to (null: signed out). Another
   * user's subscriptions are never theirs: a direct switch (another tab signs in as someone else, and this tab's user
   * refresh brings their id) keeps the app signed in, so the rows, the cache and the request in flight go with the id.
   */
  const owner = ref<number | null>(null)
  const viewer = (): number | null => (authStore?.isAuthenticated ? authStore.user?.id ?? null : null)

  // In-flight request deduplication
  let activePromise: Promise<UserSubscription[]> | null = null

  // Auto-refresh interval
  let pollerInterval: ReturnType<typeof setInterval> | null = null

  // Computed
  const hasActiveSubscriptions = computed(() => activeSubscriptions.value.length > 0)

  /** Drop the rows, the cache and the request in flight (its answer is then ignored). */
  function invalidate() {
    requestGeneration++
    activePromise = null
    loading.value = false
    activeSubscriptions.value = []
    loaded.value = false
    lastFetchedAt.value = null
  }

  /** The rows from here on are `id`'s: another user's are dropped at once. */
  function bindOwner(id: number | null) {
    if (owner.value === id) return
    invalidate()
    owner.value = id
  }

  // At once (sync): nothing reads the previous user's rows after their id has gone.
  watch(viewer, bindOwner, { flush: 'sync' })
  // Then, while the app keeps the subscriptions in step (polling, App.vue), ask for the new user's. Not in the sync step:
  // a sign-in sets the user before it stores the new token the request goes out with.
  watch(viewer, (id, previous) => {
    if (id == null || previous == null || !pollerInterval) return
    fetchActiveSubscriptions().catch((error) => {
      console.error('Failed to fetch active subscriptions:', error)
    })
  })

  /**
   * Fetch active subscriptions with caching and deduplication
   * @param force - Force refresh even if cache is valid
   */
  async function fetchActiveSubscriptions(force = false): Promise<UserSubscription[]> {
    const requester = viewer()
    bindOwner(requester)
    const now = Date.now()

    // Return cached data if valid
    if (
      !force &&
      loaded.value &&
      lastFetchedAt.value &&
      now - lastFetchedAt.value < CACHE_TTL_MS
    ) {
      return activeSubscriptions.value
    }

    // Return in-flight request if exists (deduplication)
    if (activePromise && !force) {
      return activePromise
    }

    const currentGeneration = ++requestGeneration

    // Start new request
    loading.value = true
    const requestPromise = subscriptionsAPI
      .getActiveSubscriptions()
      .then((data) => {
        // Only the latest request, and only for the user it was asked for (review #1).
        if (currentGeneration === requestGeneration && viewer() === requester) {
          activeSubscriptions.value = data
          loaded.value = true
          lastFetchedAt.value = Date.now()
        }
        return data
      })
      .catch((error) => {
        console.error('Failed to fetch active subscriptions:', error)
        throw error
      })
      .finally(() => {
        if (activePromise === requestPromise) {
          loading.value = false
          activePromise = null
        }
      })

    activePromise = requestPromise

    return activePromise
  }

  /**
   * Start auto-refresh polling 
   */
  function startPolling() {
    if (pollerInterval) return

    pollerInterval = setInterval(() => {
      // 后台标签页不轮询，回到前台后下一个周期照常刷新
      if (typeof document !== 'undefined' && document.hidden) return
      fetchActiveSubscriptions(true).catch((error) => {
        console.error('Subscription polling failed:', error)
      })
    }, 5 * 60 * 1000)
  }

  /**
   * Stop auto-refresh polling
   */
  function stopPolling() {
    if (pollerInterval) {
      clearInterval(pollerInterval)
      pollerInterval = null
    }
  }

  /**
   * Clear all subscription data and stop polling
   */
  function clear() {
    requestGeneration++
    activePromise = null
    loading.value = false
    activeSubscriptions.value = []
    loaded.value = false
    lastFetchedAt.value = null
    stopPolling()
  }

  /**
   * Invalidate cache (force next fetch to reload)
   */
  function invalidateCache() {
    lastFetchedAt.value = null
  }

  return {
    // State
    activeSubscriptions,
    /** The user the rows belong to (round 20, review #1): the badge remembers its answer under this id only. */
    owner,
    loading,
    /** A live answer is in (round 20: the top bar's badge draws the remembered one until then) */
    loaded,
    hasActiveSubscriptions,

    // Actions
    fetchActiveSubscriptions,
    startPolling,
    stopPolling,
    clear,
    invalidateCache
  }
})

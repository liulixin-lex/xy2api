import { computed, effectScope, nextTick, ref, watch } from 'vue'
import { keysAPI } from '@/api/keys'
import { useAuthStore } from '@/stores/auth'
import { rememberShellAnswers, useShellAnswers } from '@/components/layout/shellMemory'
import type { ApiKey } from '@/types'

const loaded = ref(false)
const loading = ref(false)
const hasAllowedBatchImageKey = ref(false)
/** Round 20: the user the answer (or the request in flight) belongs to. Another user's answer is never theirs: it was
 *  kept across a sign-out and a sign-in as someone else, and showed or hid their entry by it. */
const owner = ref<number | null>(null)
/** The last request for `owner` ended without an answer (the sidebar then draws as it always did on an error). */
const failed = ref(false)
let pendingLoad: Promise<boolean> | null = null
/** A sign-out or another user retires the request in flight: its answer is dropped. */
let generation = 0
const pageSize = 100

/** A key the batch image jobs can go out with: the sidebar's entry and the page itself read keys by this one rule. */
export function keyAllowsBatchImage(key: ApiKey): boolean {
  return (
    key.status === 'active' &&
    key.group?.platform === 'gemini' &&
    key.group?.allow_batch_image_generation === true
  )
}

function retire(userId: number | null) {
  generation++
  pendingLoad = null
  loading.value = false
  owner.value = userId
  failed.value = false
}

/** The answer from here on is `userId`'s (null: signed out, nothing to ask): the previous session's lookup and answer go. */
function follow(userId: number | null) {
  retire(userId)
  loaded.value = userId === null
  hasAllowedBatchImageKey.value = false
}

/** The credential the API client sends (it reads it from storage on each request: another tab's sign-in changes it). */
function credential(): string | null {
  try {
    return localStorage.getItem('auth_token')
  } catch {
    return null
  }
}

/** A lookup ended by a sign-out, another user or another credential: its answer belongs to no one. */
class Retired extends Error {}

async function loadBatchImageAccess(force = false): Promise<boolean> {
  const authStore = useAuthStore()
  if (!authStore.isAuthenticated) {
    follow(null)
    return false
  }

  const userId = authStore.user?.id ?? null
  if (owner.value !== userId) follow(userId)

  if (loaded.value && !force) {
    return hasAllowedBatchImageKey.value
  }

  if (pendingLoad && !force) {
    return pendingLoad
  }

  const current = ++generation
  let token = credential()
  /** Still this session: not retired, the same signed-in user. */
  const sameSession = () => current === generation && authStore.isAuthenticated && (authStore.user?.id ?? null) === userId
  /** Still this session's lookup, with the credential it went out with. */
  const ours = () => sameSession() && credential() === token
  /**
   * The credential changed in the middle of the lookup within this session. This tab's own refresh of it (the store
   * holds the new one) asks again with it, once per change; any other credential (another tab signed in, whose user
   * this tab cannot know yet) ends the lookup.
   */
  const renewed = () => {
    const now = credential()
    if (!sameSession() || now === token || now !== authStore.token) return false
    token = now
    return true
  }
  /** One pass over the pages; null: the session or its credential changed before it ended. */
  const scan = async (): Promise<boolean | null> => {
    let page = 1
    while (true) {
      if (!ours()) return null
      const response = await keysAPI.list(page, pageSize, {
        status: 'active',
        sort_by: 'created_at',
        sort_order: 'desc'
      })

      if ((response.items || []).some(keyAllowsBatchImage)) return true

      if (page >= response.pages || (response.items || []).length === 0) return false

      page += 1
    }
  }
  loading.value = true
  failed.value = false
  const request = (async () => {
    while (true) {
      const allowed = await scan()
      if (allowed !== null && ours()) {
        hasAllowedBatchImageKey.value = allowed
        loaded.value = true
        rememberShellAnswers(userId, { batch: allowed })
        return allowed
      }
      if (!renewed()) throw new Retired()
    }
  })()
    .catch((error) => {
      // Not this session's: dropped. The new session's own lookup (followSession) answers for it.
      if (error instanceof Retired) return false
      if (current === generation) {
        hasAllowedBatchImageKey.value = false
        loaded.value = false
        failed.value = true
      }
      return false
    })
    .finally(() => {
      if (current === generation) {
        loading.value = false
        pendingLoad = null
      }
    })

  pendingLoad = request
  return request
}

/**
 * Round 20 (review #2): the lookup follows the session for the app's lifetime, not only when a page asks. A sign-out or
 * another user (another tab signed in as someone else, and this tab's user refresh brought their id) retires the
 * previous lookup and its answer at once, and the new user's lookup starts without waiting for a page to call refresh;
 * a sign-in after a sign-out asks again, even for the same user.
 */
let followed = false
function followSession() {
  if (followed) return
  followed = true
  const authStore = useAuthStore()
  effectScope(true).run(() => {
    watch(
      () => (authStore.isAuthenticated ? authStore.user?.id ?? null : null),
      (userId) => {
        follow(userId)
        // Not in this step: a sign-in sets the user before it stores the credential the lookup goes out with.
        if (userId !== null) void nextTick(() => loadBatchImageAccess())
      },
      { flush: 'sync' }
    )
  })
}

export function useBatchImageAccess() {
  const authStore = useAuthStore()
  followSession()
  const remembered = useShellAnswers(() => authStore.user?.id)
  /** The live answer, for the signed-in user only. */
  const mine = () => owner.value === (authStore.user?.id ?? null)
  const canUseBatchImage = computed(() => mine() && hasAllowedBatchImageKey.value)

  return {
    canUseBatchImage,
    /**
     * The sidebar's entry (round 20, p2 §3.2 甲): until this user's first answer is in, the one this browser last saw
     * for them (shellMemory), so the entries under it do not move when the answer arrives; then the live answer, as
     * before. A first visit, no storage, or an ended request without an answer: the live answer alone, as before.
     */
    batchImageEntryShown: computed(() => {
      if (mine() && (loaded.value || failed.value)) return hasAllowedBatchImageKey.value
      return remembered.value?.batch ?? canUseBatchImage.value
    }),
    batchImageAccessLoaded: computed(() => loaded.value),
    batchImageAccessLoading: computed(() => loading.value),
    refreshBatchImageAccess: loadBatchImageAccess,
  }
}

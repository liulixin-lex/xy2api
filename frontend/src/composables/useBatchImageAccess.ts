import { computed, ref } from 'vue'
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

async function loadBatchImageAccess(force = false): Promise<boolean> {
  const authStore = useAuthStore()
  if (!authStore.isAuthenticated) {
    retire(null)
    loaded.value = true
    hasAllowedBatchImageKey.value = false
    return false
  }

  const userId = authStore.user?.id ?? null
  if (owner.value !== userId) {
    retire(userId)
    loaded.value = false
    hasAllowedBatchImageKey.value = false
  }

  if (loaded.value && !force) {
    return hasAllowedBatchImageKey.value
  }

  if (pendingLoad && !force) {
    return pendingLoad
  }

  const current = ++generation
  loading.value = true
  failed.value = false
  const request = (async () => {
    let page = 1
    while (true) {
      const response = await keysAPI.list(page, pageSize, {
        status: 'active',
        sort_by: 'created_at',
        sort_order: 'desc'
      })

      if ((response.items || []).some(keyAllowsBatchImage)) return true

      if (page >= response.pages || (response.items || []).length === 0) return false

      page += 1
    }
  })()
    .then((allowed) => {
      if (current === generation) {
        hasAllowedBatchImageKey.value = allowed
        loaded.value = true
        rememberShellAnswers(userId, { batch: allowed })
      }
      return allowed
    })
    .catch(() => {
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

export function useBatchImageAccess() {
  const authStore = useAuthStore()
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

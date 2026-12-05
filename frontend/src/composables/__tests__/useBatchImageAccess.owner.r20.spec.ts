import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

// Round 20 (review p2 §3.2, option 甲): the sidebar's batch-image entry draws the answer this browser last saw for the
// signed-in user until theirs is in, and never another user's.
const list = vi.hoisted(() => vi.fn())
const auth = vi.hoisted(() => ({ value: null as null | { isAuthenticated: boolean; user: { id: number } | null } }))
vi.mock('@/api/keys', () => ({ keysAPI: { list } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth.value }))

const allowed = { items: [{ status: 'active', group: { platform: 'gemini', allow_batch_image_generation: true } }], pages: 1 }
const none = { items: [], pages: 1 }

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
  return { promise, resolve, reject }
}

async function load() {
  vi.resetModules()
  const memory = await import('@/components/layout/shellMemory')
  memory.resetShellAnswersCache()
  const access = await import('../useBatchImageAccess')
  return { ...memory, ...access }
}

beforeEach(() => {
  list.mockReset()
  localStorage.clear()
  auth.value = reactive({ isAuthenticated: true, user: { id: 7 } })
})

describe("the sidebar's batch-image entry", () => {
  it('draws the remembered answer while the first lookup is out, then the live one only where it differs', async () => {
    const { rememberShellAnswers, useBatchImageAccess } = await load()
    rememberShellAnswers(7, { batch: true })
    const reply = deferred<typeof allowed>()
    list.mockReturnValueOnce(reply.promise)
    const access = useBatchImageAccess()
    expect(access.batchImageEntryShown.value).toBe(true)
    expect(access.canUseBatchImage.value).toBe(false)
    const lookup = access.refreshBatchImageAccess()
    expect(access.batchImageEntryShown.value).toBe(true)
    reply.resolve(none)
    await lookup
    expect(access.batchImageEntryShown.value).toBe(false)
  })

  it('remembers each live answer for its user', async () => {
    const { recallShellAnswers, useBatchImageAccess } = await load()
    list.mockResolvedValueOnce(allowed)
    const access = useBatchImageAccess()
    expect(access.batchImageEntryShown.value).toBe(false)
    expect(await access.refreshBatchImageAccess()).toBe(true)
    expect(recallShellAnswers(7)).toEqual({ batch: true })
    expect(recallShellAnswers(8)).toBeNull()
  })

  it('draws as before on a first visit (nothing remembered): only the live answer', async () => {
    const { useBatchImageAccess } = await load()
    const reply = deferred<typeof allowed>()
    list.mockReturnValueOnce(reply.promise)
    const access = useBatchImageAccess()
    const lookup = access.refreshBatchImageAccess()
    expect(access.batchImageEntryShown.value).toBe(false)
    reply.resolve(allowed)
    await lookup
    expect(access.batchImageEntryShown.value).toBe(true)
  })

  it('draws as before once a lookup ends without an answer (no entry)', async () => {
    const { rememberShellAnswers, useBatchImageAccess } = await load()
    rememberShellAnswers(7, { batch: true })
    list.mockRejectedValueOnce(new Error('offline'))
    const access = useBatchImageAccess()
    expect(await access.refreshBatchImageAccess()).toBe(false)
    expect(access.batchImageEntryShown.value).toBe(false)
  })

  it("never shows another user's answer: a sign-out and a sign-in as someone else asks again", async () => {
    const { rememberShellAnswers, useBatchImageAccess } = await load()
    list.mockResolvedValueOnce(allowed)
    const access = useBatchImageAccess()
    expect(await access.refreshBatchImageAccess()).toBe(true)
    expect(access.canUseBatchImage.value).toBe(true)

    // signed out
    auth.value!.isAuthenticated = false
    auth.value!.user = null
    expect(access.canUseBatchImage.value).toBe(false)
    expect(access.batchImageEntryShown.value).toBe(false)

    // signed in as user 8, who has an answer of their own remembered
    rememberShellAnswers(8, { batch: false })
    auth.value!.isAuthenticated = true
    auth.value!.user = { id: 8 }
    expect(access.canUseBatchImage.value).toBe(false)
    expect(access.batchImageEntryShown.value).toBe(false)
    const reply = deferred<typeof none>()
    list.mockReturnValueOnce(reply.promise)
    const lookup = access.refreshBatchImageAccess()
    expect(list).toHaveBeenCalledTimes(2)
    expect(access.batchImageEntryShown.value).toBe(false)
    reply.resolve(none)
    expect(await lookup).toBe(false)
    expect(access.batchImageEntryShown.value).toBe(false)
  })

  it("drops an answer that arrives for the user who has since signed out", async () => {
    const { recallShellAnswers, useBatchImageAccess } = await load()
    const reply = deferred<typeof allowed>()
    list.mockReturnValueOnce(reply.promise)
    const access = useBatchImageAccess()
    const lookup = access.refreshBatchImageAccess()
    auth.value!.user = { id: 8 }
    list.mockResolvedValueOnce(none)
    expect(await access.refreshBatchImageAccess()).toBe(false)
    reply.resolve(allowed)
    await lookup
    expect(access.canUseBatchImage.value).toBe(false)
    expect(access.batchImageEntryShown.value).toBe(false)
    expect(recallShellAnswers(7)).toBeNull()
    expect(recallShellAnswers(8)).toEqual({ batch: false })
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import {
  SHELL_ANSWERS_KEY,
  recallShellAnswers,
  rememberShellAnswers,
  resetShellAnswersCache,
  useShellAnswers
} from '../shellMemory'

/** window.localStorage replaced for one test (jsdom's own cannot be spied on: its methods are named items). */
function useStorage(fake: Partial<Storage> | (() => never)) {
  const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')!
  Object.defineProperty(window, 'localStorage', { configurable: true, get: typeof fake === 'function' ? fake : () => fake })
  resetShellAnswersCache()
  return () => {
    Object.defineProperty(window, 'localStorage', descriptor)
    resetShellAnswersCache()
  }
}

/** An in-memory storage that counts its writes */
function memoryStorage(seed: Record<string, string> = {}) {
  const items = new Map(Object.entries(seed))
  const writes: string[] = []
  return {
    writes,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes.push(key)
      items.set(key, value)
    }
  }
}

/** The event another tab's write raises here (the test setup's localStorage is not a jsdom Storage: set it after). */
function storageEvent(key: string | null, newValue: string | null = null) {
  const event = new StorageEvent('storage', { key, newValue })
  Object.defineProperty(event, 'storageArea', { value: window.localStorage })
  return event
}

// Round 20 (review p2 §3.2, option 甲): the shell remembers its last answers per user, in this browser.
describe('the shell remembers its last answers', () => {
  beforeEach(() => {
    localStorage.clear()
    resetShellAnswersCache()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    resetShellAnswersCache()
  })

  it('keeps each user apart, and gives nothing for a user it has not seen or for no user', () => {
    rememberShellAnswers(7, { batch: true, sub: { count: 2, tones: ['ok', 'warn'] } })
    rememberShellAnswers(8, { batch: false, sub: null })
    expect(recallShellAnswers(7)).toEqual({ batch: true, sub: { count: 2, tones: ['ok', 'warn'] } })
    expect(recallShellAnswers(8)).toEqual({ batch: false, sub: null })
    expect(recallShellAnswers(9)).toBeNull()
    expect(recallShellAnswers(null)).toBeNull()
    expect(recallShellAnswers(undefined)).toBeNull()
  })

  it('survives a reload (storage), keyed by site and user, and merges the parts it is given', () => {
    rememberShellAnswers(7, { batch: true })
    rememberShellAnswers(7, { sub: { count: 1, tones: ['err'] } })
    resetShellAnswersCache()
    expect(recallShellAnswers(7)).toEqual({ batch: true, sub: { count: 1, tones: ['err'] } })
    const stored = JSON.parse(localStorage.getItem(SHELL_ANSWERS_KEY)!)
    const keys = Object.keys(stored)
    expect(keys).toHaveLength(1)
    // base path | API base # user id
    expect(keys[0]).toMatch(/^\/.*\|.*#7$/)
  })

  it('writes nothing when the answer is what it remembers', () => {
    const storage = memoryStorage()
    const restore = useStorage(storage)
    try {
      rememberShellAnswers(7, { batch: true, sub: { count: 1, tones: ['ok'] } })
      expect(storage.writes).toHaveLength(1)
      rememberShellAnswers(7, { batch: true })
      rememberShellAnswers(7, { sub: { count: 1, tones: ['ok'] } })
      expect(storage.writes).toHaveLength(1)
      rememberShellAnswers(7, { batch: false })
      rememberShellAnswers(7, { sub: null })
      expect(storage.writes).toHaveLength(3)
    } finally {
      restore()
    }
  })

  it('keeps at most eight users, dropping the oldest', () => {
    const now = vi.spyOn(Date, 'now')
    for (let id = 1; id <= 9; id++) {
      now.mockReturnValue(1000 + id)
      rememberShellAnswers(id, { batch: true })
    }
    resetShellAnswersCache()
    expect(recallShellAnswers(1)).toBeNull()
    for (let id = 2; id <= 9; id++) expect(recallShellAnswers(id)).toEqual({ batch: true })
  })

  it('reads storage that is refused, full or corrupt as nothing remembered, and never throws', () => {
    localStorage.setItem(SHELL_ANSWERS_KEY, '{not json')
    expect(recallShellAnswers(7)).toBeNull()

    // a malformed entry: its broken parts are dropped (two subscriptions draw two dots, and the entry is a yes or no)
    localStorage.clear()
    resetShellAnswersCache()
    rememberShellAnswers(7, { batch: true })
    const key = Object.keys(JSON.parse(localStorage.getItem(SHELL_ANSWERS_KEY)!))[0]
    localStorage.setItem(SHELL_ANSWERS_KEY, JSON.stringify({ [key]: { sub: { count: 2, tones: ['ok'] }, batch: 'yes', t: 1 } }))
    resetShellAnswersCache()
    expect(recallShellAnswers(7)).toEqual({})
    localStorage.setItem(SHELL_ANSWERS_KEY, JSON.stringify({ [key]: { sub: { count: 4, tones: ['ok', 'warn', 'pink'] }, batch: false, t: 1 } }))
    resetShellAnswersCache()
    expect(recallShellAnswers(7)).toEqual({ batch: false })
    localStorage.setItem(SHELL_ANSWERS_KEY, '[1,2]')
    resetShellAnswersCache()
    expect(recallShellAnswers(7)).toBeNull()

    const restore = useStorage({
      getItem: () => {
        throw new DOMException('denied', 'SecurityError')
      },
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError')
      }
    })
    try {
      expect(recallShellAnswers(7)).toBeNull()
      expect(() => rememberShellAnswers(7, { batch: true })).not.toThrow()
      // nothing remembered: the shell draws the live answers alone, as before
      expect(recallShellAnswers(7)).toBeNull()
    } finally {
      restore()
    }
  })

  it('recalls nothing for the rest of the page load once a write is refused (live answers only)', () => {
    const storage = memoryStorage()
    const restore = useStorage(storage)
    try {
      rememberShellAnswers(7, { batch: true })
      expect(recallShellAnswers(7)).toEqual({ batch: true })
      // the storage fills up: the new answer is not kept, and the older stored one is not drawn either
      storage.setItem = () => {
        throw new DOMException('full', 'QuotaExceededError')
      }
      const answers = useShellAnswers(() => 7)
      expect(answers.value).toEqual({ batch: true })
      expect(() => rememberShellAnswers(7, { batch: false, sub: { count: 1, tones: ['ok'] } })).not.toThrow()
      expect(recallShellAnswers(7)).toBeNull()
      expect(answers.value).toBeNull()
      // nor another user's, nor after a sign-out and a sign-in as the same user
      expect(recallShellAnswers(8)).toBeNull()
    } finally {
      restore()
    }
  })

  it('keeps nothing in the page when there is no storage', () => {
    const restore = useStorage({} as Partial<Storage>)
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => undefined })
    try {
      rememberShellAnswers(7, { batch: true })
      expect(recallShellAnswers(7)).toBeNull()
    } finally {
      restore()
    }
  })

  it("changes only the answer it is given: another tab's newer answers and users stay", () => {
    rememberShellAnswers(7, { batch: true, sub: { count: 1, tones: ['ok'] } })
    expect(recallShellAnswers(7)).toEqual({ batch: true, sub: { count: 1, tones: ['ok'] } })
    // another tab (no storage event reaches this page yet) writes a new count for user 7 and an entry for user 9
    const stored = JSON.parse(localStorage.getItem(SHELL_ANSWERS_KEY)!)
    const key7 = Object.keys(stored)[0]
    const key9 = key7.replace(/#7$/, '#9')
    stored[key7].sub = { count: 2, tones: ['ok', 'warn'] }
    stored[key9] = { batch: false, t: Date.now() }
    localStorage.setItem(SHELL_ANSWERS_KEY, JSON.stringify(stored))
    // this page's batch answer changes: its older copy of the map does not restore the count or drop user 9
    rememberShellAnswers(7, { batch: false })
    resetShellAnswersCache()
    expect(recallShellAnswers(7)).toEqual({ batch: false, sub: { count: 2, tones: ['ok', 'warn'] } })
    expect(recallShellAnswers(9)).toEqual({ batch: false })
  })

  it("reads the map again when another tab writes it", async () => {
    rememberShellAnswers(7, { sub: { count: 1, tones: ['ok'] } })
    const answers = useShellAnswers(() => 7)
    expect(answers.value).toEqual({ sub: { count: 1, tones: ['ok'] } })
    const stored = JSON.parse(localStorage.getItem(SHELL_ANSWERS_KEY)!)
    const key7 = Object.keys(stored)[0]
    stored[key7].sub = { count: 3, tones: ['err', 'ok', 'ok'] }
    const value = JSON.stringify(stored)
    localStorage.setItem(SHELL_ANSWERS_KEY, value)
    // an unrelated key changes nothing
    window.dispatchEvent(storageEvent('other'))
    expect(recallShellAnswers(7)).toEqual({ sub: { count: 1, tones: ['ok'] } })
    window.dispatchEvent(storageEvent(SHELL_ANSWERS_KEY, value))
    await nextTick()
    expect(answers.value).toEqual({ sub: { count: 3, tones: ['err', 'ok', 'ok'] } })
    // another tab clears the storage
    localStorage.clear()
    window.dispatchEvent(storageEvent(null))
    expect(recallShellAnswers(7)).toBeNull()
  })

  it('works without storage at all', () => {
    for (const missing of [
      () => {
        throw new DOMException('denied', 'SecurityError')
      },
      undefined
    ]) {
      const restore = useStorage(missing ?? ({} as Partial<Storage>))
      if (!missing) Object.defineProperty(window, 'localStorage', { configurable: true, get: () => undefined })
      try {
        expect(recallShellAnswers(7)).toBeNull()
        expect(() => rememberShellAnswers(7, { batch: true })).not.toThrow()
      } finally {
        restore()
      }
    }
  })

  it('follows the signed-in user, and a new answer at once', async () => {
    rememberShellAnswers(7, { batch: true })
    const user = ref<number | null>(7)
    const answers = useShellAnswers(() => user.value)
    expect(answers.value).toEqual({ batch: true })
    user.value = 8
    expect(answers.value).toBeNull()
    rememberShellAnswers(8, { batch: false })
    await nextTick()
    expect(answers.value).toEqual({ batch: false })
    user.value = null
    expect(answers.value).toBeNull()
  })
})

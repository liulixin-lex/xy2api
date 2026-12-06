import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import axios from 'axios'

const mockPost = vi.fn()
const mockGet = vi.fn()

vi.mock('@/api/client', () => ({
  apiClient: {
    post: (...args: unknown[]) => mockPost(...args),
    get: (...args: unknown[]) => mockGet(...args)
  }
}))

vi.mock('axios', () => ({
  default: {
    post: vi.fn()
  }
}))

const refreshPost = vi.mocked(axios.post)

const oldUser = { id: 7, username: 'old', email: 'old@example.test', role: 'user' }
const newUser = { id: 8, username: 'new', email: 'new@example.test', role: 'user' }

function refreshedPair(prefix: string) {
  return {
    data: {
      code: 0,
      message: 'ok',
      data: {
        access_token: `${prefix}-access-2`,
        refresh_token: `${prefix}-refresh-2`,
        expires_in: 3600,
        token_type: 'Bearer'
      }
    }
  }
}

function refreshCredentialsSent(): string[] {
  return refreshPost.mock.calls.map((call) => (call[1] as { refresh_token: string }).refresh_token)
}

async function loadStore() {
  const { useAuthStore } = await import('@/stores/auth')
  return useAuthStore()
}

describe('a new login replaces the whole session', () => {
  beforeEach(() => {
    vi.resetModules()
    setActivePinia(createPinia())
    localStorage.clear()
    mockPost.mockReset()
    mockGet.mockReset()
    refreshPost.mockReset()
    refreshPost.mockImplementation(async (_url, body) => {
      const sent = (body as { refresh_token: string }).refresh_token
      return refreshedPair(sent.startsWith('old') ? 'old' : 'new')
    })
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('password login without a refresh token keeps the previous account out of every later refresh', async () => {
    mockPost.mockResolvedValueOnce({
      data: { access_token: 'old-access', refresh_token: 'old-refresh', expires_in: 3600, token_type: 'Bearer', user: oldUser }
    })
    const store = await loadStore()
    await store.login({ email: 'old@example.test', password: 'pw' })

    mockPost.mockResolvedValueOnce({
      data: { access_token: 'new-access', token_type: 'Bearer', user: newUser }
    })
    await store.login({ email: 'new@example.test', password: 'pw' })

    expect(localStorage.getItem('refresh_token')).toBeNull()
    expect(localStorage.getItem('token_expires_at')).toBeNull()

    // The previous session's proactive refresh timer must not survive the new login.
    await vi.advanceTimersByTimeAsync(3600 * 1000)
    expect(refreshCredentialsSent()).not.toContain('old-refresh')
    expect(store.token).toBe('new-access')
    expect(store.user?.id).toBe(8)
    expect(localStorage.getItem('auth_token')).toBe('new-access')

    const { refreshAuthTokens } = await import('@/api/tokenRefresh')
    await expect(refreshAuthTokens({ failedAccessToken: 'new-access' })).rejects.toThrow()
    expect(refreshCredentialsSent()).not.toContain('old-refresh')
  })

  it('two-step login without a refresh token drops the stored refresh token and expiry', async () => {
    localStorage.setItem('auth_token', 'old-access')
    localStorage.setItem('refresh_token', 'old-refresh')
    localStorage.setItem('token_expires_at', String(Date.now() + 3600 * 1000))
    localStorage.setItem('auth_user', JSON.stringify(oldUser))
    const store = await loadStore()
    store.checkAuth()
    mockGet.mockResolvedValue({ data: oldUser })

    mockPost.mockResolvedValueOnce({
      data: { access_token: 'new-access', token_type: 'Bearer', user: newUser }
    })
    await store.login2FA('temp', '123456')

    expect(localStorage.getItem('refresh_token')).toBeNull()
    expect(localStorage.getItem('token_expires_at')).toBeNull()
    await vi.advanceTimersByTimeAsync(3600 * 1000)
    expect(refreshCredentialsSent()).not.toContain('old-refresh')
    expect(store.token).toBe('new-access')
  })

  it('an OAuth callback login without a refresh token never refreshes with the earlier account', async () => {
    localStorage.setItem('auth_token', 'old-access')
    localStorage.setItem('refresh_token', 'old-refresh')
    localStorage.setItem('token_expires_at', String(Date.now() + 3600 * 1000))
    localStorage.setItem('auth_user', JSON.stringify(oldUser))
    const store = await loadStore()
    store.checkAuth()
    mockGet.mockResolvedValue({ data: newUser })

    const { persistOAuthTokenContext } = await import('@/api/auth')
    persistOAuthTokenContext({ access_token: 'new-access', token_type: 'Bearer' })
    await store.setToken('new-access')

    expect(localStorage.getItem('refresh_token')).toBeNull()
    expect(localStorage.getItem('token_expires_at')).toBeNull()
    await vi.advanceTimersByTimeAsync(3600 * 1000)
    expect(refreshCredentialsSent()).not.toContain('old-refresh')
    expect(store.token).toBe('new-access')
    expect(store.user?.id).toBe(8)
  })

  it('a login that does return a refresh token stores and uses only the new one', async () => {
    localStorage.setItem('refresh_token', 'old-refresh')
    localStorage.setItem('token_expires_at', String(Date.now() + 3600 * 1000))
    const store = await loadStore()
    mockPost.mockResolvedValueOnce({
      data: { access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600, token_type: 'Bearer', user: newUser }
    })
    await store.login({ email: 'new@example.test', password: 'pw' })

    expect(localStorage.getItem('refresh_token')).toBe('new-refresh')
    await vi.advanceTimersByTimeAsync(3600 * 1000)
    expect(refreshCredentialsSent()).toEqual(['new-refresh'])
  })

  it('logout leaves no refresh token or expiry behind', async () => {
    mockPost.mockResolvedValueOnce({
      data: { access_token: 'old-access', refresh_token: 'old-refresh', expires_in: 3600, token_type: 'Bearer', user: oldUser }
    })
    const store = await loadStore()
    await store.login({ email: 'old@example.test', password: 'pw' })
    mockPost.mockResolvedValueOnce({ data: {} })
    await store.logout()

    expect(localStorage.getItem('refresh_token')).toBeNull()
    expect(localStorage.getItem('token_expires_at')).toBeNull()
    await vi.advanceTimersByTimeAsync(3600 * 1000)
    expect(refreshPost).not.toHaveBeenCalled()
  })
  it('logout forgets the accounts table\'s remembered fits (round 21, F5)', async () => {
    mockPost.mockResolvedValueOnce({
      data: { access_token: 'old-access', refresh_token: 'old-refresh', expires_in: 3600, token_type: 'Bearer', user: oldUser }
    })
    const store = await loadStore()
    await store.login({ email: 'old@example.test', password: 'pw' })
    localStorage.setItem('xy2api:accounts-fit:v1', JSON.stringify({ k: { paper: 1707, by: 74, t: 1 } }))
    mockPost.mockResolvedValueOnce({ data: {} })
    await store.logout()

    expect(localStorage.getItem('xy2api:accounts-fit:v1')).toBeNull()
  })
})

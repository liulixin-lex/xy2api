import { beforeAll, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

type NavigationGuard = (
  to: Record<string, any>,
  from: Record<string, any>,
  next: ReturnType<typeof vi.fn>
) => Promise<void>

interface RouteRecordLike {
  path: string
  name?: string
  component?: unknown
  redirect?: unknown
  meta?: Record<string, unknown>
  children?: RouteRecordLike[]
}

const routerHarness = vi.hoisted(() => ({
  guard: null as NavigationGuard | null,
  routes: [] as RouteRecordLike[]
}))

const authStore = vi.hoisted(() => ({
  checkAuth: vi.fn(),
  isAuthenticated: true,
  isAdmin: false,
  canAccessAdmin: true,
  isSimpleMode: false,
  hasPendingAuthSession: false
}))

const appStore = vi.hoisted(() => ({
  siteName: 'XY2API',
  backendModeEnabled: false,
  publicSettingsLoaded: true,
  cachedPublicSettings: {},
  fetchPublicSettings: vi.fn()
}))

const getMeAccessMock = vi.hoisted(() => vi.fn())

vi.mock('vue-router', () => ({
  createWebHistory: vi.fn(() => ({})),
  createRouter: vi.fn((options: { routes: RouteRecordLike[] }) => {
    routerHarness.routes = options.routes
    return {
      beforeEach: vi.fn((guard: NavigationGuard) => {
        routerHarness.guard = guard
      }),
      afterEach: vi.fn(),
      onError: vi.fn()
    }
  })
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: () => authStore
}))

vi.mock('@/stores/app', () => ({
  useAppStore: () => appStore
}))

vi.mock('@/stores/adminSettings', () => ({
  useAdminSettingsStore: () => ({ customMenuItems: [] })
}))

vi.mock('@/stores/adminCompliance', () => ({
  useAdminComplianceStore: () => ({
    initialized: true,
    fetchStatus: vi.fn(),
    requireAcknowledgement: vi.fn()
  })
}))

vi.mock('@/api/admin/access', () => ({
  getMeAccess: getMeAccessMock
}))

vi.mock('@/composables/useNavigationLoading', () => ({
  useNavigationLoadingState: () => ({
    startNavigation: vi.fn(),
    endNavigation: vi.fn(),
    isLoading: { value: false }
  })
}))

vi.mock('@/composables/useRoutePrefetch', () => ({
  useRoutePrefetch: () => ({
    triggerPrefetch: vi.fn(),
    cancelPendingPrefetch: vi.fn(),
    resetPrefetchState: vi.fn()
  })
}))

function flattenRoutes(routes: RouteRecordLike[], parent = ''): RouteRecordLike[] {
  return routes.flatMap((route) => {
    const path = route.path.startsWith('/') ? route.path : `${parent}/${route.path}`
    return [{ ...route, path }, ...flattenRoutes(route.children ?? [], path)]
  })
}

/** The view file a lazy route component imports (vitest keeps the import's path in the function's text). */
function viewFile(component: unknown): string | null {
  const m = /import__\(["'](?:@\/|\/src\/)([^"']+\.vue)["']\)|import\(["'](?:@\/|\/src\/)([^"']+\.vue)["']\)/.exec(String(component))
  if (m) return m[1] ?? m[2]
  return null
}
const read = (file: string) => readFileSync(resolve(process.cwd(), 'src', file), 'utf8')
/** The affiliate record pages are one table each, and the table is the framed page. */
const FRAMED_THROUGH_CHILD = new Set([
  'views/admin/affiliates/AdminAffiliateInvitesView.vue',
  'views/admin/affiliates/AdminAffiliateRebatesView.vue',
  'views/admin/affiliates/AdminAffiliateTransfersView.vue'
])

beforeAll(async () => {
  await import('../index')
})

describe('the persistent app frame (meta.shell)', () => {
  it('marks exactly the routes whose page always sits in <AppLayout>', () => {
    const routes = flattenRoutes(routerHarness.routes).filter((r) => r.component)
    expect(routes.length).toBeGreaterThan(40)
    expect(routes.filter((r) => viewFile(r.component)).length).toBeGreaterThan(60)
    const mismatched: string[] = []
    for (const route of routes) {
      const file = viewFile(route.component)
      if (!file) continue
      const framed = FRAMED_THROUGH_CHILD.has(file) || /<AppLayout>/.test(read(file))
      if (framed !== (route.meta?.shell === true)) mismatched.push(`${route.path} ${file}`)
    }
    expect(mismatched).toEqual([])
    expect(routes.filter((r) => r.meta?.shell).length).toBe(42)
  })

  it('leaves the pages whose frame depends on their own state to frame themselves', () => {
    for (const path of ['/admin/ops', '/payment/stripe', '/model-plaza', '/monitor', '/login', '/home']) {
      const route = flattenRoutes(routerHarness.routes).find((r) => r.path === path)
      expect(route?.meta?.shell, path).toBeUndefined()
    }
  })
})

describe('the 404 page', () => {
  it('shows to a guest instead of sending them to log in (A0 M-06)', async () => {
    authStore.isAuthenticated = false
    const route = flattenRoutes(routerHarness.routes).find((r) => r.path === '/:pathMatch(.*)*')!
    const next = vi.fn()
    await routerHarness.guard!({ path: '/no-such-page', fullPath: '/no-such-page', name: 'NotFound', params: {}, meta: { ...(route.meta ?? {}) } }, {}, next)
    expect(next).toHaveBeenCalledTimes(1)
    expect(next.mock.calls[0]).toEqual([])
    authStore.isAuthenticated = true
  })
})

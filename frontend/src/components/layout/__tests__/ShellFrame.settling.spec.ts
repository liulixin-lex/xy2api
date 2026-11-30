import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { useAppStore } from '@/stores/app'
import ShellFrame from '../ShellFrame.vue'

vi.mock('../sidebarSlide', () => ({ slideSidebar: vi.fn(), finishSidebarSlide: vi.fn() }))
vi.mock('@vueuse/core', async (orig) => ({ ...(await orig<typeof import('@vueuse/core')>()), useMediaQuery: () => ref(true) }))
vi.mock('@/composables/useOnboardingTour', () => ({ useOnboardingTour: () => ({ replayTour: vi.fn() }) }))
vi.mock('@/composables/usePageEntrance', () => ({ usePageEntrance: vi.fn() }))
vi.mock('@/stores/onboarding', () => ({ useOnboardingStore: () => ({ setReplayCallback: vi.fn() }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ canAccessAdmin: false }) }))
vi.mock('vue-router', () => ({ useRoute: () => ({ path: '/admin/dashboard' }) }))

const stubs = { AppSidebar: true, AppHeader: true, AmbientBackdrop: true, CommandPalette: true }

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  delete window.__APP_CONFIG__
})

// Round 11 (M; P2 §6.3): without the settings written into the page the sidebar's entries and the bar's tools arrived a
// request later and moved by 114–152px on every load. Those parts wait, laid out but unseen, until the settings are in.
describe('ShellFrame · the first frame', () => {
  // The wait is the built page's (F1, 第 9 节第 10 条): the dev server shows the app at once, as before round 11.
  beforeEach(() => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('PROD', true)
  })

  it('holds the settings-dependent parts until the public settings are in', async () => {
    const app = useAppStore()
    app.publicSettingsLoaded = false
    const w = mount(ShellFrame, { global: { stubs } })
    expect(w.get('.app-shell').attributes('data-settling')).toBe('')
    app.publicSettingsLoaded = true
    await nextTick()
    expect(w.get('.app-shell').attributes('data-settling')).toBeUndefined()
    w.unmount()
  })

  it('shows them at once when the page came with its settings, and at most 1.2s later when they never come', async () => {
    const app = useAppStore()
    app.publicSettingsLoaded = false
    window.__APP_CONFIG__ = {} as NonNullable<typeof window.__APP_CONFIG__>
    const ready = mount(ShellFrame, { global: { stubs } })
    expect(ready.get('.app-shell').attributes('data-settling')).toBeUndefined()
    ready.unmount()

    delete window.__APP_CONFIG__
    vi.useFakeTimers()
    const late = mount(ShellFrame, { global: { stubs } })
    expect(late.get('.app-shell').attributes('data-settling')).toBe('')
    vi.advanceTimersByTime(1200)
    await nextTick()
    expect(late.get('.app-shell').attributes('data-settling')).toBeUndefined()
    late.unmount()
  })

  // Hiding only the sidebar and the bar's tools was not enough at 980t: their growing pushed the title onto a row of its
  // own and the page down 48px. The whole app waits, laid out in place.
  it('keeps the whole app laid out but unseen while it waits, the ground showing', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const source = readFileSync(resolve(process.cwd(), 'src/components/layout/ShellFrame.vue'), 'utf8')
    expect(source).toMatch(/\.app-shell\[data-settling\] > \.app \{\s*visibility: hidden;\s*\}/)
    expect(source).not.toMatch(/data-settling\][^{]*\{[^}]*display:\s*none/)
  })

  it('does not wait on the dev server: the app shows from its first frame', async () => {
    vi.stubEnv('DEV', true)
    vi.stubEnv('PROD', false)
    const app = useAppStore()
    app.publicSettingsLoaded = false
    const w = mount(ShellFrame, { global: { stubs } })
    expect(w.get('.app-shell').attributes('data-settling')).toBeUndefined()
    w.unmount()
  })
})

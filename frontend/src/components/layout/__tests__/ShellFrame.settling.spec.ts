import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
  delete window.__APP_CONFIG__
})

// Round 11 (M; P2 §6.3): without the settings written into the page the sidebar's entries and the bar's tools arrived a
// request later and moved by 114–152px on every load. Those parts wait, laid out but unseen, until the settings are in.
describe('ShellFrame · the first frame', () => {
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
})

import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { useAppStore } from '@/stores/app'
import AppLayout from '../AppLayout.vue'

const desktop = ref(true)
const slide = vi.hoisted(() => ({
  slideSidebar: vi.fn((_fold: boolean, commit: () => void) => {
    commit()
    return []
  }),
  finishSidebarSlide: vi.fn()
}))
vi.mock('../sidebarSlide', () => slide)
vi.mock('@vueuse/core', async (orig) => ({ ...(await orig<typeof import('@vueuse/core')>()), useMediaQuery: () => desktop }))
vi.mock('@/composables/useOnboardingTour', () => ({ useOnboardingTour: () => ({ replayTour: vi.fn() }) }))
vi.mock('@/composables/usePageEntrance', () => ({ usePageEntrance: vi.fn() }))
vi.mock('@/stores/onboarding', () => ({ useOnboardingStore: () => ({ setReplayCallback: vi.fn() }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ canAccessAdmin: false }) }))
vi.mock('vue-router', () => ({ useRoute: () => ({ path: '/admin/dashboard' }) }))

const stubs = { AppSidebar: true, AppHeader: true, AmbientBackdrop: true, CommandPalette: true }
const folded = () => document.documentElement.classList.contains('sidebar-collapsed')

afterEach(() => {
  document.documentElement.classList.remove('sidebar-collapsed')
  desktop.value = true
  slide.slideSidebar.mockClear()
  slide.finishSidebarSlide.mockClear()
})

describe('AppLayout sidebar fold', () => {
  it('slides a fold and an unfold on the desktop; the first state lands as it is', async () => {
    const app = useAppStore()
    app.setSidebarCollapsed(false)
    const w = mount(AppLayout, { global: { stubs } })
    expect(slide.slideSidebar).not.toHaveBeenCalled()
    app.toggleSidebar()
    await nextTick()
    expect(slide.slideSidebar).toHaveBeenCalledTimes(1)
    expect(slide.slideSidebar.mock.calls[0][0]).toBe(true)
    expect(folded()).toBe(true)
    app.toggleSidebar()
    await nextTick()
    expect(slide.slideSidebar.mock.calls[1][0]).toBe(false)
    expect(folded()).toBe(false)
    w.unmount()
    expect(slide.finishSidebarSlide).toHaveBeenCalled()
  })

  it('crossing 1024px applies the class without a slide (below it the sidebar is a drawer)', async () => {
    const app = useAppStore()
    app.setSidebarCollapsed(true)
    const w = mount(AppLayout, { global: { stubs } })
    expect(folded()).toBe(true)
    desktop.value = false
    await nextTick()
    expect(folded()).toBe(false)
    app.toggleSidebar()
    await nextTick()
    desktop.value = true
    await nextTick()
    expect(slide.slideSidebar).not.toHaveBeenCalled()
    expect(folded()).toBe(false)
    w.unmount()
    app.setSidebarCollapsed(false)
  })
})

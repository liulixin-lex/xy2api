import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, nextTick } from 'vue'

import AnnouncementBell from '../AnnouncementBell.vue'
import AnnouncementPopup from '../AnnouncementPopup.vue'
import { useAnnouncementStore } from '@/stores/announcements'
import { setScrollLock } from '@/utils/scrollLock'

const { markRead } = vi.hoisted(() => ({ markRead: vi.fn() }))
vi.mock('@/api', () => ({ announcementsAPI: { markRead, list: vi.fn() } }))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn() }) }))
vi.mock('@/stores', () => ({ useAppStore: () => ({ showError: vi.fn() }) }))
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))
vi.mock('@/utils/format', () => ({ formatRelativeTime: () => 'now', formatRelativeWithDateTime: () => 'now' }))

/*
 * Round 21 review, finding 3: an announcement that pops up by itself on a desktop page. The header's bell mounts before
 * the app's popup (App.vue: the shell, then AnnouncementPopup) and both watch the store's current popup. The bell used to
 * hide the body's overflow in its own watcher, before the popup's layer locked the page: the lock then measured a page
 * whose scrollbar was already gone and gave nothing back. The overlay stack is now the only owner of the page's
 * overflow. Layout model: a Mac's floating scrollbars, the app's 8px scrollbar on an overflowing 1920px window.
 */
const body = document.body
const root = document.documentElement
const hidden = () => body.classList.contains('modal-open') || body.style.overflow === 'hidden'
const rootWidth = () => (hidden() ? 1920 : 1912)
function pageWidth() {
  const pad = /^calc\(100% - ([\d.]+)px\)$/.exec(root.style.getPropertyValue('padding-right'))
  return pad ? Number(pad[1]) : rootWidth()
}

const announcement = {
  id: 7, title: 'Maintenance', content: 'Tonight', notify_mode: 'popup' as const,
  created_at: '2026-11-12T00:00:00Z', updated_at: '2026-11-12T00:00:00Z', read_at: null
}
const Shell = defineComponent({ setup: () => () => [h('header', [h(AnnouncementBell)]), h(AnnouncementPopup)] })

enableAutoUnmount(afterEach)
beforeEach(() => {
  setActivePinia(createPinia())
  body.innerHTML = '<div id="app"></div>'
  root.dataset.motion = 'reduce'
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1920)
  vi.spyOn(root, 'getBoundingClientRect').mockImplementation(() => ({ width: rootWidth() }) as DOMRect)
  useAnnouncementStore().announcements = []
})
afterEach(() => {
  setScrollLock(false)
  vi.restoreAllMocks()
  body.className = ''
  body.removeAttribute('style')
  root.style.removeProperty('padding-right')
  delete root.dataset.motion
})

describe('an announcement popping up by itself', () => {
  it('locks the page through the overlay stack alone: the page keeps its width and no inline overflow is written', async () => {
    mount(Shell, { attachTo: '#app', global: { stubs: { Transition: true, Icon: true } } })
    await flushPromises()
    expect(pageWidth()).toBe(1912)
    useAnnouncementStore().currentPopup = announcement as never
    await nextTick()
    expect(body.classList.contains('modal-open')).toBe(true)
    expect(body.style.overflow).toBe('')
    expect(pageWidth()).toBe(1912)

    useAnnouncementStore().currentPopup = null
    await flushPromises()
    expect(body.classList.contains('modal-open')).toBe(false)
    expect(body.style.overflow).toBe('')
    expect(pageWidth()).toBe(1912)
  })
})

describe("nothing but the scroll lock writes the page's overflow", () => {
  const sources = import.meta.glob(['../../../**/*.{ts,vue}', '!../../../**/__tests__/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

  it('no component or module sets overflow on <body> or <html>', () => {
    const writers = Object.entries(sources)
      .filter(([, text]) => /document\.(body|documentElement)\.style\.(overflow\w*\s*=|setProperty\(\s*['"]overflow)/.test(text))
      .map(([path]) => path)
    expect(writers).toEqual([])
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import AccountActionMenu from '../AccountActionMenu.vue'
import type { Account } from '@/types'

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ isAdmin: false }) }))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

const account = {
  id: 1,
  platform: 'openai',
  type: 'oauth',
  status: 'active',
  rate_limit_reset_at: '2099-01-01T00:00:00Z'
} as Account

let menuHeight: number
let resizeMenu: ResizeObserverCallback

const getMenu = () => document.body.querySelector<HTMLElement>('.action-menu-content')!
const position = () => getMenu().style.translate.split(' ').map(parseFloat)
const frame = async () => { vi.advanceTimersToNextFrame(); await nextTick() }

function setViewport(width: number, height: number) {
  vi.stubGlobal('innerWidth', width)
  vi.stubGlobal('innerHeight', height)
  window.dispatchEvent(new Event('resize'))
}
function trigger(rect: DOMRect) {
  const anchor = document.body.appendChild(document.createElement('button'))
  anchor.getBoundingClientRect = () => rect
  return anchor
}
async function mountMenu(anchor = trigger(new DOMRect(950, 720, 32, 24))) {
  const wrapper = mount(AccountActionMenu, {
    props: { show: true, account, anchor, recoverable: true },
    global: { stubs: { Icon: true } }
  })
  await nextTick()
  return wrapper
}

enableAutoUnmount(afterEach)

describe('AccountActionMenu viewport positioning', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    menuHeight = 305
    setViewport(1024, 768)
    vi.stubGlobal('matchMedia', (media: string) => ({
      matches: media.includes('not all') && window.innerWidth > 820, media,
      addEventListener: vi.fn(), removeEventListener: vi.fn()
    }))
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(208)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return Math.min(menuHeight, parseFloat(this.style.maxHeight) || Infinity)
    })
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { resizeMenu = callback }
      observe = vi.fn()
      disconnect = vi.fn()
    })
    document.documentElement.dataset.motion = 'reduce'
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    delete document.documentElement.dataset.motion
    document.body.replaceChildren()
  })

  it('measures a long OAuth menu and opens above the last row', async () => {
    await mountMenu()
    expect(position()).toEqual([982 - 208, 720 - 305 - 6])
    expect(getMenu().textContent).toContain('admin.accounts.recoverState')
  })

  it('opens below the trigger when the complete menu fits', async () => {
    await mountMenu(trigger(new DOMRect(500, 100, 32, 24)))
    expect(position()).toEqual([324, 130])
  })

  it.each([0, 179, 370])('opens the phone sheet at either edge or in the middle (round 19, x=%i)', async (x) => {
    setViewport(390, 600)
    const wrapper = await mountMenu(trigger(new DOMRect(x, 550, 24, 24)))
    expect(getMenu().style.translate).toBe('')
    const scrim = document.querySelector<HTMLElement>('.m-pop-scrim.is-on')!
    expect(scrim).not.toBeNull()
    scrim.click()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('scrolls an oversized desktop menu under the header and preserves its recover action (7q-10)', async () => {
    setViewport(821, 220)
    const wrapper = await mountMenu(trigger(new DOMRect(10, 180, 24, 24)))
    expect(position()).toEqual([8, 65])
    expect(getMenu().style.maxHeight).toBe('109px')
    expect(getMenu().style.overflowY).toBe('auto')
    expect(getMenu().classList.contains('overscroll-contain')).toBe(true)
    getMenu().querySelector<HTMLElement>('[data-test="menu-recover-state"]')!.click()
    expect(wrapper.emitted('recover-state')).toEqual([[account]])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('repositions when menu content grows, and caps it when the viewport shrinks', async () => {
    const anchor = trigger(new DOMRect(950, 720, 32, 24))
    await mountMenu(anchor)
    menuHeight = 420
    resizeMenu([], {} as ResizeObserver)
    await frame()
    expect(position()).toEqual([774, 294])
    anchor.getBoundingClientRect = () => new DOMRect(800, 180, 24, 24)
    setViewport(821, 240)
    await frame()
    expect(position()).toEqual([605, 65])
    expect(getMenu().style.maxHeight).toBe('109px')
  })

  it('follows the visible opener on scroll and closes when it leaves view (round 19)', async () => {
    const anchor = trigger(new DOMRect(500, 600, 32, 24))
    const wrapper = await mountMenu(anchor)
    const [, top] = position()
    anchor.getBoundingClientRect = () => new DOMRect(500, 544, 32, 24)
    window.dispatchEvent(new Event('scroll'))
    await frame()
    expect(position()[1]).toBe(top - 56)
    expect(wrapper.emitted('close')).toBeUndefined()
    anchor.getBoundingClientRect = () => new DOMRect(500, -30, 32, 24)
    window.dispatchEvent(new Event('scroll'))
    await frame()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('remeasures after reopening on another row', async () => {
    const wrapper = await mountMenu()
    await wrapper.setProps({ show: false })
    expect(getMenu()).toBeNull()
    await wrapper.setProps({ show: true, anchor: trigger(new DOMRect(400, 100, 32, 24)) })
    await nextTick()
    expect(position()).toEqual([224, 130])
  })

  it('still closes on Escape and outside presses', async () => {
    const wrapper = await mountMenu()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    expect(wrapper.emitted('close')).toHaveLength(2)
  })
})

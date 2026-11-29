import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import UiMenu from '../UiMenu.vue'
import type { MenuItem } from '../types'

const ITEMS: MenuItem[] = [
  { key: 'edit', label: 'Edit', icon: 'edit', meta: '⌘E' },
  { key: 'zh', label: '中文', checked: false },
  { key: 'en', label: 'English', checked: true },
  { key: 'off', label: 'Unavailable', disabled: true },
  { key: 'del', label: 'Delete', danger: true, separator: true }
]

const wrappers: VueWrapper[] = []

function menu(props: Record<string, unknown> = {}, slots: Record<string, string> = {}) {
  const anchor = document.body.appendChild(document.createElement('button'))
  anchor.textContent = 'More'
  const w = mount(UiMenu, {
    props: { open: false, anchor, items: ITEMS, ...props, 'onUpdate:open': (v: boolean) => w.setProps({ open: v }) } as never,
    slots,
    attachTo: document.body
  })
  wrappers.push(w)
  return { w, anchor }
}

async function settle() {
  for (let i = 0; i < 4; i++) await nextTick()
}

const item = (key: string) => document.body.querySelector<HTMLButtonElement>(`.menu__item[data-key="${key}"]`)!
const items = () => Array.from(document.body.querySelectorAll<HTMLButtonElement>('.menu__item'))

function key(el: Element, k: string) {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })
  el.dispatchEvent(e)
  return e
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('UiMenu · items', () => {
  it('renders its items in a role="menu" popover', async () => {
    const { w } = menu({ ariaLabel: 'Row actions' })
    await w.setProps({ open: true })
    await settle()
    const pop = document.body.querySelector('.pop')
    expect(pop?.getAttribute('role')).toBe('menu')
    expect(pop?.getAttribute('aria-label')).toBe('Row actions')
    expect(pop?.classList.contains('pop--menu')).toBe(true)
    expect(items().map((b) => b.textContent?.trim())).toEqual(['Edit⌘E', '中文', 'English', 'Unavailable', 'Delete'])
    expect(item('edit').querySelector('svg')).not.toBeNull()
    expect(item('edit').querySelector('.menu__meta')?.textContent).toBe('⌘E')
  })

  it('plain actions are menuitems; choices are menuitemradio with the chosen one marked', async () => {
    const { w } = menu()
    await w.setProps({ open: true })
    await settle()
    expect(item('edit').getAttribute('role')).toBe('menuitem')
    expect(item('edit').hasAttribute('aria-checked')).toBe(false)
    expect(item('zh').getAttribute('role')).toBe('menuitemradio')
    expect(item('zh').getAttribute('aria-checked')).toBe('false')
    expect(item('en').getAttribute('aria-checked')).toBe('true')
    expect(item('en').classList.contains('is-checked')).toBe(true)
    expect(item('zh').classList.contains('is-checked')).toBe(false)
  })

  it('marks danger, disabled and separators', async () => {
    const { w } = menu()
    await w.setProps({ open: true })
    await settle()
    expect(item('del').classList.contains('is-danger')).toBe(true)
    expect(item('del').previousElementSibling?.getAttribute('role')).toBe('separator')
    expect(document.body.querySelectorAll('[role="separator"]')).toHaveLength(1)
    expect(item('off').disabled).toBe(true)
  })

  it('renders extra content from its slot', async () => {
    const { w } = menu({}, { default: '<p class="extra">Footer</p>' })
    await w.setProps({ open: true })
    await settle()
    expect(document.body.querySelector('.menu .extra')?.textContent).toBe('Footer')
  })
})

describe('UiMenu · running an item', () => {
  it('a click closes the menu and emits the item', async () => {
    const { w } = menu()
    await w.setProps({ open: true })
    await settle()
    item('zh').click()
    await nextTick()
    expect(w.emitted('update:open')).toEqual([[false]])
    expect(w.emitted('select')).toEqual([[ITEMS[1]]])
    vi.advanceTimersByTime(200)
    await nextTick()
    expect(document.body.querySelector('.pop')).toBeNull()
  })

  it('reports the pick before it closes, so a parent that forgets its row on close still has it', async () => {
    let closedBeforePick: boolean | null = null
    let wrapper: ReturnType<typeof menu>['w'] | null = null
    const { w } = menu({ onSelect: () => { closedBeforePick = !!wrapper?.emitted('update:open') } })
    wrapper = w
    await w.setProps({ open: true })
    await settle()
    item('zh').click()
    await nextTick()
    expect(closedBeforePick).toBe(false)
    expect(w.emitted('update:open')).toEqual([[false]])
  })

  it('a disabled item does nothing', async () => {
    const { w } = menu()
    await w.setProps({ open: true })
    await settle()
    item('off').click()
    expect(w.emitted('select')).toBeUndefined()
    expect(w.emitted('update:open')).toBeUndefined()
  })

  it('Esc closes it', async () => {
    const { w } = menu()
    await w.setProps({ open: true })
    await settle()
    key(item('edit'), 'Escape')
    expect(w.emitted('update:open')).toEqual([[false]])
    expect(w.emitted('select')).toBeUndefined()
  })
})

describe('UiMenu · keyboard', () => {
  it('↓/↑ move through the enabled items and wrap', async () => {
    const { w } = menu()
    await w.setProps({ open: true })
    await settle()
    item('edit').focus()
    const down = key(item('edit'), 'ArrowDown')
    expect(down.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(item('zh'))
    key(item('zh'), 'ArrowDown')
    key(item('en'), 'ArrowDown')
    // the disabled item is skipped
    expect(document.activeElement).toBe(item('del'))
    key(item('del'), 'ArrowDown')
    expect(document.activeElement).toBe(item('edit'))
    key(item('edit'), 'ArrowUp')
    expect(document.activeElement).toBe(item('del'))
  })

  it('opening from the keyboard focuses the chosen item', async () => {
    const { w, anchor } = menu()
    anchor.focus()
    await w.setProps({ open: true })
    await settle()
    expect(document.activeElement).toBe(item('en'))
  })

  it('…or the first item when nothing is chosen', async () => {
    const { w, anchor } = menu({ items: ITEMS.filter((i) => i.checked === undefined) })
    anchor.focus()
    await w.setProps({ open: true })
    await settle()
    expect(document.activeElement).toBe(item('edit'))
  })

  it('opening by pointer leaves focus where it was', async () => {
    const { w } = menu()
    await w.setProps({ open: true })
    await settle()
    expect(document.activeElement).toBe(document.body)
  })
})

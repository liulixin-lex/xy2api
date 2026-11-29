// Mobile list plan, step 2 (groups): below 1024px a group row shows only "⋯"; its menu holds the row's actions in the
// wide row's order, each with its own permission and disabled state.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import GroupActionMenu from '../GroupActionMenu.vue'
import { groupRowActions, hasRowActions } from '../groupRowActions'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
afterEach(() => { document.body.innerHTML = '' })

const full = { simpleMode: false, manage: true, adjustBalance: true }

describe('groupRowActions', () => {
  it('offers the board for OpenAI and composite routes for composite groups', () => {
    expect(groupRowActions({ platform: 'openai' }, full)).toEqual({ board: true, edit: true, duplicate: true, composite: false, rate: true, rpm: true, delete: true })
    expect(groupRowActions({ platform: 'composite' }, full)).toMatchObject({ board: false, composite: true })
  })
  it('keeps user rates for the balance permission and leaves only the basics in simple mode', () => {
    expect(groupRowActions({ platform: 'anthropic' }, { ...full, adjustBalance: false }).rate).toBe(false)
    expect(groupRowActions({ platform: 'openai' }, { ...full, simpleMode: true })).toEqual({ board: false, edit: true, duplicate: false, composite: false, rate: false, rpm: false, delete: true })
  })
  it('gives a viewer without the groups permission only the board', () => {
    const viewer = groupRowActions({ platform: 'openai' }, { ...full, manage: false })
    expect(Object.entries(viewer).filter(([, on]) => on).map(([key]) => key)).toEqual(['board'])
    expect(hasRowActions(groupRowActions({ platform: 'anthropic' }, { ...full, manage: false }))).toBe(false)
  })
})

// Batch 3F: the menu is the kit's UiMenu (a popover on the desktop, a bottom sheet on a phone; its keys, Escape and
// focus are UiMenu's). Here: the items, their order, permissions and disabled state, and the group an item runs for.
describe('GroupActionMenu', () => {
  const mountMenu = (props: Record<string, unknown> = {}) => {
    const anchor = document.body.appendChild(document.createElement('button'))
    return mount(GroupActionMenu, {
      props: { show: true, group: { id: 7, name: 'g' }, anchor, actions: groupRowActions({ platform: 'openai' }, full), ...props },
      global: { stubs: { Icon: true } },
      attachTo: document.body,
    })
  }
  const items = () => [...document.body.querySelectorAll<HTMLButtonElement>('.menu__item')]

  it("lists the allowed actions in the wide row's order and reports the chosen one with its group", async () => {
    const wrapper = mountMenu()
    await nextTick()
    expect(items().map((el) => el.dataset.key)).toEqual(['board', 'edit', 'duplicate', 'rate', 'rpm', 'delete'])
    items().find((el) => el.dataset.key === 'rpm')!.click()
    await nextTick()
    expect(wrapper.emitted('action')).toEqual([['rpm', { id: 7, name: 'g' }]])
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('keeps the group an item runs for though the page lets go of it when the menu closes', async () => {
    const wrapper = mountMenu()
    await nextTick()
    const item = items().find((el) => el.dataset.key === 'edit')!
    await wrapper.setProps({ group: null })
    item.click()
    expect(wrapper.emitted('action')).toEqual([['edit', { id: 7, name: 'g' }]])
    wrapper.unmount()
  })

  it('disables copying while the group is being copied', async () => {
    const wrapper = mountMenu({ duplicating: true })
    await nextTick()
    const item = items().find((el) => el.dataset.key === 'duplicate')!
    expect(item.disabled).toBe(true)
    expect(item.textContent?.trim()).toBe('admin.groups.duplicating')
    wrapper.unmount()
  })
})

import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { update } = vi.hoisted(() => ({ update: vi.fn() }))
vi.mock('@/api/admin', () => ({ adminAPI: { announcements: { update } } }))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }) }
})

import AnnouncementDrawer from '../drawer/AnnouncementDrawer.vue'
import AnnouncementDrawerEdit from '../drawer/AnnouncementDrawerEdit.vue'
import { announcementPatch, draftOf, targetingLines } from '../announcementRows'

const item = {
  id: 10,
  title: 'Top up below $10',
  content: '**Top up** soon',
  status: 'active',
  notify_mode: 'popup',
  targeting: { any_of: [{ all_of: [{ type: 'balance', operator: 'lt', value: 10 }] }, { all_of: [{ type: 'subscription', operator: 'in', group_ids: [1, 9] }] }] },
  starts_at: '2026-11-20T00:00:00Z',
  created_at: '2026-11-19T08:30:00Z',
  updated_at: '2026-11-22T10:05:00Z'
}
const groups = [{ id: 1, name: 'GPT 标准' }]
const t = (key: string) => key

describe('announcement pieces', () => {
  it('sends only what changed: a cleared time as 0, an untouched one left out', () => {
    const draft = draftOf(item as never)
    expect(announcementPatch(item as never, draft)).toEqual({})
    draft.status = 'archived'
    draft.starts_at_str = ''
    const patch = announcementPatch(item as never, draft)
    expect(patch).toEqual({ status: 'archived', starts_at: 0 })
  })

  it('leaves out a time carrying seconds the minute input cannot show, while it is not edited (3H-17)', () => {
    const timed = { ...item, starts_at: '2026-11-20T00:00:57Z', ends_at: '2026-12-01T12:30:42Z' }
    const draft = draftOf(timed as never)
    expect(announcementPatch(timed as never, draft)).toEqual({})
    draft.notify_mode = 'silent'
    expect(announcementPatch(timed as never, draft)).toEqual({ notify_mode: 'silent' })
    // An edited time is sent as typed, to the minute.
    draft.ends_at_str = draft.ends_at_str.replace(/T\d\d:\d\d$/, 'T13:00')
    const ends = announcementPatch(timed as never, draft).ends_at as number
    expect(new Date(ends * 1000).getMinutes()).toBe(0)
    expect(new Date(ends * 1000).getSeconds()).toBe(0)
  })

  it('writes the audience in words, an unknown package by its id', () => {
    expect(targetingLines(item.targeting as never, groups as never, t)).toEqual([
      ['admin.announcements.form.conditionBalance admin.announcements.operators.lt 10'],
      ['admin.announcements.form.conditionSubscription GPT 标准、#9']
    ])
  })

  it('reads the announcement, renders its content and hands its actions to the page', async () => {
    const wrapper = mount(AnnouncementDrawer, { attachTo: document.body, props: { open: true, tab: 'overview', item: item as never, ids: [12, 10, 9], groups: groups as never, canManage: true } })
    await flushPromises()
    expect(document.body.querySelector('[data-test="ann-drawer-content"]')!.innerHTML).toContain('<strong>Top up</strong>')
    ;(document.body.querySelector('[data-test="ann-drawer-reads"]') as HTMLButtonElement).click()
    expect(wrapper.emitted('act')!.at(-1)).toEqual(['reads', item])
    ;(document.body.querySelector('[aria-label="nav.nextItem"]') as HTMLButtonElement).click()
    expect(wrapper.emitted('navigate')!.at(-1)).toEqual([9])
    wrapper.unmount()
  })

  it('saves the quick edit as a patch of the changed fields', async () => {
    update.mockResolvedValue({ ...item, notify_mode: 'silent' })
    const wrapper = mount(AnnouncementDrawerEdit, { props: { item: item as never } })
    expect(wrapper.get('[data-test="ann-edit-save"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-test="ann-edit-notify"] .seg__opt[data-value="silent"]').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith(10, { notify_mode: 'silent' })
    expect(wrapper.emitted('saved')![0][0]).toMatchObject({ notify_mode: 'silent' })
  })

  it('changes only the notice mode of an announcement whose times carry seconds (3H-17)', async () => {
    const timed = { ...item, starts_at: '2026-11-20T00:00:57Z', ends_at: '2026-12-01T12:30:42Z' }
    update.mockReset().mockResolvedValue({ ...timed, notify_mode: 'silent' })
    const wrapper = mount(AnnouncementDrawerEdit, { props: { item: timed as never } })
    await wrapper.get('[data-test="ann-edit-notify"] .seg__opt[data-value="silent"]').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledWith(10, { notify_mode: 'silent' })
  })
})

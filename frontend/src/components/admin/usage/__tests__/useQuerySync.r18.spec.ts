// R18 fix (R-logic #9): a link-settable filter keeps the URL in step — replaced when it changes, removed when cleared,
// every other param kept — so a reload shows what is set now, not what the link once said.
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { nextQuery, useQuerySync } from '../useQuerySync'

describe('nextQuery', () => {
  it('writes the values over the query, removes a cleared one, keeps the rest, and says when nothing changes', () => {
    expect(nextQuery({ user_id: '12', tab: 'errors', start_date: '2026-11-01' }, { user_id: undefined, account_id: null })).toEqual({
      tab: 'errors',
      start_date: '2026-11-01',
    })
    expect(nextQuery({ tab: 'errors' }, { user_id: 7 })).toEqual({ tab: 'errors', user_id: '7' })
    expect(nextQuery({ user_id: '7', tab: 'errors' }, { user_id: 7, account_id: undefined })).toBeNull()
    expect(nextQuery({ model: 'gpt-5.1' }, { model: '' })).toEqual({})
  })
})

describe('useQuerySync', () => {
  function setup(query: Record<string, string>) {
    const userId = ref<number | undefined>(Number(query.user_id) || undefined)
    const accountId = ref<number | undefined>(undefined)
    const currentRoute = ref({ query: { ...query }, hash: '#list' })
    const replace = vi.fn(async (to: { query: Record<string, string>; hash: string }) => {
      currentRoute.value = { query: to.query, hash: to.hash }
    })
    const Page = defineComponent({
      setup() {
        useQuerySync(() => ({ user_id: userId.value, account_id: accountId.value }))
        return () => h('div')
      },
    })
    mount(Page, { global: { config: { globalProperties: { $router: { currentRoute, replace } } } } as never })
    return { userId, accountId, replace, currentRoute }
  }

  it('removes ?user_id= when a header, chip or cell clears the deep-linked user, keeping the other params', async () => {
    const s = setup({ user_id: '12', tab: 'errors' })
    s.userId.value = undefined
    await nextTick()
    expect(s.replace).toHaveBeenCalledTimes(1)
    expect(s.currentRoute.value).toEqual({ query: { tab: 'errors' }, hash: '#list' })
  })

  it('replaces the param when another user or account is picked, and does nothing when the URL already says so', async () => {
    const s = setup({ tab: 'errors' })
    s.userId.value = 101
    s.accountId.value = 9
    await nextTick()
    expect(s.currentRoute.value.query).toEqual({ tab: 'errors', user_id: '101', account_id: '9' })
    s.replace.mockClear()
    s.userId.value = 101
    await nextTick()
    expect(s.replace).not.toHaveBeenCalled()
  })

  it('keeps working without a router (a page mounted on its own)', async () => {
    const userId = ref<number | undefined>(1)
    const Page = defineComponent({
      setup() {
        useQuerySync(() => ({ user_id: userId.value }))
        return () => h('div')
      },
    })
    mount(Page)
    userId.value = undefined
    await nextTick()
  })
})

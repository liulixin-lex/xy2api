// Round 13 (P): a group's categories are capsules in their own hue: the n-th category in the admin's order takes the n-th
// hue of utils/categoryTone.ts CATEGORY_CYCLE, so a category is one colour on every row and the first few differ.
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import GroupCategoryTags from '../GroupCategoryTags.vue'
import { useGroupCategoriesStore } from '@/stores/groupCategories'
import { CATEGORY_CYCLE, cycleTone } from '@/utils/categoryTone'

vi.mock('@/api/admin/groupCategories', () => ({ default: { list: vi.fn(async () => []), save: vi.fn() } }))

describe('GroupCategoryTags', () => {
  it('writes each category in the hue of its place in the admin’s order', () => {
    setActivePinia(createPinia())
    const store = useGroupCategoriesStore()
    store.categories = [
      { id: 30, name: 'C', sort_order: 0, group_ids: [7] },
      { id: 10, name: 'A', sort_order: 1, group_ids: [7, 8] },
      { id: 20, name: 'B', sort_order: 2, group_ids: [8] }
    ]
    const tags = (groupId: number) => mount(GroupCategoryTags, { props: { groupId } }).findAll('.gct-tag')
    expect(tags(7).map((t) => [t.text(), t.attributes('data-cat')])).toEqual([['C', String(CATEGORY_CYCLE[0])], ['A', String(CATEGORY_CYCLE[1])]])
    // the same category, the same hue, on another group's row
    expect(tags(8).map((t) => [t.text(), t.attributes('data-cat')])).toEqual([['A', String(CATEGORY_CYCLE[1])], ['B', String(CATEGORY_CYCLE[2])]])
    for (const t of tags(8)) expect(t.classes()).toContain('capsule')
  })

  it('cycles past the last hue, blue and green first, no amber', () => {
    expect(CATEGORY_CYCLE.slice(0, 2)).toEqual([1, 7])
    expect(cycleTone(CATEGORY_CYCLE.length)).toBe(CATEGORY_CYCLE[0])
    expect(new Set(CATEGORY_CYCLE).size).toBe(8)
  })
})

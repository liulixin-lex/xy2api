import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, provide, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { createShellBar, SHELL_BAR_KEY } from '../shellBar'
import PageBar from '../PageBar.vue'

describe('PageBar', () => {
  it('tells the bar about a slot the page fills after it mounted, and about one it empties', async () => {
    const shell = createShellBar()
    const chips = ref<string[]>([])
    const Page = defineComponent({
      setup() {
        provide(SHELL_BAR_KEY, shell)
        // As a page writes it: <template v-if="chips.length" #filters>
        return () => h(PageBar, { stamp: '10:00' }, chips.value.length ? { filters: () => chips.value.map((c) => h('span', c)) } : {})
      }
    })
    const wrapper = mount(Page)
    await nextTick()
    expect(shell.state.slots.filters).toBe(false)
    chips.value = ['状态 失败']
    await nextTick()
    expect(shell.state.slots.filters).toBe(true)
    chips.value = []
    await nextTick()
    expect(shell.state.slots.filters).toBe(false)
    wrapper.unmount()
  })

  it("hands a detail page's way back to the bar and takes it away on leaving", async () => {
    const shell = createShellBar()
    const Page = defineComponent({
      setup() {
        provide(SHELL_BAR_KEY, shell)
        return () => h(PageBar, { title: '工单 #7', back: { to: '/admin/support-tickets?tab=tickets', label: '返回列表' } })
      }
    })
    const wrapper = mount(Page)
    await nextTick()
    expect(shell.state.back).toEqual({ to: '/admin/support-tickets?tab=tickets', label: '返回列表' })
    wrapper.unmount()
    expect(shell.state.back).toBeNull()
  })
})

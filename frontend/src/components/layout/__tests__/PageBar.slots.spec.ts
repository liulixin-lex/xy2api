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
})

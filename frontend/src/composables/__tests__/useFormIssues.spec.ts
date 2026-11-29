import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { useFormIssues } from '../useFormIssues'

const laidOut = (el: Element) => {
  el.getClientRects = () => [{ top: 0, bottom: 10, left: 0, right: 10, width: 10, height: 10 }] as unknown as DOMRectList
}

const mountForm = (fallback: (message: string) => void) => {
  let api!: ReturnType<typeof useFormIssues>
  const Form = defineComponent({
    setup() {
      const root = ref<HTMLElement | null>(null)
      api = useFormIssues({ root: () => root.value, fallback })
      return () =>
        h('form', { ref: root }, [
          h('div', { 'data-field': 'name' }, [h('input', { name: 'name' }), api.text('name') ? h('p', { class: 'err' }, api.text('name')) : null]),
          h('div', { 'data-field': 'other' }, [h('input', { name: 'other' })])
        ])
    }
  })
  const wrapper = mount(Form, { attachTo: document.body })
  return { wrapper, api: () => api }
}

describe('useFormIssues', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('shows the message under a laid-out field, focuses it, and clears when that field is edited', async () => {
    const fallback = vi.fn()
    const { wrapper, api } = mountForm(fallback)
    laidOut(wrapper.get('[data-field="name"]').element)

    expect(api().fail('name', 'Name is required')).toBe(false)
    await nextTick()
    await nextTick()
    expect(fallback).not.toHaveBeenCalled()
    expect(wrapper.get('.err').text()).toBe('Name is required')
    expect(document.activeElement).toBe(wrapper.get('input[name="name"]').element)

    // Typing in another field leaves the message; typing in its own field clears it.
    await wrapper.get('input[name="other"]').trigger('input')
    expect(api().text('name')).toBe('Name is required')
    await wrapper.get('input[name="name"]').trigger('input')
    expect(api().text('name')).toBe('')
    wrapper.unmount()
  })

  it('falls back to the toast for a field that is not on screen', () => {
    const fallback = vi.fn()
    const { wrapper, api } = mountForm(fallback)
    api().fail('name', 'Name is required')
    api().fail('missing', 'Elsewhere')
    expect(fallback).toHaveBeenNthCalledWith(1, 'Name is required')
    expect(fallback).toHaveBeenNthCalledWith(2, 'Elsewhere')
    expect(api().text('name')).toBe('')
    wrapper.unmount()
  })
})

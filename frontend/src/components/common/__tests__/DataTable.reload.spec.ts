import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import DataTable from '../DataTable.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

const stubViewport = (desktop: boolean) => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: desktop,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  })
}

const columns = [{ key: 'name', label: 'Name' }]
const page = (suffix = '') => [
  { id: 1, name: `One${suffix}` },
  { id: 2, name: `Two${suffix}` }
]

describe('DataTable reload with rows on screen', () => {
  it('keeps the same row nodes on the desktop table, shows a progress bar and aria-busy, and no skeleton', async () => {
    stubViewport(true)
    const wrapper = mount(DataTable, { props: { columns, data: page(), rowKey: 'id' } })
    await wrapper.vm.$nextTick()
    const before = wrapper.get('tbody tr[data-row-id="1"]').element

    await wrapper.setProps({ loading: true })
    expect(wrapper.get('tbody tr[data-row-id="1"]').element).toBe(before)
    expect(wrapper.find('tbody .animate-pulse').exists()).toBe(false)
    expect((wrapper.get('[data-test="table-progress"]').element as HTMLElement).style.display).not.toBe('none')
    expect(wrapper.get('.table-wrapper').attributes('aria-busy')).toBe('true')
    expect(wrapper.get('.table-wrapper').attributes('inert')).toBeUndefined()

    // The reload answers with new objects for the same rows: the nodes are patched in place.
    await wrapper.setProps({ data: page(' (new)'), loading: false })
    const after = wrapper.get('tbody tr[data-row-id="1"]')
    expect(after.element).toBe(before)
    expect(after.text()).toContain('One (new)')
    expect((wrapper.get('[data-test="table-progress"]').element as HTMLElement).style.display).toBe('none')
    expect(wrapper.get('.table-wrapper').attributes('aria-busy')).toBeUndefined()
  })

  it('still shows the skeleton for a load with no rows yet', async () => {
    stubViewport(true)
    const wrapper = mount(DataTable, { props: { columns, data: [], loading: true } })
    expect(wrapper.findAll('tbody tr .animate-pulse')).toHaveLength(5)
    expect((wrapper.get('[data-test="table-progress"]').element as HTMLElement).style.display).toBe('none')
  })
})

describe('DataTable swapping in a new result (round 11)', () => {
  const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: from + i, name: `Row ${from + i}` }))
  function rig() {
    stubViewport(true)
    document.documentElement.dataset.motion = 'full'
    const calls: Array<{ el: Element; frames: Keyframe[] }> = []
    const proto = HTMLElement.prototype as unknown as { animate?: unknown }
    proto.animate = function (this: Element, frames: Keyframe[]) {
      calls.push({ el: this, frames })
      return { cancel() {} }
    }
    return {
      calls,
      done: () => {
        delete proto.animate
        delete document.documentElement.dataset.motion
      }
    }
  }

  it('fades the body in once for another page or order, never for the same rows refreshed', async () => {
    const { calls, done } = rig()
    const wrapper = mount(DataTable, { props: { columns, data: rows(1, 10), rowKey: 'id' } })
    await wrapper.vm.$nextTick()
    const body = wrapper.get('tbody').element

    await wrapper.setProps({ data: rows(1, 10).map((r) => ({ ...r, name: r.name + '!' })) })
    expect(calls).toHaveLength(0)

    await wrapper.setProps({ data: rows(11, 10) })
    expect(calls).toHaveLength(1)
    expect(calls[0].el).toBe(body)
    expect(calls[0].frames).toEqual([{ opacity: 0.5 }, { opacity: 1 }])

    await wrapper.setProps({ data: rows(11, 10).reverse() })
    expect(calls).toHaveLength(2)

    document.documentElement.dataset.motion = 'reduce'
    await wrapper.setProps({ data: rows(30, 10) })
    expect(calls).toHaveLength(2)
    done()
  })
})

/**
 * Round 20 (p2 §3.1, §3.3), the list pages' header:
 * - the stuck state is a class on the table header (usePaperList headClass → DataTable head-class), not on the list
 *   layout, whose class change restyled every row at the moment the header stuck or came loose;
 * - "reveal once": while the skeleton shows, the header keeps its band and hides its labels (opacity, so they stay in
 *   the accessibility tree and a focused header control keeps its focus); they show with the first rows.
 */
import { mount } from '@vue/test-utils'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import DataTable from '@/components/common/DataTable.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

const SRC = resolve(process.cwd(), 'src')
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path)
    return /\.(vue|ts)$/.test(name) ? [path] : []
  })
const plain = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const desk = plain(readFileSync(resolve(__dirname, '../listDesk.css'), 'utf8'))
const dataTable = plain(readFileSync(resolve(__dirname, '../../../common/DataTable.vue'), 'utf8'))

describe('the stuck header is the header’s class', () => {
  it('styles the stuck header from the <thead>, never from the layout', () => {
    expect(desk).toMatch(/\.ld-layout \.table-wrapper :where\(thead\)\.is-head-stuck \.sticky-header-cell \{/)
    expect(desk).not.toMatch(/\.ld-layout\.is-head-stuck/)
  })

  it('wires the stuck class into the table on every page that uses the paper list', () => {
    const pages = files(SRC).filter((path) => !path.endsWith('usePaperList.ts') && /usePaperList\(/.test(readFileSync(path, 'utf8')))
    expect(pages.length).toBeGreaterThanOrEqual(20)
    const missing = pages
      .filter((path) => !/:head-class="paper\.headClass\.value"/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path))
    expect(missing).toEqual([])
  })
})

describe('reveal once: the header’s labels show with the first rows', () => {
  const columns = [
    { key: 'name', label: 'Name', sortable: true },
    { key: 'value', label: 'Value' }
  ]
  const rows = [
    { id: 1, name: 'One', value: 1 },
    { id: 2, name: 'Two', value: 2 }
  ]

  it('veils the labels while the skeleton shows and unveils them in the render that brings the rows', async () => {
    const wrapper = mount(DataTable, { props: { columns, data: [], loading: true, rowKey: 'id' } })
    expect(wrapper.findAll('tbody tr')).toHaveLength(5)
    expect(wrapper.find('tbody .animate-pulse').exists()).toBe(true)
    expect(wrapper.get('thead').classes()).toContain('dt-veiled')
    // The labels are still there (read by a screen reader; the sort button stays focusable).
    expect(wrapper.get('thead').text()).toContain('Name')
    expect(wrapper.get('[data-test="sort-name"]').attributes('disabled')).toBeUndefined()

    await wrapper.setProps({ data: rows, loading: false })
    expect(wrapper.find('tbody tr[data-row-id="1"]').exists()).toBe(true)
    expect(wrapper.get('thead').classes()).not.toContain('dt-veiled')
    wrapper.unmount()
  })

  it('never veils a header over rows: a reload keeps them, and an empty answer shows the labels', async () => {
    const wrapper = mount(DataTable, { props: { columns, data: rows, rowKey: 'id' } })
    await wrapper.setProps({ loading: true })
    expect(wrapper.get('thead').classes()).not.toContain('dt-veiled')
    await wrapper.setProps({ data: [], loading: false })
    expect(wrapper.get('thead').classes()).not.toContain('dt-veiled')
    wrapper.unmount()
  })

  it('keeps the page’s header classes beside the veil', () => {
    const wrapper = mount(DataTable, { props: { columns, data: [], loading: true, headClass: 'is-head-stuck' } })
    expect(wrapper.get('thead').classes()).toEqual(expect.arrayContaining(['dt-veiled', 'is-head-stuck']))
    wrapper.unmount()
  })

  it('hides the labels by opacity alone: nothing is laid out differently, nothing leaves the accessibility tree', () => {
    const rule = dataTable.match(/\.table-header\.dt-veiled \.sticky-header-cell > :where\(:not\(([^{]*)\)\) \{([^}]*)\}/)
    expect(rule?.[2].trim()).toBe('opacity: 0;')
    // Review #8: a header control with keyboard focus (and its ring) and a check box that can be used stay visible;
    // :where() keeps the rule's weight that of `> *`.
    expect(rule?.[1].split(/,\s*/)).toEqual([':focus-visible', ':has(:focus-visible)', ":has(input[type='checkbox']:enabled)"])
  })
})

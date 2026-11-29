import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import Select from '../Select.vue'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

const options = [
  { value: '', label: 'All' },
  { value: '1', label: 'A group with a name far longer than a toolbar filter is wide' }
]

// A long chosen value in the dense toolbar control (12.6): the trigger first widens to hold it, between the page's
// bounds, and only then wraps — never an ellipsis, never a fixed height that would cut the second line.
describe('Select sm, a long chosen value', () => {
  it('grows between the bounds the page sets only when asked', () => {
    const grow = mount(Select, { props: { modelValue: '1', options, size: 'sm', grow: true } })
    expect(grow.classes()).toContain('select-grow')
    expect(mount(Select, { props: { modelValue: '1', options, size: 'sm' } }).classes()).not.toContain('select-grow')
    expect(mount(Select, { props: { modelValue: '1', options, grow: true } }).classes()).not.toContain('select-grow')
    expect(grow.get('.select-value').text()).toBe(options[1].label)
  })

  it('has a minimum height, not a fixed one, so a wrapped value is whole', () => {
    const css = readFileSync(join(process.cwd(), 'src/components/common/Select.vue'), 'utf8')
    const sm = css.slice(css.indexOf('.select-trigger.select-trigger--sm {'))
    const rule = sm.slice(0, sm.indexOf('}'))
    expect(rule).toMatch(/height: auto;/)
    expect(rule).toMatch(/min-height: var\(--control-height\);/)
    expect(css).toMatch(/\.select-grow \{\s*width: max-content;\s*min-width: var\(--select-min, 0px\);\s*max-width: var\(--select-max, 240px\);/)
  })
})

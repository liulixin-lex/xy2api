import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import UiButton from '../UiButton.vue'

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
})

function button(props: Record<string, unknown> = {}, slots: Record<string, string> = {}) {
  const w = mount(UiButton, { props: props as never, slots })
  wrappers.push(w)
  return w
}

describe('UiButton', () => {
  it('is a secondary type="button" by default', () => {
    const w = button({ label: 'Save' })
    expect(w.attributes('type')).toBe('button')
    expect(w.classes()).toEqual(expect.arrayContaining(['btn', 'btn--secondary']))
    expect(w.get('.btn__label').text()).toBe('Save')
    expect(w.attributes('disabled')).toBeUndefined()
    expect(w.attributes('aria-busy')).toBeUndefined()
  })

  it.each(['primary', 'secondary', 'ghost', 'danger'])('variant %s', (variant) => {
    expect(button({ variant }).classes()).toContain(`btn--${variant}`)
  })

  it('takes size and type', () => {
    const w = button({ size: 'sm', type: 'submit' })
    expect(w.classes()).toContain('btn--sm')
    expect(w.attributes('type')).toBe('submit')
  })

  it('the default slot replaces the label', () => {
    expect(button({ label: 'Save' }, { default: '<b>Save all</b>' }).get('.btn__label').html()).toContain('<b>Save all</b>')
  })

  it('icon-only: no label text; the label becomes its name and tip', () => {
    const w = button({ label: 'Edit', icon: 'edit', iconOnly: true })
    expect(w.classes()).toContain('btn--icon')
    expect(w.find('.btn__label').exists()).toBe(false)
    expect(w.attributes('aria-label')).toBe('Edit')
    expect(w.attributes('title')).toBe('Edit')
    expect(w.find('svg').exists()).toBe(true)
  })

  it('a labelled button has no aria-label or title of its own', () => {
    const w = button({ label: 'Edit', icon: 'edit' })
    expect(w.attributes('aria-label')).toBeUndefined()
    expect(w.attributes('title')).toBeUndefined()
  })

  it('loading: busy, disabled, a spinner in place of the icon', () => {
    const w = button({ label: 'Save', icon: 'edit', loading: true })
    expect(w.attributes('aria-busy')).toBe('true')
    expect(w.attributes('disabled')).toBeDefined()
    const icons = w.findAll('svg')
    expect(icons).toHaveLength(1)
    expect(icons[0].classes()).toContain('animate-spin')
  })

  it('disabled blocks clicks', async () => {
    let clicks = 0
    const w = mount(UiButton, { props: { label: 'Go', disabled: true }, attrs: { onClick: () => clicks++ } })
    wrappers.push(w)
    expect(w.attributes('disabled')).toBeDefined()
    ;(w.element as HTMLButtonElement).click()
    expect(clicks).toBe(0)
  })

  it('passes clicks through when enabled', async () => {
    let clicks = 0
    const w = mount(UiButton, { props: { label: 'Go' }, attrs: { onClick: () => clicks++ } })
    wrappers.push(w)
    await w.trigger('click')
    expect(clicks).toBe(1)
  })
})

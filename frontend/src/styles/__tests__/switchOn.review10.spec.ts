/**
 * Round 10 (T8): a switch that is on is a state (enabled, schedulable), so it is the success green everywhere, as the
 * kit's .tgl and the shared .switch-active already were; never the brand orange that the old `bg-primary-600` on-class
 * turned into once the primary scale became the brand orange. Real components, styled by the app's real CSS.
 */
import { mount } from '@vue/test-utils'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import QuotaNotifyToggle from '@/components/account/QuotaNotifyToggle.vue'
import ToggleSwitch from '@/components/payment/ToggleSwitch.vue'
import { applyAppStyles, parseColor, sameColor, setTheme, type Theme } from '@/__tests__/helpers/appStyles'

const SRC = resolve(__dirname, '../..')
let remove: (() => void) | null = null
afterEach(() => {
  remove?.()
  remove = null
  document.body.innerHTML = ''
})

const ok = () => parseColor('var(--ok)')
const bg = (el: Element) => parseColor(getComputedStyle(el).backgroundColor, el)

describe('a switch that is on is green (round 10)', () => {
  it.each<Theme>(['light', 'dark'])('%s: the account dialog switch (QuotaNotifyToggle) on is --ok, off is not', async (theme) => {
    setTheme(theme)
    const host = defineComponent({
      props: { on: Boolean },
      setup: (props) => () => h('div', { class: 'afd' }, [h(QuotaNotifyToggle, { enabled: props.on, threshold: null, thresholdType: null })])
    })
    const on = mount(host, { props: { on: true }, attachTo: document.body })
    const off = mount(host, { props: { on: false }, attachTo: document.body })
    remove = await applyAppStyles({ files: ['components/account/form/accountForm.css'] })
    expect(sameColor(bg(on.get('button.afd-switch').element), ok())).toBe(true)
    expect(sameColor(bg(off.get('button.afd-switch').element), ok())).toBe(false)
  })

  it.each<Theme>(['light', 'dark'])('%s: the payment switch (ToggleSwitch) on is --ok', async (theme) => {
    setTheme(theme)
    const w = mount(ToggleSwitch, { props: { label: 'x', checked: true }, attachTo: document.body })
    remove = await applyAppStyles()
    expect(sameColor(bg(w.get('[role="switch"]').element), ok())).toBe(true)
  })

  it('no hand-built switch in the app turns on with the primary (brand) scale', () => {
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n)
        if (n === '__tests__') return []
        return statSync(p).isDirectory() ? files(p) : n.endsWith('.vue') ? [p] : []
      })
    const offenders: string[] = []
    for (const file of files(SRC)) {
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, i) => {
        const near = lines.slice(i, i + 14).join('\n')
        const isSwitch = /translate-x-(4|5)\b|after:translate-x-full/.test(near)
        if (isSwitch && /\?\s*'bg-(primary|accent)-\d+'|peer-checked:bg-(primary|accent)/.test(line)) offenders.push(`${relative(SRC, file)}:${i + 1}`)
        if (isSwitch && /^\s*\?\s*'bg-(primary|accent)-\d+'\s*$/.test(line)) offenders.push(`${relative(SRC, file)}:${i + 1}`)
      })
    }
    expect(offenders).toEqual([])
  })
})

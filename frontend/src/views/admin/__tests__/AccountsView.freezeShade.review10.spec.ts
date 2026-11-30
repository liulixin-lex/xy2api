/**
 * Astra round-10 review #8: in the dark theme the frozen columns drew the light theme's shade. The scoped rule
 * `:global(.dark) .account-table` compiles to a bare `.dark` rule on <html>, and the table's own light value then
 * overrode what it inherited, so the shade off the frozen edge was black at .10 instead of .34.
 *
 * This compiles the page's real stylesheet as the build does (Vue's scoped compiler, then lightningcss with the
 * configured CSS target) and lets the DOM resolve the cascade for a table in each theme.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../../..')
const fromVite = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))
const fromVue = createRequire(createRequire(resolve(root, 'package.json')).resolve('vue/package.json'))
const lightningcss = fromVite('lightningcss') as typeof import('lightningcss')
const { compileStyle, parse } = fromVue('@vue/compiler-sfc') as typeof import('@vue/compiler-sfc')

const ID = 'data-v-f1review'

/** The page's scoped stylesheet as production ships it. */
function productionCss(): string {
  const file = resolve(root, 'src/views/admin/AccountsView.vue')
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const block = descriptor.styles.find((style) => style.scoped)!
  // Tailwind's own at-rule and function are resolved by its plugin before this step; neither touches the shade.
  const source = block.content.replace(/@reference[^;]*;/g, '').replace(/theme\('[^']*'\)/g, 'currentColor')
  const scoped = compileStyle({ source, filename: file, id: ID, scoped: true })
  expect(scoped.errors).toEqual([])
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8')
  const queries = [...(config.match(/cssTarget:\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, b, v]) => `${b} ${v}`)
  const targets = lightningcss.browserslistToTargets(queries)
  return lightningcss.transform({ filename: 'AccountsView.css', code: Buffer.from(scoped.code), minify: true, targets, errorRecovery: true }).code.toString()
}

const css = productionCss()

/** The shade's rules from that stylesheet (the DOM's CSS parser stops at some of the page's other at-rules). */
const shadeRules = [...css.matchAll(/[^{}]*\{[^{}]*--acc-freeze-shade:[^{}]*\}/g)].map((match) => match[0]).join('\n')

function shadeIn(theme: 'light' | 'dark') {
  const style = document.createElement('style')
  // The themes' shadow base (graphite-light / graphite-dark): the shade's colour, its strength is this page's.
  style.textContent = `:root{--shade:39, 30, 24}\n:root.dark{--shade:0, 0, 0}\n${shadeRules}`
  document.head.appendChild(style)
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.documentElement.dataset.theme = theme
  const table = document.createElement('div')
  table.className = 'account-table'
  table.setAttribute(ID, '')
  document.body.appendChild(table)
  return getComputedStyle(table).getPropertyValue('--acc-freeze-shade').replace(/\s+/g, '')
}

afterEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  document.documentElement.classList.remove('dark')
  delete document.documentElement.dataset.theme
})

describe('the frozen columns\' shade per theme (Astra round-10 #8)', () => {
  it('is .10 in the light theme and .34 in the dark one, as production cascades it', () => {
    expect(shadeIn('light')).toBe('rgba(39,30,24,.1)')
    document.head.innerHTML = ''
    document.body.innerHTML = ''
    expect(shadeIn('dark')).toBe('rgba(0,0,0,.34)')
  })

  it('draws both frozen edges with that shade', () => {
    const flat = css.replace(/\s+/g, '')
    expect(flat).toMatch(/\.is-scrollable\.sticky-col-left-second:after\{[^}]*linear-gradient\(90deg,var\(--acc-freeze-shade\),transparent\)/)
    expect(flat).toMatch(/\.is-scrollable\.sticky-col-right:before\{[^}]*linear-gradient\(270deg,var\(--acc-freeze-shade\),transparent\)/)
  })

  it('leaves no bare `.dark` rule behind (a scoped `:global(.dark) X` drops X)', () => {
    expect(css).not.toMatch(/(^|\})\.dark\{/)
  })
})

/**
 * Round 11 F2 (less noise: a table keeps its horizontal lines only). The frozen columns lose the 1px rule on their edge;
 * while the table can scroll sideways a soft shade falls off that edge over the cells passing under, header and body
 * in one, in every table. It is the round-10 shade the accounts page alone had (Astra round-10 review #8 settled its
 * strength per theme: .10 light, .34 dark, the dark one a complete selector so the light value cannot override it).
 *
 * This compiles DataTable's real stylesheets as the build does (Vue's scoped compiler, then lightningcss with the
 * configured CSS target) and lets the DOM resolve the shade's strength in each theme. The shade itself (a pseudo-element)
 * is measured in a browser on the production build (设计规划/开发/F2/报告.md).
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

const ID = 'data-v-f2shade'
/** A literal for a RegExp source: every metacharacter, the backslash among them, escaped. */
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function targets() {
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8')
  const queries = [...(config.match(/cssTarget:\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, b, v]) => `${b} ${v}`)
  return lightningcss.browserslistToTargets(queries)
}

/** A component's style blocks as production ships them (scoped with an id, then minified for the CSS target). */
function productionCss(path: string): string {
  const file = resolve(root, path)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  return descriptor.styles
    .map((block) => {
      // Tailwind's own at-rule and function are resolved by its plugin before this step; neither touches the edges.
      const source = block.content.replace(/@reference[^;]*;/g, '').replace(/theme\('[^']*'\)/g, 'currentColor')
      const out = compileStyle({ source, filename: file, id: ID, scoped: block.scoped })
      expect(out.errors).toEqual([])
      return lightningcss.transform({ filename: 'DataTable.css', code: Buffer.from(out.code), minify: true, targets: targets(), errorRecovery: true }).code.toString()
    })
    .join('\n')
}

const css = productionCss('src/components/common/DataTable.vue')
const flat = css.replace(/\s+/g, '')
const S = `[${ID}]`

/** The shade's strength rules from that stylesheet (the DOM's CSS parser stops at some of the file's other at-rules). */
const shadeRules = [...css.matchAll(/[^{}]*\{[^{}]*--dt-freeze-shade:[^{}]*\}/g)].map((match) => match[0]).join('\n')

function shadeIn(theme: 'light' | 'dark') {
  const style = document.createElement('style')
  // The themes' shade bases (graphite-light / graphite-dark): the shade's colour, its strength is the table's.
  style.textContent = `:root{--shade:18, 36, 62}\n:root.dark{--shade:2, 4, 10}\n${shadeRules}`
  document.head.appendChild(style)
  document.documentElement.classList.toggle('dark', theme === 'dark')
  const table = document.createElement('div')
  table.className = 'table-wrapper dt-layout-table is-scrollable'
  table.setAttribute(ID, '')
  document.body.appendChild(table)
  return getComputedStyle(table).getPropertyValue('--dt-freeze-shade').replace(/\s+/g, '')
}

afterEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  document.documentElement.classList.remove('dark')
})

describe('frozen columns: no edge rule, a soft shade while the table scrolls sideways (round 11 F2)', () => {
  it('draws no rule on a frozen cell’s edge', () => {
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!m[1].includes('sticky-col')) continue
      expect(m[2], m[1]).not.toMatch(/box-shadow:inset\s*-?1px 0 0/)
    }
  })

  it('shades off the left frozen edge (with or without check boxes) and the right one, past a phone’s touch strip', () => {
    expect(flat).toMatch(new RegExp(String.raw`\.is-scrollable\[${escapeRe(ID)}\]\.sticky-col-left:after[,{]`))
    const gradient = (sel: string, deg: string) => new RegExp(String.raw`${sel}:after\{[^}]*linear-gradient\(${deg},var\(--dt-freeze-shade\),transparent\)`)
    expect(flat).toMatch(gradient(String.raw`\.sticky-col-left-second`, '90deg'))
    expect(flat).toMatch(gradient(String.raw`\.sticky-col-right`, '270deg'))
    // the shade is laid on top, takes no click and lies outside the frozen cell
    const base = new RegExp(String.raw`\.sticky-col-right:after\{([^}]*)\}`).exec(flat)
    expect(base).not.toBeNull()
    expect(flat).toMatch(/\.sticky-col-right:after\{[^}]*pointer-events:none/)
    expect(flat).toMatch(/\.sticky-col-left-second:after\{[^}]*left:100%/)
    expect(flat).toMatch(/\.sticky-col-right:after\{[^}]*right:100%/)
    // on a phone the frozen actions column starts with an 8px strip that takes taps (its ::before); the shade starts past it
    // (lightningcss may write the width query in range syntax: find the phone-and-touch block by its two conditions)
    const phoneAt = flat.search(/@media\([^{]*767px\)and\(pointer:coarse\)\{/)
    expect(phoneAt).toBeGreaterThanOrEqual(0)
    const phone = flat.slice(phoneAt, flat.indexOf('}}', phoneAt) + 2)
    expect(phone).toMatch(new RegExp(String.raw`\.is-scrollable${escapeRe(S)}\.sticky-col-right:after\{right:calc\(100%\+8px\)\}`))
    expect(phone).toMatch(/\.sticky-col-right:before\{[^}]*width:8px/)
    expect(phone).not.toMatch(/box-shadow/)
  })

  it('is .10 in the light theme and .34 in the dark one, as production cascades it', () => {
    expect(shadeIn('light')).toBe('rgba(18,36,62,.1)')
    document.head.innerHTML = ''
    document.body.innerHTML = ''
    expect(shadeIn('dark')).toBe('rgba(2,4,10,.34)')
  })

  it('leaves no bare `.dark` rule behind, and the accounts page no second shade of its own', () => {
    expect(css).not.toMatch(/(^|\})\.dark\{/)
    expect(readFileSync(resolve(root, 'src/views/admin/AccountsView.vue'), 'utf8')).not.toMatch(/freeze-shade|sticky-col-left-second::after|sticky-col-right::before/)
  })
})

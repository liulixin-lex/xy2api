/**
 * Round 12: a flex column (Column.flex). The owner's 1920 screenshots had blank columns: a list's table is wider than
 * its content there, and the browser shares the excess out between every column by its content's width, so each
 * column ends in 60–260px of nothing. With a flex column, from 768px every other column is 1px wide in the table's
 * sizing (as wide as its content; the table stays at least as wide as all of it, `min-w-max`), so the one column
 * without a width takes the whole excess (rc-table's fill rule, useWidthColumns.tsx:29-64). A column whose cells wrap
 * in a width of their own takes `width`. The widths themselves are measured in a browser on the production build
 * (设计规划/开发/R12C/报告.md); this guards the markup and the production stylesheet that produce them.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import DataTable from '../DataTable.vue'
import type { Column } from '../types'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

const root = resolve(__dirname, '../../../..')
const fromVite = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))
const fromVue = createRequire(createRequire(resolve(root, 'package.json')).resolve('vue/package.json'))
const lightningcss = fromVite('lightningcss') as typeof import('lightningcss')
const { compileStyle, parse } = fromVue('@vue/compiler-sfc') as typeof import('@vue/compiler-sfc')
const ID = 'data-v-r12fill'

/** DataTable's style blocks as production ships them (scoped with an id, then minified for the build's CSS target). */
function productionCss(): string {
  const file = resolve(root, 'src/components/common/DataTable.vue')
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8')
  const queries = [...(config.match(/cssTarget:\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, b, v]) => `${b} ${v}`)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  return descriptor.styles
    .map((block) => {
      const source = block.content.replace(/@reference[^;]*;/g, '').replace(/theme\('[^']*'\)/g, 'currentColor')
      const out = compileStyle({ source, filename: file, id: ID, scoped: block.scoped })
      expect(out.errors).toEqual([])
      return lightningcss.transform({ filename: 'DataTable.css', code: Buffer.from(out.code), minify: true, targets: lightningcss.browserslistToTargets(queries), errorRecovery: true }).code.toString()
    })
    .join('\n')
}

const rows = [
  { id: 1, name: 'alpha', status: 'on', notes: 'a note that wraps' },
  { id: 2, name: 'beta', status: 'off', notes: '' }
]
const table = (columns: Column[]) => mount(DataTable, { props: { columns, data: rows, rowKey: 'id' } })
const fillOf = (el: Element) => (el.className.match(/\bdt-(flex|hug|fixed)\b/g) ?? []).join(' ')

describe('DataTable flex column (round 12)', () => {
  it('marks the flex column, the columns sized to their content and a column with its own width, header and body alike', () => {
    const wrapper = table([
      { key: 'name', label: 'Name', flex: true },
      { key: 'status', label: 'Status' },
      { key: 'notes', label: 'Notes', width: 240 },
      { key: 'actions', label: 'Actions' }
    ])
    expect(wrapper.get('.table-wrapper').classes()).toContain('dt-fill')
    // The table stays at least as wide as all its content: a column sized to it is never squeezed below it.
    expect(wrapper.get('table').classes()).toEqual(expect.arrayContaining(['w-full', 'min-w-max']))
    const heads = wrapper.findAll('thead th')
    expect(heads.map((th) => fillOf(th.element))).toEqual(['dt-flex', 'dt-hug', 'dt-fixed', 'dt-hug'])
    expect(heads[2].attributes('style')).toContain('--dt-w: 240px')
    expect(heads[0].attributes('style') ?? '').not.toContain('--dt-w')
    for (const tr of wrapper.findAll('tbody tr')) expect(tr.findAll('td').map((td) => fillOf(td.element))).toEqual(['dt-flex', 'dt-hug', 'dt-fixed', 'dt-hug'])
  })

  it('leaves a table without a flex column as it was: no fill, no column classes, `width` ignored', () => {
    const wrapper = table([
      { key: 'name', label: 'Name' },
      { key: 'notes', label: 'Notes', width: 240 }
    ])
    expect(wrapper.get('.table-wrapper').classes()).not.toContain('dt-fill')
    for (const cell of wrapper.findAll('th, td')) expect(fillOf(cell.element)).toBe('')
    expect(wrapper.findAll('thead th')[1].attributes('style') ?? '').not.toContain('--dt-w')
  })

  it('puts the actions’ name over their buttons at the row’s end when the actions take the room left over', () => {
    const wrapper = table([
      { key: 'name', label: 'Name' },
      { key: 'actions', label: 'Actions', flex: true }
    ])
    const head = wrapper.findAll('thead th')[1]
    expect(fillOf(head.element)).toBe('dt-flex')
    expect(head.get('div').classes()).toContain('justify-end')
  })

  it('sizes the other columns to their content from 768px only, their headers on one line, wrapping blocks whole', () => {
    const css = productionCss().replace(/\s+/g, '')
    const S = `[${ID}]`
    // The rules sit in the 768px query (lightningcss may write it in range syntax); a phone keeps its frozen columns.
    // (The minifier merges it with the frozen two-line cell's cap, the review fix below, in one 768px block.)
    const at = [...css.matchAll(/@media\((?:min-width:768px|width>=768px)\)\{/g)].map((m) => m.index!).find((i) => css.slice(i, css.indexOf('}}', i)).includes('.dt-fillth.dt-hug')) ?? -1
    expect(at).toBeGreaterThanOrEqual(0)
    const block = css.slice(at, css.indexOf('}}', at) + 2)
    expect(block).toContain(`.dt-fillth.dt-hug${S}{white-space:nowrap;width:1px}`)
    expect(block).toContain(`.dt-fillth.dt-fixed${S}{width:var(--dt-w)}`)
    // Round 14: a page's own identity box (.table-identity-box: the admin error requests' user, the usage lists' key
    // name) is one of the wrapping blocks too — at 1px its column sized to an e-mail's narrowest wrap, two characters a line
    expect(block).toMatch(/td\.dt-hug:is\(\.ld-c,\.cd-wrap,\.table-identity,\.table-identity-box\):not\(:is\(\.ld-c,\.cd-wrap,\.table-identity,\.table-identity-box\)\*\)\{width:max-content\}/)
    // Nothing of it outside that query.
    expect(css.slice(0, at)).not.toMatch(/dt-hug|dt-fixed|dt-fill/)
    expect(css.slice(at + block.length)).not.toMatch(/dt-hug|dt-fixed|dt-fill/)
  })

  // Round 12 review (Astra must-fix 1): a promo code's note of 185 characters without a break made its frozen column
  // 1573px of a 1626px view at 1920 (the flex column made the cell's two-line block as wide as its content), and the
  // five columns between it and the frozen actions never came into view.
  it('caps a frozen column’s two-line cell at 40% of the visible width from 768px, its text wrapping anywhere', () => {
    const css = productionCss()
    const rule = /:where\(\.table-wrapper \.sticky-col\)\s*\.ld-c:where\(:not\(\.cd-wrap\)\)\s*\{([^}]*)\}/.exec(css)
    expect(rule, 'the frozen two-line cell rule').not.toBeNull()
    const body = rule![1].replace(/\s+/g, '')
    expect(body).toContain('max-width:calc(var(--dt-view-w,100vw)*.4)')
    expect(body).toContain('overflow-wrap:anywhere')
    // From 768px: a phone's frozen identity column already has its own width.
    const media = css.lastIndexOf('@media', rule!.index)
    expect(css.slice(media, rule!.index).replace(/\s+/g, '')).toMatch(/^@media\((?:min-width:768px|width>=768px)\)\{$/)
  })

  // Measured on the production build: at 1024 the proxies' name (11em) and the subscriptions' user (280px) widened to
  // the 40% cap while the rule weighed five classes. Unscoped, it weighs one (.ld-c), less than any page's scoped class.
  it('weighs no more than one class, so a page’s own narrower cap on the cell wins', () => {
    const css = productionCss()
    const selector = /([^{}]*\.ld-c:where\(:not\(\.cd-wrap\)\))\s*\{[^}]*max-width:\s*calc\(var\(--dt-view-w/.exec(css)![1].trim()
    expect(selector).not.toMatch(/\[data-v-/)
    expect(selector.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, '').trim()).toBe('.ld-c')
  })
})

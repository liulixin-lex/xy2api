import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 11, C2 (reference 2: white rows under a faint header band): the header cells paint the header token
   (--color-bg-header → --surface-head) at rest, while rows scroll under them and on the frozen columns, so the band is one
   solid colour; the rows stay on the white paper. Before, the scoped rules forced the header transparent at rest and the
   paper colour when scrolled, so the token (bg-surface-header, a layered utility) never showed. */
const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(here, '..', 'DataTable.vue'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (selector: string) => {
  const i = css.indexOf(selector + ' {')
  expect(i, selector).toBeGreaterThan(-1)
  return css.slice(i, css.indexOf('}', i))
}

describe('DataTable header band (round 11, C2)', () => {
  it('paints every header cell in the header token', () => {
    expect(rule('.table-wrapper .sticky-header-cell')).toMatch(/background-color: var\(--color-bg-header\);/)
  })

  it('keeps the same solid band while rows scroll under it and on the frozen columns', () => {
    expect(rule('.table-wrapper .table-header.is-scrolled-y .sticky-header-cell')).toMatch(/background-color: var\(--color-bg-header\);/)
    expect(rule('.table-wrapper.is-scrollable .sticky-header-cell.sticky-col')).toMatch(/background-color: var\(--color-bg-header\);/)
  })

  it('makes the pages’ stuck-header fill (var(--dt-solid) on header cells) the band, its strip above the paper', () => {
    expect(css).toMatch(/\.table-wrapper \.sticky-header-cell \{\s*--dt-solid: var\(--color-bg-header\);\s*\}/)
    expect(css).toMatch(/\.table-wrapper \.sticky-header-cell::before \{\s*--dt-solid: var\(--surface-base\);\s*\}/)
  })

  it('leaves the frozen body cells on the paper', () => {
    expect(rule('.table-wrapper.is-scrollable :deep(tbody .sticky-col)')).toMatch(/background-color: var\(--dt-solid\);/)
  })
})

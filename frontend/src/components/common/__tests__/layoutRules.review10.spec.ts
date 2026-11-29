/**
 * Round 10 layout fixes that live in style rules. Each was found by the layout sweep on the production build (the
 * measurements are in the round's report); these checks keep the rule that fixes it.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = resolve(__dirname, '../../..')
const read = (path: string) => readFileSync(resolve(src, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const flat = (css: string) => css.replace(/\s+/g, ' ')

describe('layout rules (round 10)', () => {
  it("drops the paper's end padding from a phone's frozen actions column (the 40px touch button fits its 44px cell)", () => {
    const css = flat(read('components/desk/list/listDesk.css'))
    const phone = css.match(/@media \(max-width: 767px\) \{(.*?\})\s*\}/)?.[1] ?? ''
    expect(phone).toMatch(/\.ld-layout \.ld-table tbody td\.sticky-col-right \{ padding-inline: 0; \}/)
    // It must come after the paper's last-column padding, which has the same weight.
    expect(css.indexOf('td.sticky-col-right { padding-inline: 0')).toBeGreaterThan(css.indexOf('tbody td:last-child { padding-right: 16px'))
  })

  it("keeps the model plaza's grids inside the page (a wide pricing table scrolls in its own box)", () => {
    const css = flat(read('components/modelPlaza/ModelPlazaContent.vue'))
    expect(css).toMatch(/\.plaza \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/)
    expect(css).toMatch(/\.plaza__groups \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/)
  })

  it("keeps the 404's italic 0 clear of the title under it at every size", () => {
    const css = flat(read('views/NotFoundView.vue'))
    expect(css).toMatch(/\.nf-code \{ margin: 0 0 max\(0px, calc\(\.22em - 24px\)\);/)
  })
})


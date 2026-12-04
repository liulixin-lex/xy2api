import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * Round 18 (G2; review R-render #12): the public key-usage tables (summary, daily, models) were 100%-wide native tables
 * that spread the spare width over their data columns ("gpt-5.1": a 270px track for 44px of text). Each is now a grid:
 * every field track is max-content, the empty track after it grows to at most 40px, and the last track (1fr) takes the
 * rest at the end of the row. Measured at 1536px: field tracks = their content, gaps 40px, a 283–373px trailing blank.
 */
const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(resolve(here, '../keyUsage.css'), 'utf8')
const view = readFileSync(resolve(here, '../../../../views/KeyUsageView.vue'), 'utf8')

describe('key usage tables (round 18 widths)', () => {
  it('sizes every field to its content, caps the gaps at 40px and leaves the rest as a trailing blank', () => {
    expect(css).toMatch(/grid-template-columns: repeat\(var\(--kq-gaps\), \[field\] max-content minmax\(0, 40px\)\) \[field\] max-content 1fr;/)
    expect(css).toMatch(/\.kq-table :is\(thead, tbody, tr\) \{ display: grid; grid-column: 1 \/ -1; grid-template-columns: subgrid; \}/)
    // no data column stretches or wraps anywhere any more (the old 160px-min model cell that wrapped at any character)
    expect(css).not.toMatch(/\.kq-model \{[^}]*overflow-wrap: anywhere/)
    expect(css).toMatch(/\.kq-table th, \.kq-table td \{[^}]*white-space: nowrap;/)
  })

  it('places each of up to eight cells in its own field track, with a gap count that matches the table', () => {
    for (let n = 1; n <= 8; n++) expect(css).toContain(`.kq-table tr > th:nth-child(${n}), .kq-table tr > td:nth-child(${n}) { grid-column: field ${n}; }`)
    expect(css).toMatch(/--kq-gaps: 7;/)
    expect(css).toMatch(/\.kq-table:has\(thead th:last-child:nth-child\(7\)\) \{ --kq-gaps: 6; \}/)
    // the three tables use the shared class (and so the grid)
    expect(view.match(/<table[^>]*class="kq-table"/g)?.length).toBe(3)
  })
})

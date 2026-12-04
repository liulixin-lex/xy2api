// Round 17 review: on a 1280px screen (main column 1008px) the admin distribution beside the chart was 335px wide: model
// names ran past their 46px rows and the English source picker past the cell. The admin row stacks up to 1099px of main
// column (1366px screens too); the user page keeps its split there. jsdom skips @container, so this reads the rules the
// browser measurements (1280 / 1366 / 1440, light and dark, zh and en) were taken against.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'src/components/admin/usage/usage.css'), 'utf8')

describe('admin usage insight row below 1100px of main column', () => {
  it('stacks the chart and the distribution on the admin paper only', () => {
    const block = /@container maincol \(min-width: 1000px\) and \(max-width: 1099px\) \{([^}]*\}[^}]*\})\s*\}/.exec(css)?.[1] ?? ''
    expect(block).toMatch(/\.ux:not\(\.uu\) \.ux-row \{ grid-template-columns: minmax\(0, 1fr\); \}/)
    expect(block).toMatch(/\.ux:not\(\.uu\) \.ux-cell \+ \.ux-cell \{ border-left: 0; border-top: 1px solid var\(--line\); \}/)
    // Round 18: the reading is one fixed line at any width, so stacked or not the head keeps the shared 50px
    expect(block).not.toMatch(/ux-trend__head/)
    expect(css).toMatch(/\.ux-trend__head \{ min-height: 50px; \}/)
  })
  it('keeps the existing stacked layout below 1000px for both pages', () => {
    expect(css).toMatch(/@container maincol \(max-width: 999px\) \{\s*\.ux-row \{ grid-template-columns: minmax\(0, 1fr\); \}/)
  })
})

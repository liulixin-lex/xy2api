import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/* Round 10 review sweep: at 1024px in English the dashboard's account counts ("Errors", "Rate limited", "Overloaded")
   ran into each other in three fixed columns and pushed the last count out of its cell. Up to --segcount-cols counts share a row and none
   is narrower than its own label and number, so the counts fall onto more rows instead. */
const source = readFileSync(resolve(__dirname, '../AccountCounts.vue'), 'utf8')

describe('account counts fit their cell (round 10 review)', () => {
  it('shares a row among up to the configured counts, never narrower than a count’s own content, and wraps the rest', () => {
    expect(source).toMatch(/\.xy-segcount \{[^}]*display: flex;[^}]*flex-wrap: wrap;/)
    expect(source).toContain('flex: 1 1 calc((100% - (var(--segcount-cols, 3) - 1) * var(--segcount-gap-x)) / var(--segcount-cols, 3));')
    expect(source).toContain('min-width: max-content;')
    expect(source).not.toContain('repeat(var(--segcount-cols, 3), minmax(0, 1fr))')
  })
})

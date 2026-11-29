import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** A source file under src/, as written (a CSS import would come back processed, or empty, in the test runner). */
const source = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8')
const FAMILIES = ['emerald', 'green', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose', 'red', 'orange', 'amber', 'zinc']
const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]

describe('round 9 accents', () => {
  it('defines every step of the retuned families once, in accents.css, on one lightness ladder', () => {
    const accents = source('styles/theme/accents.css')
    const style = source('style.css')
    for (const family of FAMILIES) {
      const ladder = STEPS.map((step) => {
        const m = accents.match(new RegExp(`--color-${family}-${step}:\\s*oklch\\(([\\d.]+)%`))
        expect(m, `${family}-${step}`).not.toBeNull()
        return Number(m![1])
      })
      // the same L per step for every family
      expect(ladder).toEqual([97.5, 94.8, 90, 83, 75.2, 66.5, 54.8, 49, 42.5, 37, 27])
      // style.css no longer carries its own value for the family (Vite only inlines an @import at the top)
      expect(style).not.toMatch(new RegExp(`--color-${family}-50:`))
    }
    expect(style.indexOf('@import "./styles/theme/accents.css"')).toBeLessThan(style.indexOf('@theme {'))
  })

  it('gives each status dot tone its pill colours, on every state class', () => {
    const status = source('styles/status.css')
    expect(status).toContain(':is(.st-pill, .ld-state, .pf-state, .set-state) {')
    for (const [dot, tone] of [['ok', 'ok'], ['back', 'warn'], ['error', 'err'], ['info', 'info'], ['exempt', 'exempt']]) {
      expect(status).toMatch(new RegExp(`:has\\(> \\.status-dot--${dot}\\)[^{]*\\{\\s*--st-ink: var\\(--tone-${tone}-ink\\);\\s*--st-fill: var\\(--tone-${tone}-fill\\);`))
    }
    // the old grey "quiet" word would outweigh the pill's colour
    expect(source('components/desk/list/listDesk.css')).not.toMatch(/\.ld-state\.is-quiet/)
  })
})

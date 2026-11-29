/**
 * Round 10: the form dialog (.fd) says what each field is. The two-column layout used to be inferred from the markup
 * with :has() selector lists, which the production minifier rewrote (see styles/__tests__/cssTarget.review10.spec.ts)
 * and which a nested label/hint block could turn into a second grid (the account dialog's one-character columns).
 * A field is now ".fd-row" (label, then control), a switch row ".fd-row fd-row--switch", a loose block in the control
 * column ".fd-indent"; these are plain class rules. T8 marked up the remaining forms and removed the inference.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../../../..')
const lightningcss = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))('lightningcss') as typeof import('lightningcss')
const css = readFileSync(resolve(__dirname, '../formDialog.css'), 'utf8')

function cssTarget(): string[] {
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8')
  const match = config.match(/cssTarget:\s*\[([^\]]*)\]/)
  return match ? [...match[1].matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, b, v]) => `${b} ${v}`) : []
}

/** Every rule's selector list, comments and declarations dropped. */
function selectors(source: string): string[] {
  const out: string[] = []
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const m of text.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    const sel = m[1].trim()
    if (sel && !sel.startsWith('@')) out.push(sel.replace(/\s+/g, ' '))
  }
  return out
}

describe('formDialog.css explicit rows (round 10)', () => {
  const all = selectors(css)
  const explicit = all.filter((s) => /\.fd-(row|indent|value)\b/.test(s) && !s.includes(':has('))

  it('lays a marked field out with plain class rules', () => {
    for (const want of ['.fd .fd-row', '.fd .fd-row > :first-child', '.fd .fd-row > :not(:first-child)', '.fd .fd-row--switch', '.fd .fd-indent']) {
      expect(explicit, want).toContain(want)
    }
    expect(explicit.some((s) => s.includes(':has('))).toBe(false)
  })

  it('infers nothing: every form is marked up (T8 removed the :has() inference)', () => {
    expect(all.some((s) => s.includes(':has('))).toBe(false)
  })

  it('keeps the explicit selectors as written through the production minifier', () => {
    const out = lightningcss
      .transform({ filename: 'formDialog.css', code: Buffer.from(css), minify: true, targets: lightningcss.browserslistToTargets(cssTarget()) })
      .code.toString()
    for (const want of ['.fd .fd-row{', '.fd .fd-row>:not(:first-child){', '.fd .fd-row--switch>:not(:first-child):not(button){', '.fd .fd-indent{']) {
      expect(out).toContain(want)
    }
    expect(out).not.toContain(':has(')
    expect(out).not.toMatch(/:is\([^)]*fd-row/)
  })
})

/**
 * Round 10: the account dialogs' sheet lays out the same in dev and in production, whatever CSS target the build
 * minifies for. The rows used to be guessed by :has() selector lists; with a target older than :has() support the
 * minifier wrapped those lists in :is() (raising every selector to the list's highest specificity) or split them
 * (changing their order), and a switch row's description collapsed to one character per line. The rows are now
 * marked in the markup and styled by plain class selectors, so no target can rewrite them.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../../../..')
const lightningcss = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))('lightningcss') as typeof import('lightningcss')
const sheet = readFileSync(resolve(__dirname, '../accountForm.css'), 'utf8')

function minify(css: string, queries?: string[]): string {
  const targets = queries ? lightningcss.browserslistToTargets(queries) : undefined
  return lightningcss.transform({ filename: 'accountForm.css', code: Buffer.from(css), minify: true, targets }).code.toString()
}
/** The selectors of a minified sheet, in order (at-rule preludes left out). */
const selectors = (css: string) => [...css.matchAll(/([^{}]+)\{/g)].map((match) => match[1]).filter((text) => !text.startsWith('@'))

/** Vite's default CSS target (baseline widely available: Firefox 104 has no :has()), the one that broke the dialogs. */
const OLD_DEFAULT = ['chrome 107', 'edge 107', 'firefox 104', 'safari 16']
const BUILD_TARGET = ['chrome 111', 'edge 111', 'firefox 121', 'safari 16.4']

describe('accountForm.css keeps its selectors whatever the CSS target (round 10)', () => {
  it('minifies to the same selectors, in the same order, for the old default target and the build target', () => {
    expect(selectors(minify(sheet, OLD_DEFAULT))).toEqual(selectors(minify(sheet, BUILD_TARGET)))
    expect(selectors(minify(sheet, BUILD_TARGET))).toEqual(selectors(minify(sheet)))
  })

  it('places rows, keys and switches by class, not by :has()', () => {
    const rules = selectors(minify(sheet)).filter((text) => /afd-row|afd-key|afd-switch/.test(text))
    expect(rules.length).toBeGreaterThan(12)
    for (const rule of rules) expect(rule, rule).not.toContain(':has(')
  })

  it('keeps the left block of a switch row out of the grid (display: contents) and its description in column 2', () => {
    const css = minify(sheet, OLD_DEFAULT)
    expect(css).toContain('.afd .afd-row--switch>:first-child{display:contents}')
    expect(css).toMatch(/\.afd \.afd-row--switch>:first-child>:not\(:first-child\)\{grid-column:2\}/)
  })

  it('splits label and control by the form\'s own width, and lets a mapping row fold onto two lines', () => {
    const css = minify(sheet, BUILD_TARGET)
    expect(css).toMatch(/\.afd\{--afd-k:136px;[^}]*container:afd\/inline-size[^}]*\}/)
    expect(css).toMatch(/@container afd \(width>=600px\)\{\.afd \.afd-row\{/)
    expect(css).not.toMatch(/@media[^{]*640px/)
    expect(css).toMatch(/@container afd-map \(width<=599px\)\{[^}]*\.afd-map>input:first-child\{flex-basis:calc\(100% - 48px\)\}/)
  })

  it('lets a switch row with a select wrap its control under the label in a narrow form instead of squeezing it', () => {
    const css = minify(sheet, BUILD_TARGET)
    const outside = css.split('@container afd (width>=600px)')[0]
    expect(outside).toMatch(/\.afd \.afd-row--pick\{[^}]*flex-wrap:wrap/)
    expect(outside).toMatch(/\.afd \.afd-row--pick>:last-child:not\(:first-child\)\{[^}]*flex:none/)
  })
})

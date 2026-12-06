import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 21, A: the page wash on high-density screens (device pixel ratio ≥ 1.5, e.g. Windows at 150 %).
   Four `background-attachment: fixed` layers on the root make Chromium repaint and re-rasterize the whole document on
   every scroll frame. Below a ratio of 1.5 Chromium does that on purpose, to keep ClearType: it paints a fixed root
   background into the opaque scrolling layer (LayoutBox::ComputeBackgroundPaintLocation, LCDTextPreference
   kStronglyPreferred). From 1.5 up it gives ClearType up anyway (WidgetBase::ComputeLCDTextPreference returns kIgnored),
   the scrolling layer is transparent and the main area's text is grey-scale, so a fixed, opaque layer of its own costs
   nothing there: same pixels, no repaint (measured in the Mac harness with cc's own LCD verdicts and with LCD text on).
   Below 1.5 the root keeps its fixed wash: a separate layer there turns large parts of the main area grey-scale.
   These read the source; the browser measurements are in the round-21 A report. */
const here = dirname(fileURLToPath(import.meta.url))
const crisp = readFileSync(resolve(here, '../theme/crisp-text.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const root = resolve(here, '../../..')
const lightningcss = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))('lightningcss') as typeof import('lightningcss')
/** The production minify (lightningcss with build.cssTarget from vite.config.ts). */
const minify = (css: string) => {
  const list = /cssTarget:\s*\[([^\]]*)\]/.exec(readFileSync(resolve(root, 'vite.config.ts'), 'utf8'))![1]
  const queries = [...list.matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, browser, version]) => `${browser} ${version}`)
  const targets = lightningcss.browserslistToTargets(queries)
  return lightningcss.transform({ filename: 'crisp-text.css', code: Buffer.from(css), minify: true, targets }).code.toString()
}

/** The body of the first `selector { … }` rule in `css` that sets a background (no nested braces inside). */
const body = (css: string, selector: string) => {
  for (let at = css.indexOf(selector + ' {'); at >= 0; at = css.indexOf(selector + ' {', at + 1)) {
    const from = css.indexOf('{', at) + 1
    const decls = css.slice(from, css.indexOf('}', from))
    if (/(^|;)\s*background:/.test(decls)) return decls
  }
  throw new Error('no background rule for ' + selector)
}
/** The text inside a top-level `@media <query> { … }` block. */
const block = (css: string, query: string) => {
  const at = css.indexOf(`@media ${query} {`)
  expect(at, query).toBeGreaterThanOrEqual(0)
  let depth = 0
  for (let i = css.indexOf('{', at); i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return css.slice(css.indexOf('{', at) + 1, i)
  }
  throw new Error('unclosed ' + query)
}
/** The background layers of a declaration block, split at top-level commas, whitespace collapsed. */
const layers = (decls: string) => {
  const value = /(?:^|;)\s*background:\s*([^;]*);/.exec(decls)![1]
  const out: string[] = []
  let depth = 0, from = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++
    else if (value[i] === ')') depth--
    else if (value[i] === ',' && depth === 0) { out.push(value.slice(from, i)); from = i + 1 }
  }
  out.push(value.slice(from))
  return out.map((l) => l.replace(/\s+/g, ' ').trim())
}

describe('page wash on high-density screens (round 21, A)', () => {
  const root = body(crisp, ':root[data-fx~="space"]')
  const hi = block(crisp, '(min-resolution: 1.5dppx) and (min-width: 821px)')

  it('keeps the fixed wash on the root below a ratio of 1.5, where Chromium keeps ClearType for it', () => {
    const own = layers(root)
    expect(own).toHaveLength(5)
    for (const layer of own.slice(0, 4)) expect(layer).toMatch(/ fixed$/)
    expect(own[4]).toBe('var(--sp-air)')
  })

  it('switches at Chromium\'s own high-density threshold (1.5) and nowhere else, never on iOS or in Firefox', () => {
    expect(crisp.match(/@media[^{]*resolution[^{]*/g)?.map((m) => m.trim())).toEqual(['@media (min-resolution: 1.5dppx) and (min-width: 821px)'])
    // iOS WebKit has no fixed backgrounds (the wash follows the document there; only iOS WebKit knows touch-callout);
    // Firefox (only it knows -moz-orient) does not repaint for the root's fixed wash, and the layer shifts its top rows by
    // a few levels there. Not -moz-appearance: the build's minifier rewrites it to appearance, which every engine knows.
    expect(hi.trim().startsWith('@supports not ((-webkit-touch-callout: none) or (-moz-orient: inline)) {')).toBe(true)
    expect(hi.trim().endsWith('}')).toBe(true)
  })

  it('from 1.5 up paints the same wash on a fixed, opaque layer under everything and leaves the root a flat colour', () => {
    expect(layers(body(hi, ':root[data-fx~="space"]'))).toEqual(['var(--sp-air)'])
    const before = body(hi, ':root[data-fx~="space"]::before')
    expect(before).toMatch(/content: "";/)
    expect(before).toMatch(/position: fixed;/)
    expect(before).toMatch(/inset: 0;/)
    expect(before).toMatch(/z-index: -1;/)
    expect(before).toMatch(/pointer-events: none;/)
    // Layer for layer the root's wash without `fixed` (the layer itself is what stays put), ending on the same opaque
    // ground, so the layer is opaque and its pixels are the root's.
    expect(layers(before)).toEqual(layers(root).map((l) => l.replace(/ fixed$/, '')))
    expect(before).not.toMatch(/background-attachment/)
    expect(before).not.toMatch(/will-change|transform|filter|opacity|mix-blend/)
  })

  it('survives the production minify with both engine checks intact', () => {
    // The first draft tested Firefox with -moz-appearance; the minifier rewrote it to appearance, which every engine
    // knows, and the layer silently never switched on. -moz-orient is left alone.
    const out = minify(`@media (min-resolution: 1.5dppx) and (min-width: 821px) {${hi}}`)
    expect(out).toMatch(/^@media \((min-resolution:1\.5dppx|resolution>=1\.5x)\) and \((min-width:821px|width>=821px)\)\{@supports not \(\(-webkit-touch-callout:none\) or \(-moz-orient:inline\)\)\{/)
    expect(out).toContain(':root[data-fx~=space]:before{')
  })
})

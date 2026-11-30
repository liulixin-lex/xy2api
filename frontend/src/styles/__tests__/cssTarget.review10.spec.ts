/**
 * Round 10: production must cascade like dev. The build minifies CSS with lightningcss; with Vite's default CSS target
 * (baseline widely available, Firefox 104, which predates :has()) it rewrites every selector list holding a :has():
 * a list where every selector has one becomes :is(list), raising each selector to the list's highest specificity, and a
 * mixed list is split into separate rules, changing their order. Dev serves the CSS as written, so the account dialog's
 * switch rows looked right in dev and collapsed their descriptions to one character per line in production.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const lightningcss = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))('lightningcss') as typeof import('lightningcss')

/** build.cssTarget as written in vite.config.ts, as browserslist queries ("chrome111" → "chrome 111"). */
function configuredCssTarget(): string[] {
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8')
  const match = config.match(/cssTarget:\s*\[([^\]]*)\]/)
  if (!match) return []
  return [...match[1].matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, browser, version]) => `${browser} ${version}`)
}

function minify(css: string, queries: string[]): string {
  const targets = lightningcss.browserslistToTargets(queries)
  return lightningcss.transform({ filename: 'probe.css', code: Buffer.from(css), minify: true, targets }).code.toString()
}

/** Vite's own CSS target when build.cssTarget is unset (baseline widely available). */
const VITE_DEFAULT = ['chrome 107', 'edge 107', 'firefox 104', 'safari 16']
const effectiveTarget = () => (configuredCssTarget().length ? configuredCssTarget() : VITE_DEFAULT)

const ALL_HAS = '.f :is(div,label):has(>.l:first-child):not(.flex),.f div:not(.flex):has(>div:is(.a:not(.b),.c):first-child>label.l:first-child){display:grid}'
const MIXED = '.y:has(.a),.y .b{color:#00f}'

describe('production CSS keeps selectors as written (round 10)', () => {
  it('sets build.cssTarget to browsers that support :has()', () => {
    const queries = configuredCssTarget()
    expect(queries.length).toBeGreaterThan(0)
    // :has() shipped in Chrome/Edge 105, Safari 15.4 and Firefox 121.
    const floor: Record<string, number> = { chrome: 105, edge: 105, safari: 15.4, firefox: 121 }
    for (const query of queries) {
      const [browser, version] = query.split(' ')
      expect(Number(version), query).toBeGreaterThanOrEqual(floor[browser] ?? Infinity)
    }
  })

  it('does not wrap a :has() selector list in :is() or split a mixed list', () => {
    const queries = effectiveTarget()
    expect(minify(ALL_HAS, queries)).toBe(ALL_HAS)
    expect(minify(MIXED, queries)).toBe(MIXED)
  })

  it('would rewrite both lists with the old default target (the probe sees the problem)', () => {
    const old = VITE_DEFAULT
    expect(minify(ALL_HAS, old).startsWith(':is(')).toBe(true)
    expect(minify(MIXED, old)).toBe('.y .b{color:#00f}.y:has(.a){color:#00f}')
  })
})

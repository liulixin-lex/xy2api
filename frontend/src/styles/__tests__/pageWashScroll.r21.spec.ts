import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

import { applyAppStyles, setTheme, type Theme } from '@/__tests__/helpers/appStyles'

/* Round 21, A3 (V2, lead's pick): on high-density desktop screens the page wash scrolls with the page.
   The root's four `background-attachment: fixed` layers make Chromium (device pixel ratio ≥ 1.5, where it no longer
   prefers LCD text) paint the wash into a layer of its own and leave the document's scrolling layer transparent: every
   word in the main area is grey-scale and the page repaints the wash on every scroll frame (Windows at 150 %: 11 of 12
   pages grey-scale; /keys and /admin/users ~50 fps). Without `fixed` the wash is painted into the opaque scrolling layer:
   ClearType on every page, /keys and /admin/users at 60. The first screen of every page is the same wash; below it a
   half-screen continuation carries the first screen's bottom-edge colours and fades them into the page colour.
   Below 1.5 (a 100 % or 125 % screen at 100 % zoom) nothing changes: the root keeps its fixed wash, which Chromium paints
   into the opaque scrolling layer there itself. At 150 % browser zoom on a 100 % screen the query matches too; the wash
   is then in the opaque scrolling layer, so ClearType stays.
   jsdom skips @media and @supports: the tests apply the block's rules as Chromium does when the query matches, and read
   the computed background of <html> over the app's real CSS. */
const here = dirname(fileURLToPath(import.meta.url))
const crisp = readFileSync(resolve(here, '../theme/crisp-text.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const root = resolve(here, '../../..')
const lightningcss = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))('lightningcss') as typeof import('lightningcss')
const minify = (css: string) => {
  const list = /cssTarget:\s*\[([^\]]*)\]/.exec(readFileSync(resolve(root, 'vite.config.ts'), 'utf8'))![1]
  const queries = [...list.matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, browser, version]) => `${browser} ${version}`)
  return lightningcss.transform({ filename: 'crisp-text.css', code: Buffer.from(css), minify: true, targets: lightningcss.browserslistToTargets(queries) }).code.toString()
}

const QUERY = 'screen and (min-resolution: 1.5dppx) and (min-width: 821px)'
const GUARD = '@supports not ((-webkit-touch-callout: none) or (-moz-orient: inline))'
/** The text inside the first `<prefix> { … }` block of `css` that contains `marker`. */
function inside(css: string, prefix: string, marker: string): string {
  for (let at = css.indexOf(prefix + ' {'); at >= 0; at = css.indexOf(prefix + ' {', at + 1)) {
    const open = css.indexOf('{', at)
    let depth = 0
    for (let i = open; i < css.length; i++) {
      if (css[i] === '{') depth++
      else if (css[i] === '}' && --depth === 0) {
        const body = css.slice(open + 1, i)
        if (body.includes(marker)) return body
        break
      }
    }
  }
  throw new Error(`no ${prefix} block with ${marker}`)
}
const MARK = '--sp-mint-a'
const media = () => inside(crisp, `@media ${QUERY}`, MARK)
const rules = () => inside(media(), GUARD, MARK)
/** A computed list value split at its top-level commas. */
const list = (value: string) => {
  const out: string[] = []
  let depth = 0, from = 0
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++
    else if (value[i] === ')') depth--
    else if (value[i] === ',' && depth === 0) { out.push(value.slice(from, i).trim()); from = i + 1 }
  }
  out.push(value.slice(from).trim())
  return out
}
const colours = (gradient: string) => gradient.match(/(?:oklab|oklch|rgba?|color)\([^()]*\)/g) ?? []

let removers: Array<() => void> = []
afterEach(() => {
  for (const r of removers) r()
  removers = []
  document.body.innerHTML = ''
  setTheme('light')
})
/** <html> styled by the app's CSS; `high` = the block's rules apply (screen, ≥ 1.5 dppx, ≥ 821 px, Blink/desktop Safari). */
async function wash(theme: Theme, high: boolean, transparency: string) {
  setTheme(theme)
  document.documentElement.setAttribute('data-transparency', transparency)
  document.body.innerHTML = '<div class="bars"></div>'
  removers.push(await applyAppStyles())
  if (high) {
    const style = document.createElement('style')
    style.textContent = rules()
    document.head.appendChild(style)
    removers.push(() => style.remove())
  }
  const s = getComputedStyle(document.documentElement)
  return { images: list(s.backgroundImage), attachment: list(s.backgroundAttachment), size: list(s.backgroundSize), position: list(s.backgroundPosition), repeat: list(s.backgroundRepeat), color: s.backgroundColor }
}
const CASES: Array<[Theme, string]> = [['light', 'full'], ['dark', 'full'], ['light', 'reduce'], ['dark', 'reduce']]

describe('page wash that scrolls with the page on high-density screens (round 21, A3 V2)', () => {
  it.each(CASES)('%s, transparency %s: below 1.5 dppx (a 100 or 125 percent screen at normal zoom) the root keeps today\'s fixed wash', async (theme, tr) => {
    const today = await wash(theme, false, tr)
    expect(today.attachment).toEqual(['fixed', 'fixed', 'fixed', 'fixed', 'scroll'])
    expect(today.images).toHaveLength(5)
    expect(today.images[4]).toBe('none')
  })

  it.each(CASES)('%s, transparency %s: from 1.5 dppx the first screen is today\'s wash, painted with the page instead of fixed', async (theme, tr) => {
    const today = await wash(theme, false, tr)
    for (const r of removers.splice(0)) r()
    const high = await wash(theme, true, tr)
    const screen = `${innerHeight}px`, half = `${innerHeight / 2}px`
    expect(high.images).toHaveLength(8)
    expect(high.attachment).toEqual(Array(8).fill('scroll'))
    // top wash (light; none in dark) and the top 160 px fade: the same images, from the top of the document
    expect(high.images.slice(0, 2)).toEqual(today.images.slice(0, 2))
    // the mint (32°) and sky (238°) washes: the same images, one screen tall, at the top, not repeated
    expect([high.images[3], high.images[4]]).toEqual([today.images[2], today.images[3]])
    expect([high.size[3], high.size[4]]).toEqual([`100% ${screen}`, `100% ${screen}`])
    expect([high.position[3], high.position[4]]).toEqual(['0px 0px', '0px 0px'])
    for (const i of [0, 1, 3, 4]) expect(high.repeat[i], `layer ${i}`).toBe('no-repeat')
    // the page colour underneath, as today
    expect(high.images[7]).toBe('none')
    expect(high.color).toBe(today.color)
    // below the first screen, half a screen: the continuation of each wash and, above them, the fade into the page colour
    for (const i of [2, 5, 6]) {
      expect(high.size[i], `layer ${i}`).toBe(`100% ${half}`)
      expect(high.position[i], `layer ${i}`).toBe(`0px ${screen}`)
      expect(high.repeat[i], `layer ${i}`).toBe('no-repeat')
    }
    expect(colours(high.images[2]).at(-1)).toBe(high.color) // the fade ends on the opaque page colour
    // the continuations carry exactly the wash's own colours (mint, then sky reversed along the bottom edge)
    expect(colours(high.images[5])).toEqual(colours(today.images[2]))
    expect(colours(high.images[6])).toEqual(colours(today.images[3]).reverse())
  })

  it('switches only on screens from 1.5 dppx and 821 px, never on iOS or in Firefox, and is the file\'s only resolution query', () => {
    expect(crisp.match(/@media[^{]*resolution[^{]*/g)?.map((m) => m.trim())).toEqual([`@media ${QUERY}`])
    expect(media().trim().startsWith(GUARD + ' {')).toBe(true)
    expect(rules()).not.toMatch(/\bfixed\b|will-change|transform|filter|opacity/)
    // the root rule outside the block still carries the four fixed layers (what 100 % and 125 % screens keep)
    const base = inside(crisp, ':root[data-fx~="space"]', 'background:')
    expect(base.match(/\) fixed,/g)).toHaveLength(4)
  })

  it('survives the production minify with the screen query and both engine checks intact', () => {
    const out = minify(`@media ${QUERY} {${media()}}`)
    expect(out).toMatch(/^@media screen and \((min-resolution:1\.5dppx|resolution>=1\.5x)\) and \((min-width:821px|width>=821px)\)\{@supports not \(\(-webkit-touch-callout:none\) or \(-moz-orient:inline\)\)\{:root\[data-fx~=space\]\{/)
    expect(out).not.toMatch(/\bfixed\b/)
  })
})

/**
 * Round 11 F2: the plaza's coloured filter chips (platform, group, rate band) took a fixed 15% wash of their tone under
 * the pointer, the hardest ground the category words had to read on (C4's report). The hover now steps to the chosen
 * wash, the theme's --sel-mix (light 10%, dark 18%); the ring alone tells a chosen chip. In light the hover is lighter
 * and clearer than before, still a step from the resting wash; in dark it is a step from the resting wash for every
 * chip (15% was barely one for some: .007 in oklab for Typesafe) and stays clear glass. The words read 4.5:1 or more on
 * it everywhere a chip sits (the card and the page ground).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../../..')
const fromVite = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))
const fromVue = createRequire(createRequire(resolve(root, 'package.json')).resolve('vue/package.json'))
const lightningcss = fromVite('lightningcss') as typeof import('lightningcss')
const { compileStyle, parse } = fromVue('@vue/compiler-sfc') as typeof import('@vue/compiler-sfc')

function productionCss(path: string): string {
  const file = resolve(root, path)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8')
  const queries = [...(config.match(/cssTarget:\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, b, v]) => `${b} ${v}`)
  return descriptor.styles
    .map((block) => {
      const out = compileStyle({ source: block.content, filename: file, id: 'data-v-f2chip', scoped: block.scoped })
      expect(out.errors).toEqual([])
      return lightningcss.transform({ filename: 'chip.css', code: Buffer.from(out.code), minify: true, targets: lightningcss.browserslistToTargets(queries), errorRecovery: true }).code.toString()
    })
    .join('\n')
}

const read = (p: string) => readFileSync(resolve(root, 'src', p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
const block = (css: string, head: string) => css.slice(css.indexOf(head), css.indexOf('\n}', css.indexOf(head)))
const category = read('styles/category.css')
const CAT = { light: tokens(block(category, ':root {')), dark: { ...tokens(block(category, ':root {')), ...tokens(block(category, ':root.dark {')) } }
const THEME = {
  light: tokens(block(read('styles/theme/graphite-light.css'), ':root[data-palette="graphite"]:not([data-theme="dark"]) {')),
  dark: tokens(block(read('styles/theme/graphite-dark.css'), ':root[data-palette="graphite"][data-theme="dark"] {'))
}

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const over = (fg: string, a: number, bg: string) => '#' + rgb(fg).map((c, i) => Math.round((c * a + rgb(bg)[i] * (1 - a)) * 255).toString(16).padStart(2, '0')).join('')
function oklab(h: string): [number, number, number] {
  const [r, g, b] = rgb(h).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
const oklch = (h: string): [number, number] => { const [L, A, B] = oklab(h); return [L, Math.hypot(A, B)] }
/** How far apart two colours look (oklab distance). */
const apart = (x: string, y: string) => { const [a, b] = [oklab(x), oklab(y)]; return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) }

/** The chip families the plaza colours: platforms (and groups, by their platform) and the five rate bands. */
const CHIPS = Object.keys(CAT.light).filter((k) => /^--(plat-(?!grok|command_code|default)[a-z_]+|tier-\d)$/.test(k))

describe('the plaza chip’s hover wash is the --sel-mix token (round 11 F2)', () => {
  it('compiles to the tone at --sel-mix, no fixed percentage, for a platform, group or rate chip under the pointer', () => {
    const css = productionCss('src/components/modelPlaza/PlazaFilterBar.vue')
    const hover = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].includes(':hover') && /data-pf|data-tier/.test(m[1]))
    expect(hover).toHaveLength(1)
    expect(hover[0][2]).toMatch(/background:color-mix\(in oklab,\s*var\(--chip-tone\) var\(--sel-mix\),\s*transparent\)/)
    expect(hover[0][2]).not.toMatch(/\d%/)
    // the chosen chip: the same wash and its ring
    expect(css).toMatch(/\[aria-pressed=(true|"true"|'true')\](\[data-v-f2chip\])?\{[^}]*background:color-mix\(in oklab,\s*var\(--chip-tone\) var\(--sel-mix\),\s*transparent\);box-shadow:inset 0 0 0 1\.5px var\(--chip-tone\)/)
  })

  describe.each(['light', 'dark'] as const)('%s theme', (theme) => {
    const t = CAT[theme] as Record<string, string>
    const sel = parseFloat(t['--sel-mix']) / 100
    const grounds = [THEME[theme]['--surface-base'], THEME[theme]['--surface-recessed']]

    it.each(CHIPS)('%s: the words read 4.5:1 or more on the hover wash, on the card and the page', (n) => {
      for (const g of grounds) expect(contrast(t[`${n}-ink`], over(t[n], sel, g)), `${n} over ${g}`).toBeGreaterThanOrEqual(4.5)
    })

    it.each(CHIPS)('%s: a step from the resting wash; lighter and clearer than the fixed 15% in light, clear glass in dark', (n) => {
      const page = THEME[theme]['--surface-recessed']
      const hover = over(t[n], sel, page)
      const [Lnew, Cnew] = oklch(hover)
      const [Lold, Cold] = oklch(over(t[n], 0.15, page))
      const soft = /color-mix\(in oklab, (#[0-9a-f]{6}) (\d+)%/.exec(t[`${n}-soft`])!
      const rest = over(soft[1], Number(soft[2]) / 100, page)
      expect(apart(hover, rest), 'a step from the resting wash').toBeGreaterThanOrEqual(0.01)
      if (theme === 'light') {
        expect(Lnew, 'lighter').toBeGreaterThan(Lold + 0.01)
        expect(Cnew, 'clearer').toBeLessThan(Cold)
      } else {
        expect(Lnew).toBeLessThanOrEqual(0.36)
        expect(Cnew).toBeLessThanOrEqual(0.06)
      }
    })
  })
})

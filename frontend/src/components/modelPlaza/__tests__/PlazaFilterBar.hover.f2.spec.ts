/**
 * Round 11 F2: the plaza's coloured filter chips (platform, group, rate band) took a fixed 15% wash of their tone under
 * the pointer, the hardest ground the category words had to read on (C4's report). The hover now steps to the chosen
 * wash, the theme's --sel-mix (light 10%, dark 18%); the ring alone tells a chosen chip. In light the hover is lighter
 * and clearer than before, still a step from the resting wash; in dark it is a step from the resting wash for every
 * chip (15% was barely one for some: .007 in oklab for Typesafe) and stays clear glass. The words read 4.5:1 or more on
 * it everywhere a chip sits (the card and the page ground).
 *
 * Round 14 (the owner: "the original sub2api's words are light; ours are too deep, contrast and saturation too high"):
 * a chip's words are Tailwind's -600 step (3.4–5:1 on white, the gold ≈ 3.5:1) and its resting wash a Tailwind-200
 * tone at 34–55%. On the hover wash the words read at the round's floor — 3.3:1 in light (3.0:1 for the gold, as
 * upstream's text-yellow-600), 4.5:1 in dark — and the hover is still a visible step from the resting wash.
 *
 * Round 15: the dark washes became clear tints of their hue (L ≈ .345, some written as an opaque hex), and the tone at
 * --sel-mix over the navy ground went darker and greyer than them, its hue sliding (green to teal). The chip's hover and
 * chosen wash is now the capsules' own --cap-sel: in light still the tone at --sel-mix, a step deeper than the wash; in
 * dark the tone mixed into the wash at --sel-into, a step brighter (.03 or more) in the same hue (6° or less). The words
 * read 5:1 or more on it in dark (the owner asked for less contrast: 4.5:1 → 5:1 is round 15's floor for every capsule).
 *
 * Round 17 (「方案二」, the owner's pick from a live preview): the dark words one notch calmer (L −.06, chroma ×.68) on the
 * same washes, so on the hover wash they read 4.35:1 or more (MiniMax 4.36, the red band 4.37, Zhipu 4.39, Kimi 4.40,
 * Cline and the violet band 4.45) — a few hover washes under the 4.5 line, recorded as they are.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hexOf } from '@/styles/__tests__/colourValue'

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
// Round 17: the dark theme's oklch() values (「方案二」) read as the browser paints them, #rrggbb (colourValue.ts)
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], hexOf(m[2].trim())]))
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
const oklch = (h: string): [number, number, number] => { const [L, A, B] = oklab(h); return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360] }
function fromOklab([L, A, B]: number[]): string {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const enc = (x: number) => { const v = Math.min(1, Math.max(0, x)); return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055 }
  return '#' + [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((v) => Math.round(enc(v) * 255).toString(16).padStart(2, '0')).join('')
}
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
/** A resting wash as [hex, alpha]: color-mix(in oklab, #hex N%, transparent), or (round 15: dark teal, cyan, sky) an opaque hex. */
const washOf = (v: string): [string, number] => {
  if (/^#[0-9a-f]{6}$/.test(v)) return [v, 1]
  const m = /^color-mix\(in oklab, (#[0-9a-f]{6}) (\d+)%, transparent\)$/.exec(v)
  expect(m, v).not.toBeNull()
  return [m![1], Number(m![2]) / 100]
}
/** How far apart two colours look (oklab distance). */
const apart = (x: string, y: string) => { const [a, b] = [oklab(x), oklab(y)]; return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) }

/** The chip families the plaza colours: platforms (and groups, by their platform) and the five rate bands. */
const CHIPS = Object.keys(CAT.light).filter((k) => /^--(plat-(?!grok|command_code|default)[a-z_]+|tier-\d)$/.test(k))

describe('the plaza chip’s hover wash is the capsules’ chosen wash, --cap-sel (round 11 F2; round 15)', () => {
  it('compiles to var(--cap-sel), no fixed percentage, for a platform, group or rate chip under the pointer and when chosen', () => {
    const css = productionCss('src/components/modelPlaza/PlazaFilterBar.vue')
    const hover = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].includes(':hover') && /data-pf|data-tier/.test(m[1]))
    expect(hover).toHaveLength(1)
    expect(hover[0][2]).toMatch(/background:var\(--cap-sel\)/)
    expect(hover[0][2]).not.toMatch(/\d%/)
    // the chosen chip: the same wash and its ring
    expect(css).toMatch(/\[aria-pressed=(true|"true"|'true')\](\[data-v-f2chip\])?\{[^}]*background:var\(--cap-sel\);box-shadow:inset 0 0 0 1\.5px var\(--chip-tone\)/)
    // --cap-sel on a platform or rate hook (styles/capsule.css, theme/accents.css): light, the tone at --sel-mix; dark, the
    // tone mixed into the wash at --sel-into
    const capsule = read('styles/capsule.css'), accents = read('styles/theme/accents.css')
    expect(capsule).toMatch(/\[data-pf\] \{[^}]*--cap-sel: var\(--pf-sel\);/)
    expect(accents).toMatch(/\[data-pf\] \{[^}]*--pf-sel: color-mix\(in oklab, var\(--pf\) var\(--sel-mix\), transparent\);/)
    expect(accents).toMatch(/:root\.dark \[data-pf\] \{\s*--pf-sel: color-mix\(in oklab, var\(--pf\) var\(--sel-into, 9%\), var\(--pf-fill\)\);/)
    expect(capsule).toMatch(/\[data-tier\] \{[^}]*--cap-sel: color-mix\(in oklab, var\(--tr\) var\(--sel-mix\), transparent\);/)
    expect(capsule).toMatch(/:root\.dark \[data-tier\] \{\s*--cap-sel: color-mix\(in oklab, var\(--tr\) var\(--sel-into\), var\(--tr-soft\)\);/)
  })

  describe.each(['light', 'dark'] as const)('%s theme', (theme) => {
    const t = CAT[theme] as Record<string, string>
    const grounds = [THEME[theme]['--surface-base'], THEME[theme]['--surface-recessed']]
    /** The chip's hover wash as [hex, alpha]: light, the tone at --sel-mix; dark (round 15), the tone mixed into its wash at
        --sel-into, premultiplied by alpha as the browser mixes it. */
    const hoverWash = (n: string): [string, number] => {
      if (theme === 'light') return [t[n], parseFloat(t['--sel-mix']) / 100]
      const p = parseFloat(t['--sel-into']) / 100
      const [wash, a] = washOf(t[`${n}-soft`])
      const out = p + (1 - p) * a
      const [x, y] = [oklab(t[n]), oklab(wash)]
      return [fromOklab(x.map((v, i) => (v * p + y[i] * a * (1 - p)) / out)), out]
    }

    /** The floor for a coloured word on the hover wash: light 3.3:1 (the gold ink, hue 60–110, 3.0:1), dark 5:1 (round 15),
        4.35:1 since round 17's calmer words. */
    const floor = (n: string) => {
      if (theme === 'dark') return 4.35
      const [, A, B] = oklab(t[`${n}-ink`])
      const hue = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360
      return hue >= 60 && hue <= 110 ? 3.0 : 3.3
    }

    it.each(CHIPS)('%s: the words read at the round\'s floor on the hover wash, on the card and the page', (n) => {
      const [h, a] = hoverWash(n)
      for (const g of grounds) expect(contrast(t[`${n}-ink`], over(h, a, g)), `${n} over ${g}`).toBeGreaterThanOrEqual(floor(n))
      // and still no deeper than Tailwind's -600 step on the card (the owner: "too deep"); in dark no glare either
      expect(contrast(t[`${n}-ink`], over(h, a, grounds[0])), n).toBeLessThanOrEqual(theme === 'light' ? 5.2 : 8)
    })

    it('every chip\'s hover is a visible step from its resting wash (≥ .01 in oklab); in dark a step brighter in the same hue (round 15)', () => {
      const flat: string[] = []
      for (const g of grounds) {
        for (const n of CHIPS) {
          const hover = over(...hoverWash(n), g)
          const rest = over(...washOf(t[`${n}-soft`]), g)
          const d = apart(hover, rest)
          if (d < 0.01) flat.push(`${n} (${d.toFixed(4)})`)
          const [L, , H] = oklch(hover), [Lr, , Hr] = oklch(rest)
          if (theme === 'light') expect(L, `${n} hover deeper than its wash`).toBeLessThan(Lr)
          else {
            // brighter than the clear wash by .03 or more, the hue held (the tone over the navy ground had slid 25–30°),
            // and still a tint, not a light block (the owner: 「也不要过于亮」)
            expect(L - Lr, `${n} hover brighter than its wash over ${g}`).toBeGreaterThanOrEqual(0.03)
            expect(hueGap(H, Hr), `${n} hover hue over ${g}`).toBeLessThanOrEqual(6)
            expect(L, n).toBeLessThanOrEqual(0.42)
          }
        }
      }
      expect(flat, 'chips whose hover wash is no step from the resting wash').toEqual([])
    })
  })
})

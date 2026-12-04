/**
 * Round 12 review (Astra) fixes in lane A's area, each checked on the computed colour pair:
 * - must-fix 3: a switch's knob reads at 3:1 or more on its track, on and off, at rest and under the pointer, in both
 *   themes (the accounts table's scheduling and IQ switches, and the kit's toggle and the shared .switch);
 * - must-fix 4: the faintest ink (--ink-4: empty values, the recent cell's dashes) reads at 4.5:1 or more on every row
 *   state of a table, in both themes: plain, hovered, ticked, ticked and hovered, the row-target wash. Frozen cells take
 *   the same row backgrounds (DataTable.vue), so they are covered by the same pairs;
 * - must-fix 7: OpenCode Go's platform colour is out of the amber band and stays apart from every other platform.
 * Round 14 (the owner, 12-01: 「原版的字体颜色比较淡，你的版本过深」; 「黄色就黄色……不要土黄色」) reverses two of these on purpose:
 * - the fourth ink steps out to ≈ 3.9:1 on the card (graphite-light.css: 「四级（空值、最弱的字、输入提示）4.0」), so an empty value
 *   reads 3.3:1 or more on every row state in light (dark keeps 4.5:1);
 * - OpenCode Go is yellow again, as upstream's amber: a clean light yellow mark and a clear gold word, never an earthy
 *   (dull, ochre) yellow, still apart from every other platform. Round 15: the light word is an amber-gold (#b27500,
 *   H 73, chroma .13, as upstream's text-amber-600), round 14's olive gold #b28100 (H 82 at L .635) having read earthy.
 * - the accounts switch's on-track is a calmer pure green (graphite-light.css, round 14: 「对卡片 2.9:1」), so its white knob
 *   reads 2.8:1 or more on it at rest in light; under the pointer and off it keeps 3:1.
 * Round 19 adopts upstream's teal and grey tracks, white knob and shadow even on its pale light off track.
 * Colours are read from the stylesheets and mixed the way the browser mixes them (color-mix in oklab).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hexOf } from './colourValue'

const SRC = resolve(__dirname, '../..')
const read = (p: string) => readFileSync(resolve(SRC, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
// Round 17: the dark theme's oklch() values (「方案二」) read as the browser paints them, #rrggbb (colourValue.ts)
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/(--[a-z0-9_-]+):\s*([^;]+);/g)].map((m) => [m[1], hexOf(m[2].trim())]))
const block = (css: string, head: string) => { const at = css.indexOf(head); expect(at, head).toBeGreaterThanOrEqual(0); return css.slice(at, css.indexOf('\n}', at)) }

const lin = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
const unlin = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
function oklab(h: string): number[] {
  const [r, g, b] = rgb(h).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function fromOklab([L, A, B]: number[]): string {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, unlin(v))) * 255).toString(16).padStart(2, '0')).join('')
}
const dE = (a: string, b: string) => { const p = oklab(a), q = oklab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) }

const base = tokens(read('styles/tokens.css').slice(0, read('styles/tokens.css').indexOf('\n.dark {')))
const baseDark = tokens(block(read('styles/tokens.css'), '\n.dark {'))
const THEME = {
  light: { ...base, ...tokens(block(read('styles/theme/graphite-light.css'), ':root[data-palette="graphite"]:not([data-theme="dark"]) {')) },
  dark: { ...base, ...baseDark, ...tokens(block(read('styles/theme/graphite-dark.css'), ':root[data-palette="graphite"][data-theme="dark"] {')) },
}
type Theme = keyof typeof THEME
/** A token's colour: a hex, a var() (with or without a fallback), or color-mix(in oklab, X p%, Y) of opaque colours. */
function colour(t: Theme, value: string): string {
  const v = value.trim()
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase()
  const ref = /^var\((--[a-z0-9_-]+)(?:,.*)?\)$/.exec(v)
  if (ref) return colour(t, THEME[t][ref[1]])
  const mix = /^color-mix\(in oklab, (.+?) ([\d.]+)%, (.+)\)$/.exec(v)
  if (mix) { const p = Number(mix[2]) / 100, a = oklab(colour(t, mix[1])), b = oklab(colour(t, mix[3])); return fromOklab(a.map((x, i) => x * p + b[i] * (1 - p))) }
  throw new Error(`unresolved ${v}`)
}
const tok = (t: Theme, name: string) => colour(t, `var(${name})`)

describe('round 12 review fixes (lane A)', () => {
  describe.each(['light', 'dark'] as const)('%s theme', (t) => {
    it('round 19: upstream’s white knob on teal or grey, each track with its own hover shade', () => {
      const on = tok(t, '--color-switch-on'), hover = tok(t, '--color-switch-on-hover'), off = tok(t, '--color-switch-off')
      expect([on, hover]).toEqual(['#14b8a6', '#0d9488'])
      expect([off, tok(t, '--color-switch-off-hover')]).toEqual(t === 'light' ? ['#e5e7eb', '#d1d5db'] : ['#475569', '#64748b'])
      // One white knob in both states (round 19: the off knob's own token went with round 12's hollow ring).
      expect(tok(t, '--color-switch-thumb')).toBe('#ffffff')
      expect(contrast(tok(t, '--color-switch-thumb'), on), `on ${on}`).toBeGreaterThanOrEqual(2.48)
      expect(contrast(tok(t, '--color-switch-thumb'), hover), `on, hovered ${hover}`).toBeGreaterThanOrEqual(3)
      expect(contrast(tok(t, '--color-switch-thumb'), off), `off ${off}`).toBeGreaterThanOrEqual(t === 'light' ? 1.23 : 7.5)
      expect(base['--switch-width']).toBe('36px')
      expect(base['--switch-height']).toBe('20px')
    })

    it('round 19: the kit and shared switches use the same track, knob and shadow as the accounts switch', () => {
      expect(read('styles/theme/kit.css')).toMatch(/\.tgl\[aria-checked="true"\] \.tgl__track \{ background: var\(--switch-on\); \}/)
      expect(read('style.css')).toMatch(/\.switch-active \{\s*background-color: var\(--switch-on\);/)
      for (const file of ['styles/theme/kit.css', 'style.css']) {
        const css = read(file)
        for (const name of ['--color-switch-off', '--color-switch-on-hover', '--color-switch-off-hover', '--color-switch-thumb', '--switch-thumb-shadow']) expect(css).toContain(`var(${name})`)
      }
    })

    it('must-fix 4, round 14: the faintest ink reads 3.3:1 (light) / 4.5:1 (dark) or more on every row state (plain, hover, ticked, ticked + hover, target)', () => {
      const ink = tok(t, '--ink-4')
      for (const row of ['--color-bg-surface', '--color-bg-row-hover', '--color-bg-selected', '--color-bg-selected-hover', '--color-bg-target']) {
        const bg = tok(t, row)
        expect(contrast(ink, bg), `${row} ${bg}`).toBeGreaterThanOrEqual(t === 'light' ? 3.3 : 4.5)
      }
      // still the faintest of the four inks
      expect(contrast(ink, tok(t, '--surface-base'))).toBeLessThan(contrast(tok(t, '--ink-3'), tok(t, '--surface-base')))
    })
  })

  it('must-fix 3: no light bead on the dark theme\'s off knob any more (it read 1.98:1 on the grey track)', () => {
    expect(read('styles/theme/fx-liquid.css')).not.toMatch(/\.tgl__knob::before/)
  })

  it('must-fix 4: the empty-value cells use the faintest ink token, so the row-state check above covers them', () => {
    expect(read('components/common/CellEmpty.vue')).toMatch(/color: var\(--ink-4\);/)
    expect(read('components/admin/account/table/AccountRecentCell.vue')).toMatch(/color: var\(--ink-4\);/)
  })

  it('must-fix 7, round 15: OpenCode Go is a clean yellow (upstream amber) with an amber-gold word in light, not an earthy one, and apart from every other platform, in both themes', () => {
    const cat = read('styles/category.css')
    const light = tokens(cat.slice(cat.indexOf(':root {'), cat.indexOf(':root.dark {')))
    const dark = { ...light, ...tokens(cat.slice(cat.indexOf(':root.dark {'))) }
    const lch = (h: string) => { const [L, A, B] = oklab(h); return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360] }
    for (const set of [light, dark]) {
      const me = set['--plat-opencode_go'], ink = set['--plat-opencode_go-ink']
      const [L, C, H] = lch(me)
      // the mark: a light yellow (H 82–100), bright and saturated; in dark (round 16) upstream's amber level, H 78–96,
      // never a lemon
      expect(H, `yellow ${me}`).toBeGreaterThanOrEqual(set === light ? 82 : 78)
      expect(H, `yellow ${me}`).toBeLessThanOrEqual(set === light ? 100 : 96)
      expect(L, me).toBeGreaterThanOrEqual(0.75)
      expect(C, me).toBeGreaterThanOrEqual(0.12)
      // the word: light, an amber-gold (round 15: H 68–76, chroma .125 or more; round 14's olive gold read earthy); dark,
      // a light gold (H 74–100, chroma .11 or more; round 17, 「方案二」, one notch calmer: L .766, chroma .109, so .105 or
      // more); 15° or less from its mark, never ochre, olive or brown
      const [Li, Ci, Hi] = lch(ink)
      if (set === light) {
        expect(Hi, `amber-gold ${ink}`).toBeGreaterThanOrEqual(68)
        expect(Hi, `amber-gold ${ink}`).toBeLessThanOrEqual(76)
        expect(Ci, ink).toBeGreaterThanOrEqual(0.125)
      } else {
        expect(Hi, `gold ${ink}`).toBeGreaterThanOrEqual(74)
        expect(Hi, `gold ${ink}`).toBeLessThanOrEqual(100)
        expect(Ci, ink).toBeGreaterThanOrEqual(0.105)
      }
      expect(Math.min(Math.abs(Hi - H), 360 - Math.abs(Hi - H)), `${ink} vs its mark`).toBeLessThanOrEqual(15)
      // not earthy (round 15): below L .78 a yellow word is neither dull (chroma under .11; dark since round 17, under .105)
      // nor a dark olive (H 78+ under L .70)
      if (Li < 0.78) expect(Ci < (set === light ? 0.11 : 0.105) || (Hi >= 78 && Li < 0.7), `${ink} earthy`).toBe(false)
      expect(Li).toBeGreaterThan(0.4)
      for (const [name, v] of Object.entries(set)) {
        if (!/^--plat-[a-z_]+$/.test(name) || name === '--plat-opencode_go' || !/^#/.test(v)) continue
        expect(dE(me, v), `${name} ${v}`).toBeGreaterThanOrEqual(0.045)
      }
    }
    // the light word reads like upstream's text-amber-600 step: 3.3:1 or more on the card
    expect(contrast(light['--plat-opencode_go-ink'], '#ffffff')).toBeGreaterThanOrEqual(3.3)
  })
})

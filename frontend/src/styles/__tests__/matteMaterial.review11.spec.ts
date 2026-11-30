import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Round 11 (owner, 11-30): 「减弱其空间立体感，玻璃效果等……采用现在最流行的前端设计风格和材质质感，不要用AI感的风格」.
   Content (paper, cards, tables, the KPI band) is a solid matte sheet with a clear 1px edge and one soft shadow; glass
   stays on the floating bars only, denser (96%, 6px); no refraction, highlights, halos or light field behind the page. */
const here = dirname(fileURLToPath(import.meta.url))
const theme = (n: string) => readFileSync(resolve(here, '..', 'theme', `${n}.css`), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
/** Every backdrop-filter that frosts something (not none; not the text of an @supports condition). */
const frost = (css: string) => [...strip(css).matchAll(/(?<![-(])backdrop-filter:\s*([^;]+);/g)].map((m) => m[1].trim()).filter((v) => !/^none( !important)?$/.test(v) && !v.includes(') or ('))

describe('matte content, denser glass (round 11)', () => {
  it('lays the paper, the KPI band and the receding rows in solid surfaces', () => {
    const space = strip(theme('fx-space'))
    expect(space).toMatch(/--sp-paper: var\(--surface-base\);/)
    expect(space).toMatch(/--sp-paper-solid: var\(--surface-base\);/)
    expect(space).toMatch(/--sp-band: var\(--band-bg\);/)
    expect(space).toMatch(/--sp-recede: var\(--surface-raised\);/)
    expect(strip(theme('halo'))).toMatch(/--band-bg: var\(--surface-raised\);/)
  })

  it('draws the paper a clear 1px edge all round, not corner marks fading out', () => {
    const before = /\.paper::before \{([^}]*)\}/.exec(strip(theme('fx-space')))![1]
    expect(before).toMatch(/border: 1px solid var\(--sp-edge\)/)
    expect(before).not.toMatch(/mask/)
  })

  it('gives the paper one soft shadow in each theme', () => {
    for (const t of ['graphite-light', 'graphite-dark']) {
      const shadow = /--paper-shadow: ([^;]+);/.exec(strip(theme(t)))![1]
      expect(shadow.split(/,(?![^(]*\))/)).toHaveLength(1)
    }
  })

  it('has no light field: no sky, no halo layers, no drifting glow behind the page', () => {
    const space = strip(theme('fx-space'))
    // the only radial gradients left are the KPI band's meniscus (circle at a corner), not a glow
    expect(space).not.toMatch(/fx-sky|radial-gradient\((?!circle at)|\.bg-2|\.bg-3|--halo-/)
    expect(strip(theme('halo'))).not.toMatch(/\.bg-2|\.bg-3|--halo-|radial-gradient/)
    for (const t of ['graphite-light', 'graphite-dark']) expect(strip(theme(t))).not.toMatch(/--halo-|radial-gradient/)
  })

  it('has no refraction, highlight or sheen in the near layer', () => {
    const liquid = strip(theme('fx-liquid'))
    expect(liquid).not.toMatch(/--fx-lens|fx-spec|--fx-sheen|radial-gradient|--btn-secondary-edge/)
    // Round 11 wave 2 (M): the optic layer and the scripts drawing lenses into it are gone, not just hidden.
    for (const file of ['components/layout/AppHeader.vue', 'components/layout/CommandPalette.vue', 'components/ui/UiPopover.vue', 'components/ui/UiSwitch.vue']) {
      const source = readFileSync(resolve(here, '..', '..', file), 'utf8')
      expect(source, file).not.toMatch(/fx-optic|liquidGlass|watchLens|bindGlint|sheen\(/)
    }
    expect(liquid).not.toMatch(/fx-optic|fx-tfill|fx-klens|fx-ktrack/)
  })

  it('keeps frost to the floating bars only, at 96% and 6px', () => {
    for (const f of ['fx-liquid', 'fx-space', 'app', 'halo']) expect(frost(theme(f)), f).toEqual([])
    const halo = strip(theme('halo'))
    expect(halo).toMatch(/--bar-bg: color-mix\(in oklab, var\(--surface-base\) 96%, transparent\);/)
    expect(halo).toMatch(/--bar-rest-filter: blur\(6px\);/)
    expect(halo).toMatch(/--glass-blur: 6px;/)
    expect(frost(theme('shell'))).toEqual(['var(--bar-rest-filter)', 'blur(var(--glass-blur))'])
  })

  it('makes the command palette, the auth dialogs and the bell’s buttons solid sheets (no lens, no lit edge, no frost)', () => {
    const src = (p: string) => strip(readFileSync(resolve(here, '..', '..', p), 'utf8'))
    const palette = src('components/layout/CommandPalette.vue')
    expect(palette).not.toMatch(/backdrop-filter|--fx-lens|fx-sheen/)
    expect(palette).toMatch(/\.cp-panel \{[^}]*background: var\(--surface-elevated\);/)
    const auth = src('components/auth/auth.css')
    expect(auth).not.toMatch(/inset 10px 0 14px|--fx-amb|--fx-light/)
    expect(src('components/common/AnnouncementBell.vue')).not.toMatch(/backdrop-blur/)
  })
})

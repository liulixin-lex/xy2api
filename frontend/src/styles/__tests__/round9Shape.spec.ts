import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/** A source file under src/, as written (a CSS import would come back processed, or empty, in the test runner). */
const source = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8')
const THEME = readdirSync(resolve(process.cwd(), 'src/styles/theme')).filter((f) => f.endsWith('.css'))

/** The value a custom property is given in the first rule that declares it. */
function token(css: string, name: string): string | undefined {
  return new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1].trim()
}

describe('round nine: no grain anywhere', () => {
  it.each([...THEME.map((f) => `styles/theme/${f}`), 'components/auth/auth.css', 'components/layout/AmbientBackdrop.vue'])(
    '%s draws no noise',
    (path) => {
      const css = source(path)
      expect(css).not.toMatch(/feTurbulence/)
      expect(css).not.toMatch(/--(grain-opacity|sp-grain|fx-grain)\b/)
      expect(css).not.toMatch(/class="bg-grain"/)
    }
  )
})

describe('round nine: one radius scale', () => {
  const core = source('styles/theme/core.css')

  // Round 11 C3: probe 2, tag 4, control and chip 6, structure 8, float 10, dialog 12, sheet 16. Round 17 (「A · 略尖」,
  // the owner's pick from a preview): one more step down — tag 3, chip 4, control 5, check 3, structure 6, float 8, tip 5,
  // dialog 10, sheet 14, inner 4; the probe block and round things unchanged, the nest still float − 6px
  it('defines the scale of the task, one step smaller since round 11 C3 and again in round 17: probe 2, tag 3, chip 4, control 5, structure 6, float 8, dialog 10, sheet 14', () => {
    // owner (round 11, supplement three): 「有点过于圆润了……还是要削弱一点边框的圆润，让衔接更流畅」
    expect(token(core, '--r-probe')).toBe('2px')
    expect(token(core, '--r-tag')).toBe('3px')
    expect(token(core, '--r-chip')).toBe('4px')
    expect(token(core, '--r-ctl')).toBe('5px')
    expect(token(core, '--r-check')).toBe('3px')
    expect(token(core, '--r-struct')).toBe('6px')
    expect(token(core, '--r-float')).toBe('8px')
    expect(token(core, '--r-tip')).toBe('5px')
    expect(token(core, '--r-dialog')).toBe('10px')
    expect(token(core, '--r-sheet')).toBe('14px')
    expect(token(core, '--r-inner')).toBe('4px')
    expect(token(core, '--r-round')).toBe('999px')
    expect(token(core, '--r-nest')).toBe('calc(var(--r-float) - 6px)')
  })

  it('has no full capsule for controls and labels any more: the halo shape hooks sit on the scale (round 11, C3)', () => {
    const halo = source('styles/theme/halo.css').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const hook of ['--bar-radius', '--seg-radius', '--seg-thumb-radius', '--chip-radius', '--btn-radius', '--readout-radius']) {
      const v = token(halo, hook)
      expect(v, hook).toBeDefined()
      expect(v, hook).not.toMatch(/999|9999|50%/)
    }
    const status = source('styles/status.css')
    for (const sel of [':is(.st-pill, .ld-state, .pf-state, .set-state) {', '.hue-tag {']) {
      const block = status.slice(status.indexOf(sel), status.indexOf('}', status.indexOf(sel)))
      expect(block, sel).toMatch(/border-radius: var\(--r-tag, 4px\);/)
    }
    // Tailwind's larger steps come down with the scale: rounded-lg 6, -xl 8, -2xl 12, -3xl 16 (round 11); round 17:
    // rounded-sm 3, -md 4, -lg 5, -xl 6, -2xl 8, -3xl 12, the utility's rounded-sm and the design variable one value
    const tokensCss = source('styles/tokens.css')
    expect(token(tokensCss, '--radius-xs')).toBe('2px')
    expect(token(tokensCss, '--radius-sm')).toBe('3px')
    expect(token(tokensCss, '--radius-md')).toBe('4px')
    expect(token(tokensCss, '--radius-lg')).toBe('5px')
    const tw = source('style.css')
    expect(token(tw, '--radius-sm')).toBe('0.1875rem')
    expect(token(tw, '--radius-xl')).toBe('0.375rem')
    expect(token(tw, '--radius-2xl')).toBe('0.5rem')
    expect(token(tw, '--radius-3xl')).toBe('0.75rem')
  })

  it('never reaches 24px outside the capsule', () => {
    for (const m of core.matchAll(/--r-[a-z]+:\s*(\d+)px/g)) {
      if (m[1] !== '999') expect(Number(m[1])).toBeLessThan(24)
    }
  })

  it('the paper, its first and last blocks and the KPI band take the paper corners; the selected cell the inner radius', () => {
    const space = source('styles/theme/fx-space.css')
    // Round 10 (T7, then T9): the first and last blocks without :nth-child(… of …) and without a class-less block after
    // the corner marks (see fx-space §3, selectorCost.review10 and siblingCost.t9): the first child, or a named block
    // right after the marks, takes the paper's top corners.
    expect(space).toMatch(/\.paper:not\(\.table-scroll-container\) > :first-child:not\(\.mk\),/)
    for (const block of ['kpi-band', 'kq-kv', 'cell-head', 'ux-list__head', 'ops-row']) {
      expect(space).toContain(`.paper:not(.table-scroll-container) > .mk + .${block}`)
    }
    expect(space).toMatch(/\.mk \+ \.ops-row \{ border-top-left-radius: inherit; border-top-right-radius: inherit; \}/)
    expect(space).toMatch(/\.paper:not\(\.table-scroll-container\) > :last-child:not\(\.mk\) \{ border-bottom-left-radius: inherit; border-bottom-right-radius: inherit; \}/)
    expect(space).toMatch(/\.kpi-band__cell\.is-selected \{ border-top-left-radius: var\(--r-inner\); border-top-right-radius: var\(--r-inner\); \}/)
    expect(space).toMatch(/\.kpi-band \{ --sp-r: var\(--r-struct\); \}/)
  })

  it('a card, a dialog and a drawer are no longer square', () => {
    expect(source('style.css')).not.toMatch(/border-radius:\s*0;/)
    const kit = source('styles/theme/kit.css')
    expect(kit).toMatch(/\.modal-content \{[^}]*border-radius: var\(--r-dialog\)/)
    expect(kit).toMatch(/\.drawer \{[^}]*border-radius: var\(--r-struct\)/)
    expect(source('components/desk/list/formDialog.css')).not.toMatch(/border-radius:\s*0;/)
  })
})

describe('round nine: soft, liquid glass', () => {
  it('floating layers have no hard 1px ring and no contact shadow', () => {
    for (const file of ['graphite-light.css', 'graphite-dark.css']) {
      const css = source(`styles/theme/${file}`)
      for (const name of ['--pop-shadow', '--drawer-shadow', '--bar-shadow']) {
        const v = token(css, name) ?? ''
        expect(v, `${file} ${name}`).not.toMatch(/0 0 0 [12]px/)
        expect(v, `${file} ${name}`).not.toMatch(/inset 0 1px 0/)
      }
    }
    const liquid = source('styles/theme/fx-liquid.css')
    const drop = /--fx-drop:\s*([^;]+);/.exec(liquid)?.[1] ?? ''
    expect(drop).not.toMatch(/0 1px 2px/)
  })

  it('the secondary button keeps its clear 1px ring (round 11: the liquid layer no longer softens it)', () => {
    expect(source('style.css')).toMatch(/box-shadow: var\(--btn-secondary-edge, inset 0 0 0 1px var\(--line-strong\)\)/)
    expect(source('styles/theme/fx-liquid.css')).not.toMatch(/--btn-secondary-edge/)
  })
})

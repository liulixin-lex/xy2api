// Review 9 #10: with the app's compiled CSS, what the browser would animate. The floating bars switch their shadow and
// background at once when they stick (the fog band under them fades by opacity); the dark switch knob keeps one surface
// (round 12 review: its light bead read 1.98:1 on the grey track and is gone).
import { afterEach, describe, expect, it } from 'vitest'

import { applyAppStyles, parseColor, sameColor, setTheme, type Theme } from '@/__tests__/helpers/appStyles'

const ONLY = new Set(['none', 'opacity', 'transform', 'translate', 'visibility'])
/** The properties an element transitions over a time (each with its duration; a 0s one, as the initial `all`, is none). */
function animated(el: Element, pseudo?: string): string[] {
  const style = getComputedStyle(el, pseudo)
  const props = style.transitionProperty.split(',').map((p) => p.trim())
  const durations = (style.transitionDuration || '0s').split(',').map((d) => parseFloat(d) * (d.trim().endsWith('ms') ? 1 : 1000))
  return props.filter((p, i) => !ONLY.has(p) && (durations[i % durations.length] ?? 0) > 0)
}

let remove: (() => void) | undefined
afterEach(() => {
  remove?.()
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('data-transparency')
  setTheme('light')
})

describe('stuck bars and the dark switch (review 9 #10)', () => {
  it.each<[Theme, string]>([['light', 'full'], ['dark', 'full'], ['light', 'reduce'], ['dark', 'reduce']])(
    '%s, transparency %s: the bars animate no shadow or background, at rest or stuck',
    async (theme, transparency) => {
      setTheme(theme)
      document.documentElement.setAttribute('data-transparency', transparency)
      document.body.innerHTML = '<div class="bars"><div class="cbar" data-metric="token"></div><div class="tbar"></div></div>'
      remove = await applyAppStyles()
      const bars = document.querySelector('.bars')!
      for (const stuck of [false, true]) {
        bars.classList.toggle('is-stuck', stuck)
        for (const bar of bars.children) expect(animated(bar), `${bar.className} stuck=${stuck}`).toEqual([])
      }
      // The stuck shadow is there, switched at once.
      expect(getComputedStyle(bars.firstElementChild!).boxShadow).not.toBe('none')
    }
  )

  it.each(['full', 'reduce'])('dark, motion %s: the knob keeps its own dark surface on and off, nothing on it animates by colour', async (motion) => {
    // Round 12 review (must-fix 3): the light bead over the off knob read 1.98:1 on the grey track; it is gone, and the
    // knob's dark sheet colour reads 5.0:1 off and 9.2:1 on (review12Fixes.spec.ts)
    setTheme('dark')
    document.documentElement.setAttribute('data-motion', motion)
    document.body.innerHTML = '<button class="tgl" role="switch" aria-checked="false"><span class="tgl__track"><span class="tgl__knob"></span></span></button>'
    remove = await applyAppStyles()
    const sw = document.querySelector('.tgl')!
    const knob = document.querySelector('.tgl__knob')!
    expect(animated(knob)).toEqual([])
    expect(getComputedStyle(knob, '::before').content).toMatch(/^(none|normal|)$/)
    const sheet = parseColor(getComputedStyle(document.documentElement).getPropertyValue('--surface-elevated'))
    expect(sameColor(parseColor(getComputedStyle(knob).backgroundColor), sheet)).toBe(true)
    sw.setAttribute('aria-checked', 'true')
    expect(sameColor(parseColor(getComputedStyle(knob).backgroundColor), sheet)).toBe(true)
    document.documentElement.setAttribute('data-motion', 'full')
  })
})

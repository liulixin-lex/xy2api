// Review 9 #10: with the app's compiled CSS, what the browser would animate. The floating bars switch their shadow and
// background at once when they stick (the fog band under them fades by opacity); the dark switch knob's light bead is a
// layer that fades by opacity, not a colour change.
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

  it.each(['full', 'reduce'])('dark, motion %s: the knob’s light bead fades by opacity over the knob, never by colour', async (motion) => {
    setTheme('dark')
    document.documentElement.setAttribute('data-motion', motion)
    document.body.innerHTML = '<button class="tgl" role="switch" aria-checked="false"><span class="tgl__track"><span class="tgl__knob"></span></span></button>'
    remove = await applyAppStyles()
    const sw = document.querySelector('.tgl')!
    const knob = document.querySelector('.tgl__knob')!
    expect(animated(knob)).toEqual([])
    expect(animated(knob, '::before')).toEqual([])
    expect(getComputedStyle(knob, '::before').transitionProperty).toBe('opacity')
    // Off: the bead (the light ink) covers the knob; on: it is gone and the knob keeps its own dark surface.
    const ink = parseColor(getComputedStyle(document.documentElement).getPropertyValue('--ink-2'))
    expect(sameColor(parseColor(getComputedStyle(knob, '::before').backgroundColor), ink)).toBe(true)
    expect(getComputedStyle(knob, '::before').opacity).toBe('1')
    sw.setAttribute('aria-checked', 'true')
    expect(getComputedStyle(knob, '::before').opacity).toBe('0')
    expect(sameColor(parseColor(getComputedStyle(knob).backgroundColor), ink)).toBe(false)
    document.documentElement.setAttribute('data-motion', 'full')
  })
})

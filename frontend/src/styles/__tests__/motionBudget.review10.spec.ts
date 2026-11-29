/**
 * Round 10 (T7, smoothness): what keeps moving while nobody touches the page.
 *
 * Measured on the production build (980px touch, CPU 4×, 3s of a settled page): the far layer's 64s drift made the
 * compositor draw 60 frames a second forever (180 frames; 0 without it), and the auto-refresh ring's countdown
 * (stroke-dashoffset, which cannot run on the compositor) repainted on the main thread 60 times a second wherever
 * auto-refresh is on (450 paints, 731ms of main thread, 165ms of GPU). Both are slow by nature, so they move in steps:
 * the ring everywhere (one unit of its 75.4 circumference per step), the drift where the primary pointer is touch (half
 * a second per step, under a device pixel each). With a mouse the drift stays continuous: while frames keep coming,
 * Chromium resamples wheel input to each frame and a wheel scroll stays even (stepped, it showed the odd 33ms frame).
 * The only other endless animation in the shell, the bar's loading line, runs only while a request is in flight and
 * moves transform and opacity alone.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const theme = (name: string) => readFileSync(resolve(__dirname, `../theme/${name}.css`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const FILES = ['shell', 'phone', 'app', 'halo', 'fx-space', 'fx-liquid']

/** `selector { … animation: … infinite … }` declarations of a stylesheet. */
function endless(css: string): Array<{ selector: string; value: string }> {
  const out: Array<{ selector: string; value: string }> = []
  for (const [, selector, body] of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    for (const [, value] of body.matchAll(/(?:^|;)\s*animation\s*:\s*([^;]*infinite[^;]*)/g)) out.push({ selector: selector.trim(), value: value.trim() })
  }
  return out
}

describe('endless animations in the shell (round 10, T7)', () => {
  const all = FILES.flatMap((f) => endless(theme(f)).map((a) => ({ ...a, file: f })))

  it('moves the far layer’s drift in steps where the primary pointer is touch', () => {
    const drift = all.filter((a) => a.value.startsWith('sp-drift'))
    expect(drift).toHaveLength(1)
    const coarse = theme('fx-space').match(/@media \(pointer: coarse\)\s*\{([\s\S]*?\})\s*\}/)?.[1] ?? ''
    expect(coarse).toMatch(/\.fx-sky\s*\{\s*animation-timing-function:\s*steps\(\d+/)
  })

  it('counts the auto-refresh ring down in steps', () => {
    const ring = all.filter((a) => a.value.startsWith('ring-count'))
    expect(ring).toHaveLength(1)
    expect(ring[0].value).toMatch(/\bsteps\(\d+/)
  })

  it('has no other endless animation than the loading line, which only moves transform and opacity', () => {
    const others = all.filter((a) => !/^(sp-drift|ring-count)\b/.test(a.value))
    expect(others.map((a) => a.value.split(/\s/)[0])).toEqual(['bar-progress'])
    expect(others[0].selector).toMatch(/\.is-loading/)
    const keyframes = theme('shell').match(/@keyframes bar-progress\s*\{([\s\S]*?\})\s*\}/)?.[1] ?? ''
    const props = [...keyframes.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1])
    expect(props.length).toBeGreaterThan(0)
    expect(new Set(props)).toEqual(new Set(['transform', 'opacity']))
  })
})

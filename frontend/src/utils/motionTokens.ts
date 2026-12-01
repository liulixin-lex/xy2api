import { gsap } from 'gsap'
import { CustomEase } from 'gsap/CustomEase'

gsap.registerPlugin(CustomEase)

// Script animations read the timing tokens of styles/motion.css. The fallbacks repeat those values for
// documents without the stylesheet (unit tests).
const FALLBACKS: Record<string, string> = {
  '--motion-fast': '140ms',
  '--motion-base': '220ms',
  '--motion-slow': '420ms',
  '--motion-exit': '160ms',
  '--motion-panel': '240ms',
  '--ease-out': 'cubic-bezier(0.16, 1, 0.3, 1)',
  '--ease-out-soft': 'cubic-bezier(0.22, 1, 0.36, 1)',
  '--ease-in': 'cubic-bezier(0.4, 0, 1, 1)',
  '--ease-emphasized': 'cubic-bezier(0.16, 1, 0.3, 1)'
}

// Read once per motion setting (round 11, M): getComputedStyle on <html> right after a click recalculates the whole
// page's style first. The tokens change only with <html data-motion>, which is part of the key.
const tokens = new Map<string, string>()
function token(name: string) {
  const key = `${name}|${document.documentElement.dataset.motion ?? ''}`
  let value = tokens.get(key)
  if (value === undefined) {
    value = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || FALLBACKS[name]
    tokens.set(key, value)
  }
  return value
}

/** Duration token in seconds, e.g. motionDuration('--motion-slow') = 0.42. */
export function motionDuration(name: string): number {
  return parseFloat(token(name)) / 1000
}

const eases = new Map<string, gsap.EaseFunction>()

/** Easing token (a CSS cubic-bezier) as a GSAP ease. */
export function motionEase(name: string): gsap.EaseFunction {
  let ease = eases.get(name)
  if (!ease) {
    const points = token(name).replace(/^cubic-bezier\(|\)$/g, '').replace(/\s+/g, '')
    ease = CustomEase.create(`motion${name}`, points)
    eases.set(name, ease)
  }
  return ease
}

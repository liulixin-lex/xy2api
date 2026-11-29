import { afterEach, describe, expect, it, vi } from 'vitest'
import { shellChrome } from '../shellLayout'

// Review 1A-4: page sizing reads the bars' measured height (two rows when the title has its own row).
describe('shellChrome', () => {
  afterEach(() => {
    for (const name of ['--gutter', '--bar-h', '--bars-h', '--hero-space', '--shell-bottom']) document.documentElement.style.removeProperty(name)
  })

  it('counts one bar when no measured height is published', () => {
    const root = document.documentElement.style
    root.setProperty('--gutter', '12px')
    root.setProperty('--bar-h', '48px')
    root.setProperty('--hero-space', '22px')
    root.setProperty('--shell-bottom', '24px')
    expect(shellChrome()).toEqual({ top: 82, bottom: 24 })
  })

  it("counts the bars' measured height when AppHeader publishes one", () => {
    const root = document.documentElement.style
    root.setProperty('--gutter', '12px')
    root.setProperty('--bar-h', '48px')
    root.setProperty('--bars-h', '80px')
    root.setProperty('--hero-space', '22px')
    expect(shellChrome().top).toBe(114)
  })
})

// Review 2D suggestion: JS and the stylesheet ask one query, so they never disagree (820.5px was a phone to JS and a
// desktop to CSS).
describe('the phone shell breakpoint', async () => {
  const { readFileSync } = await import('node:fs')
  const { dirname, resolve } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const { DESKTOP_SHELL_QUERY, PHONE_SHELL_QUERY, isPhoneShell } = await import('../phoneShell')
  const phoneCss = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../styles/theme/phone.css'), 'utf8')

  it("asks the stylesheet's own query, negated", () => {
    expect(PHONE_SHELL_QUERY).toBe('(max-width: 820px)')
    expect(DESKTOP_SHELL_QUERY).toBe('not all and (max-width: 820px)')
    expect(phoneCss).toContain('@media (max-width: 820px) {')
  })

  it('agrees with the stylesheet at fractional widths around 820px', () => {
    /** A matchMedia that evaluates the two forms in use at a given width, as a browser does. */
    const at = (width: number) =>
      vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
        const max = /\(max-width:\s*([\d.]+)px\)/.exec(query)
        const min = /\(min-width:\s*([\d.]+)px\)/.exec(query)
        const inner = max ? width <= Number(max[1]) : min ? width >= Number(min[1]) : true
        return { matches: query.startsWith('not all and ') ? !inner : inner, media: query } as MediaQueryList
      })
    for (const [width, phone] of [[390, true], [820, true], [820.5, false], [821, false], [1440, false]] as const) {
      at(width)
      const cssPhone = window.matchMedia('(max-width: 820px)').matches
      expect(isPhoneShell()).toBe(phone)
      expect(isPhoneShell()).toBe(cssPhone)
      vi.restoreAllMocks()
    }
  })
})

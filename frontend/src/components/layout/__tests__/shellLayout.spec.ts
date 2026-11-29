import { afterEach, describe, expect, it } from 'vitest'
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

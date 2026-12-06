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

// Review 2D suggestion: viewport-fit=cover, and the left and right safe areas (a phone held sideways).
describe('the safe areas', async () => {
  const { readFileSync } = await import('node:fs')
  const { dirname, resolve } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const here = dirname(fileURLToPath(import.meta.url))
  const read = (path: string) => readFileSync(resolve(here, path), 'utf8')
  const html = read('../../../../index.html')
  const phone = read('../../../styles/theme/phone.css')
  const app = read('../../../styles/theme/app.css')

  it('lets the page reach the screen edges (viewport-fit=cover)', () => {
    expect(html).toMatch(/<meta name="viewport" content="width=device-width, initial-scale=1\.0, viewport-fit=cover" \/>/)
  })

  it('keeps the phone shell clear of the left and right insets: the column, the tab bar, the dock and the sheets', () => {
    expect(phone).toContain('--m-safe-l: env(safe-area-inset-left, 0px);')
    expect(phone).toContain('--m-safe-r: env(safe-area-inset-right, 0px);')
    expect(phone).toMatch(/padding: var\(--bar-stick-top\) calc\(var\(--gutter\) \+ var\(--m-safe-r\)\) var\(--m-page-b\) calc\(var\(--gutter\) \+ var\(--m-safe-l\)\);/)
    for (const node of ['.m-tabbar', '.m-dock']) {
      // Round 21: plus the room a modal layer's scroll lock gives back (--lock-gap, utils/scrollLock.ts; unset on phones).
      expect(phone).toMatch(new RegExp(`\\${node} \\{\\s*position: fixed; left: calc\\(var\\(--gutter\\) \\+ var\\(--m-safe-l\\)\\); right: calc\\(var\\(--gutter\\) \\+ var\\(--m-safe-r\\) \\+ var\\(--lock-gap, 0px\\)\\);`))
    }
    expect(phone).toMatch(/:root:root \.sidebar, :root:root \.drawer \{[^}]*padding: 0 var\(--m-safe-r\) var\(--m-safe-b\) var\(--m-safe-l\);/)
    expect(phone).toMatch(/:root:root \.pop \{\s*left: calc\(8px \+ var\(--m-safe-l\)\) !important; right: calc\(8px \+ var\(--m-safe-r\)\) !important;/)
  })

  it('keeps the desktop sidebar and column clear of them too (0 on screens without insets)', () => {
    expect(app).toContain('.sidebar { left: var(--safe-l); }')
    // round 11: the sticky fog is a flat page colour, so nothing aligns to the margin any more (no --fog-x)
    expect(app).toContain('.main-col { margin-left: calc(var(--sidebar-w) + var(--safe-l)); padding-right: calc(var(--gutter) + var(--safe-r)); }')
    expect(app).toContain(':root.sidebar-collapsed .main-col { margin-left: calc(var(--sidebar-w-collapsed) + var(--safe-l)); }')
    expect(app).not.toContain('--fog-x')
  })
})

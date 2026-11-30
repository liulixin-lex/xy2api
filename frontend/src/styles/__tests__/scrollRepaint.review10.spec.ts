/**
 * Round 10 (T7, smoothness): no fixed background on anything that scrolls with the page.
 *
 * Chromium scrolls on the compositor thread only while no scrolled element has `background-attachment: fixed`. One
 * such background (the sticky fog band, `.bars::before`) put the page and every scroll box in it on main-thread repaint
 * ("main thread scroll repaint" in DevTools' scrolling-performance overlay), so any busy moment on the main thread
 * stalled the scroll: on the accounts page at 980px touch with the CPU slowed 4×, the scroll's frame time p95 went from
 * 18ms to 50ms. The root element's and the fixed backdrop layer's own fixed backgrounds do not count (Chromium paints
 * them without repainting on scroll; measured), so they stay.
 *
 * The fog now paints the same picture without `fixed`: each layer is a viewport-sized image (100vw × 100vh) moved left
 * by the fog's own left edge in the viewport, --fog-x, which every rule that places the main column writes beside its
 * margin. The pixels match the fixed version (checked in the browser on the production build, see the T7 report).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const src = resolve(root, 'src')
const lightningcss = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))('lightningcss') as typeof import('lightningcss')

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (name === 'node_modules' || name === '__tests__') continue
    if (statSync(path).isDirectory()) files(path, out)
    else if (/\.(css|vue)$/.test(name)) out.push(path)
  }
  return out
}

/** The stylesheet text of a .css file, or the <style> blocks of a .vue file. */
function cssOf(path: string): string {
  const text = readFileSync(path, 'utf8')
  if (path.endsWith('.css')) return text
  return [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n')
}

/** Minified (one rule per `selector{…}`, comments gone); Tailwind-only at-rules are skipped by error recovery. */
function minified(path: string): string {
  const code = cssOf(path)
  if (!code.trim()) return ''
  try {
    return lightningcss.transform({ filename: path, code: Buffer.from(code), minify: true, errorRecovery: true }).code.toString()
  } catch {
    return code.replace(/\/\*[\s\S]*?\*\//g, '')
  }
}

/** Every innermost `selector{declarations}` of a stylesheet (rules inside @media and the like included). */
function rules(css: string): Array<{ selectors: string[]; body: string }> {
  return [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({
    selectors: sel.split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean),
    body
  }))
}

const ALL = files(src).map((path) => ({ path: path.slice(root.length + 1), css: minified(path) }))

/** A selector whose subject is the root element itself, or anything inside the fixed backdrop layer (.app-bg). */
function paintsWithoutScrolling(selector: string): boolean {
  if (/(^|[\s>~+])\.app-bg(?=[\s>~+.:[]|$)/.test(selector)) return true
  const parts = selector.split(/\s*[\s>~+]\s*(?![^([]*[)\]])/).filter(Boolean)
  const subject = parts[parts.length - 1] ?? ''
  return /^(:root|html)(\[[^\]]*\]|:[\w-]+(\([^)]*\))?|\.[\w-]+)*$/.test(subject)
}

describe('no fixed background on anything that scrolls (round 10, T7)', () => {
  it('finds the stylesheets it checks', () => {
    expect(ALL.some((f) => f.path.endsWith('styles/theme/fx-space.css') && f.css.includes('.bars:before'))).toBe(true)
  })

  it('keeps background-attachment: fixed to the root element and the fixed backdrop layer', () => {
    const offenders: string[] = []
    for (const { path, css } of ALL) {
      for (const { selectors, body } of rules(css)) {
        const fixed = body.split(';').some((d) => /^\s*background(-attachment)?\s*:/.test(d) && /(^|[\s,)])fixed(\s|,|$|!)/.test(d.split(':').slice(1).join(':')))
        if (!fixed) continue
        for (const selector of selectors) if (!paintsWithoutScrolling(selector)) offenders.push(`${path}: ${selector}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('paints the stuck fog in the page ground, without frost (round 11: no light field to line up with)', () => {
    const fx = ALL.find((f) => f.path.endsWith('styles/theme/fx-space.css'))!.css
    const fog = rules(fx).filter((r) => r.selectors.some((s) => /\.bars:before$/.test(s) && s.includes('data-fx~=space')) && /background:/.test(r.body))
    expect(fog.length).toBe(1)
    // Round 11 (C2): the page ground's faint top wash (--sp-wash, a plain vertical gradient from the viewport's top
    // edge, light theme only) over the flat page colour. Stuck, the fog's own top is the viewport's top, so it paints the
    // same pixels as the fixed backdrop layer without `fixed`, and without a per-column offset (no --fog-x).
    expect(fog[0].body).toMatch(/background:var\(--sp-wash\),\s*var\(--sp-air\)/)
    expect(fog[0].body).toMatch(/backdrop-filter:none/)
    expect(fog[0].body).not.toMatch(/radial-gradient|background-size/)
    for (const f of ALL) expect(f.css, f.path).not.toContain('--fog-x')
    const wash = rules(fx).filter((r) => /--sp-wash:/.test(r.body)).map((r) => /--sp-wash:([^;]*)/.exec(r.body)![1])
    expect(wash).toContain('none')
    for (const w of wash.filter((v) => v !== 'none')) {
      expect(w).toMatch(/^linear-gradient\((180deg|to bottom),/)
      expect(w).not.toMatch(/fixed|radial-gradient/)
    }
  })

})

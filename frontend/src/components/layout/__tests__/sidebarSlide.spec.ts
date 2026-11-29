import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finishSidebarSlide, SLIDING_CLASS, slideSidebar } from '../sidebarSlide'

const here = dirname(fileURLToPath(import.meta.url))
const shellCss = readFileSync(resolve(here, '../../../styles/theme/shell.css'), 'utf8')
const appCss = readFileSync(resolve(here, '../../../styles/theme/app.css'), 'utf8')

/** The declarations of the first rule whose selector is exactly `sel`. */
function rule(css: string, sel: string): string {
  const i = css.indexOf(`\n${sel} {`)
  expect(i, sel).toBeGreaterThanOrEqual(0)
  return css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i))
}

interface Call {
  el: Element
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions
  anim: { finished: Promise<void>; cancel: ReturnType<typeof vi.fn>; finish: () => void }
}
let calls: Call[] = []
let root: HTMLElement

function fakeAnimate(this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
  let finish = () => {}
  const finished = new Promise<void>((r) => (finish = r))
  const anim = { finished, cancel: vi.fn(), finish }
  calls.push({ el: this, keyframes, options, anim })
  return anim as unknown as Animation
}
const flush = () => new Promise((r) => setTimeout(r, 0))
const of = (sel: string) => calls.filter((c) => (c.el as HTMLElement).matches(sel))
const frames = (sel: string) => of(sel).map((c) => c.keyframes.map((k) => k.transform))

beforeEach(() => {
  calls = []
  root = document.documentElement
  root.dataset.motion = 'full'
  root.style.setProperty('--motion-base', '220ms')
  root.style.setProperty('--sidebar-w', '248px')
  root.style.setProperty('--sidebar-w-collapsed', '72px')
  root.style.setProperty('--ease-move', 'cubic-bezier(.77, 0, .175, 1)')
  document.body.innerHTML = `
    <div class="app">
      <aside class="sidebar">
        <span class="sidebar__panel"></span>
        <div class="sidebar__head"></div>
        <nav class="sidebar__nav"></nav>
        <div class="sidebar__foot"></div>
      </aside>
      <div class="main-col"></div>
    </div>`
  ;(HTMLElement.prototype as unknown as { animate: unknown }).animate = fakeAnimate
})
afterEach(() => {
  finishSidebarSlide()
  delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate
  delete root.dataset.motion
  root.removeAttribute('data-static')
  root.removeAttribute('style')
  root.classList.remove('sidebar-collapsed', SLIDING_CLASS)
  document.body.innerHTML = ''
})

describe('sidebar fold (review #13: transforms only)', () => {
  it('commits the layout once, at the start, and animates nothing but transform', () => {
    const commit = vi.fn(() => {
      // The box keeps its full width while the slide plays: the class is on before the new state lands.
      expect(root.classList.contains(SLIDING_CLASS)).toBe(true)
      root.classList.add('sidebar-collapsed')
    })
    const anims = slideSidebar(true, commit)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(anims).toHaveLength(6)
    for (const c of calls) {
      for (const k of c.keyframes) expect(Object.keys(k).filter((p) => p !== 'offset' && p !== 'easing')).toEqual(['transform'])
      expect(c.options).toMatchObject({ duration: 220, easing: 'cubic-bezier(.77, 0, .175, 1)' })
    }
  })

  it('fold: the box slides left by the width difference, the content back, the panel held and narrowed, the column in from the right', () => {
    slideSidebar(true, () => {})
    expect(frames('.sidebar')).toEqual([['none', 'translateX(-176px)']])
    expect(frames('.sidebar__head, .sidebar__nav, .sidebar__foot')).toEqual([
      ['none', 'translateX(176px)'],
      ['none', 'translateX(176px)'],
      ['none', 'translateX(176px)']
    ])
    expect(frames('.sidebar__panel')).toEqual([['none', `translateX(176px) scaleX(${72 / 248})`]])
    expect(frames('.main-col')).toEqual([['translateX(176px)', 'none']])
  })

  it('unfold: the same path backwards, the column in from the left', () => {
    slideSidebar(false, () => {})
    expect(frames('.sidebar')).toEqual([['translateX(-176px)', 'none']])
    expect(frames('.sidebar__nav')).toEqual([['translateX(176px)', 'none']])
    expect(frames('.sidebar__panel')).toEqual([[`translateX(176px) scaleX(${72 / 248})`, 'none']])
    expect(frames('.main-col')).toEqual([['translateX(-176px)', 'none']])
  })

  it('at the end the committed width takes over: the slide class goes and the held frames are cancelled together', async () => {
    slideSidebar(true, () => {})
    expect(root.classList.contains(SLIDING_CLASS)).toBe(true)
    calls.slice(0, -1).forEach((c) => c.anim.finish())
    await flush()
    expect(root.classList.contains(SLIDING_CLASS)).toBe(true)
    calls.at(-1)!.anim.finish()
    await flush()
    expect(root.classList.contains(SLIDING_CLASS)).toBe(false)
    expect(calls.every((c) => c.anim.cancel.mock.calls.length === 1)).toBe(true)
  })

  it('a second toggle while one plays ends the first and starts from the committed layout', async () => {
    slideSidebar(true, () => {})
    const first = [...calls]
    slideSidebar(false, () => {})
    expect(first.every((c) => c.anim.cancel.mock.calls.length === 1)).toBe(true)
    expect(calls).toHaveLength(12)
    expect(root.classList.contains(SLIDING_CLASS)).toBe(true)
    // The first slide's late end does not clear the second's class.
    first.forEach((c) => c.anim.finish())
    await flush()
    expect(root.classList.contains(SLIDING_CLASS)).toBe(true)
  })

  it.each([
    ['motion reduced', () => (root.dataset.motion = 'reduce')],
    ['screenshot mode', () => root.setAttribute('data-static', '')],
    ['no Web Animations', () => delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate]
  ])('%s: the class just changes', (_n, setup) => {
    setup()
    const commit = vi.fn()
    expect(slideSidebar(true, commit)).toEqual([])
    expect(commit).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(0)
    expect(root.classList.contains(SLIDING_CLASS)).toBe(false)
  })
})

describe('sidebar fold styles', () => {
  it('neither the sidebar width nor the column margin is transitioned frame by frame', () => {
    expect(rule(shellCss, '.sidebar')).not.toMatch(/transition/)
    expect(rule(shellCss, '.main-col')).not.toMatch(/transition/)
    expect(shellCss).not.toMatch(/transition:[^;]*\b(width|margin-left)\b/)
    expect(appCss).not.toMatch(/transition:[^;]*\b(width|margin-left)\b/)
  })

  it('the background is a layer of its own on the desktop; a slide keeps the full width and clips', () => {
    expect(appCss).toMatch(/\.sidebar, :root\[data-fx~="space"\]\[data-material\] \.sidebar \{ background: none; \}/)
    expect(appCss).toMatch(/\.sidebar__panel \{\s*display: block; position: absolute; inset: 0; z-index: -1;/)
    expect(appCss).toMatch(/:root\[data-fx~="space"\]\[data-material\] \.sidebar__panel \{ background: var\(--sp-side\); \}/)
    expect(appCss).toContain(':root.sidebar-sliding .sidebar { width: var(--sidebar-w); overflow: clip; }')
    expect(appCss).toContain(':root.sidebar-sliding .app { overflow-x: clip; }')
  })
})

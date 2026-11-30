import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { useAppStore } from '@/stores/app'
import Toast from '../Toast.vue'

const here = dirname(fileURLToPath(import.meta.url))
const appCss = readFileSync(resolve(here, '../../../styles/theme/app.css'), 'utf8')
const toastSource = readFileSync(resolve(here, '../Toast.vue'), 'utf8')

/** Every rule in the stylesheet whose selector names `cls`, with its declarations. */
function rulesFor(css: string, cls: string): string[] {
  const out: string[] = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  for (let m = re.exec(css); m; m = re.exec(css)) if (m[1].includes(cls)) out.push(m[2])
  return out
}

/* Review #11: with full glass, the stuck bars (2), the fog band (1) and two toasts made five backdrop-filters; with a
   pop open, six. The budget is four. The queue now adds none. */
describe('toast material', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('every toast in the queue is a solid pane, never the pop glass', async () => {
    const w = mount(Toast, { attachTo: document.body })
    const app = useAppStore()
    app.showSuccess('saved', 60000)
    app.showInfo('second', 60000)
    app.showError('third', 60000)
    await nextTick()
    const panes = document.body.querySelectorAll('[aria-live="polite"] > div')
    expect(panes).toHaveLength(3)
    panes.forEach((p) => {
      expect(p.classList.contains('xy-toast-pane')).toBe(true)
      expect(p.classList.contains('xy-glass-pop')).toBe(false)
    })
    w.unmount()
  })

  it('the pane material carries no backdrop-filter in any look', () => {
    const rules = rulesFor(appCss, '.xy-toast-pane')
    expect(rules.length).toBeGreaterThanOrEqual(1)
    for (const r of rules) expect(r).not.toMatch(/backdrop-filter/)
    const matches = toastSource.match(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|backdrop-filter|xy-glass-pop/g) ?? []
    expect(matches).not.toContain('backdrop-filter')
    expect(matches).not.toContain('xy-glass-pop')
  })
})

// Round 11 (M): the toasts below one that goes slide up on the standard spring rather than jump once it is gone.
describe('Toast · leaving', () => {
  it('takes a leaving toast out of the flow and moves the rest on the spring', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/components/common/Toast.vue'), 'utf8')
    expect(source).toContain('move-class="toast-move"')
    expect(source).toMatch(/\.toast-leave-active \{\s*position: absolute;\s*right: 0;\s*\}/)
    expect(source).toMatch(/\.toast-move \{\s*transition: transform var\(--spring-standard-dur, 240ms\) var\(--spring-standard, var\(--ease-out\)\);/)
  })
})

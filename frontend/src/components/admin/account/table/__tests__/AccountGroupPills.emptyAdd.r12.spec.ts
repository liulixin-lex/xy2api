/**
 * Round 12 (lane A's count on the accounts page: 60 dashed edges a screen): an account without groups shows a faint "—"
 * at rest with a mouse; the dashed "+" that adds groups shows on the row under the pointer or with keyboard focus in it,
 * the way round 10 shows a user's "Deposit". Touch keeps the "+" in view (the rule needs a fine pointer that hovers;
 * never any-pointer). The look is measured in a browser on the production build (设计规划/开发/R12C/报告.md); this guards
 * the markup and the production stylesheet.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AccountGroupPills from '../AccountGroupPills.vue'

// The pointer: fine (a mouse) unless a test sets it coarse (a touch screen).
const pointer = vi.hoisted(() => ({ coarse: false }))
vi.mock('@/composables/usePointerCoarse', async () => {
  const { computed } = await vi.importActual<typeof import('vue')>('vue')
  return { usePointerCoarse: () => computed(() => pointer.coarse) }
})
vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key), te: () => true })
}))
enableAutoUnmount(afterEach)
afterEach(() => {
  pointer.coarse = false
})

const root = resolve(__dirname, '../../../../../..')
const fromVite = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))
const fromVue = createRequire(createRequire(resolve(root, 'package.json')).resolve('vue/package.json'))
const lightningcss = fromVite('lightningcss') as typeof import('lightningcss')
const { compileStyle, parse } = fromVue('@vue/compiler-sfc') as typeof import('@vue/compiler-sfc')
const ID = 'data-v-r12add'
const source = readFileSync(resolve(root, 'src/components/admin/account/table/AccountGroupPills.vue'), 'utf8')

/** The component's styles as production ships them: scoped with an id, minified for the build's CSS target. */
function productionCss(): string {
  const file = resolve(root, 'src/components/admin/account/table/AccountGroupPills.vue')
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8')
  const queries = [...(config.match(/cssTarget:\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, b, v]) => `${b} ${v}`)
  const { descriptor } = parse(source, { filename: file })
  return descriptor.styles
    .map((block) => {
      const css = block.content.replace(/@reference[^;]*;/g, '').replace(/theme\('[^']*'\)/g, 'currentColor')
      const out = compileStyle({ source: css, filename: file, id: ID, scoped: block.scoped })
      expect(out.errors).toEqual([])
      return lightningcss.transform({ filename: 'pills.css', code: Buffer.from(out.code), minify: true, targets: lightningcss.browserslistToTargets(queries), errorRecovery: true }).code.toString()
    })
    .join('\n')
    .replace(/\s+/g, '')
}

const mountEmpty = (readonly = false) => mount(AccountGroupPills, {
  attachTo: document.body,
  props: { account: { id: 7, name: 'acc-7' } as never, groups: [], quality: null, readonly }
})

describe('AccountGroupPills: the "+" of an account without groups (round 12)', () => {
  it('is a focusable button holding the faint "—" and the "+" in one place', () => {
    const button = mountEmpty().get('[data-test="group-pill-empty"]')
    expect(button.element.tagName).toBe('BUTTON')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.attributes('tabindex')).toBeUndefined()
    expect(button.attributes('aria-label')).toBe('admin.accounts.table.pillEmptyLabel:{"name":"acc-7"}')
    expect(button.get('.pill--empty__dash').text()).toBe('—')
    expect(button.get('.pill--empty__dash').attributes('aria-hidden')).toBe('true')
    expect(button.find('.pill--empty__plus').exists()).toBe(true)
    ;(button.element as HTMLButtonElement).focus()
    expect(document.activeElement).toBe(button.element)
  })

  it('shows the dash at rest and the dashed "+" on the hovered or focused row, with a fine pointer only', () => {
    const css = productionCss()
    const S = `[${ID}]`
    expect(source).not.toMatch(/any-pointer/)
    // Outside the query (touch, or a pointer that cannot hover): the "+" in its dashed box, the dash hidden. The dashed
    // edge is a layer of its own (::before), so it can fade by its opacity (Astra suggestion 2).
    expect(css).toMatch(/\.pill--empty\[data-v-r12add\]\{[^}]*border:0/)
    expect(css).toMatch(/\.pill--empty\[data-v-r12add\]:before\{[^}]*border:1pxdashed/)
    expect(css).toContain(`.pill--empty__dash${S}{`)
    expect(css).toMatch(/\.pill--empty__dash\[data-v-r12add\]\{[^}]*opacity:0/)
    // Inside it: at rest (row neither hovered nor holding focus) the box is clear, the dash shows, the "+" does not.
    const at = css.search(/@media\(hover:hover\)and\(pointer:fine\)\{/)
    expect(at).toBeGreaterThanOrEqual(0)
    const block = css.slice(at, css.indexOf('}}', at) + 2)
    expect(block).toContain(`tr:not(:hover):not(:focus-within).pill--empty${S}:before{opacity:0}`)
    expect(block).toContain(`tr:not(:hover):not(:focus-within).pill--empty__dash${S}{opacity:1}`)
    expect(block).toContain(`tr:not(:hover):not(:focus-within).pill--empty__plus${S}{opacity:0}`)
    // Only opacities change, and only they are animated (Astra suggestion 2: no border colour in a transition).
    expect(block).toContain(`.pill--empty${S}:before,.pill--empty${S}>*{transition:opacityvar(--motion-fast)}`)
    expect(css).not.toMatch(/transition:[^;}]*border-color/)
  })

  // Astra must-fix 6: on touch a read-only operator saw a "+" whose sheet held only "In no group" and no edit.
  it('is a faint "—" alone, with a mouse and on touch, where the groups cannot be changed', () => {
    for (const coarse of [false, true]) {
      pointer.coarse = coarse
      const cell = mountEmpty(true)
      expect(cell.get('[data-test="group-pill-none"]').text()).toBe('—')
      expect(cell.find('button').exists()).toBe(false)
      expect(cell.find('[data-test="group-pill-empty"]').exists()).toBe(false)
      expect(cell.find('[data-test="group-pills"]').exists()).toBe(false)
      cell.unmount()
    }
    expect(productionCss()).toMatch(/\.pills-none\[data-v-r12add\]\{color:var\(--ink-4\)/)
  })

  it('keeps the "+" on touch for someone who can place groups: the cell opens the sheet with its edit', () => {
    pointer.coarse = true
    const cell = mountEmpty(false)
    expect(cell.get('[data-test="group-pills"]').element.tagName).toBe('BUTTON')
    expect(cell.find('[data-test="group-pill-empty"]').exists()).toBe(true)
    expect(cell.find('[data-test="group-pill-none"]').exists()).toBe(false)
  })
})

/**
 * Round 11 F2 (less noise on the settings pages, the lead's decisions on D1's report):
 * 1. a setting's ⓘ (some 220 on the system settings page) is out of sight until its line is pointed at or holds
 *    keyboard focus; on touch (no hover, or a coarse pointer) it stays shown; a screen reader always has it;
 * 2. a repeated entry's remove icon rests in the neutral ink of the icon buttons beside it and takes the error ink only
 *    under the pointer or keyboard focus; the click (and any confirmation) is the page's, unchanged.
 *
 * The rules are read from desk.css compiled as production ships it (lightningcss with the configured CSS target), then
 * matched against the real settings components' DOM. jsdom skips @media and cannot hover, so a hovered line is
 * stood in for by an attribute in place of :hover; keyboard focus is real (:focus-within). The look in a browser (opacity
 * at rest, under the pointer, with focus, on touch) is measured on the production build (设计规划/开发/F2/报告.md).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'
import SettingsDesk from '../SettingsDesk.vue'
import SettingsSection from '../SettingsSection.vue'
import SettingsRow from '../SettingsRow.vue'
import UiHint from '@/components/ui/UiHint.vue'
import { applyAppStyles, parseColor, sameColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'

const root = resolve(__dirname, '../../../../..')
const lightningcss = createRequire(createRequire(resolve(root, 'package.json')).resolve('vite/package.json'))('lightningcss') as typeof import('lightningcss')

function cssTarget(): string[] {
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8')
  const match = config.match(/cssTarget:\s*\[([^\]]*)\]/)
  return match ? [...match[1].matchAll(/'([a-z]+)(\d+(?:\.\d+)?)'/g)].map(([, b, v]) => `${b} ${v}`) : []
}
const desk = lightningcss
  .transform({ filename: 'desk.css', code: readFileSync(resolve(__dirname, '../desk.css')), minify: true, targets: lightningcss.browserslistToTargets(cssTarget()) })
  .code.toString()

/** The rules of a block of minified CSS as [selector list, declarations]. */
const rules = (css: string) => [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]] as const)
/** The inside of `@media <query>{…}` in minified CSS. */
function media(css: string, query: string): string {
  const at = css.indexOf(`@media ${query}{`)
  expect(at, query).toBeGreaterThanOrEqual(0)
  let depth = 0
  for (let i = css.indexOf('{', at); i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return css.slice(css.indexOf('{', at) + 1, i)
  }
  return ''
}

const FINE = '(hover:hover) and (pointer:fine)'
/** The ⓘ rules under a fine hovering pointer: hidden (opacity 0) and shown (opacity 1) selector lists; read in a test. */
function hintRules() {
  const fine = rules(media(desk, FINE))
  const hide = fine.filter(([, d]) => /(^|;)opacity:0(;|$)/.test(d)).map(([s]) => s).join(',')
  const show = fine.filter(([, d]) => /(^|;)opacity:1(;|$)/.test(d)).map(([s]) => s).join(',')
  /** jsdom cannot hover: the reveal rule with :hover standing for an attribute put on the hovered line. */
  return { fine, hide, show, showHovered: show.replace(/:hover/g, '[data-hovered]') }
}

const i18n = () => createI18n({ legacy: false, locale: 'zh', missingWarn: false, fallbackWarn: false, messages: { zh: { admin: { settingsDesk: { hint: '说明' } } } } })

/** A settings page in small: a section with its ⓘ, rows with theirs (on the label and beside a value), a sub-heading
 *  with its ⓘ, the advanced block's summary with its ⓘ, and an entry with its move and remove icons. */
const Page = defineComponent({
  setup: () => () =>
    h(SettingsDesk, null, () =>
      h(SettingsSection, { title: '站点', hint: '站点说明' }, () => [
        h(SettingsRow, { label: '站点名称', hint: '显示在标题中', labelFor: 'site-name' }, () => h('input', { id: 'site-name', class: 'input' })),
        h(SettingsRow, { label: '绑定' }, () => h('span', [h('span', '已绑定'), h(UiHint, { text: '在资料中管理' })])),
        h('div', { class: 'set-sub' }, h('h3', { class: 'set-sub__title' }, ['菜单', h(UiHint, { text: '菜单说明' })])),
        h('details', { class: 'set-advanced' }, h('summary', { class: 'set-advanced__sum' }, ['高级', h(UiHint, { text: '高级说明' })])),
        h('div', { class: 'set-panel__head' }, [
          h('span', { class: 'set-panel__title' }, '菜单项 #1'),
          h('span', [h('button', { type: 'button', class: 'icon-btn icon-btn--sm', 'data-move': '' }, '↑'), h('button', { type: 'button', class: 'icon-btn icon-btn--sm icon-btn--danger', 'aria-label': '删除', 'data-remove': '' }, '×')])
        ])
      ])
    )
})

let remove: (() => void) | undefined
afterEach(() => {
  remove?.()
  remove = undefined
  document.body.innerHTML = ''
  setTheme('light')
})

describe('a setting’s ⓘ shows when its line is pointed at or focused (round 11 F2)', () => {
  it('hides every ⓘ on a settings page only under a fine hovering pointer, so touch keeps them shown', () => {
    const { fine, hide, show } = hintRules()
    expect(hide).not.toBe('')
    expect(show).not.toBe('')
    // nowhere else (a coarse pointer, no hover) is an ⓘ hidden
    const outside = desk.replace(`@media ${FINE}{${media(desk, FINE)}}`, '')
    for (const [sel, d] of rules(outside)) if (sel.includes('ui-hint')) expect(d, sel).not.toMatch(/opacity:0(;|$)/)
    // opacity only: nothing on the line moves when it appears
    const fade = fine.find(([, d]) => /opacity:0/.test(d))![1]
    expect(fade).toMatch(/transition:opacity /)
    expect(fade).not.toMatch(/display|visibility|width|transform/)
  })

  it('covers the section’s, the rows’, the sub-heading’s and the summary’s ⓘ; each appears with its own line hovered', () => {
    const { hide, show, showHovered } = hintRules()
    const w = mount(Page, { global: { plugins: [i18n()] }, attachTo: document.body })
    const hints = w.findAll('.ui-hint')
    expect(hints).toHaveLength(5)
    for (const hint of hints) {
      const el = hint.element
      // a screen reader always has it: a named button in the tree, not hidden from it
      expect(el.tagName).toBe('BUTTON')
      expect(el.getAttribute('aria-label')).toBe('说明')
      expect(el.closest('[aria-hidden="true"]')).toBeNull()
      expect(el.matches(hide), el.parentElement!.className).toBe(true)
      expect(el.matches(show), 'shown at rest').toBe(false)
      const line = el.closest('.set-row, .set-sec__head, .set-sub__title, .set-advanced__sum') as HTMLElement
      line.setAttribute('data-hovered', '')
      expect(el.matches(showHovered), `${line.className} hovered`).toBe(true)
      line.removeAttribute('data-hovered')
    }
    // pointing at one row shows its ⓘ, not the next row's
    const [nameRow, bindRow] = w.findAll('.set-row').map((r) => r.element as HTMLElement)
    nameRow.setAttribute('data-hovered', '')
    expect(nameRow.querySelector('.ui-hint')!.matches(showHovered)).toBe(true)
    expect(bindRow.querySelector('.ui-hint')!.matches(showHovered)).toBe(false)
    // nor the section's: its ⓘ answers to the head line
    expect(w.get('.set-sec__head .ui-hint').element.matches(showHovered)).toBe(false)
    w.unmount()
  })

  it('appears with keyboard focus in its row, on itself, and while its tip is open', async () => {
    const { show } = hintRules()
    const w = mount(Page, { global: { plugins: [i18n()] }, attachTo: document.body })
    const rowHint = w.get('.set-row .ui-hint').element as HTMLElement
    ;(w.get('#site-name').element as HTMLInputElement).focus()
    expect(rowHint.matches(show), 'focus in the row').toBe(true)
    const subHint = w.get('.set-sub__title .ui-hint').element as HTMLElement
    subHint.focus()
    expect(subHint.matches(show), 'focus on the ⓘ itself').toBe(true)
    const secHint = w.get('.set-sec__head .ui-hint').element as HTMLElement
    secHint.setAttribute('aria-describedby', 'app-tip')
    expect(secHint.matches(show), 'tip open').toBe(true)
    w.unmount()
  })
})

describe('a remove icon rests neutral, the error ink only under the pointer or focus (round 11 F2)', () => {
  it('compiles to a hover / focus-visible rule only: the error wash and ink', () => {
    const danger = rules(desk).filter(([s]) => s.includes('.icon-btn--danger'))
    expect(danger.length).toBeGreaterThan(0)
    for (const [sel, d] of danger) {
      for (const part of sel.split(',')) expect(part, 'no resting colour').toMatch(/:hover|:focus-visible/)
      expect(d).toMatch(/color:var\(--err-ink\)/)
      expect(d).toMatch(/background:var\(--err-soft\)/)
    }
  })

  it.each<Theme>(['light', 'dark'])('%s: at rest it wears the ink of the icon button beside it, not the error ink', async (theme) => {
    setTheme(theme)
    const w = mount(Page, { global: { plugins: [i18n()] }, attachTo: document.body })
    remove = await applyAppStyles({ files: ['components/desk/settings/desk.css'] })
    const ink = textColor(w.get('[data-move]').element)
    const got = textColor(w.get('[data-remove]').element)
    const err = parseColor(getComputedStyle(document.documentElement).getPropertyValue('--err-ink'))
    expect(sameColor(got, ink), `${got} vs the move icon ${ink}`).toBe(true)
    expect(sameColor(got, err), 'not the error ink').toBe(false)
    w.unmount()
  })

  it('the system settings page’s remove icons use the suite’s quiet remove, none in a resting Tailwind red', () => {
    const view = readFileSync(resolve(root, 'src/views/admin/SettingsView.vue'), 'utf8')
    const buttons = [...view.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0])
    const removers = buttons.filter((b) => /name="trash"|d="M6 18L18 6M6 6l12 12"|icon-btn--danger/.test(b))
    expect(removers.length).toBeGreaterThanOrEqual(8)
    for (const b of removers) {
      const cls = /class="([^"]*)"/.exec(b)?.[1] ?? ''
      expect(cls, b.slice(0, 160)).toContain('icon-btn--danger')
      expect(cls, b.slice(0, 160)).not.toMatch(/text-red-\d|text-rose-\d/)
    }
    for (const handler of ['removeClaudeOAuthSystemPromptBlock(index)', 'removeLoginAgreementDocument(index)', 'rectifierForm.apikey_signature_patterns.splice(']) {
      const b = removers.find((x) => x.includes(handler))
      expect(b, handler).toBeDefined()
      expect(b!, handler).toMatch(/:aria-label="t\('common\.delete'\)"/)
    }
  })
})

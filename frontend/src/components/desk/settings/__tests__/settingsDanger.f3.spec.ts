/**
 * Round 11 F3 (after F2's remove icons): a destructive action written in words on a settings page (the suite's
 * .set-danger-btn: delete, delete record, revoke, uninstall, a web-search provider's remove, the image upload's remove)
 * rests in the ink of the buttons beside it and takes the error ink and wash only under the pointer or keyboard focus.
 * The exception is the one in a page's danger section (disable 2FA on the profile: it weakens the whole account and
 * stands in a block of its own), which keeps the error ink at rest. Confirmation dialogs keep their red buttons.
 *
 * desk.css is compiled as production ships it (lightningcss, the configured CSS target) for the rule shapes; the
 * colours are read from the app's real CSS on the real settings components and ImageUpload (applyAppStyles). jsdom
 * cannot hover: the hover / focus colour is checked on the compiled rules, and in a browser on the production build
 * (设计规划/开发/F3/报告.md).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'
import SettingsDesk from '../SettingsDesk.vue'
import SettingsSection from '../SettingsSection.vue'
import SettingsRow from '../SettingsRow.vue'
import ImageUpload from '@/components/common/ImageUpload.vue'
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
const rules = (css: string) => [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]] as const)

const i18n = () =>
  createI18n({ legacy: false, locale: 'zh', missingWarn: false, fallbackWarn: false, messages: { zh: { common: { upload: '上传', remove: '移除' } } } })

/** A settings page in small: an entry with its edit and delete buttons, a section foot with a delete beside a plain
 *  action, the site logo's upload, and the profile's danger section with its one destructive action. */
const Page = defineComponent({
  setup: () => () =>
    h(SettingsDesk, null, () => [
      h(SettingsSection, { title: '访问密钥' }, {
        default: () => [
          h(SettingsRow, { label: '密钥 #1' }, () =>
            h('div', { class: 'set-inline-acts' }, [
              h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'data-plain': '' }, '编辑'),
              h('button', { type: 'button', class: 'btn btn-ghost btn-sm set-danger-btn', 'data-entry-delete': '' }, '删除记录')
            ])
          ),
          h(SettingsRow, { label: '站点 Logo' }, () => h(ImageUpload, { modelValue: 'data:image/png;base64,AA==' }))
        ],
        foot: () => [
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm set-danger-btn set-foot-start', 'data-foot-delete': '' }, '卸载'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'data-foot-plain': '' }, '测试')
        ]
      }),
      h(SettingsSection, { title: '危险操作', danger: true }, () =>
        h(SettingsRow, { label: '关闭两步验证' }, () =>
          h('button', { type: 'button', class: 'btn btn-secondary set-danger-btn', 'data-account-danger': '' }, '关闭')
        )
      )
    ])
})

let w: VueWrapper | undefined
let remove: (() => void) | undefined
afterEach(() => {
  w?.unmount()
  w = undefined
  remove?.()
  remove = undefined
  document.body.innerHTML = ''
  setTheme('light')
})

describe('a destructive action in words rests neutral, the error ink only under the pointer or focus (round 11 F3)', () => {
  it('compiles to error-ink rules only under :hover / :focus-visible, or inside a danger section', () => {
    const danger = rules(desk).filter(([s]) => s.includes('.set-danger-btn'))
    expect(danger.length).toBeGreaterThan(0)
    for (const [sel, d] of danger) {
      for (const part of sel.split(',')) expect(part, 'no resting colour outside a danger section').toMatch(/:hover|:focus-visible|^\.set-sec--danger /)
      expect(d).toMatch(/color:var\(--err-ink\)/)
    }
    // the pointer and the keyboard both bring the wash and the ink
    const hot = danger.filter(([s]) => /:hover/.test(s) && /:focus-visible/.test(s))
    expect(hot).toHaveLength(1)
    expect(hot[0][1]).toMatch(/background:var\(--err-soft\)/)
  })

  it.each<Theme>(['light', 'dark'])('%s: at rest an entry’s and a foot’s delete wear the ink of the button beside them, the danger section’s keeps the error ink', async (theme) => {
    setTheme(theme)
    w = mount(Page, { global: { plugins: [i18n()], stubs: { Icon: true, IsolatedSvg: true } }, attachTo: document.body })
    remove = await applyAppStyles({ files: ['components/desk/settings/desk.css'] })
    const err = parseColor(getComputedStyle(document.documentElement).getPropertyValue('--err-ink'))
    const ink = (sel: string) => textColor(w!.get(sel).element)
    for (const [del, beside] of [['[data-entry-delete]', '[data-plain]'], ['[data-foot-delete]', '[data-foot-plain]']]) {
      expect(sameColor(ink(del), ink(beside)), `${del} ${ink(del)} vs ${ink(beside)}`).toBe(true)
      expect(sameColor(ink(del), err), `${del} not the error ink`).toBe(false)
    }
    expect(sameColor(ink('[data-account-danger]'), err), 'the account-wide action stays red').toBe(true)
  })

  it.each<Theme>(['light', 'dark'])('%s: the image upload’s remove rests in the ink of its upload button, no Tailwind red', async (theme) => {
    setTheme(theme)
    w = mount(Page, { global: { plugins: [i18n()], stubs: { Icon: true, IsolatedSvg: true } }, attachTo: document.body })
    remove = await applyAppStyles({ files: ['components/desk/settings/desk.css'] })
    const [upload, rm] = w.get('[data-entry-delete]').element.closest('.set-sec')!.querySelectorAll<HTMLElement>('label.btn, button.btn-secondary')
    expect(rm.textContent).toContain('移除')
    expect(rm.className).toContain('set-danger-btn')
    expect(rm.className).not.toMatch(/\b(?:dark:)?(?:hover:)?text-(?:red|rose)-\d/)
    expect(sameColor(textColor(rm), textColor(upload)), `${textColor(rm)} vs ${textColor(upload)}`).toBe(true)
  })
})

describe('the pages’ destructive words use the suite’s quiet button (round 11 F3)', () => {
  const read = (p: string) => readFileSync(resolve(root, p), 'utf8')
  const buttons = (src: string) => [...src.matchAll(/<button\b[\s\S]*?<\/button>/g)].map((m) => m[0])
  /** Words that remove or delete something, as the pages write them (i18n keys). */
  const DESTROY = /removeProvider|codexRemoveRow|common\.delete|common\.remove|deleteRecord|adminAccessKeys\.revoke|plugins\.uninstall|adminApiKey\.delete|totp\.disable|resolvedRemoveLabel/

  it.each([
    'src/views/admin/SettingsView.vue',
    'src/views/admin/PluginsView.vue',
    'src/views/admin/BackupView.vue',
    'src/components/admin/settings/AdminAccessKeysSettings.vue',
    'src/views/user/ProfileView.vue',
    'src/components/common/ImageUpload.vue'
  ])('%s: every destructive word button is .set-danger-btn with no resting Tailwind red', (file) => {
    // Round 18: a list's row actions may be icon buttons (the backup records' .ld-op trash, its label as screen-reader
    // text and tip); an icon never rests red either, and a destructive action written in words is the suite's button.
    const destructive = buttons(read(file)).filter((b) => DESTROY.test(b))
    expect(destructive.length).toBeGreaterThan(0)
    for (const b of destructive) {
      const cls = /\bclass="([^"]*)"/.exec(b)?.[1] ?? ''
      expect(cls, b.slice(0, 200)).not.toMatch(/(?:^|\s)(?:dark:)?text-(?:red|rose)-\d/)
      if (!/icon-btn|\bld-op\b/.test(b)) expect(cls, b.slice(0, 200)).toContain('set-danger-btn')
    }
  })

  it('the web-search provider’s remove is the suite’s button (it was a resting red text link)', () => {
    const b = buttons(read('src/views/admin/SettingsView.vue')).find((x) => x.includes('removeWebSearchProvider('))!
    expect(/\bclass="([^"]*)"/.exec(b)![1].split(/\s+/)).toEqual(expect.arrayContaining(['btn', 'btn-ghost', 'btn-sm', 'set-danger-btn']))
  })

  it('the only resting red is the profile’s disable 2FA, inside its danger section', () => {
    const profile = read('src/views/user/ProfileView.vue')
    const section = /<SettingsSection\b[^>]*\bdanger\b[^>]*>([\s\S]*?)<\/SettingsSection>/.exec(profile)
    expect(section).not.toBeNull()
    expect(section![1]).toContain('data-testid="profile-totp-disable"')
    expect(section![1]).toContain('set-danger-btn')
  })
})

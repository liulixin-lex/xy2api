/**
 * Round 10 review #7: white words on the brand orange fill (primary-500 became #e67102) read 3.12:1. A fill of the brand
 * orange takes its words from the pair (--brand under --on-brand), in the real OAuth steps and anywhere else in src/.
 */
import { defineComponent } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

vi.mock('@/stores/app', () => ({
  useAppStore: () => ({ showError: vi.fn(), showSuccess: vi.fn(), showWarning: vi.fn(), showInfo: vi.fn() })
}))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ isSimpleMode: false, isAdmin: true, user: { role: 'admin' } })
}))
vi.mock('@/api/admin', () => ({
  adminAPI: {
    accounts: {
      create: vi.fn(),
      update: vi.fn(),
      probeUpstreamBilling: vi.fn().mockResolvedValue({}),
      syncUpstreamModels: vi.fn().mockResolvedValue({ models: [], metadata: {} }),
      checkMixedChannelRisk: vi.fn().mockResolvedValue({ has_risk: false }),
      previewByFilter: vi.fn().mockResolvedValue({ total: 3 })
    },
    settings: {
      getWebSearchEmulationConfig: vi.fn().mockResolvedValue({ enabled: false, providers: [] }),
      getSettings: vi.fn().mockResolvedValue({})
    },
    tlsFingerprintProfiles: { list: vi.fn().mockResolvedValue([]) }
  }
}))
vi.mock('@/api/admin/accounts', () => ({
  getAntigravityDefaultModelMapping: vi.fn().mockResolvedValue([]),
  getIQCheck: vi.fn().mockResolvedValue(null),
  getIQCheckModels: vi.fn().mockResolvedValue([])
}))
vi.mock('@/api/admin/groupCategories', () => ({
  default: { list: vi.fn(async () => []), save: vi.fn(), setGroupCategories: vi.fn() }
}))
vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key, te: () => false, locale: { value: 'zh' } }) }
})

import CreateAccountModal from '../CreateAccountModal.vue'

const BaseDialogStub = defineComponent({
  name: 'BaseDialog',
  props: { show: { type: Boolean, default: false } },
  template: '<div v-if="show"><slot /><slot name="footer" /></div>'
})
/** The shared group picker's own markup starts with its label: the dialogs mark its root as a row. */
const GroupSelectorStub = defineComponent({
  name: 'GroupSelector',
  template: '<div data-testid="group-selector"><label class="input-label">groups</label><div>list</div></div>'
})
const stubs = {
  BaseDialog: BaseDialogStub,
  ConfirmDialog: true,
  Icon: true,
  PlatformIcon: true,
  ProxySelector: true,
  GroupSelector: GroupSelectorStub,
  ModelWhitelistSelector: true,
  OAuthAuthorizationFlow: true
}

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

const PAIR = ['bg-[var(--brand)]', 'text-[var(--on-brand)]']

describe('the OAuth steps (review 10 #7)', () => {
  it('the current step is the brand pair, the next one a neutral wash with the third ink; no white words', async () => {
    wrapper = mount(CreateAccountModal, { props: { show: true, proxies: [], groups: [] }, global: { stubs } })
    await flushPromises()
    await wrapper.get('.afd-pf > button[data-pf="openai"]').trigger('click')
    await flushPromises()
    const steps = wrapper.findAll('div.h-8.w-8.rounded-full')
    expect(steps.map((s) => s.text())).toEqual(['1', '2'])
    expect(steps[0].classes()).toEqual(expect.arrayContaining(PAIR))
    expect(steps[1].classes()).toEqual(expect.arrayContaining(['bg-[var(--surface-press)]', 'text-[var(--ink-3)]']))
    for (const step of steps) expect(step.classes().some((c) => /^(dark:)?(text-white|bg-primary-\d+)$/.test(c))).toBe(false)
  })
})

/** Files under src/ (no tests) that hold markup or class strings. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__tests__' || name === '__demo__' ? [] : sources(path)
    return /\.(vue|ts)$/.test(name) && !/\.spec\.ts$/.test(name) ? [path] : []
  })
}

/** Opening tags (quote-aware: a :class's ternary may hold ">"), and string literals for scripts. */
const TAG = /<[a-zA-Z][\w.-]*(?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*\s*\/?>/g
const LITERAL = /[`'"][^`'"\n]*[`'"]/g
const FILL = /(?<![\w-])(?:[\w-]+:)*(?:bg|from|via|to)-primary-(?:300|400|500)(?:\/\d+)?(?![\w-])/
const WHITE = /(?<![\w-])(?:[\w-]+:)*text-(?:white|gray-50)(?![\w-])/

/** Every element of src/ that sets white words on a fill at the brand orange or lighter. */
function whiteOnBrand(root: string): string[] {
  const found: string[] = []
  for (const file of sources(root)) {
    const text = readFileSync(file, 'utf8')
    const script = text.indexOf('<script')
    const units = file.endsWith('.vue')
      ? [...(script >= 0 ? text.slice(0, script) : text).matchAll(TAG), ...(script >= 0 ? [...text.slice(script).matchAll(LITERAL)] : [])]
      : [...text.matchAll(LITERAL)]
    for (const unit of units) if (FILL.test(unit[0]) && WHITE.test(unit[0])) found.push(relative(root, file))
  }
  return found
}

describe('white words on the brand orange, across src/ (review 10 #7)', () => {
  it('the scan finds the pairing in a tag, a :class ternary and a script string', () => {
    expect(FILL.test("step >= 1 ? 'bg-primary-500 text-white' : 'x'") && WHITE.test("'bg-primary-500 text-white'")).toBe(true)
    expect(FILL.test('bg-primary-600')).toBe(false)
  })

  // Two buttons in the account test dialogs belong to the account table's lane this round; their patch
  // (R10F/_work-F2/on-brand-F1-files.patch) removes them from this list.
  const PENDING = ['components/admin/account/AccountTestModal.vue', 'components/admin/account/ScheduledTestsPanel.vue', 'components/admin/account/ScheduledTestsPanel.vue']

  it('no element pairs white words with a primary-300/400/500 fill', () => {
    const found = whiteOnBrand(resolve(process.cwd(), 'src')).filter((file) => {
      const at = PENDING.indexOf(file)
      if (at < 0) return true
      PENDING.splice(at, 1)
      return false
    })
    expect(found).toEqual([])
  })
})

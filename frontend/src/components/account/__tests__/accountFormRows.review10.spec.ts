/**
 * Round 10: the create, edit and bulk account dialogs carry explicit row classes in their real markup (no :has()
 * guesses left for the production build to rewrite), for every platform and account type the create dialog offers
 * and for each kind of account the edit dialog opens. Long descriptions sit behind the label's ⓘ.
 */
import { defineComponent } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { auditRows } from '../form/__tests__/rowAudit'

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

import BulkEditAccountModal from '../BulkEditAccountModal.vue'
import CreateAccountModal from '../CreateAccountModal.vue'
import EditAccountModal from '../EditAccountModal.vue'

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

function expectClean(form: Element, where: string) {
  const audit = auditRows(form)
  expect(audit.rows, `${where}: rows`).toBeGreaterThan(3)
  expect(audit.missing, `${where}: rows without their class`).toEqual([])
  expect(audit.stray, `${where}: row classes on non-rows`).toEqual([])
  expect(audit.nested, `${where}: a switch row's left block marked as a row`).toEqual([])
}

const platformButtons = (w: VueWrapper) => w.findAll('.afd-pf > button')
const typeTiles = (w: VueWrapper) => w.findAll('form.afd button.border-2:not(.rounded-full)')

describe('create dialog rows (round 10)', () => {
  it('marks every row for every platform and every type tile', async () => {
    wrapper = mount(CreateAccountModal, { props: { show: true, proxies: [], groups: [] }, global: { stubs } })
    await flushPromises()
    const count = platformButtons(wrapper).length
    expect(count).toBeGreaterThanOrEqual(11)
    let checked = 0
    for (let i = 0; i < count; i += 1) {
      await platformButtons(wrapper)[i].trigger('click')
      await flushPromises()
      const platform = platformButtons(wrapper)[i].attributes('data-pf')
      expect(platformButtons(wrapper)[i].attributes('aria-pressed'), platform).toBe('true')
      const tiles = typeTiles(wrapper).length
      for (let j = -1; j < tiles; j += 1) {
        await platformButtons(wrapper)[i].trigger('click')
        if (j >= 0) await typeTiles(wrapper)[j]?.trigger('click')
        await flushPromises()
        expectClean(wrapper.get('form.afd').element, `${platform} tile ${j}`)
        checked += 1
      }
    }
    expect(checked).toBeGreaterThan(30)
  })

  it('gives every platform its colour token and no icon of its own in the picker', async () => {
    wrapper = mount(CreateAccountModal, { props: { show: true, proxies: [], groups: [] }, global: { stubs } })
    await flushPromises()
    const platforms = platformButtons(wrapper).map((button) => button.attributes('data-pf'))
    expect(platforms).toEqual(expect.arrayContaining(['anthropic', 'openai', 'gemini', 'antigravity', 'grok', 'typesafe', 'kimi', 'zhipu', 'deepseek', 'minimax', 'opencode_go']))
    expect(platforms.every(Boolean)).toBe(true)
  })

  it('puts the long OpenAI descriptions behind the label ⓘ and keeps the consent for assistive tech', async () => {
    wrapper = mount(CreateAccountModal, { props: { show: true, proxies: [], groups: [] }, global: { stubs } })
    await flushPromises()
    await wrapper.get('.afd-pf > button[data-pf="openai"]').trigger('click')
    await flushPromises()
    const oauthText = wrapper.get('form.afd').text()
    expect(oauthText).not.toContain('admin.accounts.openai.flattenNamespacesDesc')
    expect(oauthText).not.toContain('admin.accounts.openai.collaborationPlaintextDesc')
    const consent = wrapper.get('[data-testid="collaboration-plaintext-consent"]')
    expect(consent.classes()).toContain('sr-only')
    expect(consent.attributes('id')).toBe('create-openai-collaboration-consent')
    const key = wrapper.get('#create-openai-collaboration-plaintext-label').element.parentElement!
    expect(key.classList.contains('afd-key')).toBe(true)
    expect(key.querySelector('[data-testid="afd-info"]')).not.toBeNull()

    await typeTiles(wrapper).find((tile) => tile.text().includes('API Key'))!.trigger('click')
    await flushPromises()
    const apiText = wrapper.get('form.afd').text()
    for (const key of ['imagesUrlToB64JsonDesc', 'fcoCompatModeDesc']) expect(apiText).not.toContain(`admin.accounts.openai.${key}`)
    expect(wrapper.findAll('form.afd [data-testid="afd-info"]').length).toBeGreaterThanOrEqual(3)
  })
})

function account(platform: string, type: string, credentials: Record<string, unknown> = {}) {
  return {
    id: 1, name: 'Synthetic', notes: '', platform, type, credentials, extra: {}, proxy_id: null, concurrency: 1,
    priority: 1, rate_multiplier: 1, status: 'active', group_ids: [], expires_at: null, auto_pause_on_expired: false
  } as any
}

describe('edit dialog rows (round 10)', () => {
  it.each([
    ['anthropic', 'oauth', {}],
    ['anthropic', 'setup-token', {}],
    ['anthropic', 'apikey', { api_key: 'k', base_url: 'https://upstream.example.test' }],
    ['anthropic', 'bedrock', { aws_region: 'us-east-1' }],
    ['anthropic', 'service_account', { project_id: 'p', location: 'us-east5' }],
    ['openai', 'oauth', {}],
    ['openai', 'apikey', { api_key: 'k', base_url: 'https://relay.example.test/v1' }],
    ['gemini', 'oauth', { oauth_type: 'code_assist' }],
    ['gemini', 'apikey', { api_key: 'k' }],
    ['gemini', 'service_account', { project_id: 'p', location: 'us-central1' }],
    ['antigravity', 'oauth', {}],
    ['antigravity', 'upstream', { base_url: 'https://upstream.example.test', api_key: 'k' }],
    ['grok', 'oauth', {}],
    ['grok', 'apikey', { api_key: 'k' }],
    ['kimi', 'apikey', { api_key: 'k' }],
    ['zhipu', 'apikey', { api_key: 'k' }],
    ['deepseek', 'apikey', { api_key: 'k' }],
    ['minimax', 'apikey', { api_key: 'k' }],
    ['opencode_go', 'apikey', { api_key: 'k' }],
    ['typesafe', 'apikey', { api_key: 'k' }]
  ])('marks every row for %s %s', async (platform, type, credentials) => {
    wrapper = mount(EditAccountModal, { props: { show: true, account: account(platform, type, credentials), proxies: [], groups: [] }, global: { stubs } })
    await flushPromises()
    expectClean(wrapper.get('form.afd').element, `${platform} ${type}`)
    if (platform === 'anthropic' && type === 'apikey') {
      const compat = wrapper.get('[data-testid="anthropic-compat-section"]')
      expect(compat.find('.afd-key [data-testid="afd-info"]').exists()).toBe(true)
      expect(compat.text()).not.toContain('admin.accounts.anthropic.compatibilityHistory')
    }
  })
})

describe('bulk editor (round 10)', () => {
  it('wears the dialog skin and puts the long OpenAI descriptions behind the ⓘ', async () => {
    wrapper = mount(BulkEditAccountModal, {
      props: { show: true, accountIds: [1, 2], selectedPlatforms: ['openai'], selectedTypes: ['oauth'], proxies: [], groups: [] },
      global: { stubs }
    })
    await flushPromises()
    const form = wrapper.get('#bulk-edit-account-form')
    expect(form.classes()).toContain('afd-skin')
    expect(form.text()).not.toContain('admin.accounts.openai.flattenNamespacesDesc')
    expect(form.text()).not.toContain('admin.accounts.openai.collaborationPlaintextDesc')
    expect(form.findAll('.afd-key [data-testid="afd-info"]').length).toBeGreaterThanOrEqual(2)
    for (const toggle of form.findAll('button').filter((button) => button.find('span[class*="translate-x-"]').exists())) {
      expect(toggle.classes()).toContain('afd-switch')
    }
  })
})

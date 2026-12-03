import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import AccountNameCell from '../AccountNameCell.vue'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (key === 'admin.accounts.table.nameSub' ? `${params!.platform} · ${params!.type}` : key) })
}))

// Opus review, suggestion 1: on a touch screen a cut linked name took you to the site before you could read it.
const account = { id: 1, name: 'relay-account-with-a-long-name', platform: 'openai', type: 'apikey', credentials: { base_url: 'https://relay.example.com/v1' } }
const matchMedia = window.matchMedia
const pointer = (fine: boolean) => {
  window.matchMedia = ((query: string) => ({ matches: query.includes('pointer: fine') ? fine : !fine, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
}
afterEach(() => {
  window.matchMedia = matchMedia
  document.body.innerHTML = ''
})
const tapLink = (link: HTMLElement) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true })
  link.dispatchEvent(event)
  return event.defaultPrevented
}

describe('AccountNameCell', () => {
  it('on touch shows the tip on the first tap on its link, and opens the site on the next', () => {
    pointer(false)
    const wrapper = mount(AccountNameCell, { attachTo: document.body, props: { account: account as never } })
    const link = wrapper.get('a').element as HTMLElement
    expect(tapLink(link)).toBe(true)
    expect(document.getElementById('sq-tip')!.hidden).toBe(false)
    expect(document.getElementById('sq-tip')!.textContent).toContain('https://relay.example.com')
    expect(tapLink(link)).toBe(false)
    wrapper.unmount()
  })

  it('with a mouse opens the site on the first click', () => {
    pointer(true)
    const wrapper = mount(AccountNameCell, { attachTo: document.body, props: { account: account as never } })
    expect(tapLink(wrapper.get('a').element as HTMLElement)).toBe(false)
    wrapper.unmount()
  })

  // Round 17 (#9): "OpenAI · API Key" in the third ink, neither word coloured (round 9 coloured the platform with its
  // --pf-ink, round 11 the type with its category's ink).
  it('writes "platform · type" in the third ink, neither word coloured', () => {
    const wrapper = mount(AccountNameCell, { props: { account: account as never } })
    const sub = wrapper.get('[data-test="account-name-sub"]')
    expect(sub.text()).toBe('OpenAI · admin.accounts.apiKey')
    expect(sub.findAll('*')).toHaveLength(0)
    expect(wrapper.find('[data-pf]').exists()).toBe(false)
    expect(wrapper.find('[data-cat]').exists()).toBe(false)
    const css = readFileSync(resolve(__dirname, '../AccountNameCell.vue'), 'utf8').split('<style scoped>')[1]
    expect(css).toMatch(/\.account-name__sub \{\s*color: var\(--ink-3\);/)
    expect(css).not.toMatch(/--pf-ink|cat-ink/)
  })
})

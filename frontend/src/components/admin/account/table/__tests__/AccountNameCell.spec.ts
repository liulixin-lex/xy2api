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

  // Round 18 (G1): the name alone — the platform and the type are columns of their own (until round 18 "OpenAI · API Key"
  // on a second line here); the name breaks only at its natural points (BreakText), never inside a word (G4).
  it('writes the name alone, breaking only at its natural points', () => {
    const wrapper = mount(AccountNameCell, { props: { account: { ...account, name: 'claude-max-01 (team@)' } as never } })
    expect(wrapper.find('[data-test="account-name-sub"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('admin.accounts.apiKey')
    expect(wrapper.get('[data-test="account-name"]').text().replace(/\u200b/g, '')).toBe('claude-max-01 (team@)')
    expect(wrapper.find('.bt').exists()).toBe(true)
    const css = readFileSync(resolve(__dirname, '../AccountNameCell.vue'), 'utf8').split('<style scoped>')[1]
    expect(css).not.toMatch(/\.account-name__sub/)
    // From 768px no break inside a word; a phone's narrow frozen column may still break anywhere (never cut).
    expect(css.split('@media (max-width: 767px)')[0]).not.toMatch(/overflow-wrap: anywhere/)
  })
})

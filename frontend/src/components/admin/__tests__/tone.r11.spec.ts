// Round 11 (P2): the admin pages' category colours — the mapping of each kind of label to its --cat-N colour
// (components/admin/tone.ts) and the hooks that paint it (components/admin/tone.css), read from the app's real CSS.
import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import {
  accountTypeTone,
  billingModeTone,
  groupBillingTone,
  groupExclusiveTone,
  httpMethodTone,
  proxyProtocolTone,
  requestTypeTone
} from '../tone'
import { applyAppStyles, contrast, MEASURED_PAPER, parseColor, sameColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'

const wrappers: VueWrapper[] = []
let removeStyles: (() => void) | null = null
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  removeStyles?.()
  removeStyles = null
  document.body.innerHTML = ''
})

const token = (name: string) => parseColor(getComputedStyle(document.documentElement).getPropertyValue(name))

describe('category tones (tone.ts)', () => {
  it('gives each protocol its own colour, the same wherever it shows', () => {
    expect(['http', 'https', 'socks5', 'socks5h'].map(proxyProtocolTone)).toEqual(['1', '3', '6', '2'])
    expect(proxyProtocolTone('HTTPS')).toBe('3')
    expect(proxyProtocolTone('ftp')).toBeUndefined()
  })

  it('colours account types, group billing and exclusivity, request and billing kinds, and audit methods', () => {
    expect(accountTypeTone('oauth')).toBe('1')
    expect(accountTypeTone('apikey')).toBe('3')
    expect(accountTypeTone('setup-token')).toBe('6')
    expect(accountTypeTone('something-new')).toBeUndefined()
    expect(groupBillingTone('standard')).toBe('1')
    expect(groupBillingTone('subscription')).toBe('2')
    expect(groupExclusiveTone(true)).toBe('6')
    expect(groupExclusiveTone(false)).toBeUndefined()
    // the plain request stays neutral; a stream and a websocket request read apart at a glance
    expect(requestTypeTone('sync')).toBeUndefined()
    expect(requestTypeTone('stream')).toBe('1')
    expect(requestTypeTone('ws_v2')).toBe('2')
    expect(requestTypeTone('cyber')).toBe('err')
    // billing by token is teal, not the stream tag's sky beside it
    expect(billingModeTone(null)).toBe('3')
    expect(billingModeTone('image')).toBe('4')
    expect(httpMethodTone('post')).toBe('7')
    expect(httpMethodTone('DELETE')).toBe('err')
    expect(httpMethodTone('GET')).toBeUndefined()
  })
})

describe.each<Theme>(['light', 'dark'])('category hooks with the real CSS (%s)', (theme) => {
  const paint = async () => {
    setTheme(theme)
    removeStyles = await applyAppStyles({ files: ['components/admin/tone.css'] })
  }

  it('paints a tag in its category: the pale fill and the saturated word of one colour, the word readable', async () => {
    const host = document.createElement('div')
    host.innerHTML = '<span class="cat-tag" data-cat="6">SOCKS5</span><span class="cat-tag">PLAIN</span><span class="cat-ink" data-cat="7">POST</span>'
    document.body.appendChild(host)
    await paint()
    const [tag, plain, ink] = [...host.children] as HTMLElement[]
    expect(sameColor(textColor(tag), token('--cat-6-ink'))).toBe(true)
    expect(sameColor(parseColor(getComputedStyle(tag).backgroundColor, tag), parseColor(getComputedStyle(document.documentElement).getPropertyValue('--cat-6-soft')))).toBe(true)
    expect(contrast(textColor(tag), MEASURED_PAPER[theme])).toBeGreaterThanOrEqual(4.5)
    expect(sameColor(textColor(ink), token('--cat-7-ink'))).toBe(true)
    // no category: neutral, not some colour
    expect(sameColor(textColor(plain), token('--ink-2'))).toBe(true)
  })

  it('writes the platform segments in their platform colours, "All" in the plain ink', async () => {
    const w = mount(UiSegmented, {
      props: {
        modelValue: '',
        options: [
          { value: '', label: 'All' },
          { value: 'openai', label: 'OpenAI' },
          { value: 'anthropic', label: 'Anthropic' }
        ]
      },
      attrs: { class: 'seg--tone seg--pf' },
      attachTo: document.body
    })
    wrappers.push(w)
    await paint()
    const opt = (v: string) => w.get(`.seg__opt[data-value="${v}"]`).element
    expect(sameColor(textColor(opt('openai')), token('--plat-openai-ink'))).toBe(true)
    expect(sameColor(textColor(opt('anthropic')), token('--plat-anthropic-ink'))).toBe(true)
    expect(sameColor(textColor(opt('openai')), textColor(opt('anthropic')))).toBe(false)
  })

  it('writes the state segments in the states\' colours, a disabled one neutral', async () => {
    const w = mount(UiSegmented, {
      props: { modelValue: '', options: [{ value: '', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'expired', label: 'Expired' }, { value: 'disabled', label: 'Disabled' }] },
      attrs: { class: 'seg--tone seg--state' },
      attachTo: document.body
    })
    wrappers.push(w)
    await paint()
    expect(sameColor(textColor(w.get('.seg__opt[data-value="active"]').element), token('--ok-ink'))).toBe(true)
    expect(sameColor(textColor(w.get('.seg__opt[data-value="expired"]').element), token('--warn-ink'))).toBe(true)
    expect(sameColor(textColor(w.get('.seg__opt[data-value="disabled"]').element), token('--ink-2'))).toBe(true)
  })

  it('writes the protocol segments in the protocols\' colours', async () => {
    const w = mount(UiSegmented, {
      props: { modelValue: '', options: [{ value: '', label: 'All' }, { value: 'http', label: 'HTTP' }, { value: 'socks5', label: 'SOCKS5' }] },
      attrs: { class: 'seg--tone seg--proto' },
      attachTo: document.body
    })
    wrappers.push(w)
    await paint()
    expect(sameColor(textColor(w.get('.seg__opt[data-value="http"]').element), token('--cat-1-ink'))).toBe(true)
    expect(sameColor(textColor(w.get('.seg__opt[data-value="socks5"]').element), token('--cat-6-ink'))).toBe(true)
  })
})

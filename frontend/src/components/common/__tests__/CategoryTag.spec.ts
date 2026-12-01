// Round 11 (F0): the one category label and its hooks (styles/status.css), read with the app's real CSS. The tag and
// the word take their colour from utils/categoryTone.ts; a segmented filter takes its options' tones the same way.
import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import CategoryTag from '../CategoryTag.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { categoryTone } from '@/utils/categoryTone'
import { applyAppStyles, contrast, MEASURED_PAPER, over, parseColor, sameColor, setTheme, textColor, type Theme } from '@/__tests__/helpers/appStyles'

const wrappers: VueWrapper[] = []
let removeStyles: (() => void) | null = null
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  removeStyles?.()
  removeStyles = null
  document.body.innerHTML = ''
})

const token = (name: string) => parseColor(getComputedStyle(document.documentElement).getPropertyValue(name))
const fill = (el: Element) => parseColor(getComputedStyle(el).backgroundColor, el)
const keep = <T extends VueWrapper>(w: T) => (wrappers.push(w), w)

describe('CategoryTag', () => {
  it('writes the tone of its kind and value from the one map, and passes its attributes on', () => {
    const w = keep(mount(CategoryTag, { props: { kind: 'paymentMethod', value: 'stripe_hosted' }, attrs: { 'data-test': 'm' }, slots: { default: 'Stripe' } }))
    expect(w.classes()).toEqual(['cat-tag'])
    expect(w.attributes('data-cat')).toBe(String(categoryTone('paymentMethod', 'stripe')))
    expect(w.attributes('data-test')).toBe('m')
    expect(w.text()).toBe('Stripe')
  })

  it('is the neutral tag for a value the map does not name (no data-cat at all)', () => {
    const w = keep(mount(CategoryTag, { props: { kind: 'paymentMethod', value: 'paypal' }, slots: { default: 'PayPal' } }))
    expect(w.attributes('data-cat')).toBeUndefined()
  })

  it('writes only the word in its hue with `ink`, for a kind inside a line of text', () => {
    const w = keep(mount(CategoryTag, { props: { kind: 'orderType', value: 'subscription', ink: true }, slots: { default: 'Subscription' } }))
    expect(w.classes()).toEqual(['cat-ink'])
    expect(w.attributes('data-cat')).toBe('2')
  })

  it('follows a new value', async () => {
    const w = keep(mount(CategoryTag, { props: { kind: 'redeemType', value: 'balance' }, slots: { default: 'x' } }))
    expect(w.attributes('data-cat')).toBe('3')
    await w.setProps({ value: 'invitation' })
    expect(w.attributes('data-cat')).toBe('4')
  })
})

describe.each<Theme>(['light', 'dark'])('category hooks with the real CSS (%s)', (theme) => {
  const paint = async () => {
    setTheme(theme)
    removeStyles = await applyAppStyles()
  }

  // Round 14 (the owner: "the original sub2api's words are light; ours are too deep, contrast and saturation too high"):
  // a tag's word is Tailwind's -600 step on a -200 wash, as upstream's badges — in light it reads at 3.3:1 or more on
  // its wash (was "just over 4.5:1"), in dark the bright word keeps 4.5:1
  it('paints a tag in its hue: the pale wash and the word of one colour, the word readable on its wash', async () => {
    const host = document.createElement('div')
    host.innerHTML = '<span class="cat-tag" data-cat="6">SOCKS5</span><span class="cat-tag">PLAIN</span><span class="cat-tag" data-cat="err">Cyber</span>'
    document.body.appendChild(host)
    await paint()
    const [tag, plain, err] = [...host.children] as HTMLElement[]
    expect(sameColor(textColor(tag), token('--cat-6-ink'))).toBe(true)
    expect(sameColor(fill(tag), token('--cat-6-soft'))).toBe(true)
    expect(contrast(textColor(tag), over(fill(tag), MEASURED_PAPER[theme]))).toBeGreaterThanOrEqual(theme === 'light' ? 3.3 : 4.5)
    // no tone: the neutral pill (the same wash and ink as a neutral status pill), not some colour
    expect(sameColor(textColor(plain), token('--tone-neutral-ink'))).toBe(true)
    expect(sameColor(fill(plain), token('--tone-neutral-fill'))).toBe(true)
    // a failure borrows the status colours
    expect(sameColor(textColor(err), token('--err-ink'))).toBe(true)
  })

  it('stands as tall and writes as large as the status pill beside it', async () => {
    const host = document.createElement('div')
    host.innerHTML = '<span class="cat-tag" data-cat="1">Alipay</span><span class="st-pill">Paid</span>'
    document.body.appendChild(host)
    await paint()
    const [tag, pill] = [...host.children].map((el) => getComputedStyle(el))
    expect(tag.minHeight).toBe(pill.minHeight)
    expect(tag.fontSize).toBe(pill.fontSize)
    expect(tag.lineHeight).toBe(pill.lineHeight)
    expect(tag.borderRadius).toBe(pill.borderRadius)
  })

  it('writes an ink word in its hue and leaves an untoned one in the line\'s ink', async () => {
    const host = document.createElement('p')
    host.style.color = 'rgb(1, 2, 3)'
    host.innerHTML = '#9000 · <span class="cat-ink" data-cat="3">Balance</span> <span class="cat-ink">Other</span> <span class="cat-ink" data-cat="off">Off</span>'
    document.body.appendChild(host)
    await paint()
    const [ink, plain, off] = [...host.children] as HTMLElement[]
    expect(sameColor(textColor(ink), token('--cat-3-ink'))).toBe(true)
    expect(getComputedStyle(ink).backgroundColor).toMatch(/^(rgba\(0, 0, 0, 0\)|transparent)$/)
    expect(sameColor(textColor(plain), [1, 2, 3, 1])).toBe(true)
    expect(sameColor(textColor(off), [1, 2, 3, 1])).toBe(true)
  })

  it('writes a toned segmented filter in its options\' colours, "All" and an off state in the plain ink', async () => {
    const w = keep(
      mount(UiSegmented, {
        props: {
          modelValue: '',
          options: [
            { value: '', label: 'All' },
            { value: 'active', label: 'Active', tone: categoryTone('recordState', 'active') },
            { value: 'expired', label: 'Expired', tone: categoryTone('recordState', 'expired') },
            { value: 'disabled', label: 'Disabled', tone: categoryTone('recordState', 'disabled') },
            { value: 'socks5', label: 'SOCKS5', tone: categoryTone('proxyProtocol', 'socks5') }
          ]
        },
        attrs: { class: 'seg--tone' },
        attachTo: document.body
      })
    )
    await paint()
    const opt = (v: string) => w.get(`.seg__opt[data-value="${v}"]`).element
    expect(opt('').getAttribute('data-cat')).toBeNull()
    expect(sameColor(textColor(opt('active')), token('--ok-ink'))).toBe(true)
    expect(sameColor(textColor(opt('expired')), token('--warn-ink'))).toBe(true)
    expect(sameColor(textColor(opt('socks5')), token('--cat-6-ink'))).toBe(true)
    expect(sameColor(textColor(opt('disabled')), token('--ink-2'))).toBe(true)
  })

  it('writes the platform segments in their platform colours', async () => {
    const w = keep(
      mount(UiSegmented, {
        props: { modelValue: '', options: [{ value: '', label: 'All' }, { value: 'openai', label: 'OpenAI' }, { value: 'anthropic', label: 'Anthropic' }] },
        attrs: { class: 'seg--tone seg--pf' },
        attachTo: document.body
      })
    )
    await paint()
    const opt = (v: string) => w.get(`.seg__opt[data-value="${v}"]`).element
    expect(sameColor(textColor(opt('openai')), token('--plat-openai-ink'))).toBe(true)
    expect(sameColor(textColor(opt('anthropic')), token('--plat-anthropic-ink'))).toBe(true)
  })

  it('rings the chosen option\'s thumb in its own hue', async () => {
    const w = keep(
      mount(UiSegmented, {
        props: { modelValue: 'https', options: [{ value: '', label: 'All' }, { value: 'http', label: 'HTTP', tone: 1 }, { value: 'https', label: 'HTTPS', tone: 3 }] },
        attrs: { class: 'seg--tone' },
        attachTo: document.body
      })
    )
    await paint()
    const root = getComputedStyle(w.element)
    expect(sameColor(parseColor(root.getPropertyValue('--seg-o')), token('--cat-3'))).toBe(true)
    expect(sameColor(parseColor(root.getPropertyValue('--seg-o-ink')), token('--cat-3-ink'))).toBe(true)
    expect(sameColor(parseColor(root.getPropertyValue('--seg-thumb-ring')), token('--cat-3'))).toBe(true)
  })
})

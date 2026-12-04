import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import SupportedModelChip from '../SupportedModelChip.vue'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key })
  }
})

describe('SupportedModelChip', () => {
  it.each(['availableChannels.pricing', 'admin.availableChannels.pricing'])(
    'shows video prices per second using %s translations',
    async (pricingKeyPrefix) => {
      const wrapper = mount(SupportedModelChip, {
        attachTo: document.body,
        props: {
          pricingKeyPrefix,
          model: {
            name: 'video-test',
            platform: '',
            pricing: {
              billing_mode: 'video',
              input_price: null,
              output_price: null,
              cache_write_price: null,
              cache_read_price: null,
              image_input_price: null,
              image_output_price: null,
              per_request_price: 0.05,
              intervals: [
                { tier_label: '480p', min_tokens: 0, max_tokens: null, input_price: null, output_price: null, cache_write_price: null, cache_read_price: null, per_request_price: 0 },
                { tier_label: '720p', min_tokens: 0, max_tokens: null, input_price: null, output_price: null, cache_write_price: null, cache_read_price: null, per_request_price: 0.12 }
              ]
            }
          }
        }
      })
      try {
        await wrapper.find('[tabindex="0"]').trigger('mouseenter')
        await nextTick()
        const tooltip = document.body.querySelector('[role="tooltip"]')
        expect(tooltip?.textContent).toContain(`${pricingKeyPrefix}.billingModeVideo`)
        expect(tooltip?.textContent).toContain(`${pricingKeyPrefix}.videoPrice`)
        expect(tooltip?.textContent).toContain(`$0.05 ${pricingKeyPrefix}.unitPerSecond`)
        expect(tooltip?.textContent).toContain('480p')
        expect(tooltip?.textContent).toContain(`$0 ${pricingKeyPrefix}.unitPerSecond`)
        expect(tooltip?.textContent).toContain('720p')
        expect(tooltip?.textContent).toContain(`$0.12 ${pricingKeyPrefix}.unitPerSecond`)
        const model = wrapper.props('model')
        await wrapper.setProps({
          model: { ...model, pricing: { ...model.pricing!, per_request_price: null } }
        })
        expect(tooltip?.textContent).not.toContain(`${pricingKeyPrefix}.videoPrice`)
        expect(tooltip?.textContent).toContain(`$0.12 ${pricingKeyPrefix}.unitPerSecond`)
        await wrapper.setProps({
          model: { ...model, pricing: { ...model.pricing!, per_request_price: 0 } }
        })
        expect(tooltip?.textContent).toContain(`${pricingKeyPrefix}.videoPrice`)
        expect(wrapper.findComponent({ name: 'PricingRow' }).text()).toContain(`$0 ${pricingKeyPrefix}.unitPerSecond`)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('仅配置区间倍率时按基础价展示 token 档位', async () => {
    const wrapper = mount(SupportedModelChip, {
      attachTo: document.body,
      props: {
        model: {
          name: 'gpt-test',
          platform: '',
          pricing: {
            billing_mode: 'token',
            input_price: 10e-6,
            output_price: 50e-6,
            cache_write_price: null,
            cache_read_price: null,
            image_input_price: null,
            image_output_price: null,
            per_request_price: null,
            intervals: [{
              min_tokens: 272000,
              max_tokens: null,
              input_price: null,
              output_price: null,
              cache_write_price: null,
              cache_read_price: null,
              input_multiplier: 2,
              output_multiplier: 1.5,
              per_request_price: null
            }]
          }
        },
        showPlatform: false
      }
    })

    await wrapper.find('[tabindex="0"]').trigger('mouseenter')
    await nextTick()

    // Round 18 (G1): the tier's input and output prices in two columns under their names (they were one "$20 / $75")
    const tiers = document.body.querySelector('[data-testid="pricing-intervals"]')!
    expect([...tiers.querySelectorAll('thead th')].slice(1).map((th) => th.textContent?.trim())).toEqual([
      'availableChannels.pricing.inputPrice',
      'availableChannels.pricing.outputPrice'
    ])
    expect(tiers.querySelector('[data-testid="interval-input"]')!.textContent).toBe('$20')
    expect(tiers.querySelector('[data-testid="interval-output"]')!.textContent).toBe('$75')
    expect(document.body.textContent).not.toContain('$20 / $75')
    wrapper.unmount()
  })

  // Round 18 (G6): the pricing takes the pointer (it can be scrolled), a click holds it, Escape closes it; it is never
  // taller than the viewport (CSS max-height, overflow auto).
  it('opens on a click and stays, takes the pointer, closes on Escape', async () => {
    const wrapper = mount(SupportedModelChip, {
      attachTo: document.body,
      props: { pricingKeyPrefix: 'p', model: { name: 'm', platform: 'openai', pricing: null } }
    })
    const chip = wrapper.get('[tabindex="0"]')
    await chip.trigger('click')
    await nextTick()
    const pop = document.body.querySelector<HTMLElement>('[data-testid="model-pricing-pop"]')!
    expect(pop.style.display).not.toBe('none')
    expect(pop.className).not.toContain('pointer-events-none')
    expect(chip.attributes('aria-expanded')).toBe('true')
    await chip.trigger('mouseleave')
    await new Promise((r) => setTimeout(r, 200))
    expect(pop.style.display).not.toBe('none')
    await chip.trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(pop.style.display).toBe('none')
    wrapper.unmount()
  })

  // Round 13 (the owner: "给这些胶囊着色"): a model is a capsule in its platform's colour, as upstream's chip
  // (platformBadgeClass); the row's platform when the model names none.
  it('is a capsule in its platform colour, the row\'s platform when the model names none', () => {
    const chip = (platform: string, platformHint?: string) =>
      mount(SupportedModelChip, { props: { pricingKeyPrefix: 'p', platformHint, model: { name: 'm', platform, pricing: null } } }).get('[tabindex="0"]')
    const own = chip('gemini', 'openai')
    expect(own.attributes('data-pf')).toBe('gemini')
    expect(own.classes()).toEqual(expect.arrayContaining(['ac-chip', 'capsule', 'capsule--code', 'capsule--hover']))
    expect(chip('', 'anthropic').attributes('data-pf')).toBe('anthropic')
    expect(chip('').attributes('data-pf')).toBeUndefined()
  })
})

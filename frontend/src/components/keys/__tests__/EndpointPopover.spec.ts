import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const copyToClipboard = vi.fn().mockResolvedValue(true)

const messages: Record<string, string> = {
  'keys.endpoints.title': 'API 端点',
  'keys.endpoints.default': '默认',
  'keys.endpoints.copied': '已复制',
  'keys.endpoints.copiedHint': '已复制到剪贴板',
  'keys.endpoints.clickToCopy': '点击可复制此端点',
  'keys.endpoints.speedTest': '测速',
}

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => messages[key] ?? key,
  }),
}))

vi.mock('@/composables/useClipboard', async () => {
  const { ref } = await import('vue')
  const copiedKey = ref<string | null>(null)
  return {
    useClipboard: () => ({
      copiedKey,
      copyToClipboard: async (text: string, options?: { key?: string }) => {
        const ok = await copyToClipboard(text, options)
        if (ok) copiedKey.value = options?.key ?? text
        return ok
      },
    }),
  }
})

import EndpointPopover from '../EndpointPopover.vue'

describe('EndpointPopover', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // Round 18 (G6, the owner's screenshot: only the arrow showed): the explanation is one card mounted on body, shown for
  // the chip under the pointer or the focus, placed below the chip (the sticky page bar sits above it).
  it('shows the explanation as a card on body for the hovered chip, not as a title or inside the paper', async () => {
    const wrapper = mount(EndpointPopover, {
      attachTo: document.body,
      props: {
        apiBaseUrl: 'https://default.example.com/v1',
        customEndpoints: [
          {
            name: '备用线路',
            endpoint: 'https://backup.example.com/v1',
            description: '自定义说明',
          },
        ],
      },
    })

    expect(wrapper.find('[role="button"]').attributes('title')).toBeUndefined()
    expect(wrapper.find('[title="自定义说明"]').exists()).toBe(false)
    expect(document.body.querySelector('[data-test="endpoint-tip"]')).toBeNull()

    await wrapper.findAll('[data-test="endpoint-url"]')[1].trigger('mouseenter')
    await flushPromises()
    const tip = document.body.querySelector<HTMLElement>('[data-test="endpoint-tip"]')!
    expect(tip.getAttribute('role')).toBe('tooltip')
    expect(tip.textContent).toContain('自定义说明')
    expect(tip.textContent).toContain('点击可复制此端点')
    // on body, not inside the chip row (the paper clips what leaves it)
    expect(wrapper.element.contains(tip)).toBe(false)
    expect(tip.parentElement).toBe(document.body)
    expect(tip.classList.contains('is-above')).toBe(false)
    expect(wrapper.findAll('[role="button"]')[1].attributes('aria-describedby')).toBe(tip.id)

    await wrapper.findAll('[data-test="endpoint-url"]')[1].trigger('mouseleave')
    await flushPromises()
    expect(document.body.querySelector('[data-test="endpoint-tip"]')).toBeNull()
    wrapper.unmount()
  })

  it('点击 URL 后会复制并切换为已复制提示', async () => {
    const wrapper = mount(EndpointPopover, {
      attachTo: document.body,
      props: {
        apiBaseUrl: 'https://default.example.com/v1',
        customEndpoints: [],
      },
    })

    await wrapper.find('[data-test="endpoint-url"]').trigger('mouseenter')
    await wrapper.find('[role="button"]').trigger('click')
    await flushPromises()

    expect(copyToClipboard).toHaveBeenCalledWith('https://default.example.com/v1', undefined)
    expect(document.body.querySelector('[data-test="endpoint-tip"]')!.textContent).toContain('已复制到剪贴板')
    expect(wrapper.find('button[aria-label="已复制到剪贴板"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('keeps a full custom name and the copy control in separately wrappable chip groups', async () => {
    const name = 'W'.repeat(50)
    const endpoint = 'https://example.com/api'
    const wrapper = mount(EndpointPopover, { props: { apiBaseUrl: '', customEndpoints: [{ name, endpoint, description: '' }] } })
    const chip = wrapper.get('.ep-chip')
    expect(chip.classes()).toContain('flex-wrap')
    expect(chip.get('.ep-label').text()).toBe(name)
    await chip.get('.ep-url button').trigger('click')
    expect(copyToClipboard).toHaveBeenCalledWith(endpoint, undefined)
    wrapper.unmount()
  })

  it('breaks a long address only after its "/" and ":" (BreakText path) and lets the chips wrap inside the row', () => {
    const wrapper = mount(EndpointPopover, {
      props: { apiBaseUrl: 'https://default.example.com/v1', customEndpoints: [] },
    })
    expect(wrapper.get('.ep-list').classes()).toEqual(expect.arrayContaining(['min-w-0', 'max-w-full', 'flex-wrap']))
    expect(wrapper.get('[role="button"]').text().replace(/\u200b/g, '')).toBe('https://default.example.com/v1')
  })
})

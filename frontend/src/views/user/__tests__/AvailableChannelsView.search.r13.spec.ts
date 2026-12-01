// Review 13 #4: the platform column writes the platform's display name ("Command Code"), so the search finds a platform
// by that name as well as by its key (command_code), whatever the case.
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import AvailableChannelsView from '../AvailableChannelsView.vue'
import type { UserAvailableChannel } from '@/api/channels'

vi.mock('vue-i18n', async () => ({
  ...(await vi.importActual<typeof import('vue-i18n')>('vue-i18n')),
  useI18n: () => ({ t: (key: string) => key })
}))

const section = (platform: string, model: string) => ({ platform, groups: [], supported_models: [{ name: model, platform, pricing: null }] })
const CHANNELS: UserAvailableChannel[] = [
  { name: 'Line one', description: '', platforms: [section('command_code', 'cc-model'), section('openai', 'o-model')] },
  { name: 'Line two', description: '', platforms: [section('zhipu', 'z-model'), section('some_unlisted_key', 'u-model')] }
]
vi.mock('@/api/channels', () => ({ default: { getAvailable: vi.fn(async () => structuredClone(CHANNELS)) } }))
vi.mock('@/api/groups', () => ({ default: { getUserGroupRates: vi.fn(async () => ({})) } }))

const Slot = defineComponent({ setup: (_, { slots }) => () => h('div', [slots.default?.(), slots.table?.(), slots.actions?.()]) })
const Search = defineComponent({ props: ['search'], emits: ['update:search'], setup: () => () => h('div') })
const Table = defineComponent({ props: ['rows'], setup: () => () => h('div') })

async function view() {
  const w = mount(AvailableChannelsView, {
    global: {
      plugins: [createPinia()],
      stubs: { AppLayout: Slot, PageBar: Slot, TablePageLayout: Slot, UiButton: true, ListToolRow: Search, AvailableChannelsTable: Table }
    }
  })
  await flushPromises()
  const search = async (q: string) => {
    w.getComponent(Search).vm.$emit('update:search', q)
    await flushPromises()
    return (w.getComponent(Table).props('rows') as UserAvailableChannel[]).flatMap((c) => c.platforms.map((p) => p.platform))
  }
  return search
}

describe('AvailableChannelsView search', () => {
  it('finds a platform by the name the page shows, as well as by its key, in any case', async () => {
    const search = await view()
    expect(await search('Command Code')).toEqual(['command_code'])
    expect(await search('command code')).toEqual(['command_code'])
    expect(await search('COMMAND_CODE')).toEqual(['command_code'])
    expect(await search('openai')).toEqual(['openai'])
    // the catalogue's name ("Zhipu GLM") and the key ("zhipu") both find it
    expect(await search('glm')).toEqual(['zhipu'])
    expect(await search('ZHIPU')).toEqual(['zhipu'])
    // a platform the catalogue does not know shows (and is found by) its key
    expect(await search('unlisted')).toEqual(['some_unlisted_key'])
    expect(await search('nothing-like-this')).toEqual([])
  })
})

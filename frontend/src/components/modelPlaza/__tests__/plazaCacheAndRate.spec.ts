import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import PlazaModelPricingTable from '../PlazaModelPricingTable.vue'
import PlazaGroupBadge from '../PlazaGroupBadge.vue'
import PlazaFilterBar from '../PlazaFilterBar.vue'
import type { PlazaModel } from '@/api/modelPlaza'

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

function model(name: string, cache: { write?: number | null; write1h?: number | null; read?: number | null }): PlazaModel {
  return {
    name,
    platform: 'anthropic',
    pricing: {
      billing_mode: 'token',
      input_price: 3e-6,
      output_price: 1.5e-5,
      cache_write_price: cache.write ?? null,
      cache_write_1h_price: cache.write1h ?? null,
      cache_read_price: cache.read ?? null,
      image_input_price: null,
      image_output_price: null,
      per_request_price: null,
      intervals: []
    },
    official_pricing: null
  }
}

function cacheLines(td: ReturnType<ReturnType<typeof mount>['find']>) {
  return td.findAll('.pz-cache__block dt').map((dt) => dt.text())
}

describe('模型广场缓存列', () => {
  it('keeps write and read in the two-line summary and opens the model’s 1h tariff', async () => {
    const wrapper = mount(PlazaModelPricingTable, {
      props: {
        models: [model('with-1h', { write: 3.75e-6, write1h: 6e-6, read: 3e-7 }), model('no-1h', { write: 3.75e-6, read: 3e-7 })],
        rateMultiplier: 1
      },
      global: { stubs: { BaseDialog: { template: '<div role="dialog"><slot /></div>' } } }
    })
    for (const row of wrapper.findAll('tbody tr')) {
      expect(cacheLines(row.findAll('td')[3])).toEqual(['modelPlaza.table.cacheWrite', 'modelPlaza.table.cacheRead'])
    }
    expect(wrapper.findAll('.pz-model__button')).toHaveLength(1)
    await wrapper.get('.pz-model__button').trigger('click')
    expect(wrapper.get('[role="dialog"] thead').text()).toContain('modelPlaza.table.cacheWrite1h')
    expect(wrapper.get('[role="dialog"] tbody').text()).toContain('$6.00')
  })

  it('区内都没有 1h 时只写写入、读取两行;缺的值写 —', () => {
    const wrapper = mount(PlazaModelPricingTable, {
      props: { models: [model('m', { read: 3e-7 })], rateMultiplier: 1 }
    })
    const cache = wrapper.findAll('tbody td')[3]
    expect(cacheLines(cache)).toEqual(['modelPlaza.table.cacheWrite', 'modelPlaza.table.cacheRead'])
    expect(cache.findAll('dd').map((dd) => dd.text())).toEqual(['—', '$0.30'])
  })

  it('数字列宽取区内最长的数字,各行一致', () => {
    const wrapper = mount(PlazaModelPricingTable, {
      props: {
        models: [model('a', { write: 2.4375e-6, read: 1.95e-7 }), model('b', { write: 1e-6, read: 1e-7 })],
        rateMultiplier: 1
      }
    })
    const widths = wrapper.findAll('tbody tr').map((r) => r.findAll('td')[3].find('.pz-cache').attributes('style'))
    expect(new Set(widths).size).toBe(1)
    expect(widths[0]).toContain('--pz-cnum: 7ch') // "$2.4375"
  })

  it('each cache interval aligns its input, output and cache prices on the same detail row', async () => {
    const m = model('tiered', { write: 6.25e-6, read: 5e-7 })
    m.pricing!.intervals = [
      { min_tokens: 0, max_tokens: 272000, tier_label: '', input_price: 5e-6, output_price: 3e-5, cache_write_price: 6.25e-6, cache_read_price: 5e-7, per_request_price: null },
      { min_tokens: 272000, max_tokens: null, tier_label: '', input_price: 1e-5, output_price: 4.5e-5, cache_write_price: 1.25e-5, cache_read_price: 1e-6, per_request_price: null }
    ]
    const wrapper = mount(PlazaModelPricingTable, {
      props: { models: [m], rateMultiplier: 1 },
      global: { stubs: { BaseDialog: { template: '<div role="dialog"><slot /></div>' } } }
    })
    expect(wrapper.get('.pz-paid-cache').findAll('.pz-cache__block')).toHaveLength(1)
    await wrapper.get('.pz-model__button').trigger('click')
    const table = wrapper.get('[role="dialog"] table')
    expect(table.findAll('thead th')).toHaveLength(6)
    for (const row of table.findAll('tbody tr').slice(1)) {
      const prices = row.findAll('td')
      expect(prices).toHaveLength(5)
      expect(prices[3].text()).toBe(prices[2].text())
    }
  })
})

describe('模型广场倍率写法', () => {
  it('价格表倍率列写成「0.65×」', () => {
    // 有时段行,各行倍率不同,倍率列每行照写(都是分组倍率时不画这一列,倍率在分组胶囊里)
    const timed = { ...model('m', {}), time_pricing: { timezone: 'UTC', periods: [{ start_time: '00:00', end_time: '08:00', multiplier: 0.5 }] } }
    const wrapper = mount(PlazaModelPricingTable, { props: { models: [timed], rateMultiplier: 0.65 } })
    expect(wrapper.findAll('tbody tr').map((tr) => tr.find('.pz-td--rate').text())).toEqual(['0.65×', '0.325×'])
  })

  // 第九轮:徽章取平台色(data-pf);第十一轮:倍率按五档着色(冷到暖)。
  // 第十四轮(负责人:「胶囊倍率部分不要白色窗口,像上游一样用 bg-black/10 的深一档底,边框淡化」):倍率窗口是胶囊自身色相的深一档,
  // 倍率字用胶囊自己的字色,不再按倍率分档着色(没有 rate-tN,也没有 data-tier)
  it('分组徽章:平台色,倍率用乘号、用胶囊自己的字色;专属倍率划掉默认倍率', () => {
    const plain = mount(PlazaGroupBadge, { props: { name: 'Gemini Flash', platform: 'gemini', rateMultiplier: 0.65 } })
    expect(plain.attributes('data-pf')).toBe('gemini')
    expect(plain.find('.pz-badge__rate').text()).toBe('0.65×')
    expect(plain.html()).not.toMatch(/rate-t\d|data-tier/)

    const own = mount(PlazaGroupBadge, { props: { name: 'g', rateMultiplier: 1, userRateMultiplier: 1.2 } })
    expect(own.attributes('data-pf')).toBeUndefined()
    expect(own.find('s').text()).toBe('1×')
    expect(own.find('.pz-badge__own').text()).toBe('1.2×')
    expect(own.find('.pz-badge__own').classes()).toEqual(['pz-badge__own'])
    expect(own.html()).not.toMatch(/rate-t\d|data-tier/)
  })

  it('倍率筛选片写成「0.85×」', () => {
    const wrapper = mount(PlazaFilterBar, {
      props: {
        platforms: ['gemini'],
        groups: [{ id: 1, name: 'g', platform: 'gemini', rate: 0.85 }],
        rates: [0.85],
        platform: 'all',
        groupId: 'all',
        rate: 'all',
        search: ''
      },
      global: { stubs: { Icon: true, PlatformIcon: true } }
    })
    const chip = wrapper.findAll('.pz-chip--num')[0]
    expect(chip.text()).toBe('0.85×')
  })
})

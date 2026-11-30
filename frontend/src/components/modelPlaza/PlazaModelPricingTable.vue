<template>
  <div class="plaza-pricing-table overflow-x-auto" :data-pf="platform || undefined">
    <table class="pz-table" :class="{ 'pz-table--no-rate': rateInBadge }">
      <!-- 各行倍率都是分组倍率:卡片头的分组胶囊已经写了,这里不画倍率列,只给读屏留一句 -->
      <caption v-if="rateInBadge" class="sr-only">{{ rateCaption }}</caption>
      <colgroup>
        <col class="w-[25%]" />
        <col class="w-[11%]" />
        <col class="w-[9%]" />
        <col class="w-[14%]" />
        <col class="w-[11%]" />
        <col class="w-[8%]" />
        <col class="w-[14%]" />
        <col v-if="!rateInBadge" class="w-[8%]" />
      </colgroup>
      <thead>
        <tr>
          <th rowspan="2" class="pz-th pz-th--model pz-sep-r">
            {{ t('modelPlaza.table.model') }}
          </th>
          <th colspan="3" class="pz-bg pz-th pz-th--zone">
            <div class="pz-zone pz-zone--paid">
              {{ t('modelPlaza.table.paidPrice') }}
              <span class="pz-unit">{{ t('modelPlaza.table.unitPerMillion') }}</span>
            </div>
          </th>
          <th colspan="3" class="pz-th pz-th--zone pz-sep-l">
            <div class="pz-zone">
              {{ t('modelPlaza.table.officialPrice') }}
              <span class="pz-unit">{{ t('modelPlaza.table.unitPerMillion') }}</span>
            </div>
          </th>
          <th v-if="!rateInBadge" rowspan="2" class="pz-th pz-th--rate pz-sep-l">
            {{ t('modelPlaza.table.rate') }}
          </th>
        </tr>
        <tr class="pz-subhead">
          <th class="pz-bg pz-th">{{ t('modelPlaza.table.input') }}</th>
          <th class="pz-bg pz-th">{{ t('modelPlaza.table.output') }}</th>
          <th class="pz-bg pz-th">{{ t('modelPlaza.table.cache') }}</th>
          <th class="pz-th pz-sep-l">{{ t('modelPlaza.table.input') }}</th>
          <th class="pz-th">{{ t('modelPlaza.table.output') }}</th>
          <th class="pz-th">{{ t('modelPlaza.table.cache') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="{ model: m, period, key } in rows" :key="key" class="pz-row">
          <!-- 模型名 + 非 token 计费模式徽章;分时时段行额外标注时段 -->
          <td class="pz-td pz-td--model pz-sep-r">
            <div class="pz-model">
              <span class="pz-model__name">{{ m.name }}</span>
              <!-- 时段徽章紧跟模型名,其余徽章排在后面,空间不足时先换行的是它们 -->
              <span v-if="period" class="pz-flag pz-flag--period" :data-cat="categoryTone('pricingWindow', 'period')" :title="timePricingRowHint(m)">
                <span v-if="m.time_pricing?.weekdays_only" class="pz-flag__lead">{{
                  t('modelPlaza.table.timePricingWeekdays')
                }}</span>
                {{ formatTimeWindow(period) }}
              </span>
              <span
                v-if="platform && m.platform !== platform"
                :class="['pz-flag', platformBadgeLightClass(m.platform)]"
              >
                {{ platformLabel(m.platform) }}
              </span>
              <span v-if="billingMode(m) !== BILLING_MODE_TOKEN" class="pz-flag" :data-cat="categoryTone('billingMode', billingMode(m)) || undefined">
                {{ billingModeLabel(m) }}
              </span>
              <span
                v-if="m.long_context_basis === 'marginal'"
                class="pz-flag"
                :title="t('modelPlaza.table.tierHintMarginal')"
              >
                {{ t('modelPlaza.table.marginalBadge') }}
              </span>
              <span
                v-for="([effort, multiplier]) in reasoningEffortMultipliers(m)"
                :key="effort"
                class="pz-flag pz-flag--warn"
                :title="t('modelPlaza.table.reasoningMultiplierHint', { effort, multiplier })"
                :data-reasoning-effort="effort"
              >
                {{ t('modelPlaza.table.reasoningMultiplierBadge', { effort, multiplier }) }}
              </span>
            </div>
          </td>

          <!-- token 计费:输入 / 输出 / 缓存;有阶梯时每档一段,三列的段等高对齐,档位标签只放输入列 -->
          <template v-if="billingMode(m) === BILLING_MODE_TOKEN">
            <td class="pz-cell pz-td pz-paid">
              <div v-if="tokenIntervals(m).length" class="pz-bands">
                <div
                  v-for="(iv, idx) in tokenIntervals(m)"
                  :key="idx"
                  class="pz-band"
                  :style="{ '--pz-lines': paidBandLines(m) }"
                >
                  <span class="pz-tier" :title="tierHint(m)">{{ tierLabel(iv) }}</span>
                  {{ paidPerMillion(iv.input_price, period) }}
                </div>
              </div>
              <template v-else>{{ paidPerMillion(m.pricing?.input_price, period) }}</template>
            </td>
            <td class="pz-cell pz-td pz-paid">
              <div v-if="tokenIntervals(m).length" class="pz-bands">
                <div
                  v-for="(iv, idx) in tokenIntervals(m)"
                  :key="idx"
                  class="pz-band"
                  :style="{ '--pz-lines': paidBandLines(m) }"
                  :title="tierHint(m)"
                >
                  {{ paidPerMillion(iv.output_price, period) }}
                </div>
              </div>
              <template v-else>{{ paidPerMillion(m.pricing?.output_price, period) }}</template>
            </td>
            <td class="pz-cell pz-td pz-td--cache pz-paid-cache">
              <PlazaCacheCell
                :blocks="paidCacheBlocks(m, period)"
                :with1h="paidZone.with1h"
                :num-width="paidZone.numWidth"
                :title="hasTierCachePricing(tokenIntervals(m)) ? tierHint(m) : undefined"
              />
            </td>
          </template>

          <!-- 按次 / 按图片计费:实付区整体合并,阶梯芯片或单一按次价 -->
          <template v-else>
            <td colspan="3" class="pz-cell pz-td">
              <div v-if="requestIntervals(m).length" class="pz-chips">
                <span v-for="(iv, idx) in requestIntervals(m)" :key="idx" class="pz-chip">
                  <span class="pz-chip__label">{{ tierLabel(iv) }}</span>
                  {{ paidRequestPrice(m, iv.per_request_price)
                  }}<span class="pz-chip__label">{{ perUnitSuffix(m) }}</span>
                </span>
              </div>
              <template v-else-if="m.pricing?.per_request_price != null">
                <span class="pz-paid">{{ paidRequestPrice(m, m.pricing.per_request_price) }}</span>
                <span class="pz-suffix">{{ perUnitSuffix(m) }}</span>
              </template>
              <span v-else class="pz-none">{{ DASH }}</span>
            </td>
          </template>

          <!-- 官方价格(参考价,不乘倍率;官方有阶梯时每档一段) -->
          <td class="pz-td pz-official pz-sep-l">
            <div v-if="officialIntervals(m).length" class="pz-bands">
              <div
                v-for="(iv, idx) in officialIntervals(m)"
                :key="idx"
                class="pz-band"
                :style="{ '--pz-lines': officialBandLines(m) }"
              >
                <span class="pz-tier" :title="t('modelPlaza.table.tierHint')">{{ tierLabel(iv) }}</span>
                {{ official(iv.input_price) }}
              </div>
            </div>
            <template v-else>{{ official(m.official_pricing?.input_price) }}</template>
          </td>
          <td class="pz-td pz-official">
            <div v-if="officialIntervals(m).length" class="pz-bands">
              <div
                v-for="(iv, idx) in officialIntervals(m)"
                :key="idx"
                class="pz-band"
                :style="{ '--pz-lines': officialBandLines(m) }"
                :title="t('modelPlaza.table.tierHint')"
              >
                {{ official(iv.output_price) }}
              </div>
            </div>
            <template v-else>{{ official(m.official_pricing?.output_price) }}</template>
          </td>
          <td class="pz-td pz-td--cache pz-official">
            <PlazaCacheCell
              :blocks="officialCacheBlocks(m)"
              :with1h="officialZone.with1h"
              :num-width="officialZone.numWidth"
              :title="hasTierCachePricing(officialIntervals(m)) ? t('modelPlaza.table.tierHint') : undefined"
            />
          </td>

          <!-- 折扣倍率(分时时段行展示 生效倍率×时段倍率;生图独立倍率行展示独立倍率;专属倍率划线展示原倍率)。
               各行都是分组倍率时整列不画 -->
          <td v-if="!rateInBadge" class="pz-td pz-td--rate pz-sep-l">
            <span v-if="rateCell(m, period).was != null" class="pz-rate pz-rate--was">{{ rateText(rateCell(m, period).was!) }}</span>
            <span
              class="pz-rate"
              :class="[{ 'pz-rate--own': rateCell(m, period).own }, rateBandClass(rateCell(m, period).value)]"
              :title="rateCell(m, period).title"
              >{{ rateText(rateCell(m, period).value) }}</span
            >
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatScaled, resolveIntervalPrices } from '@/utils/pricing'
import { platformBadgeLightClass, platformLabel } from '@/utils/platformColors'
import { categoryTone } from '@/utils/categoryTone'
import {
  BILLING_MODE_TOKEN,
  BILLING_MODE_IMAGE,
  BILLING_MODE_VIDEO,
  REASONING_EFFORT_LEVELS,
  type BillingMode
} from '@/constants/channel'
import type { PlazaModel, PlazaTimePricingPeriod } from '@/api/modelPlaza'
import type { UserPricingInterval } from '@/api/channels'
import PlazaCacheCell, { type PlazaCacheBlock } from './PlazaCacheCell.vue'
import { formatRate } from './plazaRate'
import { rateBandClass } from '@/utils/rateTier'

function reasoningEffortMultipliers(model: PlazaModel): [string, number][] {
  const multipliers = model.pricing?.reasoning_effort_multipliers
  return REASONING_EFFORT_LEVELS.flatMap(effort => {
    const multiplier = multipliers?.[effort]
    return typeof multiplier === 'number' && Number.isFinite(multiplier) && multiplier > 0
      ? [[effort, multiplier] as [string, number]]
      : []
  })
}

const props = defineProps<{
  models: PlazaModel[]
  /** 分组平台;组内跨平台的模型在名称旁标出自己的平台。 */
  platform?: string
  /** 分组默认倍率。 */
  rateMultiplier: number
  /** 用户专属倍率;与默认不同,实付价按此计算并划线展示原倍率。 */
  userRateMultiplier?: number | null
  /** 生图独立倍率:true 时图片计费模型的实付倍率取 imageRateMultiplier,不取分组/专属倍率。 */
  imageRateIndependent?: boolean
  imageRateMultiplier?: number | null
  /** 视频独立倍率开启时，覆盖分组/用户专属倍率，与后端视频计费保持一致。 */
  videoRateIndependent?: boolean
  videoRateMultiplier?: number | null
  /**
   * 高峰窗口描述(含倍率与服务器时区标注),空串/缺省 = 分组未启用高峰。
   * 表格所有价格均为不含高峰因子的口径,该窗口仅用于分时时段行的 tooltip 披露:
   * 与高峰重叠的部分实付还会再乘高峰倍率。
   */
  peakWindow?: string
  peakRateMultiplier?: number | null
}>()

const { t } = useI18n()

const PER_MILLION = 1_000_000

/**
 * 展示顺序:
 * 1. token 计费的排在前,按图/按次计费的沉到末尾——它们的官方 token 价与实付的按张/按次价不同量纲,混排无意义;
 * 2. 组内按官方输出价从高到低,无官方价的排最后;
 * 3. 同价按名称降序(新版本号在前,如 gpt-5.6 先于 gpt-5.5)。
 */
const sortedModels = computed(() => {
  return [...props.models].sort((a, b) => {
    const ta = billingMode(a) === BILLING_MODE_TOKEN
    const tb = billingMode(b) === BILLING_MODE_TOKEN
    if (ta !== tb) return ta ? -1 : 1
    const pa = a.official_pricing?.output_price ?? null
    const pb = b.official_pricing?.output_price ?? null
    if (pa != null && pb != null && pa !== pb) return pb - pa
    if (pa != null && pb == null) return -1
    if (pa == null && pb != null) return 1
    return b.name.localeCompare(a.name)
  })
})

const effectiveRate = computed(() => props.userRateMultiplier ?? props.rateMultiplier)
const hasCustomRate = computed(
  () => props.userRateMultiplier != null && props.userRateMultiplier !== props.rateMultiplier
)

function billingMode(m: PlazaModel): BillingMode {
  return (m.pricing?.billing_mode || BILLING_MODE_TOKEN) as BillingMode
}

function billingModeLabel(m: PlazaModel): string {
  return billingMode(m) === BILLING_MODE_IMAGE
    ? t('modelPlaza.table.perImage')
    : t('modelPlaza.table.perRequest')
}

/** 价格统一保底 2 位小数,更长的有效小数原样保留。 */
const MIN_DECIMALS = 2

/** 没有值的格子一律写 —。 */
const DASH = '—'

/** 倍率写成「0.65×」。 */
const rateText = formatRate

/** 表格行:每个模型一行标准价;配置了分时倍率的模型再按时段各加一行。 */
interface PlazaRow {
  model: PlazaModel
  period: PlazaTimePricingPeriod | null
  key: string
}

const rows = computed<PlazaRow[]>(() =>
  sortedModels.value.flatMap((m) => {
    const base: PlazaRow = { model: m, period: null, key: `${m.platform}:${m.name}` }
    const periodRows = timePeriods(m).map<PlazaRow>((p, idx) => ({
      model: m,
      period: p,
      key: `${m.platform}:${m.name}:${idx}`
    }))
    return [base, ...periodRows]
  })
)

/** 时段行的生效倍率 = 生效倍率 × 时段倍率(去掉浮点噪声)。 */
function periodRate(period: PlazaTimePricingPeriod): number {
  return Math.round(effectiveRate.value * period.multiplier * 1000) / 1000
}

/**
 * 一行的折扣倍率:时段行 = 生效倍率 × 时段倍率(带说明);生图/视频独立倍率行 = 独立倍率;
 * 用户专属倍率 ≠ 默认时 = 专属倍率,并划线写出原倍率;否则 = 分组倍率。
 */
interface RateCell {
  value: number
  /** 划线的原倍率(专属倍率行) */
  was: number | null
  /** 本行自己的倍率(时段、专属):正色 */
  own: boolean
  title?: string
}
function rateCell(m: PlazaModel, period: PlazaTimePricingPeriod | null): RateCell {
  if (period) {
    return {
      value: periodRate(period),
      was: null,
      own: true,
      title: t('modelPlaza.table.timePricingRateHint', { rate: effectiveRate.value, multiplier: period.multiplier })
    }
  }
  if (usesIndependentMediaRate(m)) return { value: requestRate(m), was: null, own: false }
  return groupRate.value
}

/**
 * 分组倍率:卡片头的分组胶囊(PlazaGroupBadge,取同一组 rateMultiplier / userRateMultiplier)写的就是它——
 * 生效倍率;有专属倍率时划线写出原倍率。
 */
const groupRate = computed<RateCell>(() =>
  hasCustomRate.value
    ? { value: effectiveRate.value, was: props.rateMultiplier, own: true }
    : { value: effectiveRate.value, was: null, own: false }
)

/**
 * 每一行的倍率都是分组倍率(值、划线、说明都一样)时,胶囊已经写了,表里不画这一列(第十一轮 F3);
 * 有一行不同(时段行、和分组倍率不同的生图或视频独立倍率)就照旧每行写。
 */
const rateInBadge = computed(() => {
  const g = groupRate.value
  return rows.value.every(({ model, period }) => {
    const c = rateCell(model, period)
    return c.value === g.value && c.was === g.was && c.own === g.own && c.title === g.title
  })
})

/** 不画倍率列时给读屏的表格标题:倍率跟着表走,不丢。 */
const rateCaption = computed(() => {
  const { value, was } = groupRate.value
  return was == null
    ? t('modelPlaza.table.rateCaption', { rate: rateText(value) })
    : t('modelPlaza.table.rateCaptionWas', { rate: rateText(value), was: rateText(was) })
})

/** 实付价 = 渠道单价 × 生效倍率(时段行再乘时段倍率),按 $/1M token 展示。 */
function paidPerMillion(value: number | null | undefined, period: PlazaTimePricingPeriod | null = null): string {
  if (value == null) return DASH
  const rate = period ? periodRate(period) : effectiveRate.value
  return formatScaled(value * rate, PER_MILLION, MIN_DECIMALS)
}

/** 图片和视频分别使用对应的独立倍率开关。 */
function usesIndependentMediaRate(m: PlazaModel): boolean {
  return (billingMode(m) === BILLING_MODE_IMAGE && props.imageRateIndependent === true) ||
    (billingMode(m) === BILLING_MODE_VIDEO && props.videoRateIndependent === true)
}

/** 非 token 行的生效倍率，图片和视频可分别覆盖通用倍率。 */
function requestRate(m: PlazaModel): number {
  if (billingMode(m) === BILLING_MODE_VIDEO && props.videoRateIndependent === true) {
    return Math.max(0, props.videoRateMultiplier ?? 1)
  }
  return billingMode(m) === BILLING_MODE_IMAGE && props.imageRateIndependent === true
    ? (props.imageRateMultiplier ?? 1)
    : effectiveRate.value
}

/** 非 token 单价乘该行生效倍率，不换算为每百万 token。 */
function paidRequestPrice(m: PlazaModel, value: number | null | undefined): string {
  if (value == null) return DASH
  return formatScaled(value * requestRate(m), 1, MIN_DECIMALS)
}

/** 官方参考价不乘倍率。 */
function official(value: number | null | undefined): string {
  if (value == null) return DASH
  return formatScaled(value, PER_MILLION, MIN_DECIMALS)
}

/** 非 token 计费的单位后缀:按图片 → “/ 张”,按次 → “/ 次”。 */
function perUnitSuffix(m: PlazaModel): string {
  return billingMode(m) === BILLING_MODE_IMAGE
    ? t('modelPlaza.table.perUnitImage')
    : t('modelPlaza.table.perUnitRequest')
}

function hasCachePricing(m: PlazaModel): boolean {
  return m.pricing?.cache_write_price != null || m.pricing?.cache_write_1h_price != null || m.pricing?.cache_read_price != null
}

function hasOfficialCache(o: NonNullable<PlazaModel['official_pricing']>): boolean {
  return o.cache_write_price != null || o.cache_read_price != null || o.cache_write_1h_price != null
}

/** 分时倍率时段(后端只给出倍率 ≠ 1 的时段,已升序)。 */
function timePeriods(m: PlazaModel): PlazaTimePricingPeriod[] {
  return m.time_pricing?.periods ?? []
}

/**
 * 时段行 tooltip:仅工作日生效的配置换用带周末回落说明的文案;
 * 分组启用高峰倍率时追加披露——本行价格不含高峰因子,与高峰窗口重叠的部分实付再乘高峰倍率。
 */
function timePricingRowHint(m: PlazaModel): string {
  const key = m.time_pricing?.weekdays_only
    ? 'modelPlaza.table.timePricingRowHintWeekdays'
    : 'modelPlaza.table.timePricingRowHint'
  let hint = t(key, { timezone: m.time_pricing?.timezone })
  if (props.peakWindow) {
    hint += t('modelPlaza.table.timePricingRowHintPeak', {
      window: props.peakWindow,
      multiplier: props.peakRateMultiplier ?? 1
    })
  }
  return hint
}

/** “00:30–08:30”;整分钟的 HH:mm:ss 省略秒。 */
function formatTimeWindow(p: PlazaTimePricingPeriod): string {
  const clock = (v: string) => v.replace(/^(\d{2}:\d{2}):00$/, '$1')
  return `${clock(p.start_time)}–${clock(p.end_time)}`
}

/** 上下文档位按下限升序展示(后端已升序,此处兜底)。 */
function sortByContext(intervals: UserPricingInterval[]): UserPricingInterval[] {
  return [...intervals].sort((a, b) => a.min_tokens - b.min_tokens)
}

/** token 模式的阶梯定价(内联进输入/输出/缓存列)。 */
function tokenIntervals(m: PlazaModel): UserPricingInterval[] {
  return sortByContext(m.pricing?.intervals ?? []).map(iv => resolveIntervalPrices(iv, m.pricing!))
}

/** 官方阶梯(后端按目录规则合成,不受分组开关影响)。 */
function officialIntervals(m: PlazaModel): UserPricingInterval[] {
  return sortByContext(m.official_pricing?.intervals ?? [])
}

/** 任一档带缓存价才按档渲染缓存列;否则沿用平价的写入/读取两行。 */
function hasTierCachePricing(intervals: UserPricingInterval[]): boolean {
  return intervals.some((iv) =>
    iv.cache_write_price != null || iv.cache_write_1h_price != null || iv.cache_read_price != null ||
    iv.cache_write_multiplier != null || iv.cache_read_multiplier != null
  )
}

/**
 * 实付缓存:有按档缓存价时每档一块,否则一块平价;没有任何缓存价为 null(整格写 —)。
 */
function paidCacheBlocks(m: PlazaModel, period: PlazaTimePricingPeriod | null): PlazaCacheBlock[] | null {
  const tiers = tokenIntervals(m)
  if (hasTierCachePricing(tiers)) {
    return tiers.map((iv) => ({
      write: paidPerMillion(iv.cache_write_price, period),
      write1h: paidPerMillion(iv.cache_write_1h_price, period),
      read: paidPerMillion(iv.cache_read_price, period)
    }))
  }
  if (!hasCachePricing(m)) return null
  return [{
    write: paidPerMillion(m.pricing?.cache_write_price, period),
    write1h: paidPerMillion(m.pricing?.cache_write_1h_price, period),
    read: paidPerMillion(m.pricing?.cache_read_price, period)
  }]
}

/** 官方缓存:规则同实付,不乘倍率。 */
function officialCacheBlocks(m: PlazaModel): PlazaCacheBlock[] | null {
  const tiers = officialIntervals(m)
  if (hasTierCachePricing(tiers)) {
    return tiers.map((iv) => ({
      write: official(iv.cache_write_price),
      write1h: official(iv.cache_write_1h_price),
      read: official(iv.cache_read_price)
    }))
  }
  const o = m.official_pricing
  if (!o || !hasOfficialCache(o)) return null
  return [{ write: official(o.cache_write_price), write1h: official(o.cache_write_1h_price), read: official(o.cache_read_price) }]
}

/**
 * 一个价格区(实付 / 官方)的缓存列形态:区内任一模型有 1h 写入价,每行都留 1h 一行;
 * 数字列宽取区内最长的数字,让各行的标签与数字分别对齐。
 */
function cacheZone(blocks: Array<PlazaCacheBlock[] | null>) {
  const all = blocks.flatMap((b) => b ?? [])
  const with1h = all.some((b) => b.write1h !== DASH)
  const longest = all.reduce(
    (n, b) => Math.max(n, b.write.length, b.read.length, with1h ? b.write1h.length : 0),
    0
  )
  return { with1h, numWidth: longest ? `${longest}ch` : undefined }
}

const tokenRows = computed(() => rows.value.filter((r) => billingMode(r.model) === BILLING_MODE_TOKEN))
const paidZone = computed(() => cacheZone(tokenRows.value.map((r) => paidCacheBlocks(r.model, r.period))))
const officialZone = computed(() => cacheZone(rows.value.map((r) => officialCacheBlocks(r.model))))

/** 有按档缓存时,每档的高度是缓存块的行数(写入、读取,以及 1h),输入/输出列的档与之等高。 */
function paidBandLines(m: PlazaModel): number {
  return hasTierCachePricing(tokenIntervals(m)) ? (paidZone.value.with1h ? 3 : 2) : 1
}

function officialBandLines(m: PlazaModel): number {
  return hasTierCachePricing(officialIntervals(m)) ? (officialZone.value.with1h ? 3 : 2) : 1
}

/** 档位说明:整单按档计价,或(平台旧规则)仅超出部分按档计价。 */
function tierHint(m: PlazaModel): string {
  return m.long_context_basis === 'marginal'
    ? t('modelPlaza.table.tierHintMarginal')
    : t('modelPlaza.table.tierHint')
}


/** 按次/按图模式的阶梯定价(仅保留配了按次价的档位)。 */
function requestIntervals(m: PlazaModel): UserPricingInterval[] {
  return (m.pricing?.intervals ?? []).filter((iv) => iv.per_request_price != null)
}

/**
 * 档位标签:优先后端/管理员给出的 tier_label,否则按区间生成统一形态——
 * 有上限为「≤上限」,末档为「>下限」;档位升序排列,相邻的 ≤100K / ≤200K 即表示 (100K,200K]。
 */
function tierLabel(iv: UserPricingInterval): string {
  if (iv.tier_label) return iv.tier_label
  const { min_tokens: min, max_tokens: max } = iv
  return max == null ? `>${formatTokenCount(min)}` : `≤${formatTokenCount(max)}`
}

function formatTokenCount(n: number): string {
  if (n >= 1_000_000) return `${trimZero(n / 1_000_000)}M`
  if (n >= 1_000) return `${trimZero(n / 1_000)}K`
  return String(n)
}

function trimZero(n: number): string {
  return String(Math.round(n * 100) / 100)
}
</script>

<style scoped>
/* The price table on the group's paper: neutral, the paid zone a faint wash of the platform's colour (round 9, as
   before the redesign; a faint ink wash without a platform), headers as labels, prices in the one
   number voice (tabular figures) aligned right, the unit "/ 1M token" in the accent italic. Hairline rows, no cell
   boxes. A missing figure is "—"; rates read "0.65×". */
/* position: the containing block of the table's screen-reader caption (.sr-only, absolutely placed), so it stays inside
   the sideways scroller instead of widening the page (round 11 F2's lesson). */
.plaza-pricing-table {
  position: relative;
  --pz-bg: color-mix(in oklab, var(--ink-1) 2.5%, transparent);
  --pz-bg-hover: color-mix(in oklab, var(--ink-1) 5%, transparent);
  --pz-lh: 20px;
  --pz-band-gap: 6px;
}
.pz-table { width: 100%; min-width: 1000px; table-layout: auto; border-collapse: collapse; font-size: var(--fs-ui); font-variant-numeric: tabular-nums; }
/* Round 11 D2: no column rules between the zones. The paid zone is told by its wash and its heading's underline, the
   official zone by its own underline; a table keeps its horizontal lines only. (.pz-sep-l / -r stay as hooks.) */

.pz-th { padding: 8px 12px; font-size: 12px; font-weight: 500; letter-spacing: .06em; color: var(--ink-3); text-align: right; }
.pz-th--model { padding: 10px 16px 10px 20px; text-align: left; vertical-align: middle; }
.pz-th--rate { padding: 10px 20px 10px 12px; vertical-align: middle; }
.pz-th--zone { padding: 8px 0 0; text-align: center; }
.pz-zone { padding-bottom: 8px; border-bottom: 1px solid var(--line); }
.pz-zone--paid { color: var(--ink-1); font-weight: var(--fw-strong); border-color: var(--line-strong); }
.pz-subhead { border-bottom: 1px solid var(--line-strong); }
.pz-unit {
  margin-left: 4px; font-family: var(--tp-unit, var(--font-accent)); font-style: italic; font-size: 1.1em; font-weight: 400;
  letter-spacing: 0; font-synthesis: none; color: var(--ink-3);
}

.pz-row { border-bottom: 1px solid var(--line); transition: background-color var(--motion-fast); }
.pz-row:last-child { border-bottom: 0; }
.pz-row:hover { background: var(--surface-hover); }
.pz-td { padding: 10px 12px; vertical-align: middle; text-align: right; font-family: var(--font-num); white-space: nowrap; }
.pz-td--model { padding: 10px 16px 10px 20px; text-align: left; font-family: var(--font-ui); white-space: normal; }
.pz-td--rate { padding: 10px 20px 10px 12px; font-size: 13px; }
/* No rate column (every row at the group's rate, which the card's badge writes; round 11 F3): the official zone ends the
   row, its last column on the card's 20px edge like the model column on the other side. */
.pz-td:last-child,
.pz-table--no-rate .pz-subhead .pz-th:last-child { padding-right: 20px; }
.pz-th--zone:last-child .pz-zone { margin-right: 20px; }
.pz-td--cache { color: var(--ink-1); }
.pz-paid { font-weight: var(--fw-strong); color: var(--ink-1); }
.pz-official { font-size: 13px; color: var(--ink-2); }
.pz-official.pz-td--cache { color: var(--ink-2); }

.plaza-pricing-table[data-pf] {
  --pz-bg: color-mix(in oklab, var(--pf-solid) 6%, transparent);
  --pz-bg-hover: color-mix(in oklab, var(--pf-solid) 10%, transparent);
}
.plaza-pricing-table[data-pf] .pz-zone--paid { color: var(--pf-ink); border-color: var(--pf-line); }
.pz-bg,
.pz-cell { background-color: var(--pz-bg); }
.pz-cell { transition: background-color var(--motion-fast); }
.pz-row:hover .pz-cell { background-color: var(--pz-bg-hover); }

/* Tiers: one band per tier, the same height in input, output and cache so a tier reads across */
.pz-bands { display: grid; row-gap: var(--pz-band-gap); }
.pz-band { min-height: calc(var(--pz-lines, 1) * var(--pz-lh)); font-size: 13px; line-height: var(--pz-lh); }
.pz-tier { margin-right: 2px; font-family: var(--font-ui); font-weight: 400; color: var(--ink-3); }

.pz-model { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.pz-model__name { font-weight: var(--fw-strong); color: var(--ink-1); overflow-wrap: anywhere; }
.pz-flag {
  display: inline-flex; align-items: center; padding: 2px 6px; border-radius: var(--r-ctl);
  font-size: var(--fs-micro); font-weight: 500; line-height: 16px; white-space: nowrap; color: var(--ink-2);
  background: color-mix(in oklab, var(--ink-1) 6%, transparent);
}
.pz-flag--period { font-family: var(--font-mono); padding: 2px 4px; }
.pz-flag__lead { margin-right: 4px; font-family: var(--font-ui); }
.pz-flag--warn { color: var(--warn-ink); background: var(--warn-soft); }
/* A kind (the time window, the billing mode) in its category colour (utils/categoryTone.ts; a billing mode the same as
   in the usage records) */
.pz-flag[data-cat] { color: var(--ct-ink); background: var(--ct-soft); }

.pz-chips { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.pz-chip {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: var(--r-ctl);
  font-size: 13px; color: var(--ink-1); background: color-mix(in oklab, var(--ink-1) 6%, transparent);
}
.pz-chip__label,
.pz-suffix { font-family: var(--font-ui); color: var(--ink-3); }
.pz-suffix { margin-left: 4px; font-size: 13px; }
.pz-none { color: var(--ink-3); }

.pz-rate { font-weight: var(--fw-strong); color: var(--ink-2); }
.pz-rate--own { color: var(--ink-1); }
.pz-rate--was { margin-right: 4px; font-weight: 400; color: var(--ink-3); text-decoration: line-through; }
.pz-rate.rate-t1 { color: var(--tier-1-ink); }
.pz-rate.rate-t2 { color: var(--tier-2-ink); }
.pz-rate.rate-t3 { color: var(--tier-3-ink); }
.pz-rate.rate-t4 { color: var(--tier-4-ink); }
.pz-rate.rate-t5 { color: var(--tier-5-ink); }
</style>

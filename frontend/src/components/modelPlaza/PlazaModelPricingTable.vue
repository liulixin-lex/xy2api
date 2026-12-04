<template>
  <div class="plaza-pricing-table overflow-x-auto" :data-pf="platform || undefined">
    <table class="pz-table" :class="{ 'pz-table--no-rate': rateInBadge }">
      <!-- 各行倍率都是分组倍率:卡片头的分组胶囊已经写了,这里不画倍率列,只给读屏留一句 -->
      <caption v-if="rateInBadge" class="sr-only">{{ rateCaption }}</caption>
      <!-- Round 18 (G1, G2): one field per column, each as wide as its content (no 25% model column, no 1000px floor).
           The model's attributes that used to ride after its name are columns of their own, drawn only when some row of
           this group has them: its platform (a group mixing platforms), its billing mode (a group with per-request or
           per-image models), and its time window (time-priced rows). -->
      <colgroup>
        <col />
        <col v-if="cols.platform" />
        <col v-if="cols.billing" />
        <col v-if="cols.period" />
        <col />
        <col />
        <col />
        <col />
        <col />
        <col />
        <col v-if="!rateInBadge" />
        <col />
      </colgroup>
      <thead>
        <tr>
          <th rowspan="2" class="pz-th pz-th--model pz-sep-r">
            {{ t('modelPlaza.table.model') }}
          </th>
          <th v-if="cols.platform" rowspan="2" class="pz-th pz-th--attr" data-col="platform">{{ t('modelPlaza.table.platform') }}</th>
          <th v-if="cols.billing" rowspan="2" class="pz-th pz-th--attr" data-col="billing">{{ t('modelPlaza.table.billingMode') }}</th>
          <th v-if="cols.period" rowspan="2" class="pz-th pz-th--attr" data-col="period">{{ t('modelPlaza.table.timeWindow') }}</th>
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
          <!-- Round 18 (G2): the card's spare width is a blank at the end of the row, not spread over the columns -->
          <th rowspan="2" class="pz-fill" aria-hidden="true"></th>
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
          <!-- The model's name alone, on one line -->
          <td class="pz-td pz-td--model pz-sep-r">
            <button v-if="hasDetails(m)" type="button" class="pz-model__name pz-model__button"
              aria-haspopup="dialog" :aria-label="t('modelPlaza.table.priceDetails', { model: m.name })"
              @click="detailKey = key">{{ m.name }}<Icon name="chevronRight" size="xs" /></button>
            <span v-else class="pz-model__name">{{ m.name }}</span>
          </td>
          <td v-if="cols.platform" class="pz-td pz-td--attr" data-col="platform">
            <span class="pz-flag capsule" :data-pf="platformToken(m.platform)">{{ platformLabel(m.platform) }}</span>
          </td>
          <td v-if="cols.billing" class="pz-td pz-td--attr" data-col="billing">
            <span v-if="billingMode(m) !== BILLING_MODE_TOKEN" class="pz-flag capsule" :data-cat="categoryTone('billingMode', billingMode(m)) || undefined">
              {{ billingModeLabel(m) }}
            </span>
            <span v-else class="pz-attr">{{ t('modelPlaza.table.perToken') }}</span>
          </td>
          <td v-if="cols.period" class="pz-td pz-td--attr" data-col="period">
            <span v-if="period" class="pz-flag pz-flag--period capsule" :data-cat="categoryTone('pricingWindow', 'period')" :title="timePricingRowHint(m)">
              <span v-if="m.time_pricing?.weekdays_only" class="pz-flag__lead">{{
                t('modelPlaza.table.timePricingWeekdays')
              }}</span>
              {{ formatTimeWindow(period) }}
            </span>
          </td>

          <template v-if="billingMode(m) === BILLING_MODE_TOKEN">
            <td class="pz-cell pz-td pz-paid">{{ paidPerMillion(m.pricing?.input_price, period) }}</td>
            <td class="pz-cell pz-td pz-paid">{{ paidPerMillion(m.pricing?.output_price, period) }}</td>
            <td class="pz-cell pz-td pz-td--cache pz-paid-cache">
              <PlazaCacheCell :blocks="baseCache(m.pricing, period)" :with1h="false" :num-width="paidZone" />
            </td>
          </template>
          <td v-else colspan="3" class="pz-cell pz-td">
            <template v-if="m.pricing?.per_request_price != null">
              <span class="pz-paid">{{ paidRequestPrice(m, m.pricing.per_request_price) }}</span>
              <span class="pz-suffix">{{ perUnitSuffix(m) }}</span>
            </template>
            <template v-else-if="requestIntervals(m)[0]">
              <span class="pz-tier">{{ tierLabel(requestIntervals(m)[0]) }}</span>
              {{ paidRequestPrice(m, requestIntervals(m)[0].per_request_price) }}<span class="pz-suffix">{{ perUnitSuffix(m) }}</span>
            </template>
            <span v-else>{{ DASH }}</span>
          </td>
          <td class="pz-td pz-official pz-sep-l">{{ official(m.official_pricing?.input_price) }}</td>
          <td class="pz-td pz-official">{{ official(m.official_pricing?.output_price) }}</td>
          <td class="pz-td pz-td--cache pz-official">
            <PlazaCacheCell :blocks="baseCache(m.official_pricing)" :with1h="false" :num-width="officialZone" />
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

          <td class="pz-fill" aria-hidden="true"></td>
        </tr>
      </tbody>
    </table>
    <BaseDialog v-if="detail" :show="true" :title="t('modelPlaza.table.priceDetails', { model: detail.model.name })" width="wide" @close="detailKey = null">
      <p v-if="detail.period" class="pz-detail-note">{{ formatTimeWindow(detail.period) }} · {{ timePricingRowHint(detail.model) }}</p>
      <section v-for="zone in schedules" :key="zone.label" class="pz-schedule">
        <h4>{{ t(zone.label) }} <small>{{ zone.unit }}</small></h4>
        <div class="overflow-x-auto">
          <table :aria-label="t(zone.label)">
            <thead><tr>
              <th scope="col">{{ t('modelPlaza.table.tier') }}</th>
              <th v-for="col in zone.columns" :key="col.key" scope="col">{{ t(col.label) }}</th>
            </tr></thead>
            <tbody>
              <tr v-for="(row, index) in zone.rows" :key="index">
                <th scope="row">{{ row.label }}</th>
                <td v-for="col in zone.columns" :key="col.key">{{ zone.format(row.prices[col.key]) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <p v-if="detail.model.pricing?.intervals?.length || detail.model.official_pricing?.intervals?.length || detail.model.long_context_basis === 'marginal'" class="pz-detail-note">
        {{ tierHint(detail.model) }}
      </p>
      <section v-if="reasoningEffortMultipliers(detail.model).length" class="pz-schedule">
        <h4>{{ t('modelPlaza.table.reasoningColumn') }}</h4>
        <div class="pz-flags">
          <span v-for="([effort, multiplier]) in reasoningEffortMultipliers(detail.model)" :key="effort"
            class="pz-flag pz-flag--warn capsule" data-cat="warn" :data-reasoning-effort="effort"
            :title="t('modelPlaza.table.reasoningMultiplierHint', { effort, multiplier })">
            {{ t('modelPlaza.table.reasoningMultiplierBadge', { effort, multiplier }) }}
          </span>
        </div>
      </section>
    </BaseDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Icon from '@/components/icons/Icon.vue'
import { useI18n } from 'vue-i18n'
import { formatScaled, resolveIntervalPrices } from '@/utils/pricing'
import { platformLabel, platformToken } from '@/utils/platformColors'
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

/** The attribute columns this group's table draws (round 18): each only when some row has a value for it. */
const cols = computed(() => ({
  platform: !!props.platform && props.models.some((m) => !!m.platform && m.platform !== props.platform),
  billing: props.models.some((m) => billingMode(m) !== BILLING_MODE_TOKEN),
  period: rows.value.some((r) => r.period != null)
}))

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
  if (billingMode(m) === BILLING_MODE_VIDEO) return t('availableChannels.pricing.unitPerSecond')
  return billingMode(m) === BILLING_MODE_IMAGE
    ? t('modelPlaza.table.perUnitImage')
    : t('modelPlaza.table.perUnitRequest')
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

type PriceFields = Partial<Pick<UserPricingInterval, 'input_price' | 'output_price' | 'cache_write_price' | 'cache_write_1h_price' | 'cache_read_price' | 'per_request_price'>>

// The overview always uses the model's base tariff. The 1h write and all interval-specific prices are in the schedule.
function baseCache(prices: PriceFields | null | undefined, period?: PlazaTimePricingPeriod | null): PlazaCacheBlock[] | null {
  if (prices?.cache_write_price == null && prices?.cache_read_price == null) return null
  const format = period === undefined ? official : (v: number | null | undefined) => paidPerMillion(v, period)
  return [{ write: format(prices.cache_write_price), write1h: DASH, read: format(prices.cache_read_price) }]
}

function cacheNumberWidth(blocks: Array<PlazaCacheBlock[] | null>) {
  const width = Math.max(0, ...blocks.flatMap(b => b?.map(v => Math.max(v.write.length, v.read.length)) ?? []))
  return width ? `${width}ch` : undefined
}
const paidZone = computed(() => cacheNumberWidth(rows.value.map(r => baseCache(r.model.pricing, r.period))))
const officialZone = computed(() => cacheNumberWidth(props.models.map(m => baseCache(m.official_pricing))))

function hasDetails(m: PlazaModel) {
  return !!(m.pricing?.intervals?.length || m.official_pricing?.intervals?.length ||
    m.pricing?.cache_write_1h_price != null || m.official_pricing?.cache_write_1h_price != null ||
    m.long_context_basis === 'marginal' || reasoningEffortMultipliers(m).length)
}
const detailKey = ref<string | null>(null)
const detail = computed(() => rows.value.find(row => row.key === detailKey.value))
const tokenColumns = [
  { key: 'input_price', label: 'modelPlaza.table.input' },
  { key: 'output_price', label: 'modelPlaza.table.output' },
  { key: 'cache_write_price', label: 'modelPlaza.table.cacheWrite' },
  { key: 'cache_write_1h_price', label: 'modelPlaza.table.cacheWrite1h' },
  { key: 'cache_read_price', label: 'modelPlaza.table.cacheRead' }
] as const
const requestColumns = [{ key: 'per_request_price', label: 'availableChannels.pricing.perRequestPrice' }] as const

const schedules = computed(() => {
  if (!detail.value) return []
  const { model, period } = detail.value
  return (['paidPrice', 'officialPrice'] as const).flatMap(zone => {
    const paid = zone === 'paidPrice'
    const base = paid ? model.pricing : model.official_pricing
    if (!base) return []
    const request = paid && billingMode(model) !== BILLING_MODE_TOKEN
    const tiers = request ? requestIntervals(model) : paid ? tokenIntervals(model) : officialIntervals(model)
    const prices: Array<{ label: string; prices: PriceFields }> = [
      { label: t('modelPlaza.table.basePrice'), prices: base },
      ...tiers.map(iv => ({ label: tierLabel(iv), prices: iv }))
    ]
    return [{
      label: `modelPlaza.table.${zone}`,
      unit: request ? perUnitSuffix(model) : t('modelPlaza.table.unitPerMillion'),
      rows: prices,
      columns: request ? requestColumns : tokenColumns.filter(c => c.key !== 'cache_write_1h_price' || prices.some(r => r.prices.cache_write_1h_price != null)),
      format: (value: number | null | undefined) => request ? paidRequestPrice(model, value) : paid ? paidPerMillion(value, period) : official(value)
    }]
  })
})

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
/* Round 18 (G2): as wide as the card, no 1000px floor: the wrapper scrolls only when the columns' content does not fit. */
.pz-table { width: 100%; table-layout: auto; border-collapse: collapse; font-size: var(--fs-ui); font-variant-numeric: tabular-nums; }
/* Round 11 D2: no column rules between the zones. The paid zone is told by its wash and its heading's underline, the
   official zone by its own underline; a table keeps its horizontal lines only. (.pz-sep-l / -r stay as hooks.) */

.pz-th { padding: 8px 12px; font-size: 12px; font-weight: 500; letter-spacing: 0; color: var(--ink-3); text-align: right; }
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
.pz-td:nth-last-child(2),
.pz-table--no-rate .pz-subhead .pz-th:last-child { padding-right: 20px; }
.pz-th--zone:nth-last-child(2) .pz-zone { margin-right: 20px; }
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

.pz-tier { margin-right: 2px; font-family: var(--font-ui); font-weight: 400; color: var(--ink-3); }

/* The model's name on one line, its column as wide as the longest (a 26-character id ≈ 190px): the table, laid out by
   content, squeezed it into fragments ("claude-" / "opus-4-1-" / "20250805", four lines) once the attribute columns
   joined it; the price card scrolls sideways instead when a group needs every attribute column at once. */
.pz-model__name { display: block; white-space: nowrap; font-weight: var(--fw-strong); color: var(--ink-1); }
/* An attribute column (platform, billing mode, time window, reasoning multipliers, tier basis): text, left-aligned, one
   line; the multipliers wrap whole inside 140px (two to a line). */
.pz-th--attr { padding: 10px 12px; text-align: left; vertical-align: middle; white-space: nowrap; }
.pz-td--attr { text-align: left; font-family: var(--font-ui); }
.pz-th--end:nth-last-child(2) { padding-right: 20px; }
.pz-attr { font-size: var(--fs-small); color: var(--ink-3); }
.pz-flags { display: inline-flex; flex-wrap: wrap; gap: 4px; max-width: 100%; white-space: normal; }
/* Every column as wide as its content; the blank last column takes what the card has left (G2). */
.pz-table :is(th, td):not(.pz-fill) { width: 1px; }
.pz-fill { padding: 0; }
/* A flag after the model's name: a capsule (styles/capsule.css) — another platform's model in that platform's colour
   (data-pf), a kind (the time window, the billing mode) in its category colour (utils/categoryTone.ts; a billing mode the
   same as in the usage records), a reasoning effort's multiplier in the warning's; the rest neutral. */
.pz-flag {
  gap: 0; min-height: 0; padding: 2px 6px; border-radius: var(--r-ctl);
  font-size: var(--fs-micro); line-height: 16px;
}
.pz-flag--period { font-family: var(--font-mono); padding: 2px 4px; }
.pz-flag__lead { margin-right: 4px; font-family: var(--font-ui); }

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
.pz-model__button { display: inline-flex; align-items: center; gap: 4px; text-align: left; }
.pz-model__button svg { color: var(--ink-3); }
.pz-model__button:hover { text-decoration: underline; }
.pz-model__button:focus-visible { outline: 2px solid var(--focus-ring); }
.pz-schedule + .pz-schedule, .pz-detail-note + .pz-schedule { margin-top: 16px; }
.pz-schedule h4 { margin-bottom: 6px; font-weight: var(--fw-strong); }
.pz-schedule small, .pz-detail-note { font-size: var(--fs-small); color: var(--ink-3); }
.pz-detail-note { margin-block: 10px; }
.pz-schedule table { border-collapse: collapse; font-size: var(--fs-small); }
.pz-schedule th, .pz-schedule td { padding: 6px 12px; text-align: right; border-bottom: 1px solid var(--line); white-space: nowrap; }
.pz-schedule th:first-child { padding-left: 0; text-align: left; }
.pz-schedule td { font-variant-numeric: tabular-nums; }
</style>

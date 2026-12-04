<template>
  <UiDrawer
    :open="row != null"
    :width="560"
    :navigable="list.length > 1"
    :has-prev="index > 0"
    :has-next="index >= 0 && index < list.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${list.length}` : undefined"
    @update:open="(v: boolean) => !v && emit('close')"
    @prev="emit('step', -1)"
    @next="emit('step', 1)"
  >
    <template #title>{{ row?.name ?? '' }}</template>
    <template #sub>
      <span v-if="row" class="kd-dkey num">
        <code>{{ keyMask(row.key) }}</code>
        <button type="button" class="kd-copy" :class="{ 'is-done': copied }" :aria-label="copied ? t('keys.copied') : t('keys.copyToClipboard')" data-testid="kd-copy" @click="emit('copy', row)">
          <Icon :name="copied ? 'check' : 'copy'" size="xs" /><span>{{ copied ? t('userInsight.keys.copied') : t('userInsight.keys.copy') }}</span>
        </button>
      </span>
    </template>
    <template v-if="row" #header>
      <dl class="dkv" style="--dkv-cols: 4">
        <div><dt>{{ t('keys.today') }}</dt><dd class="num">{{ money4(stats?.today_actual_cost) }}</dd></div>
        <div><dt>{{ t('keys.total') }}</dt><dd class="num">{{ money4(stats?.total_actual_cost) }}</dd></div>
        <div><dt>{{ t('keys.currentConcurrency') }}</dt><dd class="num">{{ row.current_concurrency ?? 0 }}</dd></div>
        <div><dt>{{ t('common.status') }}</dt><dd><span class="ld-state"><StatusDot :tone="statusTone(row.status)" />{{ t('keys.status.' + row.status) }}</span></dd></div>
      </dl>
    </template>

    <div v-if="row" data-testid="kd-body">
      <section class="dsec">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('userInsight.keys.daily') }}</span>
          <span class="dsec__read" data-testid="kd-daily-read">
            <template v-if="readRow">{{ readLabel }} <b class="num">{{ readValue }}</b></template>
          </span>
        </div>
        <UiSegmented :model-value="metric" :options="metricOptions" size="sm" :aria-label="t('admin.insight.kpi.metrics')" @update:model-value="metric = $event as InsightMetric" />
        <p v-if="dailyState === 'loading'" class="d-empty" role="status">{{ t('admin.insight.usage.kpi.loading') }}</p>
        <p v-else-if="dailyState === 'failed'" class="d-empty">{{ t('admin.insight.loadFailed') }}</p>
        <AreaChart v-else class="kd-chart" :data="chartData" :height="160" :pad="{ l: 8, r: 52, t: 16, b: 26 }" mode="morph" group="kdaily" @read="(i: number) => (readIdx = i)" />
      </section>

      <section class="dsec">
        <div class="dsec__head"><span class="dsec__title">{{ t('userInsight.keys.settings') }}</span></div>
        <dl class="uu-kv kd-kv">
          <div><dt>{{ t('keys.group') }}</dt><dd>{{ row.group?.name || t('keys.noGroup') }}</dd></div>
          <!-- Round 18 (G1): the group's peak window, which the list's capsule no longer appends -->
          <div v-if="peakText" data-testid="kd-peak"><dt>{{ t('keys.peakColumn') }}</dt><dd class="num kd-peak">{{ peakText }}</dd></div>
          <div data-testid="kd-quota">
            <dt>{{ t('keys.quota') }}</dt>
            <dd>
              <template v-if="row.quota > 0">
                <span class="kd-bar"><HBar :value="row.quota_used" :max="row.quota" :warn-at="80" /><span class="num">{{ usd(row.quota_used) }} / {{ usd(row.quota) }}</span></span>
                <button type="button" class="uq-link-btn kd-act" data-testid="kd-reset-quota" @click="emit('reset-quota', row)">{{ t('keys.resetQuotaUsed') }}</button>
              </template>
              <span v-else class="ld-muted">{{ t('userInsight.keys.unlimited') }}</span>
            </dd>
          </div>
          <div data-testid="kd-rate">
            <dt>{{ t('keys.rateLimitColumn') }}</dt>
            <dd>
              <template v-if="windows.length">
                <span v-for="w in windows" :key="w.id" class="kd-win">
                  <span class="kd-win__k num">{{ w.id }}</span>
                  <HBar :value="w.used" :max="w.limit" :warn-at="80" />
                  <span class="num">{{ usd(w.used) }} / {{ usd(w.limit) }}</span>
                  <span v-if="w.reset" class="kd-win__r num">{{ w.reset }}</span>
                </span>
                <button v-if="windows.some((w) => w.used > 0)" type="button" class="uq-link-btn kd-act" data-testid="kd-reset-rate" @click="emit('reset-rate', row)">{{ t('keys.resetRateLimitUsage') }}</button>
              </template>
              <span v-else class="ld-muted">{{ t('userInsight.keys.unlimited') }}</span>
            </dd>
          </div>
          <div>
            <dt>{{ t('keys.expiresAt') }}</dt>
            <dd class="num" :class="{ 'kd-expired': expired }">{{ row.expires_at ? formatDateTime(row.expires_at) : t('keys.noExpiration') }}</dd>
          </div>
          <div v-if="row.ip_whitelist?.length"><dt>{{ t('keys.ipWhitelist') }}</dt><dd class="num kd-list">{{ row.ip_whitelist.join('\n') }}</dd></div>
          <div v-if="row.ip_blacklist?.length"><dt>{{ t('keys.ipBlacklist') }}</dt><dd class="num kd-list">{{ row.ip_blacklist.join('\n') }}</dd></div>
          <!-- Round 18 (G1): one value per row — the last use, its IP, the creation and the ID each under its own name -->
          <div data-testid="kd-last-used"><dt>{{ t('keys.lastUsedAt') }}</dt><dd class="num">{{ row.last_used_at ? formatDateTime(row.last_used_at) : '—' }}</dd></div>
          <div data-testid="kd-last-ip"><dt>{{ t('keys.lastUsedIP') }}</dt><dd class="num">{{ row.last_used_ip || '—' }}</dd></div>
          <div data-testid="kd-created"><dt>{{ t('keys.created') }}</dt><dd class="num">{{ formatDateTime(row.created_at) }}</dd></div>
          <div data-testid="kd-id"><dt>{{ t('keys.id') }}</dt><dd class="num">#{{ row.id }}</dd></div>
        </dl>
      </section>

      <section class="dsec kd-actions">
        <UiButton variant="secondary" size="sm" icon="terminal" :label="t('keys.useKey')" data-testid="kd-use" @click="emit('use', row)" />
        <UiButton v-if="!hideCcs" variant="secondary" size="sm" icon="upload" :label="t('keys.importToCcSwitch')" data-testid="kd-ccs" @click="emit('ccs', row)" />
        <UiButton variant="secondary" size="sm" icon="edit" :label="t('common.edit')" data-testid="kd-edit" @click="emit('edit', row)" />
        <UiButton variant="ghost" size="sm" :icon="row.status === 'active' ? 'ban' : 'checkCircle'" :label="row.status === 'active' ? t('keys.disable') : t('keys.enable')" data-testid="kd-toggle" @click="emit('toggle', row)" />
        <UiButton variant="ghost" size="sm" icon="trash" class="kd-danger" :label="t('common.delete')" data-testid="kd-delete" @click="emit('delete', row)" />
      </section>
    </div>
  </UiDrawer>
</template>

<script setup lang="ts">
/*
 * The keys page's drawer (batch 4, list page type): a key's charges today and over 30 days, its concurrency and
 * state; its last 30 days by day (user/api-keys/:id/usage/daily, read on opening); its settings (group, quota and
 * rate windows with their resets, expiry, IP lists, last use); and its actions, which the page carries out as from the
 * row. The full form stays the edit dialog.
 */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import Icon from '@/components/icons/Icon.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import { AreaChart, HBar, type AreaChartData } from '@/components/viz'
import { usageAPI, type ApiKeyDailyUsagePoint, type BatchApiKeyUsageStats } from '@/api/usage'
import { formatDateTime } from '@/utils/format'
import { addDays, buildSlots, localDate, slotLabels } from '@/components/admin/insight/insightTime'
import { METRICS, axisFormat, compact, full, known, type InsightMetric } from '@/components/admin/insight/insightFormat'
import { keyMask, keyStatusTone, keyWindows } from './keyRows'
import { useAppStore } from '@/stores/app'
import { formatPeakRateWindow, serverTimezoneLabel } from '@/utils/peak-rate'
import type { ApiKey } from '@/types'

const props = withDefaults(
  defineProps<{
    row: ApiKey | null
    stats?: BatchApiKeyUsageStats | null
    /** Row ids of the page, for previous / next */
    list?: number[]
    index?: number
    copied?: boolean
    hideCcs?: boolean
    /** Countdown text for a window's reset (the page's clock) */
    resetText?: (at: string | null) => string
  }>(),
  { stats: null, list: () => [], index: -1, copied: false, hideCcs: false, resetText: undefined }
)
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'step', dir: -1 | 1): void
  (e: 'copy' | 'use' | 'ccs' | 'edit' | 'toggle' | 'delete' | 'reset-quota' | 'reset-rate', row: ApiKey): void
}>()

const i18n = useI18n()
const { t } = i18n
const locale = computed(() => i18n.locale?.value ?? 'zh')

const statusTone = keyStatusTone
const usdFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const usd = (n: number | null | undefined) => `$${usdFmt.format(known(n) ? n : 0)}`
const money4 = (n: number | null | undefined) => `$${(known(n) ? n : 0).toFixed(4)}`
const expired = computed(() => !!props.row?.expires_at && new Date(props.row.expires_at).getTime() < Date.now())

const appStore = useAppStore()
const peakText = computed(() =>
  formatPeakRateWindow(props.row?.group, serverTimezoneLabel(appStore.cachedPublicSettings?.server_utc_offset))
)

const windows = computed(() =>
  props.row ? keyWindows(props.row).map((w) => ({ ...w, reset: w.resetAt && props.resetText ? props.resetText(w.resetAt) : '' })) : []
)

/* ---------------- 30 days ---------------- */
const metric = ref<InsightMetric>('cost')
const metricOptions = computed(() => [
  { value: 'requests', label: t('admin.insight.metric.requests') },
  { value: 'tokens', label: t('admin.insight.metric.tokens') },
  { value: 'cost', label: t('admin.insight.metric.actual') }
])
const daily = shallowRef<ApiKeyDailyUsagePoint[]>([])
const dailyState = ref<'idle' | 'loading' | 'failed' | 'ok'>('idle')
const span = ref({ start: addDays(localDate(new Date()), -29), end: localDate(new Date()) })
const readIdx = ref(-1)
let seq = 0
async function loadDaily(id: number) {
  const s = ++seq
  dailyState.value = 'loading'
  try {
    const r = await usageAPI.getMyApiKeyDailyUsage(id, 30)
    if (s !== seq) return
    daily.value = r.items ?? []
    if (r.start_date && r.end_date) span.value = { start: r.start_date.slice(0, 10), end: r.end_date.slice(0, 10) }
    dailyState.value = 'ok'
  } catch {
    if (s === seq) dailyState.value = 'failed'
  }
}
watch(
  () => props.row?.id,
  (id) => {
    readIdx.value = -1
    if (id != null) void loadDaily(id)
  },
  { immediate: true }
)
const view = computed(() => buildSlots(daily.value, { range: 'custom', span: span.value, gran: 'day', now: Date.now() }))
const labels = computed(() => slotLabels(view.value, locale.value))
const m = computed(() => METRICS[metric.value])
const chartData = computed<AreaChartData>(() => {
  const v = view.value
  const f = m.value.field
  return {
    values: v.live.map((p) => (p ? (p[f] ?? null) : null)),
    slots: v.times.length,
    times: v.times,
    bucketMs: v.bucketMs,
    labels: labels.value.full,
    tickLabels: labels.value.ticks,
    unit: 'day',
    maxTicks: 6,
    color: m.value.color,
    partial: v.partial,
    limit: v.limit,
    pin: v.pin,
    fmtY: axisFormat(m.value.kind),
    fmtChip: (x: number) => compact(x, m.value.kind),
    ariaLabel: t('userInsight.keys.daily')
  }
})
const readRow = computed(() => (readIdx.value >= 0 ? (view.value.live[readIdx.value] ?? null) : null))
const readLabel = computed(() => (readIdx.value >= 0 ? labels.value.full[readIdx.value] : ''))
const readValue = computed(() => (readRow.value ? full(readRow.value[m.value.field], m.value.kind) : ''))
</script>

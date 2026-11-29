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
    <template #title>{{ row?.model ?? t('usage.requestDetail.title') }}</template>
    <template #sub>
      <span v-if="row" class="num" data-testid="usage-request-detail-time">{{ formatFullLogTime(row.created_at) }}</span>
      <span v-if="row?.api_key?.name">&nbsp;· {{ row.api_key.name }}</span>
    </template>
    <template v-if="row" #header>
      <dl class="dkv" style="--dkv-cols: 4">
        <div><dt>{{ t('usage.latencyFirstToken') }}</dt><dd class="num">{{ formatLatency(row.first_token_ms) }}</dd></div>
        <div><dt>{{ t('admin.insight.usage.drawer.totalDur') }}</dt><dd class="num">{{ formatLatency(row.duration_ms) }}</dd></div>
        <div><dt>{{ t('admin.insight.dash.drawer.actual') }}</dt><dd class="num">{{ unbilled && row.actual_cost == null ? '—' : formatUsd(row.actual_cost, 6) }}</dd></div>
        <div><dt>{{ t('admin.insight.read.standard') }}</dt><dd class="num">{{ unbilled && row.total_cost == null ? '—' : formatUsd(row.total_cost, 6) }}</dd></div>
      </dl>
    </template>

    <div v-if="row" data-testid="usage-request-detail">
      <section class="dsec">
        <div class="dsec__head"><span class="dsec__title">{{ t('usage.requestDetail.request') }}</span></div>
        <dl class="uu-kv">
          <div data-testid="usage-detail-model"><dt>{{ t('usage.model') }}</dt><dd>{{ row.model }}</dd></div>
          <div><dt>{{ t('usage.type') }}</dt><dd>{{ requestTypeLabel(row, t) }}<template v-if="row.native_compaction_v2"> · {{ t('usage.nativeCompactionV2') }}</template></dd></div>
          <div v-if="row.reasoning_effort"><dt>{{ t('usage.reasoningEffort') }}</dt><dd>{{ formatReasoningEffort(row.reasoning_effort) }}</dd></div>
          <div><dt>{{ t('admin.usage.billingMode') }}</dt><dd>{{ getBillingModeLabel(getDisplayBillingMode(row), t) }}</dd></div>
          <div><dt>{{ t('admin.usage.group') }}</dt><dd>{{ groupLabel(row, false) || '—' }}</dd></div>
          <div><dt>{{ t('usage.inboundEndpoint') }}</dt><dd class="num">{{ endpointPair(row, false).inbound || '—' }}</dd></div>
        </dl>
      </section>

      <section class="dsec">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.insight.usage.drawer.latency') }}</span>
          <span class="dsec__read">{{ t('admin.insight.usage.drawer.totalDur') }} <b class="num">{{ formatLatency(row.duration_ms) }}</b></span>
        </div>
        <div class="uq-legacy">
          <UsageLatencyBreakdown :row="row" :show-end-to-end="false" :show-token-speed="showTokenSpeed" />
        </div>
      </section>

      <section class="dsec">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.insight.usage.drawer.billing') }}</span>
          <span class="dsec__read">{{ tokenRead }}</span>
        </div>
        <div v-if="mix.length" class="uq-mix" role="img" :aria-label="t('admin.insight.read.parts')">
          <i v-for="s in mix" :key="s.k" class="uq-mix__s" :class="`is-${s.k}`" :style="{ flexGrow: s.v }"></i>
        </div>
        <div class="uq-legacy">
          <p v-if="unbilled && row.input_tokens == null && row.output_tokens == null" class="uq-empty">—</p>
          <dl v-else-if="isImageUsage(row)" class="uu-kv">
            <div><dt>{{ t('usage.imageCount') }}</dt><dd class="num">{{ row.image_count }}{{ t('usage.imageUnit') }} ({{ formatImageBillingSize(row, t) }})</dd></div>
          </dl>
          <UsageTokenBreakdown v-else :row="row" variant="panel" :show-cache-hit-rate="showCacheHitRate" />
        </div>
        <div class="uq-legacy">
          <p v-if="unbilled && row.actual_cost == null" class="uq-empty" data-testid="usage-detail-unbilled">
            {{ t('usage.requestDetail.unbilled') }}<template v-if="unbilledWord(row, t)"> · {{ unbilledWord(row, t) }}</template>
          </p>
          <template v-else>
            <p v-if="row.long_context_billing_applied" class="uq-empty uq-warn">{{ t('admin.usage.longContextPricingTooltip') }}</p>
            <UsageCostBreakdown :row="row" variant="panel" :show-account-billing="false" />
            <button type="button" class="uq-link-btn" aria-haspopup="dialog" data-testid="usage-detail-tiers" @click="tierRow = row">{{ t('usage.tierDetails.title') }}</button>
          </template>
        </div>
      </section>

      <section class="dsec">
        <div class="dsec__head"><span class="dsec__title">{{ t('admin.insight.usage.drawer.ids') }}</span></div>
        <div class="uq-ids">
          <div class="uq-id" data-testid="usage-detail-api-key">
            <span class="uq-id__k">{{ t('admin.insight.usage.drawer.key') }}</span>
            <span class="uq-id__v">{{ row.api_key?.name || '—' }}</span>
            <span></span>
          </div>
          <div class="uq-id" data-testid="usage-detail-request_id">
            <span class="uq-id__k">{{ t('admin.usage.requestId') }}</span>
            <span class="uq-id__v num">{{ row.request_id || '—' }}</span>
            <button
              v-if="row.request_id"
              type="button"
              class="icon-btn uq-id__c"
              :aria-label="`${t('keys.copyToClipboard')} ${t('admin.usage.requestId')}`"
              :title="t('keys.copyToClipboard')"
              data-testid="usage-detail-copy-request_id"
              @click="copy(row.request_id)"
            >
              <Icon :name="copied === row.request_id ? 'check' : 'copy'" size="sm" />
            </button>
            <span v-else></span>
          </div>
          <div class="uq-id" data-testid="usage-detail-ip">
            <span class="uq-id__k">{{ t('admin.insight.usage.drawer.ip') }}</span>
            <span class="uq-id__v num">{{ row.ip_address || '—' }}<IpGeoCell v-if="row.ip_address" :ip="row.ip_address" class="!mt-0 ml-2 inline-flex" /></span>
            <span></span>
          </div>
          <div class="uq-id" data-testid="usage-detail-user-agent">
            <span class="uq-id__k">{{ t('admin.insight.usage.drawer.ua') }}</span>
            <span class="uq-id__v">{{ row.user_agent || '—' }}</span>
            <span></span>
          </div>
        </div>
      </section>
    </div>
  </UiDrawer>
  <UsageTierDetailsDialog v-if="tierRow" :row="tierRow" :admin="false" @close="tierRow = null" />
</template>

<script setup lang="ts">
/*
 * The user usage page's request drawer (after the admin page's UsageRequestDrawer): the row as the list returned it.
 * What the request was (model, type, reasoning, billing mode, group, endpoint), its latency, billing with the existing
 * token and cost breakdowns and tier details, and the identifiers (the request ID copies). The user sees no account,
 * no upstream model or endpoint and no attempt chain. J / K walk the page.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import Icon from '@/components/icons/Icon.vue'
import IpGeoCell from '@/components/common/IpGeoCell.vue'
import UsageLatencyBreakdown from '@/components/admin/usage/UsageLatencyBreakdown.vue'
import UsageTokenBreakdown from '@/components/admin/usage/UsageTokenBreakdown.vue'
import UsageCostBreakdown from '@/components/admin/usage/UsageCostBreakdown.vue'
import UsageTierDetailsDialog from '@/components/admin/usage/UsageTierDetailsDialog.vue'
import { useAppStore } from '@/stores/app'
import { formatFullLogTime, formatReasoningEffort, formatUsd } from '@/utils/format'
import { getBillingModeLabel, getDisplayBillingMode, isImageUsage } from '@/utils/billingMode'
import { formatImageBillingSize } from '@/utils/imageUsage'
import { endpointPair, formatLatency, groupLabel, isUnbilled, requestTypeLabel, unbilledWord } from '@/components/admin/usage/usageRow'
import type { AdminUsageLog, UsageLog } from '@/types'

const props = withDefaults(
  defineProps<{
    row: UsageLog | null
    /** Row keys of the page, for previous / next */
    list?: number[]
    index?: number
    showTokenSpeed?: boolean
    showCacheHitRate?: boolean
  }>(),
  { list: () => [], index: -1, showTokenSpeed: false, showCacheHitRate: false }
)
const emit = defineEmits<{ (e: 'close'): void; (e: 'step', dir: -1 | 1): void }>()

const { t } = useI18n()
const appStore = useAppStore()
/** The shared breakdowns take the admin row type; a user row is the same record without the admin fields. */
const row = computed(() => props.row as AdminUsageLog | null)
const tierRow = ref<AdminUsageLog | null>(null)
const unbilled = computed(() => !!row.value && isUnbilled(row.value))

const mix = computed(() => {
  const r = row.value
  if (!r) return []
  return [
    { k: 'in', v: r.input_tokens },
    { k: 'out', v: r.output_tokens },
    { k: 'cw', v: r.cache_creation_tokens },
    { k: 'cr', v: r.cache_read_tokens }
  ].filter((s): s is { k: string; v: number } => typeof s.v === 'number' && s.v > 0)
})
const tokenRead = computed(() => {
  const r = row.value
  if (!r) return ''
  const a = [r.input_tokens, r.output_tokens, r.cache_creation_tokens, r.cache_read_tokens]
  const known = a.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  if (!known.length) return t('admin.insight.usage.drawer.tokens', { n: '—' })
  const sum = known.reduce((x, y) => x + y, 0).toLocaleString('en-US')
  return known.length === 4 ? t('admin.insight.usage.drawer.tokens', { n: sum }) : t('admin.insight.usage.drawer.subtotal', { n: sum })
})

const copied = ref<string | null>(null)
async function copy(v: string) {
  try {
    await navigator.clipboard.writeText(v)
    copied.value = v
    appStore.showSuccess(t('keys.copied'))
    setTimeout(() => copied.value === v && (copied.value = null), 2000)
  } catch {
    appStore.showError(t('common.copyFailed'))
  }
}
</script>

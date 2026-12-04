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
      <!-- Round 18: the time only (the key is listed with the identifiers below) -->
      <span v-if="row" class="num" data-testid="usage-request-detail-time">{{ formatFullLogTime(row.created_at) }}</span>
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
          <div data-testid="usage-detail-model">
            <dt>{{ t('usage.model') }}</dt>
            <dd>{{ row.model }} <button v-if="pickWords.model" type="button" class="uu-pick" data-pick="model" @click="pick('model')">{{ t(pickWords.model) }}</button></dd>
          </div>
          <div><dt>{{ t('usage.type') }}</dt><dd>{{ requestTypeLabel(row, t) }}</dd></div>
          <div v-if="row.native_compaction_v2" data-testid="usage-detail-compaction"><dt>{{ t('admin.usage.cols.nativeCompaction') }}</dt><dd>{{ t('usage.nativeCompactionV2') }}</dd></div>
          <div v-if="row.reasoning_effort"><dt>{{ t('usage.reasoningEffort') }}</dt><dd>{{ formatReasoningEffort(row.reasoning_effort) }}</dd></div>
          <div><dt>{{ t('admin.usage.billingMode') }}</dt><dd>{{ getBillingModeLabel(getDisplayBillingMode(row), t) }}</dd></div>
          <div>
            <dt>{{ t('admin.usage.group') }}</dt>
            <dd>
              {{ groupLabel(row, false) || (pickWords.group ? `#${row.group_id ?? row.group?.id}` : '—') }}
              <button v-if="pickWords.group" type="button" class="uu-pick" data-pick="group" @click="pick('group')">{{ t(pickWords.group) }}</button>
            </dd>
          </div>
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
            <span class="uq-id__v">
              {{ row.api_key?.name || (pickWords.api_key ? `#${row.api_key_id}` : '—') }}
              <button v-if="pickWords.api_key" type="button" class="uu-pick" data-pick="api_key" @click="pick('api_key')">{{ t(pickWords.api_key) }}</button>
            </span>
            <span></span>
          </div>
          <div class="uq-id" data-testid="usage-detail-request_id">
            <span class="uq-id__k">{{ t('admin.usage.requestId') }}</span>
            <span class="uq-id__v num">{{ row.request_id || '—' }}</span>
            <button
              v-if="row.request_id"
              type="button"
              class="icon-btn uq-id__c"
              :aria-label="copied === row.request_id ? t('keys.copied') : `${t('keys.copyToClipboard')} ${t('admin.usage.requestId')}`"
              :title="copied === row.request_id ? t('keys.copied') : t('keys.copyToClipboard')"
              data-testid="usage-detail-copy-request_id"
              @click="copy(row.request_id)"
            >
              <Icon :name="copied === row.request_id ? 'check' : 'copy'" size="sm" />
            </button>
            <span v-else></span>
          </div>
          <div class="uq-id" data-testid="usage-detail-ip">
            <span class="uq-id__k">{{ t('admin.insight.usage.drawer.ip') }}</span>
            <span class="uq-id__v num">{{ row.ip_address || '—' }}</span>
            <span></span>
          </div>
          <div v-if="row.ip_address" class="uq-id" data-testid="usage-detail-ip-geo">
            <span class="uq-id__k">{{ t('admin.usage.cols.ipGeo') }}</span>
            <span class="uq-id__v"><IpGeoCell :ip="row.ip_address" class="!mt-0 inline-flex" /></span>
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
import { useClipboard } from '@/composables/useClipboard'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import Icon from '@/components/icons/Icon.vue'
import IpGeoCell from '@/components/common/IpGeoCell.vue'
import UsageLatencyBreakdown from '@/components/admin/usage/UsageLatencyBreakdown.vue'
import UsageTokenBreakdown from '@/components/admin/usage/UsageTokenBreakdown.vue'
import UsageCostBreakdown from '@/components/admin/usage/UsageCostBreakdown.vue'
import UsageTierDetailsDialog from '@/components/admin/usage/UsageTierDetailsDialog.vue'
import { detailPickWords, type CellPickKind, type CellPicks } from '@/components/admin/usage/headFilter'
import { formatFullLogTime, formatReasoningEffort, formatUsd } from '@/utils/format'
import { getBillingModeLabel, getDisplayBillingMode, isImageUsage } from '@/utils/billingMode'
import { formatImageBillingSize } from '@/utils/imageUsage'
import { endpointPair, formatLatency, groupLabel, isUnbilled, requestTypeLabel, unbilledWord } from '@/components/admin/usage/usageRow'
import type { AdminUsageLog, UsageLog } from '@/types'

const props = withDefaults(
  defineProps<{
    row: UsageLog | null
    picks?: CellPicks
    /** Row keys of the page, for previous / next */
    list?: number[]
    index?: number
    showTokenSpeed?: boolean
    showCacheHitRate?: boolean
  }>(),
  { list: () => [], index: -1, showTokenSpeed: false, showCacheHitRate: false }
)
const emit = defineEmits<{ close: []; step: [dir: -1 | 1]; cellPick: [kind: CellPickKind, row: UsageLog] }>()

const pickWords = computed(() => detailPickWords(props.picks, props.row))
function pick(kind: CellPickKind) {
  if (!props.row) return
  emit('cellPick', kind, props.row)
  emit('close')
}

const { t } = useI18n()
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

const { copiedKey: copied, copyToClipboard } = useClipboard()
const copy = (v: string) => copyToClipboard(v)
</script>

<style scoped>
.uu-pick {
  min-height: 40px; margin-inline-start: 4px; padding: 0 4px; color: var(--accent-ink);
  font-size: var(--fs-small); font-weight: var(--fw-medium); border-radius: var(--r-ctl);
}
.uu-pick:focus-visible { outline: 2px solid var(--focus-ring); }
</style>

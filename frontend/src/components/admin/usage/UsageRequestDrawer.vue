<template>
  <UiDrawer
    :open="row != null"
    :width="620"
    :navigable="list.length > 1"
    :has-prev="index > 0"
    :has-next="index >= 0 && index < list.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${list.length}` : undefined"
    @update:open="(v: boolean) => !v && emit('close')"
    @prev="emit('step', -1)"
    @next="emit('step', 1)"
  >
    <template #title>{{ row?.model ?? t('admin.insight.usage.drawer.title') }}</template>
    <template #sub>
      <!-- Round 10: three whole pieces (time, user, record) that move to the next line whole; a long address wraps inside
           its own piece, never across the others -->
      <template v-if="row">
        <span class="uq-sub num" data-testid="usage-request-detail-time">{{ formatFullLogTime(row.created_at) }}</span>{{ ' ' }}<span class="uq-sub">· {{ row.user?.email || `#${row.user_id}` }}</span>{{ ' ' }}<span class="uq-sub num">· #{{ row.id }}</span>
      </template>
    </template>
    <template v-if="row" #header>
      <dl class="dkv" style="--dkv-cols: 4">
        <div><dt>{{ t('admin.usage.result') }}</dt><dd><span class="status" :data-tone="resultTone"><i class="status__dot"></i><span>{{ resultText }}</span></span></dd></div>
        <div><dt>{{ t('admin.insight.usage.drawer.e2e') }}</dt><dd class="num">{{ formatLatency(row.end_to_end_first_output_ms) }}</dd></div>
        <div><dt>{{ t('admin.insight.usage.drawer.totalDur') }}</dt><dd class="num">{{ formatLatency(row.duration_ms) }}</dd></div>
        <div><dt>{{ t('admin.insight.dash.drawer.actual') }}</dt><dd class="num">{{ unbilled && row.actual_cost == null ? t('admin.insight.usage.cell.unbilled') : formatUsd(row.actual_cost, 6) }}</dd></div>
      </dl>
    </template>

    <div v-if="row" data-testid="usage-request-detail">
      <!-- model chain (round 18, G1): the model's stages only — requested → mappings → upstream; the account, its group and
           rate, the result and the two endpoints are key-values of their own under it -->
      <section class="dsec">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.insight.usage.drawer.chain') }}</span>
          <span class="dsec__read">{{ requestTypeLabel(row, t) }}<template v-if="row.native_compaction_v2"> · {{ t('usage.nativeCompactionV2') }}</template><template v-if="(row.switches ?? 0) > 0"> · {{ t('admin.usage.switches', { n: row.switches }) }}</template></span>
        </div>
        <div class="uq-chain" :class="{ 'is-long': chain.length > 2 }">
          <template v-for="(name, i) in chain" :key="i">
            <i v-if="i > 0" class="uq-link" aria-hidden="true"></i>
            <div class="uq-node">
              <span class="uq-node__k">{{ i === 0 ? t('admin.insight.usage.drawer.requestModel') : i === chain.length - 1 ? t('admin.insight.usage.drawer.upstreamModel') : t('admin.insight.usage.drawer.mapping', { n: i }) }}</span>
              <b class="uq-node__v">{{ name }}</b>
              <button v-if="i === 0 && pickWords.model" type="button" class="uq-pick" data-pick="model" @click="pick('model')">{{ t(pickWords.model) }}</button>
            </div>
          </template>
        </div>
        <dl class="dkv uq-dkv" style="--dkv-cols: 2">
          <div data-testid="usage-detail-account">
            <dt>{{ t('admin.insight.usage.drawer.account') }}</dt>
            <dd>
              {{ row.account?.name || (pickWords.account ? `#${row.account_id}` : '—') }}
              <button v-if="pickWords.account" type="button" class="uq-pick" data-pick="account" @click="pick('account')">{{ t(pickWords.account) }}</button>
            </dd>
          </div>
          <div data-testid="usage-detail-group">
            <dt>{{ t('admin.insight.usage.drawer.group') }}</dt>
            <dd>
              {{ group || (pickWords.group ? `#${row.group_id ?? row.group?.id}` : '—') }}
              <button v-if="pickWords.group && !crossGroup(row, true)" type="button" class="uq-pick" data-pick="group" @click="pick('group')">{{ t(pickWords.group) }}</button>
            </dd>
          </div>
          <div v-if="row.account_rate_multiplier != null" data-testid="usage-detail-account-rate">
            <dt>{{ t('admin.usage.cols.accountRate') }}</dt>
            <dd class="num">×{{ row.account_rate_multiplier }}</dd>
          </div>
          <div data-testid="usage-detail-inbound-endpoint">
            <dt>{{ t('usage.inboundEndpoint') }}</dt>
            <dd class="num"><BreakText :text="endpoints.inbound || '—'" kind="path" /></dd>
          </div>
          <div v-if="endpoints.upstream && endpoints.upstream !== endpoints.inbound" data-testid="usage-detail-upstream-endpoint">
            <dt>{{ t('usage.upstreamEndpoint') }}</dt>
            <dd class="num"><BreakText :text="endpoints.upstream" kind="path" /></dd>
          </div>
          <div v-if="crossGroup(row, true)" data-testid="usage-detail-fallback">
            <dt>{{ t('admin.insight.usage.drawer.group') }}</dt>
            <dd class="uq-warn">
              {{ t('admin.resilience.usage.fallback', { group: row.group?.name || `#${row.group_id}` }) }}
              <button v-if="pickWords.group" type="button" class="uq-pick" data-pick="group" @click="pick('group')">{{ t(pickWords.group) }}</button>
            </dd>
          </div>
          <div v-if="hasModelAudit(row)">
            <dt>{{ t('admin.insight.usage.drawer.audit') }}</dt>
            <dd class="uq-warn">{{ row.upstream_response_model }} · {{ isLikelyModelVariant(row) ? t('usage.modelVariant') : t('usage.modelMismatch') }}</dd>
          </div>
          <div v-if="row.reasoning_effort">
            <dt>{{ t('admin.insight.usage.drawer.reasoning') }}</dt>
            <dd>{{ formatReasoningEffort(row.reasoning_effort) }}<template v-if="hasReasoningEffortMapping(row)"> → {{ formatReasoningEffort(row.upstream_reasoning_effort) }}</template></dd>
          </div>
          <div>
            <dt>{{ t('admin.insight.usage.drawer.mode') }}</dt>
            <dd>{{ getBillingModeLabel(getDisplayBillingMode(row), t) }}</dd>
          </div>
        </dl>
      </section>

      <!-- latency: one axis from 0 to the total, the first token and the first output marked -->
      <section class="dsec">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.insight.usage.drawer.latency') }}</span>
          <span class="dsec__read">{{ t('admin.insight.usage.drawer.totalDur') }} <b class="num">{{ formatLatency(row.duration_ms) }}</b></span>
        </div>
        <div v-if="row.duration_ms != null && row.duration_ms > 0" class="uq-tl" :class="{ 'is-near': marksNear }">
          <div class="uq-tl__track">
            <i class="uq-tl__fill" :style="{ width: row.end_to_end_first_output_ms != null ? pc(row.end_to_end_first_output_ms) : '0%' }"></i>
            <span v-if="row.first_token_ms != null" class="uq-tl__mk is-ft" :class="{ 'is-near': marksNear }" :style="{ left: pc(row.first_token_ms) }"><i></i><em>{{ t('admin.insight.usage.drawer.markFirstToken') }}</em></span>
            <span v-if="row.end_to_end_first_output_ms != null" class="uq-tl__mk is-e2e" :style="{ left: pc(row.end_to_end_first_output_ms) }"><i></i><em>{{ t('admin.insight.usage.drawer.markFirstOutput') }}</em></span>
          </div>
          <div class="uq-tl__axis num"><span>0</span><span>{{ formatLatency(row.duration_ms) }}</span></div>
        </div>
        <div class="uq-legacy">
          <UsageLatencyBreakdown :row="row" :show-end-to-end="true" :show-token-speed="showTokenSpeed" />
        </div>
      </section>

      <!-- attempts: looked up on opening, when the request has them (kept about 7 days) -->
      <section v-if="hasAttempts(row) && row.gateway_request_id" class="dsec" data-testid="usage-detail-attempts">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.insight.usage.drawer.attempts') }}</span>
          <span v-if="attempts?.length" class="dsec__read">{{ t('admin.insight.usage.drawer.attemptsRead', { n: attempts.length, span: formatLatency(attemptSpan) }) }}</span>
        </div>
        <p v-if="attemptsState === 'loading'" class="uq-empty" role="status">{{ t('admin.insight.usage.kpi.loading') }}</p>
        <p v-else-if="attemptsState === 'failed'" class="uq-empty uq-empty--err" data-testid="usage-attempts-failed">
          {{ t('admin.insight.loadFailed') }}
          <button type="button" class="uq-retry" data-testid="usage-attempts-retry" @click="loadAttempts(row)">{{ t('admin.insight.retry') }}</button>
        </p>
        <p v-else-if="attemptsState === 'expired'" class="uq-empty">{{ t('admin.insight.usage.drawer.attemptsExpired') }}</p>
        <p v-else-if="!attempts?.length" class="uq-empty">{{ t('admin.insight.usage.drawer.attemptsNone') }}</p>
        <div v-else class="uq-wf">
          <div v-for="(a, k) in attempts" :key="a.attempt_id" class="uq-wf__row" :data-tone="outcome(a.outcome).tone">
            <span class="uq-wf__i num">{{ k + 1 }}</span>
            <!-- Round 18 (G1): the account and the result a track each; the error class is the result's tip. -->
            <b class="uq-wf__who" data-testid="attempt-account"><BreakText :text="a.account_name || `#${a.account_id}`" kind="name" /></b>
            <span class="status uq-wf__out" :data-tone="outcome(a.outcome).tone" :title="a.error_class || undefined" data-testid="attempt-result"><i class="status__dot"></i><span>{{ outcome(a.outcome).label }}</span></span>
            <span class="uq-wf__lane">
              <i class="uq-wf__bar" :style="{ left: `${barLeft(a)}%`, width: `${barWidth(a)}%` }">
                <i v-if="a.ttfo_ms != null && a.duration_ms" class="uq-wf__tt" :style="{ left: `${Math.min(100, (a.ttfo_ms / a.duration_ms) * 100).toFixed(2)}%` }"></i>
              </i>
            </span>
            <span class="uq-wf__t num">+{{ formatLatency(Date.parse(a.started_at) - attemptT0) }}<small>{{ formatLatency(a.duration_ms) }}</small></span>
          </div>
        </div>
      </section>

      <!-- billing: the four kinds and their costs; unbilled requests say so -->
      <section class="dsec">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.insight.usage.drawer.billing') }}</span>
          <span class="dsec__read">{{ tokenRead }}</span>
        </div>
        <div v-if="mix.length" class="uq-mix" role="img" :aria-label="t('admin.insight.dash.drawer.mix')">
          <i v-for="s in mix" :key="s.k" class="uq-mix__s" :class="`is-${s.k}`" :style="{ flexGrow: s.v }"></i>
        </div>
        <div class="uq-legacy">
          <p v-if="unbilled && row.input_tokens == null && row.output_tokens == null" class="uq-empty">—</p>
          <dl v-else-if="isImageUsage(row)" class="space-y-1.5">
            <div class="flex items-center justify-between gap-4">
              <dt>{{ t('usage.imageCount') }}</dt>
              <dd class="num">{{ row.image_count }}{{ t('usage.imageUnit') }} ({{ formatImageBillingSize(row, t) }})</dd>
            </div>
          </dl>
          <UsageTokenBreakdown v-else :row="row" variant="panel" :show-cache-hit-rate="showCacheHitRate" />
        </div>
        <div class="uq-legacy">
          <p v-if="unbilled && row.actual_cost == null" class="uq-empty" data-testid="usage-detail-unbilled">
            {{ t('usage.requestDetail.unbilled') }}<template v-if="unbilledWord(row, t)"> · {{ unbilledWord(row, t) }}</template>
          </p>
          <template v-else>
            <p v-if="row.long_context_billing_applied" class="uq-empty uq-warn">{{ t('admin.usage.longContextPricingTooltip') }}</p>
            <UsageCostBreakdown :row="row" variant="panel" :show-account-billing="true" />
            <button type="button" class="uq-link-btn" aria-haspopup="dialog" @click="tierRow = row">{{ t('usage.tierDetails.title') }}</button>
          </template>
        </div>
      </section>

      <!-- identifiers -->
      <section class="dsec">
        <div class="dsec__head"><span class="dsec__title">{{ t('admin.insight.usage.drawer.ids') }}</span></div>
        <div class="uq-ids">
          <!-- Round 18 (G1): the e-mail, the user id and the user's state, three rows. -->
          <div class="uq-id" data-testid="usage-detail-user">
            <span class="uq-id__k">{{ t('admin.usage.cols.email') }}</span>
            <span class="uq-id__v">
              <BreakText :text="row.user?.email || (pickWords.user ? `#${row.user_id}` : '—')" kind="email" />
              <button v-if="pickWords.user" type="button" class="uq-pick" data-pick="user" @click="pick('user')">{{ t(pickWords.user) }}</button>
            </span>
            <span></span>
          </div>
          <div class="uq-id" data-testid="usage-detail-user-id">
            <span class="uq-id__k">{{ t('admin.usage.cols.userId') }}</span>
            <span class="uq-id__v num">{{ row.user_id }}</span>
            <span></span>
          </div>
          <div class="uq-id" data-testid="usage-detail-user-status">
            <span class="uq-id__k">{{ t('admin.usage.cols.userStatus') }}</span>
            <span class="uq-id__v" :class="{ 'uq-warn': userState.warn }" data-testid="usage-detail-user-status-value">{{ userState.text }}</span>
            <span></span>
          </div>
          <div class="uq-id" data-testid="usage-detail-api-key">
            <span class="uq-id__k">{{ t('admin.insight.usage.drawer.key') }}</span>
            <span class="uq-id__v">{{ row.api_key?.name || '—' }}</span>
            <span></span>
          </div>
          <div v-for="id in ids" :key="id.key" class="uq-id" :data-testid="`usage-detail-${id.key}`">
            <span class="uq-id__k">{{ id.label }}</span>
            <span class="uq-id__v num">{{ id.value || '—' }}</span>
            <button v-if="id.value" type="button" class="icon-btn uq-id__c" :aria-label="copied === id.value ? t('keys.copied') : `${t('keys.copyToClipboard')} ${id.label}`" :title="copied === id.value ? t('keys.copied') : t('keys.copyToClipboard')" @click="copy(id.value)">
              <Icon :name="copied === id.value ? 'check' : 'copy'" size="sm" />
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
          <div class="uq-id">
            <span class="uq-id__k">{{ t('admin.insight.usage.drawer.ua') }}</span>
            <span class="uq-id__v"><BreakText :text="row.user_agent || '—'" kind="plain" /></span>
            <span></span>
          </div>
        </div>
      </section>
    </div>
  </UiDrawer>
  <UsageTierDetailsDialog v-if="tierRow" :row="tierRow" :admin="true" @close="tierRow = null" />
</template>

<script setup lang="ts">
/*
 * The admin usage page's request drawer (round-8 prototype pages/usage.js §抽屉, wiring §四 "请求详情"): the row as the
 * list returned it — a snapshot, so polling does not change it under the reader. Model chain with endpoints and the
 * account's key-values, latency on one axis, the attempt chain (looked up only for a request that has one), billing with the
 * existing token and cost breakdowns and tier details, and the identifiers with copy buttons. J / K walk the page.
 */
import { useClipboard } from '@/composables/useClipboard'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import Icon from '@/components/icons/Icon.vue'
import IpGeoCell from '@/components/common/IpGeoCell.vue'
import BreakText from '@/components/common/BreakText.vue'
import UsageLatencyBreakdown from './UsageLatencyBreakdown.vue'
import UsageTokenBreakdown from './UsageTokenBreakdown.vue'
import UsageCostBreakdown from './UsageCostBreakdown.vue'
import UsageTierDetailsDialog from './UsageTierDetailsDialog.vue'
import { detailPickWords, type CellPickKind, type CellPicks } from './headFilter'
import { apiClient } from '@/api/client'
import { formatFullLogTime, formatReasoningEffort, formatUsd } from '@/utils/format'
import { getBillingModeLabel, getDisplayBillingMode, isImageUsage } from '@/utils/billingMode'
import { formatImageBillingSize } from '@/utils/imageUsage'
import { crossGroup, endpointPair, formatLatency, groupLabel, hasModelAudit, hasReasoningEffortMapping, isLikelyModelVariant, isUnbilled, modelSteps, requestTypeLabel, unbilledWord } from './usageRow'
import type { AdminUsageLog } from '@/types'

interface Attempt {
  attempt_id: string
  account_id: number
  account_name?: string | null
  started_at: string
  ttfo_ms?: number | null
  duration_ms?: number | null
  outcome: number
  error_class?: string | null
}

/** The list marks requests with an attempt chain */
const hasAttempts = (r: AdminUsageLog) => r.has_attempts === true

const props = withDefaults(
  defineProps<{
    row: AdminUsageLog | null
    picks?: CellPicks
    /** Row keys of the page, for previous / next */
    list?: string[]
    index?: number
    showTokenSpeed?: boolean
    showCacheHitRate?: boolean
  }>(),
  { list: () => [], index: -1, showTokenSpeed: false, showCacheHitRate: false }
)
const emit = defineEmits<{ close: []; step: [dir: -1 | 1]; cellPick: [kind: CellPickKind, row: AdminUsageLog] }>()

const pickWords = computed(() => detailPickWords(props.picks, props.row))
function pick(kind: CellPickKind) {
  if (!props.row) return
  emit('cellPick', kind, props.row)
  emit('close')
}

const { t } = useI18n()
/**
 * The user's state (R18 fix: not "active" for everyone): deleted when the deletion is recorded, else the account's own
 * status (active / disabled, any other value as it is), and the empty mark when the row carries none.
 */
const USER_STATUS_WORDS: Record<string, string> = { active: 'admin.usage.cols.userActive', disabled: 'admin.usage.cols.userDisabled' }
const userState = computed(() => {
  const user = props.row?.user
  if (user?.deleted_at) return { text: t('admin.usage.userDeletedBadge'), warn: true }
  const status = String(user?.status ?? '').trim()
  if (!status) return { text: '—', warn: false }
  return { text: USER_STATUS_WORDS[status] ? t(USER_STATUS_WORDS[status]) : status, warn: status !== 'active' }
})
const tierRow = ref<AdminUsageLog | null>(null)

const RESULT: Record<number, ['ok' | 'warn' | 'err' | 'neutral', string]> = {
  1: ['ok', 'admin.usage.resultSuccess'], 2: ['warn', 'admin.usage.resultRescued'], 3: ['err', 'admin.usage.resultFailed'],
  4: ['neutral', 'admin.usage.resultCanceled'], 5: ['neutral', 'admin.usage.resultLocalEnded'], 6: ['warn', 'admin.usage.resultLocalUndeliverable']
}
const resultTone = computed(() => (props.row?.result != null ? (RESULT[props.row.result]?.[0] ?? 'neutral') : 'neutral'))
const resultText = computed(() => (props.row?.result != null && RESULT[props.row.result] ? t(RESULT[props.row.result][1]) : '—'))
const unbilled = computed(() => !!props.row && isUnbilled(props.row))
const chain = computed(() => (props.row ? modelSteps(props.row).map((s) => s.trim()).filter(Boolean) : []))
const endpoints = computed(() => (props.row ? endpointPair(props.row, true) : { inbound: '', upstream: null as string | null }))
const group = computed(() => (props.row ? groupLabel(props.row, true) : ''))

const pc = (v: number) => `${Math.max(0, Math.min(100, (v / (props.row?.duration_ms || 1)) * 100)).toFixed(2)}%`
/** The two marks' labels would touch: lift the first token's. */
const marksNear = computed(() => {
  const r = props.row
  if (!r?.duration_ms || r.first_token_ms == null || r.end_to_end_first_output_ms == null) return false
  return Math.abs(r.first_token_ms - r.end_to_end_first_output_ms) / r.duration_ms < 0.12
})

const mix = computed(() => {
  const r = props.row
  if (!r) return []
  return [
    { k: 'in', v: r.input_tokens },
    { k: 'out', v: r.output_tokens },
    { k: 'cw', v: r.cache_creation_tokens },
    { k: 'cr', v: r.cache_read_tokens }
  ].filter((s): s is { k: string; v: number } => typeof s.v === 'number' && s.v > 0)
})
const tokenRead = computed(() => {
  const r = props.row
  if (!r) return ''
  const a = [r.input_tokens, r.output_tokens, r.cache_creation_tokens, r.cache_read_tokens]
  const known = a.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  if (!known.length) return t('admin.insight.usage.drawer.tokens', { n: '—' })
  const sum = known.reduce((x, y) => x + y, 0).toLocaleString('en-US')
  return known.length === 4 ? t('admin.insight.usage.drawer.tokens', { n: sum }) : t('admin.insight.usage.drawer.subtotal', { n: sum })
})

const ids = computed(() => {
  const r = props.row
  if (!r) return []
  return [
    { key: 'request_id', label: t('admin.usage.requestId'), value: r.request_id || '' },
    { key: 'upstream_request_id', label: t('admin.usage.upstreamRequestId'), value: r.upstream_request_id || '' },
    { key: 'gateway_request_id', label: t('admin.insight.usage.drawer.gatewayId'), value: r.gateway_request_id || '' }
  ]
})
const { copiedKey: copied, copyToClipboard } = useClipboard()
const copy = (v: string) => copyToClipboard(v)

/* ---------------- attempts ---------------- */
/*
 * The chain is kept 7 days (the server answers an empty list past that, and for a request with no samples). Four
 * states, so a failed lookup (403, network) is never read as expired: loading; failed, with a retry; expired, only when
 * the request is older than the server's window; ok (a list, possibly empty: "no samples").
 */
const ATTEMPT_DAYS_MS = 7 * 24 * 60 * 60 * 1000
const attempts = shallowRef<Attempt[] | null>(null)
const attemptsState = ref<'idle' | 'loading' | 'failed' | 'expired' | 'ok'>('idle')
let aseq = 0
async function loadAttempts(r: AdminUsageLog | null) {
  const s = ++aseq
  attempts.value = null
  attemptsState.value = 'idle'
  if (!r || !hasAttempts(r) || !r.gateway_request_id) return
  attemptsState.value = 'loading'
  try {
    const { data } = await apiClient.get<Attempt[]>('/admin/usage/attempts', { params: { gateway_request_id: r.gateway_request_id, at: r.created_at } })
    if (s !== aseq) return
    const list = (Array.isArray(data) ? data : []).slice().sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))
    attempts.value = list
    attemptsState.value = !list.length && Date.now() - Date.parse(r.created_at) > ATTEMPT_DAYS_MS ? 'expired' : 'ok'
  } catch {
    if (s === aseq) attemptsState.value = 'failed'
  }
}
watch(() => props.row, (r) => void loadAttempts(r), { immediate: true })
const attemptT0 = computed(() => Math.min(...(attempts.value ?? []).map((a) => Date.parse(a.started_at))))
const attemptSpan = computed(() => {
  const list = attempts.value ?? []
  if (!list.length) return 0
  const t1 = Math.max(...list.map((a) => Date.parse(a.started_at) + (a.duration_ms ?? 0)))
  return Math.max(1, t1 - attemptT0.value)
})
const barLeft = (a: Attempt) => (((Date.parse(a.started_at) - attemptT0.value) / attemptSpan.value) * 100).toFixed(2)
const barWidth = (a: Attempt) => Math.max(0.6, ((a.duration_ms ?? 0) / attemptSpan.value) * 100).toFixed(2)
const OUTCOME: Record<number, ['ok' | 'warn' | 'err' | 'neutral', string]> = {
  1: ['ok', 'admin.insight.usage.drawer.outcomeOk'],
  2: ['warn', 'admin.insight.usage.drawer.outcomeTimeout'],
  3: ['err', 'admin.insight.usage.drawer.outcomeFailed'],
  5: ['neutral', 'admin.insight.usage.drawer.outcomeCanceled']
}
const outcome = (o: number) => ({ tone: OUTCOME[o]?.[0] ?? 'neutral', label: OUTCOME[o] ? t(OUTCOME[o][1]) : String(o) })
</script>

<style scoped>
.uq-pick {
  display: block; min-height: 40px; align-self: flex-start; color: var(--accent-ink);
  font-size: var(--fs-small); font-weight: var(--fw-medium); border-radius: var(--r-ctl);
}
.uq-pick:focus-visible { outline: 2px solid var(--focus-ring); }
</style>

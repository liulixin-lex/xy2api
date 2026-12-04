<template>
  <UiDrawer
    :swap-key="tab"
    :open="kind !== null"
    :title="title"
    :sub="sub"
    :width="600"
    :navigable="navList.length > 1"
    :has-prev="navIndex > 0"
    :has-next="navIndex >= 0 && navIndex < navList.length - 1"
    :position-text="navIndex >= 0 ? `${navIndex + 1} / ${navList.length}` : undefined"
    @update:open="(v: boolean) => !v && close()"
    @prev="step(-1)"
    @next="step(1)"
  >
    <template v-if="headerKv.length" #header>
      <dl class="dkv" :style="{ '--dkv-cols': headerKv.length }">
        <div v-for="kv in headerKv" :key="kv.k"><dt>{{ kv.k }}</dt><dd class="num">{{ kv.v }}</dd></div>
      </dl>
    </template>
    <template v-if="tabs.length" #tabs>
      <UiSegmented v-model="tab" :options="tabs" size="sm" :aria-label="title" />
    </template>

    <!-- model: users behind it, Token mix -->
    <template v-if="kind === 'model'">
      <div v-if="tab === 'mix'" class="dsec">
        <div v-if="modelRow" class="d-rank" style="--c: var(--m-token)">
          <div v-for="p in mixParts" :key="p.k" class="d-rank__row">
            <span class="d-rank__nm">{{ p.k }}</span>
            <span class="num d-rank__v">{{ compact(p.v, 'tokens') }}</span>
            <span class="num d-rank__s">{{ share(p.v, modelRow.total_tokens) }}</span>
            <span class="d-rank__bar"><i :style="{ width: barW(p.v, modelRow.total_tokens) }"></i></span>
          </div>
        </div>
        <p v-else class="d-empty">{{ t('admin.insight.dash.drawer.noRows') }}</p>
      </div>
      <div v-else class="dsec">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.insight.dash.drawer.topBy', { sort: sortLabel, n: contrib?.length ?? 0 }) }}</span>
          <span class="dsec__read">{{ t('admin.insight.dash.drawer.shareOfModel') }} <b class="num">{{ contribShare }}</b></span>
        </div>
        <p v-if="busy" class="d-empty" role="status">{{ t('admin.insight.usage.kpi.loading') }}</p>
        <p v-else-if="failed" class="d-empty">{{ t('admin.insight.loadFailed') }}</p>
        <p v-else-if="!contrib?.length" class="d-empty">{{ t('admin.insight.dash.drawer.noRows') }}</p>
        <!-- Round 18 (G1): one field per column — the email, then requests, Token and charged each in a column of its own
             under a label (the sorted one in the first ink), the share; the bar under them. -->
        <div v-else class="d-rank d-rank--cols d-rank--rk" :style="{ '--c': m.color, '--d-cols': colsOf(true, FIG_COLS.length, true) }" data-testid="dash-model-users">
          <div class="d-rank__head" aria-hidden="true">
            <span></span><span>{{ t('common.email') }}</span>
            <span v-for="c in FIG_COLS" :key="c.id" class="d-rank__c" :data-on="c.id === d.S.metric || undefined">{{ c.label() }}</span><span></span>
          </div>
          <button v-for="(u, i) in contrib" :key="u.user_id" type="button" class="d-rank__row is-link" @click="emit('go-usage', u.user_id)">
            <span class="num d-rank__rk" :data-rank="i < 3 ? i + 1 : undefined">{{ pad2(i + 1) }}</span>
            <span class="d-rank__nm"><template v-for="(seg, j) in nameBreaks(u.email || `#${u.user_id}`)" :key="j"><wbr v-if="j" />{{ seg }}</template></span>
            <span v-for="c in FIG_COLS" :key="c.id" class="num d-rank__c" :data-on="c.id === d.S.metric || undefined">{{ c.of(u) }}</span>
            <span class="num d-rank__s">{{ share(u[m.field], modelRow?.[m.field]) }}</span>
            <span class="d-rank__bar"><i :style="{ width: barW(u[m.field], modelRow?.[m.field]) }"></i></span>
          </button>
        </div>
      </div>
    </template>

    <!-- user: trend, models, groups -->
    <template v-else-if="kind === 'user'">
      <p v-if="busy" class="d-empty dsec" role="status">{{ t('admin.insight.usage.kpi.loading') }}</p>
      <p v-else-if="failed" class="d-empty dsec">{{ t('admin.insight.loadFailed') }}</p>
      <template v-else-if="userSnap">
        <div v-if="tab === 'trend'" class="dsec">
          <div class="dsec__head">
            <UiSegmented v-model="userMetric" :options="userMetricOptions" size="sm" :aria-label="t('admin.insight.dash.drawer.trend')" />
            <span class="dsec__read dash-dread">
              <template v-if="userReadIdx >= 0">
                <span class="num">{{ userLabels.full[userReadIdx] }}</span>
                <b class="num" :style="{ color: METRICS[userMetric].ink }">{{ userReadValue }}</b>
              </template>
            </span>
          </div>
          <AreaChart
            class="d-chart"
            :data="userTrendData"
            :mode="userChartMode"
            :height="240"
            :pad="{ l: 4, r: 58, t: 16, b: 28 }"
            @read="(i: number) => (userReadIdx = i)"
          />
        </div>
        <div v-else class="dsec">
          <div class="dsec__head">
            <span class="dsec__title">{{ t('admin.insight.dash.drawer.sortBy', { metric: metricLabel(d.S.metric) }) }}</span>
            <span class="dsec__read">{{ rangeText }}</span>
          </div>
          <p v-if="!shareRows.length" class="d-empty">{{ t('admin.insight.dash.drawer.noRows') }}</p>
          <div v-else class="d-rank d-rank--cols" :style="{ '--c': m.color, '--d-cols': colsOf(false, FIG_COLS.length, true) }" data-testid="dash-user-shares">
            <div class="d-rank__head" aria-hidden="true">
              <span>{{ tab === 'models' ? t('admin.insight.usage.dist.model') : t('admin.insight.usage.dist.group') }}</span>
              <span v-for="c in FIG_COLS" :key="c.id" class="d-rank__c" :data-on="c.id === d.S.metric || undefined">{{ c.label() }}</span><span></span>
            </div>
            <div v-for="r in shareRows" :key="r.name" class="d-rank__row">
              <span class="d-rank__nm"><template v-for="(seg, j) in nameBreaks(r.name)" :key="j"><wbr v-if="j" />{{ seg }}</template></span>
              <span v-for="c in FIG_COLS" :key="c.id" class="num d-rank__c" :data-on="c.id === d.S.metric || undefined">{{ c.of(r.r) }}</span>
              <span class="num d-rank__s">{{ share(r.v, shareTotal) }}</span>
              <span class="d-rank__bar"><i :style="{ width: barW(r.v, shareTotal) }"></i></span>
            </div>
          </div>
        </div>
      </template>
      <div class="dsec d-foot">
        <button type="button" class="btn btn-secondary" data-testid="dash-user-usage" @click="userId != null && emit('go-usage', userId)">
          {{ t('admin.insight.dash.drawer.viewUsage') }}
        </button>
      </div>
    </template>

    <!-- charged ranking -->
    <template v-else-if="kind === 'ranking'">
      <div class="dsec">
        <p v-if="!d.ranking.value" class="d-empty" :role="d.failed.ranking ? undefined : 'status'">{{ d.failed.ranking ? t('admin.insight.loadFailed') : t('admin.insight.usage.kpi.loading') }}</p>
        <!-- Round 18 (G1): the email alone in its column (the user's name is the user drawer's title); requests, Token and
             charged each in a column of its own under a label, the charged share; the bar under them. -->
        <div v-else class="d-rank d-rank--cols d-rank--rk" :style="{ '--c': 'var(--m-cost)', '--d-cols': colsOf(true, 3, true) }" data-testid="dash-ranking">
          <div class="d-rank__head" aria-hidden="true">
            <span></span><span>{{ t('common.email') }}</span>
            <span class="d-rank__c">{{ t('admin.insight.dash.drawer.requests') }}</span>
            <span class="d-rank__c">{{ t('admin.insight.dash.drawer.tokens') }}</span>
            <span class="d-rank__c" data-on>{{ t('admin.insight.dash.drawer.actual') }}</span><span></span>
          </div>
          <button v-for="(u, i) in d.ranking.value.ranking" :key="u.user_id" type="button" class="d-rank__row is-link" data-testid="dash-ranking-row" @click="emit('go-usage', u.user_id)">
            <span class="num d-rank__rk" :data-rank="i < 3 ? i + 1 : undefined">{{ pad2(i + 1) }}</span>
            <span class="d-rank__nm"><template v-for="(seg, j) in nameBreaks(u.email || `#${u.user_id}`)" :key="j"><wbr v-if="j" />{{ seg }}</template></span>
            <span class="num d-rank__c">{{ full(u.requests, 'requests') }}</span>
            <span class="num d-rank__c">{{ compact(u.tokens, 'tokens') }}</span>
            <span class="num d-rank__c" data-on>{{ full(u.actual_cost, 'money') }}</span>
            <span class="num d-rank__s">{{ share(u.actual_cost, d.ranking.value.total_actual_cost) }}</span>
            <span class="d-rank__bar"><i :style="{ width: barW(u.actual_cost, d.ranking.value.total_actual_cost) }"></i></span>
          </button>
          <div v-if="rankingOther" class="d-rank__row">
            <span class="num d-rank__rk"></span>
            <span class="d-rank__nm">{{ t('admin.insight.dash.drawer.others') }}</span>
            <span class="num d-rank__c">{{ full(rankingOther.requests, 'requests') }}</span>
            <span class="num d-rank__c">{{ compact(rankingOther.tokens, 'tokens') }}</span>
            <span class="num d-rank__c" data-on>{{ full(rankingOther.cost, 'money') }}</span>
            <span class="num d-rank__s">{{ share(rankingOther.cost, d.ranking.value.total_actual_cost) }}</span>
            <span class="d-rank__bar"><i :style="{ width: barW(rankingOther.cost, d.ranking.value.total_actual_cost) }"></i></span>
          </div>
        </div>
      </div>
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/*
 * The dashboard's drawers (prototype pages/dashboard.js §抽屉): a model (the users behind it, sorted by the selected
 * metric's sort_by, and its Token mix), a user (their trend, models and groups from a snapshot with their user_id, and
 * the way to their usage records) and the charged ranking (users-ranking with its "others" row). Previous / next walk
 * the list the drawer was opened from.
 */
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { AreaChart, type AreaChartData, type MorphMode } from '@/components/viz'
import { adminAPI } from '@/api/admin'
import { getUserBreakdown, type DashboardSnapshotV2Response } from '@/api/admin/dashboard'
import type { UserBreakdownItem } from '@/types'
import type { DashboardModel, ModelSource } from './useDashboard'
import { METRICS, METRIC_ORDER, axisFormat, compact, colsOf, full, nameBreaks, share, sumOf, type InsightMetric } from '@/components/admin/insight/insightFormat'
import { buildSlots, slotLabels } from '@/components/admin/insight/insightTime'

const props = defineProps<{ d: DashboardModel; rangeText: string }>()
const emit = defineEmits<{
  (e: 'open-model', id: string | null): void
  (e: 'open-user', id: number | null): void
  (e: 'go-usage', userId: number): void
}>()

const { t, locale } = useI18n()
const kind = ref<'model' | 'user' | 'ranking' | null>(null)
const tab = ref('users')
const modelKey = ref<{ model: string; source: ModelSource } | null>(null)
const userId = ref<number | null>(null)
const busy = ref(false)
const failed = ref(false)
const contrib = shallowRef<UserBreakdownItem[] | null>(null)
const userSnap = shallowRef<DashboardSnapshotV2Response | null>(null)
let seq = 0

const m = computed(() => METRICS[props.d.S.metric])
const pad2 = (n: number) => String(n).padStart(2, '0')
const metricLabel = (id: InsightMetric) => (id === 'cost' ? t('admin.insight.metric.actual') : t(`admin.insight.metric.${id}`))
const sortLabel = computed(() => metricLabel(props.d.S.metric))
const barW = (v: number | null | undefined, whole: number | null | undefined) =>
  v != null && whole && whole > 0 ? `${Math.max(0.5, Math.min(100, (v / whole) * 100)).toFixed(2)}%` : '0%'
type Figures = { requests: number; total_tokens: number; actual_cost: number }
/** The figure columns of the drawers' lists (round 18, G1): requests, Token, charged, each under its label. */
const FIG_COLS: { id: InsightMetric; label: () => string; of: (x: Figures) => string }[] = [
  { id: 'requests', label: () => t('admin.insight.dash.drawer.requests'), of: (x) => full(x.requests, 'requests') },
  { id: 'tokens', label: () => t('admin.insight.dash.drawer.tokens'), of: (x) => compact(x.total_tokens, 'tokens') },
  { id: 'cost', label: () => t('admin.insight.dash.drawer.actual'), of: (x) => full(x.actual_cost, 'money') }
]

/* ---------------- model ---------------- */
const modelRow = computed(() => {
  const k = modelKey.value
  return k ? ((props.d.models[k.source] ?? []).find((x) => x.model === k.model) ?? null) : null
})
const mixParts = computed(() => {
  const x = modelRow.value
  if (!x) return []
  return [
    { k: t('admin.insight.read.input'), v: x.input_tokens },
    { k: t('admin.insight.read.output'), v: x.output_tokens },
    { k: t('admin.insight.read.cacheRead'), v: x.cache_read_tokens },
    { k: t('admin.insight.read.cacheWrite'), v: x.cache_creation_tokens }
  ]
})
const contribShare = computed(() => share(sumOf(contrib.value, (u) => u[m.value.field]), modelRow.value?.[m.value.field]))

async function loadContrib() {
  const k = modelKey.value
  if (!k) return
  const s = ++seq
  busy.value = true
  failed.value = false
  contrib.value = null
  try {
    const r = await getUserBreakdown({
      start_date: props.d.span.value.start,
      end_date: props.d.span.value.end,
      model: k.model,
      model_source: k.source,
      sort_by: m.value.sortBy,
      limit: 50
    })
    if (s === seq) contrib.value = r.users ?? []
  } catch {
    if (s === seq) failed.value = true
  } finally {
    if (s === seq) busy.value = false
  }
}

/* ---------------- user ---------------- */
const userMetric = ref<InsightMetric>('tokens')
const userMetricOptions = computed(() => METRIC_ORDER.map((id) => ({ value: id, label: metricLabel(id) })))
const userChartMode = ref<MorphMode>('none')
const userReadIdx = ref(-1)
const userView = computed(() =>
  buildSlots(userSnap.value?.trend ?? [], { range: props.d.S.range, span: props.d.span.value, gran: props.d.gran.value, now: props.d.now.value })
)
const userLabels = computed(() => slotLabels(userView.value, locale.value))
const userTrendData = computed<AreaChartData>(() => {
  const v = userView.value
  const def = METRICS[userMetric.value]
  return {
    values: v.live.map((r) => (r ? (r[def.field] ?? null) : null)),
    slots: v.times.length,
    times: v.times,
    bucketMs: v.bucketMs,
    labels: userLabels.value.full,
    tickLabels: userLabels.value.ticks,
    unit: v.gran,
    maxTicks: 8,
    color: def.color,
    partial: v.partial,
    limit: v.limit,
    pin: v.pin,
    fmtY: axisFormat(def.kind),
    fmtChip: (x: number) => compact(x, def.kind),
    ariaLabel: t('admin.insight.dash.drawer.trend')
  }
})
const userReadValue = computed(() => {
  const r = userView.value.live[userReadIdx.value]
  const def = METRICS[userMetric.value]
  return r ? full(r[def.field], def.kind) : t('admin.insight.read.noData')
})
watch(userMetric, () => {
  userChartMode.value = 'morph'
})
const shareRows = computed(() => {
  const s = userSnap.value
  const f = m.value.field
  if (!s) return []
  const rows =
    tab.value === 'models'
      ? (s.models ?? []).map((x) => ({ name: x.model, v: x[f], r: x }))
      : (s.groups ?? []).map((x) => ({ name: x.group_name || `#${x.group_id}`, v: x[f], r: x }))
  return rows
    .sort((a, b) => (b.v ?? 0) - (a.v ?? 0))
    .map((x) => ({ name: x.name, v: x.v, r: x.r as Figures }))
})
const shareTotal = computed(() => sumOf(shareRows.value, (r) => r.v))

async function loadUser() {
  const id = userId.value
  if (id == null) return
  const s = ++seq
  busy.value = true
  failed.value = false
  userSnap.value = null
  userChartMode.value = 'none'
  try {
    const r = await adminAPI.dashboard.getSnapshotV2({
      start_date: props.d.span.value.start,
      end_date: props.d.span.value.end,
      granularity: props.d.gran.value,
      user_id: id,
      include_stats: false,
      include_trend: true,
      include_model_stats: true,
      include_group_stats: true,
      include_users_trend: false
    })
    if (s === seq) userSnap.value = r
  } catch {
    if (s === seq) failed.value = true
  } finally {
    if (s === seq) busy.value = false
  }
}
const userTop = computed(() => props.d.top.value.users.find((u) => u.id === userId.value) ?? null)

/* ---------------- ranking ---------------- */
const rankingOther = computed(() => {
  const r = props.d.ranking.value
  if (!r) return null
  const cost = r.total_actual_cost - (sumOf(r.ranking, (u) => u.actual_cost) ?? 0)
  const requests = r.total_requests - (sumOf(r.ranking, (u) => u.requests) ?? 0)
  const tokens = r.total_tokens - (sumOf(r.ranking, (u) => u.tokens) ?? 0)
  return cost > 0.000_001 || requests > 0 ? { cost: Math.max(0, cost), requests: Math.max(0, requests), tokens: Math.max(0, tokens) } : null
})

/* ---------------- shared frame ---------------- */
const title = computed(() => {
  if (kind.value === 'model') return modelKey.value?.model ?? ''
  if (kind.value === 'user') return userTop.value?.name ?? props.d.names.value.get(userId.value ?? -1) ?? t('admin.insight.dash.drawer.userId', { id: userId.value })
  if (kind.value === 'ranking') return t('admin.insight.dash.drawer.rankingTitle')
  return ''
})
const sub = computed(() => {
  if (kind.value === 'model') {
    const src = modelKey.value?.source ?? 'requested'
    return `${t(`admin.insight.dash.models.${src}`)} · ${props.rangeText}`
  }
  if (kind.value === 'user') {
    const email = userTop.value?.email
    return [email, t('admin.insight.dash.drawer.userId', { id: userId.value }), props.rangeText].filter(Boolean).join(' · ')
  }
  if (kind.value === 'ranking') return t('admin.insight.dash.drawer.rankingSub', { n: props.d.ranking.value?.ranking.length ?? 0, range: props.rangeText })
  return undefined
})
const tabs = computed(() => {
  if (kind.value === 'model') return [{ value: 'users', label: t('admin.insight.dash.drawer.users') }, { value: 'mix', label: t('admin.insight.dash.drawer.mix') }]
  if (kind.value === 'user')
    return [
      { value: 'trend', label: t('admin.insight.dash.drawer.trend') },
      { value: 'models', label: t('admin.insight.dash.drawer.models') },
      { value: 'groups', label: t('admin.insight.dash.drawer.groups') }
    ]
  return []
})
const headerKv = computed(() => {
  if (kind.value === 'model' && modelRow.value) {
    const x = modelRow.value
    return [
      { k: t('admin.insight.dash.drawer.requests'), v: full(x.requests, 'requests') },
      { k: t('admin.insight.dash.drawer.tokens'), v: compact(x.total_tokens, 'tokens') },
      { k: t('admin.insight.metric.cost'), v: full(x.actual_cost, 'money') },
      { k: t('admin.insight.dash.drawer.accountCost'), v: full(x.account_cost, 'money') }
    ]
  }
  if (kind.value === 'user' && userSnap.value) {
    const tr = userSnap.value.trend ?? []
    return [
      { k: t('admin.insight.dash.drawer.requests'), v: full(sumOf(tr, (r) => r.requests), 'requests') },
      { k: t('admin.insight.dash.drawer.tokens'), v: compact(sumOf(tr, (r) => r.total_tokens), 'tokens') },
      { k: t('admin.insight.dash.drawer.actual'), v: full(sumOf(tr, (r) => r.actual_cost), 'money') },
      { k: t('admin.insight.dash.drawer.standard'), v: full(sumOf(tr, (r) => r.cost), 'money') }
    ]
  }
  return []
})
const navList = computed<Array<string | number>>(() => {
  if (kind.value === 'model') {
    const f = m.value.field
    return (props.d.models[modelKey.value?.source ?? 'requested'] ?? []).slice().sort((a, b) => (b[f] ?? 0) - (a[f] ?? 0)).map((x) => x.model)
  }
  if (kind.value === 'user') return props.d.top.value.users.map((u) => u.id)
  return []
})
const navIndex = computed(() => {
  if (kind.value === 'model') return navList.value.indexOf(modelKey.value?.model ?? '')
  if (kind.value === 'user') return navList.value.indexOf(userId.value ?? -1)
  return -1
})
function step(dir: -1 | 1) {
  const next = navList.value[navIndex.value + dir]
  if (next == null) return
  if (kind.value === 'model' && modelKey.value) openModel(String(next), modelKey.value.source)
  else if (kind.value === 'user') openUser(Number(next))
}

let opener: HTMLElement | null = null
function close() {
  kind.value = null
  emit('open-model', null)
  emit('open-user', null)
  void nextTick(() => opener?.focus?.({ preventScroll: true }))
}

function openModel(model: string, source: ModelSource) {
  opener = (document.activeElement as HTMLElement) ?? null
  kind.value = 'model'
  if (tab.value !== 'users' && tab.value !== 'mix') tab.value = 'users'
  modelKey.value = { model, source }
  emit('open-model', source === props.d.S.source ? model : null)
  emit('open-user', null)
  void loadContrib()
}
function openUser(id: number, from?: HTMLElement) {
  opener = from ?? (document.activeElement as HTMLElement) ?? null
  kind.value = 'user'
  if (!['trend', 'models', 'groups'].includes(tab.value)) tab.value = 'trend'
  userId.value = id
  userMetric.value = props.d.S.metric
  userReadIdx.value = -1
  emit('open-user', id)
  emit('open-model', null)
  void loadUser()
}
function openRanking(from?: HTMLElement) {
  opener = from ?? null
  kind.value = 'ranking'
  emit('open-model', null)
  emit('open-user', null)
  if (!props.d.ranking.value) void props.d.loadRanking()
}

// The metric changed while a model drawer is open: its users are re-read with the metric's sort_by.
watch(
  () => props.d.S.metric,
  () => {
    if (kind.value === 'model') void loadContrib()
  }
)
// The range changed: an open drawer would show another range's data; close it.
watch(
  () => [props.d.span.value.start, props.d.span.value.end, props.d.gran.value],
  () => {
    if (kind.value) close()
  }
)

defineExpose({ openModel, openUser, openRanking })
</script>

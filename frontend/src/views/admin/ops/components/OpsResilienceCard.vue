<template>
  <section class="ops-cell ops-res" :aria-label="t('admin.resilience.panel.title')" data-testid="ops-resilience-card" data-od-id="ops-resilience">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('admin.resilience.panel.title') }}</h2>
      <div class="cell-head__read ops-read" data-testid="resilience-totals">
        <span v-for="m in headTotals" :key="m.name">{{ metricLabel(m.name) }} <b class="num">{{ fmtInt(m.count) }}</b></span>
      </div>
      <span class="cell-head__spacer"></span>
      <UiSegmented v-model="windowValue" :options="windowOptions" size="sm" :aria-label="t('admin.resilience.panel.window')" data-od-id="ops-resilience-window" />
    </header>
    <div class="ops-res__tagline">
      <span class="scope-tag">{{ scopeTag }}</span>
      <button type="button" class="ops-link" data-od-id="ops-resilience-all" @click="openDrawer(null, 'counts')">{{ t('admin.ops.board.res.allCounts') }}</button>
      <button type="button" class="ops-link" data-od-id="ops-resilience-explain" @click="openDrawer(null, 'explain')">{{ t('admin.resilience.explain.title') }}</button>
    </div>

    <div class="ops-res__body">
      <p v-if="statsError" role="alert" class="ops-empty ops-empty--err">{{ statsError }}</p>
      <p v-else-if="!counters.length && !loading" class="ops-empty" data-testid="resilience-empty">{{ t('admin.resilience.panel.empty') }}</p>
      <p v-else-if="!rows.length && !loading" class="ops-empty">{{ t('admin.ops.board.res.noneInScope') }}</p>
      <!-- Round 18: the group and its platform in columns of their own (G1); every column as wide as its content, the
           room left after the gaps at the row's end (G2); a counter's column is headed by its short name (the full name
           and what it means in the tip) and its figures right-aligned under it (G3). -->
      <div v-else ref="tableBox" class="ops-res__box">
        <table class="ops-res__grid ops-tbl--fit" data-testid="resilience-matrix">
          <thead>
            <tr>
              <th scope="col" class="ops-res__h">{{ t('admin.resilience.panel.group') }}</th>
              <th scope="col" class="ops-res__h">{{ t('admin.ops.board.filter.platform') }}</th>
              <th v-for="c in cols" :key="c" scope="col" class="ops-res__h is-num" :aria-label="metricLabel(c)" v-tip="metricTip(c)" tabindex="0">{{ metricShort(c) }}</th>
              <th class="ops-fill" aria-hidden="true"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in rows" :key="r.id" class="ops-res__tr" tabindex="0" :data-od-id="`ops-resilience-group-${r.id}`" @click="openDrawer(r.id, 'counts')" @keydown.enter="openDrawer(r.id, 'counts')">
              <th scope="row" class="ops-res__nm"><span class="ops-wrap" style="--ops-wrap: 150px"><BreakText :text="r.name" kind="name" /></span></th>
              <td class="ops-res__pf" :class="{ 'ops-dim': !r.platform }">{{ platformName(r.platform) || NO }}</td>
              <td v-for="c in cols" :key="c" class="ops-res__v">
                <span class="num">{{ fmtInt(r.v[c] ?? 0) }}</span>
                <HBar :value="r.v[c] ? Math.max(2, (r.v[c] / colMax[c]) * 100) : 0" :tone="TONE[c] ?? 'neutral'" />
              </td>
              <td class="ops-fill" aria-hidden="true"></td>
            </tr>
          </tbody>
        </table>
      </div>
      <button v-if="restCols > 0" type="button" class="ops-conc__more" data-od-id="ops-resilience-rest" @click="openDrawer(null, 'counts')">
        {{ t('admin.ops.board.res.restMetrics', { n: restCols }) }}
      </button>
    </div>

    <OpsResilienceDrawer
      v-model:open="drawer.open"
      v-model:tab="drawer.tab"
      :group-id="drawer.group"
      :counters="counters"
      :groups="groups"
      :window-text="windowText"
      :metric-label="metricLabel"
      :metric-hint="metricHint"
    />
  </section>
</template>

<script setup lang="ts">
/*
 * Gateway resilience (prototype pages/ops.js §res): the in-process counters of this instance for its own window
 * (5 / 30 / 60 min), groups as rows (busiest first) and the counters as columns, undelivered and fast-fail first; each
 * column's bars scale to its own largest value. Rows follow the board's platform / group filter. Columns beyond the
 * first five fold into the drawer, which also lists every raw row (counter · group · account · breakdown · count) and
 * runs the selection explain for a group.
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { HBar } from '@/components/viz'
import OpsResilienceDrawer, { type ResilienceTab } from './OpsResilienceDrawer.vue'
import { adminAPI } from '@/api/admin'
import type { ResilienceMetricRow, ResilienceStats } from '@/api/admin/resilience'
import { extractApiErrorMessage } from '@/utils/apiError'
import BreakText from '@/components/common/BreakText.vue'
import { vTip } from '@/utils/tip'
import { NO, fmtInt } from '../utils/opsBoard'
import { platformName } from '../utils/opsNames'
import { useOpsTableFit } from '../utils/opsTableFit'
import type { OpsGroupOption } from './OpsFilterPopover.vue'

const props = withDefaults(
  defineProps<{ refreshToken: number; platform?: string; groupId?: number | null; groups?: OpsGroupOption[] }>(),
  { platform: '', groupId: null, groups: () => [] }
)

const { t, te } = useI18n()
const MAX_COLS = 5
const FIRST = ['undelivered', 'fast_fail']
const TONE: Record<string, 'err' | 'warn'> = { undelivered: 'err', fast_fail: 'warn' }

// The counters cover at most the last hour (in-process buckets).
const windowValue = ref<'5m' | '30m' | '1h'>('1h')
const windowOptions = [
  { value: '5m' as const, label: '5m' },
  { value: '30m' as const, label: '30m' },
  { value: '1h' as const, label: '1h' }
]
const loading = ref(false)
const stats = ref<ResilienceStats | null>(null)
const statsError = ref('')
const counters = computed<ResilienceMetricRow[]>(() => stats.value?.counters ?? [])

const groupInfo = (id: number | null | undefined) => (id ? props.groups.find((g) => g.id === id) ?? null : null)
const inScope = (gid: number | null | undefined) => {
  if (props.groupId != null) return gid === props.groupId
  if (props.platform) return groupInfo(gid)?.platform === props.platform
  return true
}

const totalsByName = computed(() => {
  const sum = new Map<string, number>()
  for (const row of counters.value) if (inScope(row.group_id)) sum.set(row.name, (sum.get(row.name) ?? 0) + row.count)
  return sum
})
const orderedNames = computed(() =>
  [...totalsByName.value.entries()]
    .sort((a, b) => {
      const fa = FIRST.indexOf(a[0])
      const fb = FIRST.indexOf(b[0])
      if (fa !== fb) return (fa < 0 ? 99 : fa) - (fb < 0 ? 99 : fb)
      return b[1] - a[1]
    })
    .map(([name]) => name)
)
const cols = computed(() => orderedNames.value.slice(0, MAX_COLS))
const restCols = computed(() => Math.max(0, orderedNames.value.length - MAX_COLS))
const headTotals = computed(() => orderedNames.value.slice(0, 3).map((name) => ({ name, count: totalsByName.value.get(name) ?? 0 })))

const rows = computed(() => {
  const by = new Map<number, { id: number; name: string; platform: string; v: Record<string, number>; sum: number }>()
  for (const c of counters.value) {
    const gid = c.group_id ?? 0
    if (!inScope(gid)) continue
    let g = by.get(gid)
    if (!g) {
      const info = groupInfo(gid)
      g = { id: gid, name: info?.name ?? (gid ? `#${gid}` : t('admin.ops.board.res.noGroup')), platform: info?.platform ?? '', v: {}, sum: 0 }
      by.set(gid, g)
    }
    g.v[c.name] = (g.v[c.name] ?? 0) + c.count
    g.sum += c.count
  }
  return [...by.values()].sort((a, b) => b.sum - a.sum || a.id - b.id)
})
const tableBox = ref<HTMLElement | null>(null)
useOpsTableFit(tableBox, [rows, cols])
const colMax = computed(() => {
  const m: Record<string, number> = {}
  for (const c of cols.value) m[c] = Math.max(1, ...rows.value.map((r) => r.v[c] ?? 0))
  return m
})

const windowText = computed(() => {
  const s = stats.value?.window_seconds
  if (!s) return t(`admin.ops.board.win.${windowValue.value}`)
  return s % 3600 === 0 ? t('admin.ops.board.lastHours', { n: s / 3600 }) : t('admin.ops.board.lastMinutes', { n: Math.round(s / 60) })
})
const scopeTag = computed(() => {
  const scope = stats.value?.scope
  const scopeName = scope === 'instance' ? t('admin.ops.board.res.instance') : scope === 'cluster' ? t('admin.ops.board.res.cluster') : scope || ''
  const filter =
    props.groupId != null ? groupInfo(props.groupId)?.name ?? `#${props.groupId}` : props.platform ? platformName(props.platform) : t('admin.ops.board.allGroups')
  return [scopeName, windowText.value, filter].filter(Boolean).join(' · ')
})

function metricLabel(name: string): string {
  const key = `admin.resilience.panel.metrics.${name}`
  return te(key) ? t(key) : name
}
/** A column's header: the counter's short name (a long one made a header many lines tall over a few digits). */
function metricShort(name: string): string {
  const key = `admin.resilience.panel.metricShort.${name}`
  return te(key) ? t(key) : metricLabel(name)
}
/** The header's tip: the full name, and what it does not say on its own. */
function metricTip(name: string): string {
  const hint = metricHint(name)
  return hint ? `${metricLabel(name)}\n${hint}` : metricLabel(name)
}
/** What a counter does not say on its own (session_rebind is the request's avoidance, not a committed switch). */
function metricHint(name: string): string | undefined {
  const key = `admin.resilience.panel.metricHints.${name}`
  return te(key) ? t(key) : undefined
}

const drawer = reactive<{ open: boolean; tab: ResilienceTab; group: number | null }>({ open: false, tab: 'counts', group: null })
function openDrawer(group: number | null, tab: ResilienceTab) {
  drawer.group = group
  drawer.tab = tab
  drawer.open = true
}

/** Only the newest read commits (a window change while a refresh is out must not be overwritten by it). */
let statsSeq = 0
async function loadStats() {
  const seq = ++statsSeq
  statsError.value = ''
  loading.value = true
  try {
    const next = await adminAPI.resilience.stats(windowValue.value)
    if (seq !== statsSeq) return
    stats.value = next
  } catch (cause) {
    if (seq !== statsSeq) return
    statsError.value = extractApiErrorMessage(cause, t('admin.resilience.panel.loadFailed'))
  } finally {
    if (seq === statsSeq) loading.value = false
  }
}

watch(windowValue, () => void loadStats())
watch(() => props.refreshToken, () => void loadStats())
onMounted(() => void loadStats())
</script>

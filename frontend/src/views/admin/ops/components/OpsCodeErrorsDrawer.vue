<template>
  <UiDrawer
    :swap-key="view"
    :open="open"
    :title="title"
    :sub="sub"
    :width="640"
    navigable
    :has-prev="pos > 0"
    :has-next="pos >= 0 && pos < codes.length - 1"
    :position-text="pos >= 0 ? `${pos + 1} / ${codes.length}` : undefined"
    @update:open="(v: boolean) => emit('update:open', v)"
    @prev="emit('update:code', codes[pos - 1])"
    @next="emit('update:code', codes[pos + 1])"
  >
    <template v-if="dist" #header>
      <dl class="dkv ops-dkv4" style="--dkv-cols: 4">
        <div><dt>{{ t('admin.ops.board.drawer.distTotal') }}</dt><dd class="num">{{ fmtInt(dist.total) }}</dd></div>
        <div><dt>{{ t('admin.ops.board.drawer.distSla') }}</dt><dd class="num">{{ fmtInt(dist.sla) }}</dd></div>
        <div><dt>{{ t('admin.ops.board.drawer.distBiz') }}</dt><dd class="num">{{ fmtInt(dist.business_limited) }}</dd></div>
        <div><dt>{{ t('admin.ops.board.drawer.distShare') }}</dt><dd class="num">{{ fmtShare(distTotal ? dist.total / distTotal : null) }}</dd></div>
      </dl>
    </template>
    <template #tabs>
      <UiSegmented v-model="view" :options="viewOptions" size="sm" :aria-label="title" data-od-id="ops-code-errors-tabs" />
    </template>

    <div class="dsec">
      <div class="dsec__head">
        <span class="dsec__title ops-q">{{ condText }}</span>
        <span v-if="page && page.items.length" class="dsec__read ops-dread"><b class="num">{{ rangeText }}</b> / {{ fmtInt(page.total) }}</span>
      </div>
      <p v-if="loading && !page" class="ops-empty">{{ t('common.loading') }}</p>
      <p v-else-if="failed" class="ops-empty ops-empty--err">{{ t('admin.ops.board.loadFailed') }}</p>
      <p v-else-if="page && !page.items.length" class="ops-empty">{{ t('admin.ops.board.drawer.noneOfKind') }}</p>
      <div v-else-if="page" class="ops-erl" :class="{ 'is-loading': loading }">
        <button v-for="r in page.items" :key="r.id" type="button" class="ops-er" :data-od-id="`ops-code-error-${r.id}`" @click="emit('openError', r.id)">
          <span class="ops-er__t num">{{ hms(r.created_at) }}</span>
          <span class="ops-er__m"><BreakText :text="r.requested_model || r.model || NO" kind="slug" /></span>
          <span class="ops-er__own">{{ ownerText(r.error_owner) }}</span>
          <span class="ops-er__msg">{{ r.message || NO }}</span>
          <!-- Round 18 (G1): each attribute under its own name (the old tail strung e-mail · path · stream · account
               unnamed, and the group and platform after the model). -->
          <span class="ops-er__meta">
            <span v-if="r.group_name" class="ops-er__f" data-f="group"><span class="ops-er__k">{{ t('admin.ops.board.filter.group') }}</span><BreakText :text="r.group_name" kind="name" /></span>
            <span v-if="r.platform" class="ops-er__f" data-f="platform"><span class="ops-er__k">{{ t('admin.ops.board.filter.platform') }}</span>{{ platformName(r.platform) }}</span>
            <span v-if="r.user_email" class="ops-er__f" data-f="user"><span class="ops-er__k">{{ t('admin.resilience.undelivered.user') }}</span><BreakText :text="r.user_email" kind="email" /></span>
            <span v-if="r.account_name" class="ops-er__f" data-f="account"><span class="ops-er__k">{{ t('admin.resilience.panel.account') }}</span><BreakText :text="r.account_name" kind="slug" /></span>
            <span v-if="r.request_path" class="ops-er__f" data-f="path"><span class="ops-er__k">{{ t('admin.ops.systemLogs.columns.path') }}</span><span class="ops-mono"><BreakText :text="r.request_path" kind="path" /></span></span>
            <span class="ops-er__f" data-f="stream">{{ r.stream ? t('admin.ops.board.stream') : t('admin.ops.board.nonStream') }}</span>
          </span>
        </button>
      </div>
    </div>
    <nav v-if="page && page.pages > 1" class="pager" :aria-label="t('admin.ops.board.pager')">
      <span class="pager__sum">{{ t('admin.ops.board.pageOf', { p: page.page, n: page.pages }) }}</span>
      <span class="pager__sp"></span>
      <span class="pager__nav">
        <button type="button" class="pg pg--icon" :disabled="page.page <= 1 || loading" :aria-label="t('pagination.previous')" @click="go(page.page - 1)"><Icon name="chevronLeft" size="sm" /></button>
        <button type="button" class="pg pg--icon" :disabled="page.page >= page.pages || loading" :aria-label="t('pagination.next')" @click="go(page.page + 1)"><Icon name="chevronRight" size="sm" /></button>
      </span>
    </nav>
  </UiDrawer>
</template>

<script setup lang="ts">
/*
 * One status code's error requests (prototype drawer "errors"): the distribution's counts for that code in the header
 * (named "distribution" — the lists below are separate queries and may differ), then All / SLA / Business-limited
 * (view=all / errors / excluded) for the same window, platform and group. Each tab carries its own query's total.
 * A row opens the existing error detail (evidence, related attempts, mark resolved). J / K walk the ranked codes.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import Icon from '@/components/icons/Icon.vue'
import BreakText from '@/components/common/BreakText.vue'
import { opsAPI, type OpsErrorDistributionResponse, type OpsErrorListView, type OpsErrorLogsResponse } from '@/api/admin/ops'
import { NO, fmtInt, fmtShare, hms } from '../utils/opsBoard'
import { NAMED_CODES, platformName } from '../utils/opsNames'

const props = defineProps<{
  open: boolean
  code: number | null
  /** The ranked codes, for J / K */
  codes: number[]
  distribution: OpsErrorDistributionResponse | null
  /** The window as the board queries it */
  window: { time_range?: string; start_time?: string; end_time?: string }
  windowText: string
  scopeText: string
  platform: string
  groupId: number | null
}>()

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'update:code', v: number): void
  (e: 'openError', id: number): void
}>()

const { t } = useI18n()
const PAGE_SIZE = 20
const VIEWS: OpsErrorListView[] = ['all', 'errors', 'excluded']
const view = ref<OpsErrorListView>('all')
const page = ref<OpsErrorLogsResponse | null>(null)
const totals = ref<Partial<Record<OpsErrorListView, number>>>({})
const loading = ref(false)
const failed = ref(false)

const pos = computed(() => (props.code == null ? -1 : props.codes.indexOf(props.code)))
const dist = computed(() => props.distribution?.items.find((x) => x.status_code === props.code) ?? null)
const distTotal = computed(() => props.distribution?.total ?? 0)
const codeName = computed(() => (props.code != null && (NAMED_CODES as readonly number[]).includes(props.code) ? t(`admin.ops.board.code.${props.code}`) : t('admin.ops.board.codes')))
const title = computed(() => (props.code == null ? '' : `${props.code} · ${codeName.value}`))
const sub = computed(() => `${props.scopeText} · ${props.windowText} · ${t('admin.ops.board.upstreamFirst')}`)
const viewName = (v: OpsErrorListView) => (v === 'all' ? t('common.all') : v === 'errors' ? 'SLA' : t('admin.ops.board.businessLimited'))
const viewOptions = computed(() =>
  VIEWS.map((v) => ({ value: v, label: totals.value[v] != null ? `${viewName(v)} ${fmtInt(totals.value[v])}` : viewName(v) }))
)
const condText = computed(() => [`status_codes ${props.code}`, viewName(view.value), props.windowText, props.scopeText].join(' · '))
const rangeText = computed(() => {
  const p = page.value
  if (!p || !p.items.length) return ''
  const a = (p.page - 1) * p.page_size + 1
  return `${a}–${a + p.items.length - 1}`
})

const OWNER: Record<string, string> = { client: 'client', provider: 'upstream', upstream: 'upstream', platform: 'platform', gateway: 'gateway' }
const ownerText = (o: string | null | undefined) => (o && OWNER[o] ? t(`admin.ops.board.owner.${OWNER[o]}`) : o || NO)

let seq = 0
function params(v: OpsErrorListView, p: number, size: number) {
  return {
    ...props.window,
    platform: props.platform || undefined,
    group_id: props.groupId ?? undefined,
    status_codes: String(props.code),
    view: v,
    page: p,
    page_size: size
  }
}

async function load(p = 1) {
  if (!props.open || props.code == null) return
  const s = ++seq
  loading.value = true
  failed.value = false
  try {
    const res = await opsAPI.listRequestErrors(params(view.value, p, PAGE_SIZE))
    if (s !== seq) return
    page.value = res
    totals.value = { ...totals.value, [view.value]: res.total }
  } catch (err) {
    if (s !== seq) return
    console.error('[OpsCodeErrorsDrawer] Failed to load errors', err)
    failed.value = true
  } finally {
    if (s === seq) loading.value = false
  }
}

/** The other tabs' totals (one row each), so every tab shows its count. */
async function loadTotals() {
  const s = seq
  const others = VIEWS.filter((v) => v !== view.value)
  const res = await Promise.allSettled(others.map((v) => opsAPI.listRequestErrors(params(v, 1, 1))))
  if (s !== seq) return
  const next = { ...totals.value }
  res.forEach((r, i) => {
    if (r.status === 'fulfilled') next[others[i]] = r.value.total
  })
  totals.value = next
}

function go(p: number) {
  void load(p)
}

watch(
  () => [props.open, props.code, props.window, props.platform, props.groupId] as const,
  ([open]) => {
    if (!open) return
    page.value = null
    totals.value = {}
    void load(1).then(loadTotals)
  },
  { immediate: true }
)
watch(view, () => {
  page.value = null
  void load(1)
})
</script>

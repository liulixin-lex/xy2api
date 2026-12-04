<template>
  <section class="ops-und" :aria-label="t('admin.resilience.undelivered.title')" data-od-id="ops-undelivered">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('admin.resilience.undelivered.title') }}</h2>
      <div class="cell-head__read ops-read">
        <span v-if="total != null"><b class="num">{{ rangeText }}</b> / <span class="num">{{ fmtInt(total) }}</span></span>
      </div>
      <span class="cell-head__spacer"></span>
      <span class="scope-tag">{{ scoped ? t('admin.ops.board.und.tagScoped') : t('admin.ops.board.und.tag') }}</span>
    </header>

    <p v-if="error" role="alert" class="ops-empty ops-empty--err">{{ error }}</p>
    <p v-else-if="!items.length && !loading" class="ops-empty" data-testid="resilience-undelivered-empty">{{ t('admin.resilience.undelivered.empty') }}</p>
    <!-- Round 18: one field a column (the model and its platform apart; G1), every column as wide as its content and the
         room left after the gaps at the row's end (G2); an endpoint breaks only after '/' and ':', a group name never
         inside a word or bracket (G4). -->
    <div v-else ref="tableBox" class="ops-tbl-wrap">
      <table class="ops-tbl ops-tbl--fit ops-und__tbl" data-testid="resilience-undelivered-table">
        <thead>
          <tr>
            <th scope="col" data-col="t">{{ t('admin.resilience.undelivered.time') }}</th>
            <th scope="col" data-col="model">{{ t('admin.resilience.undelivered.model') }}</th>
            <th scope="col" data-col="platform">{{ t('admin.ops.board.filter.platform') }}</th>
            <th scope="col" data-col="group">{{ t('admin.resilience.panel.group') }}</th>
            <th scope="col" data-col="ep">{{ t('admin.resilience.undelivered.endpoint') }}</th>
            <th scope="col" data-col="stage">{{ t('admin.resilience.undelivered.stage') }}</th>
            <th scope="col" data-col="dur" class="is-num">{{ t('admin.resilience.undelivered.duration') }}</th>
            <th scope="col" data-col="bill">{{ t('admin.ops.board.und.billing') }}</th>
            <th scope="col" data-col="user" class="is-num">{{ t('admin.resilience.undelivered.user') }}</th>
            <th class="ops-fill" aria-hidden="true"></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="r in items"
            :key="r.id"
            tabindex="0"
            :class="{ 'is-active': drawerOpen && active === r.id }"
            :data-od-id="`ops-undelivered-${r.id}`"
            @click="openRow(r.id)"
            @keydown.enter="openRow(r.id)"
          >
            <td data-col="t" class="num">{{ mdhms(r.created_at) }}</td>
            <td data-col="model"><span class="ops-wrap" style="--ops-wrap: 200px"><BreakText :text="r.model || NO" kind="slug" /></span></td>
            <td data-col="platform" :class="{ 'ops-dim': !r.platform }">{{ platformName(r.platform) || NO }}</td>
            <td data-col="group"><span class="ops-wrap" style="--ops-wrap: 150px"><BreakText :text="groupLabel(r.group_id)" kind="name" /></span></td>
            <td data-col="ep" class="ops-mono"><span class="ops-wrap" style="--ops-wrap: 240px"><BreakText :text="r.inbound_endpoint || NO" kind="path" /></span></td>
            <td data-col="stage"><span class="status" data-tone="warn"><i class="status__dot"></i><span>{{ stageLabel(r.disconnect_stage) }}</span></span></td>
            <td data-col="dur" class="num is-num">{{ fmtDur(r.duration_ms) }}</td>
            <td data-col="bill" :class="r.billed ? 'is-billed' : 'ops-dim'">{{ r.billed ? t('admin.resilience.undelivered.billed') : t('admin.resilience.undelivered.notBilled') }}</td>
            <td data-col="user" class="num is-num">{{ r.user_id ? `#${r.user_id}` : NO }}</td>
            <td class="ops-fill" aria-hidden="true"></td>
          </tr>
        </tbody>
      </table>
    </div>
    <nav v-if="pages > 1" class="pager" :aria-label="t('admin.ops.board.pager')">
      <span class="pager__sum">{{ t('admin.ops.board.pageOf', { p: page, n: pages }) }}</span>
      <span class="pager__sp"></span>
      <span class="pager__nav">
        <button type="button" class="pg pg--icon" :disabled="loading || page <= 1" :aria-label="t('pagination.previous')" @click="goPage(page - 1)"><Icon name="chevronLeft" size="sm" /></button>
        <button type="button" class="pg pg--icon" :disabled="loading || page >= pages" :aria-label="t('pagination.next')" @click="goPage(page + 1)"><Icon name="chevronRight" size="sm" /></button>
      </span>
    </nav>

    <UiDrawer
      :open="drawerOpen"
      :title="cur?.model || t('admin.resilience.undelivered.title')"
      :sub="cur ? [mdhms(cur.created_at), groupLabel(cur.group_id), platformName(cur.platform)].filter(Boolean).join(' · ') : ''"
      :width="560"
      navigable
      :has-prev="pos > 0"
      :has-next="pos >= 0 && pos < items.length - 1"
      :position-text="pos >= 0 ? `${pos + 1} / ${items.length}` : undefined"
      @update:open="(v: boolean) => (drawerOpen = v)"
      @prev="active = items[pos - 1].id"
      @next="active = items[pos + 1].id"
    >
      <template v-if="cur" #header>
        <dl class="dkv ops-dkv4" style="--dkv-cols: 4">
          <div><dt>{{ t('admin.resilience.undelivered.stage') }}</dt><dd>{{ stageLabel(cur.disconnect_stage) }}</dd></div>
          <div><dt>{{ t('admin.resilience.undelivered.duration') }}</dt><dd class="num">{{ fmtDur(cur.duration_ms) }}</dd></div>
          <div><dt>{{ t('admin.ops.board.und.billing') }}</dt><dd>{{ cur.billed ? t('admin.resilience.undelivered.billed') : t('admin.resilience.undelivered.notBilled') }}</dd></div>
          <div><dt>{{ t('admin.resilience.undelivered.cost') }}</dt><dd class="num">{{ cur.estimated_upstream_cost > 0 ? formatCostFixed(cur.estimated_upstream_cost, 6) : NO }}</dd></div>
        </dl>
      </template>
      <div v-if="cur" class="dsec">
        <dl class="ops-kv">
          <div v-for="id in idRows" :key="id.key">
            <dt>{{ id.label }}</dt>
            <dd class="ops-id">
              <span class="ops-mono">{{ id.value || NO }}</span>
              <button
                v-if="id.value"
                type="button"
                class="icon-btn"
                :aria-label="copiedId === id.value ? t('keys.copied') : t('keys.copyToClipboard')"
                :title="copiedId === id.value ? t('keys.copied') : t('keys.copyToClipboard')"
                :data-od-id="`ops-undelivered-copy-${id.key}`"
                @click="copyId(id.value)"
              >
                <Icon :name="copiedId === id.value ? 'check' : 'copy'" size="sm" />
              </button>
            </dd>
          </div>
          <div><dt>{{ t('admin.resilience.undelivered.user') }}</dt><dd class="num">{{ cur.user_id ? `#${cur.user_id}` : NO }}</dd></div>
          <div><dt>{{ t('admin.resilience.undelivered.apiKey') }}</dt><dd class="num">{{ cur.api_key_id ? `#${cur.api_key_id}` : NO }}</dd></div>
          <div><dt>{{ t('admin.resilience.panel.account') }}</dt><dd class="num">{{ cur.account_id ? `#${cur.account_id}` : NO }}</dd></div>
          <div><dt>{{ t('admin.resilience.undelivered.endpoint') }}</dt><dd class="ops-mono">{{ cur.inbound_endpoint || NO }}</dd></div>
          <div><dt>{{ t('admin.resilience.undelivered.time') }}</dt><dd class="num">{{ formatDateTime(cur.created_at) }}</dd></div>
        </dl>
      </div>
    </UiDrawer>
  </section>
</template>

<script setup lang="ts">
/*
 * Undelivered requests (prototype pages/ops.js §und): the resilience module's own paged list (all groups, newest
 * first; it does not follow the board's filter and says so). A row opens the drawer with its cost and the three
 * related ids (gateway, client, request), each copyable; J / K walk the page.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import Icon from '@/components/icons/Icon.vue'
import BreakText from '@/components/common/BreakText.vue'
import { adminAPI } from '@/api/admin'
import type { UndeliveredRequest } from '@/api/admin/resilience'
import { formatCostFixed, formatDateTime } from '@/utils/format'
import { extractApiErrorMessage } from '@/utils/apiError'
import { useClipboard } from '@/composables/useClipboard'
import { NO, fmtDur, fmtInt } from '../utils/opsBoard'
import { STAGES, platformName } from '../utils/opsNames'
import { useOpsTableFit } from '../utils/opsTableFit'
import type { OpsGroupOption } from './OpsFilterPopover.vue'

const props = withDefaults(defineProps<{ refreshToken: number; groups?: OpsGroupOption[]; scoped?: boolean }>(), { groups: () => [], scoped: false })
const { t } = useI18n()
const PAGE_SIZE = 20

const items = ref<UndeliveredRequest[]>([])
const tableBox = ref<HTMLElement | null>(null)
useOpsTableFit(tableBox, [items])
const total = ref<number | null>(null)
const pages = ref(1)
const page = ref(1)
const loading = ref(false)
const error = ref('')

const groupLabel = (id: number | null | undefined) => (id ? props.groups.find((g) => g.id === id)?.name ?? `#${id}` : NO)
const stageLabel = (s: string) => ((STAGES as readonly string[]).includes(s) ? t(`admin.resilience.undelivered.stages.${s}`) : s || NO)
/** The page the rows on screen were read for (the pager may already show the next one). */
const shownPage = ref(1)
const rangeText = computed(() => {
  if (!items.value.length) return '0'
  const a = (shownPage.value - 1) * PAGE_SIZE + 1
  return `${a}–${a + items.value.length - 1}`
})

function mdhms(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return NO
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/*
 * Each read takes a number and the page it asked for; only the newest one commits rows, the error and loading, so
 * a refresh or an earlier page answering late cannot replace the page now asked for.
 */
let loadSeq = 0
async function load() {
  const seq = ++loadSeq
  const at = page.value
  loading.value = true
  error.value = ''
  try {
    const result = await adminAPI.resilience.listUndelivered({ page: at, page_size: PAGE_SIZE })
    if (seq !== loadSeq) return
    items.value = result.items ?? []
    total.value = result.total ?? items.value.length
    pages.value = Math.max(1, result.pages ?? 1)
    shownPage.value = at
  } catch (cause) {
    if (seq !== loadSeq) return
    error.value = extractApiErrorMessage(cause, t('admin.resilience.undelivered.loadFailed'))
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function goPage(next: number) {
  page.value = next
  void load()
}

/* ---------- drawer ---------- */
const drawerOpen = ref(false)
const active = ref<number | null>(null)
const pos = computed(() => items.value.findIndex((r) => r.id === active.value))
const cur = computed(() => (pos.value >= 0 ? items.value[pos.value] : null))
function openRow(id: number) {
  active.value = id
  drawerOpen.value = true
}
const idRows = computed(() => {
  const r = cur.value
  if (!r) return []
  return [
    { key: 'gateway', label: t('admin.ops.board.und.gatewayId'), value: r.gateway_request_id || '' },
    { key: 'client', label: t('admin.ops.board.und.clientId'), value: r.client_request_id || '' },
    { key: 'request', label: t('admin.resilience.undelivered.requestId'), value: r.request_id || '' }
  ]
})

const { copiedKey: copiedId, copyToClipboard } = useClipboard()
function copyId(id: string) {
  void copyToClipboard(id)
}

watch(() => props.refreshToken, () => void load())
onMounted(() => void load())
</script>

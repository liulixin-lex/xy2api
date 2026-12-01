<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): the time window (from 1280px), the chosen filters as chips (from
         768px), "updated at" and refresh. The log has no create action and no auto refresh. -->
    <PageBar :stamp="barStamp">
      <template v-if="wide" #scope>
        <UiSegmented ref="barRangeRef" size="sm" :model-value="timeRange" :options="rangeOptions" :aria-label="t('admin.dashboard.timeRange')" data-test="audit-range-seg" @update:model-value="onRange" />
      </template>
      <template v-if="!phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeFilter" />
      </template>
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :loading="loading" :label="t('common.refresh')" data-test="audit-refresh" @click="fetchLogs" />
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the search, every filter in the bottom sheet, the chosen ones as tags. -->
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="barChips.length + (timeRange && timeRange !== 'custom' ? 1 : 0)" @clear-filters="resetFilters">
          <template #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ t('admin.audit.filters.q') }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input :value="filters.q" type="search" :placeholder="t('admin.audit.filters.qPlaceholder')" class="table-toolbar__input" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
            </label>
          </template>
          <template #sheet>
            <div ref="sheetRangeRef" class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.dashboard.timeRange') }}</span>
              <Select :model-value="timeRange" :options="rangeSelectOptions" :aria-label="t('admin.dashboard.timeRange')" @update:model-value="onRange(String($event ?? '') as AuditRange)" />
            </div>
            <div class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.audit.filters.result') }}</span>
              <Select :model-value="filters.success" :options="resultOptions" :aria-label="t('admin.audit.filters.result')" @update:model-value="setFilter('success', $event)" />
            </div>
            <div class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.audit.filters.method') }}</span>
              <Select :model-value="filters.method" :options="methodOptions" :aria-label="t('admin.audit.filters.method')" @update:model-value="setFilter('method', $event)" />
            </div>
            <div class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.audit.filters.authMethod') }}</span>
              <Select :model-value="filters.auth_method" :options="authMethodOptions" :aria-label="t('admin.audit.filters.authMethod')" @update:model-value="setFilter('auth_method', $event)" />
            </div>
            <label v-for="f in textFilters" :key="f.key" class="ld-sheet__field">
              <span class="ld-sheet__k">{{ f.label }}</span>
              <input :value="filters[f.key]" type="text" class="input" :inputmode="f.key === 'client_ip' ? 'decimal' : undefined" @change="setText(f.key, $event)" @keydown.enter="setText(f.key, $event)" />
            </label>
          </template>
          <template #tags>
            <UiChip v-for="chip in phoneChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeFilter(chip.key)" />
          </template>
          <template #info>
            <span>{{ t('common.table.count', { n: total.toLocaleString() }) }}</span>
          </template>
          <template v-if="isSuperAdmin" #actions>
            <button type="button" class="table-toolbar__icon-btn table-toolbar__icon" :aria-label="t('admin.listDesk.moreActions')" aria-haspopup="menu" :aria-expanded="moreOpen ? 'true' : 'false'" data-test="audit-more" @click="openMore">
              <Icon name="more" size="sm" />
            </button>
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <!-- From 768px the paper's first block: the search, the window (below 1280px, where the bar has no room), the
             result and the method; "Filters" for the actor, the action, the address and the sign-in method. -->
        <ListToolRow
          v-if="!phone"
          :search="filters.q"
          :placeholder="t('admin.audit.filters.qPlaceholder')"
          :label="t('admin.audit.filters.q')"
          :range="pageRange"
          :more-count="moreCount"
          @update:search="onSearchInput"
          @clear="clearMore"
        >
          <UiSegmented v-if="!wide" ref="rowRangeRef" size="sm" :model-value="timeRange" :options="rangeOptions" :aria-label="t('admin.dashboard.timeRange')" data-test="audit-range-seg" @update:model-value="onRange" />
          <UiSegmented size="sm" class="seg--tone" :model-value="filters.success" :options="resultSegments" :aria-label="t('admin.audit.filters.result')" data-test="audit-result-seg" @update:model-value="setFilter('success', $event)" />
          <Select size="sm" class="audit-method" :model-value="filters.method" :options="methodOptions" :aria-label="t('admin.audit.filters.method')" data-test="audit-method" @update:model-value="setFilter('method', $event)" />
          <template #more>
            <label v-for="f in textFilters" :key="f.key" class="ld-filter__row" :data-filter="f.key">
              <span class="ld-filter__k">{{ f.label }}</span>
              <input :value="filters[f.key]" type="text" class="input ld-filter__in" @change="setText(f.key, $event)" @keydown.enter="setText(f.key, $event)" />
            </label>
            <div class="ld-filter__row" data-filter="auth_method">
              <span class="ld-filter__k">{{ t('admin.audit.filters.authMethod') }}</span>
              <Select size="sm" :model-value="filters.auth_method" :options="authMethodOptions" :aria-label="t('admin.audit.filters.authMethod')" @update:model-value="setFilter('auth_method', $event)" />
            </div>
          </template>
          <template v-if="isSuperAdmin" #tools>
            <button type="button" class="ld-tool-icon" :aria-label="t('admin.listDesk.moreActions')" aria-haspopup="menu" :aria-expanded="moreOpen ? 'true' : 'false'" v-tip="t('admin.listDesk.moreActions')" data-test="audit-more" @click="openMore">
              <Icon name="more" size="sm" />
            </button>
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table audit-table relative flex min-h-0 flex-1 flex-col">
          <DataTable
            ref="tableRef"
            :scroll-label="t('admin.audit.title')"
            :columns="columns"
            :data="logs"
            :loading="loading"
            row-key="id"
            :row-class="rowClass"
            clickable-rows
            @row-click="openDrawer"
          >
            <template #cell-created_at="{ value }">
              <span class="ld-num audit-time">{{ formatListDateTime(value) }}</span>
            </template>

            <template #cell-actor="{ row }">
              <div class="ld-c">
                <span v-if="row.actor_email" class="ld-c__p">{{ row.actor_email }}</span>
                <CellEmpty v-else />
                <span class="ld-c__s">{{ row.actor_role }}<template v-if="row.auth_method"><span class="ld-sep">·</span>{{ authLabel(row.auth_method) }}</template></span>
              </div>
            </template>

            <template #cell-action="{ row }">
              <div class="ld-c audit-action">
                <span class="ld-c__p audit-code"><template v-for="(piece, i) in breakPoints(row.action)" :key="i">{{ piece }}<wbr /></template></span>
                <span class="ld-c__s audit-code"><CategoryTag ink kind="httpMethod" :value="row.method">{{ row.method }}</CategoryTag> <template v-for="(piece, i) in breakPoints(row.path)" :key="i">{{ piece }}<wbr /></template></span>
              </div>
            </template>

            <template #cell-status_code="{ row }">
              <div class="ld-c">
                <span class="ld-state" :class="{ 'is-quiet': row.status_code < 400 }"><StatusDot :tone="statusTone(row.status_code)" />{{ resultText(row.status_code) }}</span>
                <span class="ld-c__s ld-num">{{ row.status_code }}</span>
              </div>
            </template>

            <template #cell-latency_ms="{ value }">
              <span class="ld-num">{{ value }} ms</span>
            </template>

            <template #cell-client_ip="{ value }">
              <span v-if="value" class="audit-code">{{ value }}</span>
              <CellEmpty v-else />
            </template>

            <template #header-actions>
              <span class="sr-only">{{ t('common.actions') }}</span>
            </template>
            <template #cell-actions="{ row }">
              <div class="ld-ops">
                <!-- The whole row opens the entry; its arrow is the keyboard's way in and shows on the row's hover or
                     focus with a mouse (round 11 D1), not a hundred arrows down the edge of the table. -->
                <button type="button" class="ld-op row-tool" :aria-label="t('admin.auditDesk.open')" v-tip="t('admin.auditDesk.open')" data-test="audit-open" @click.stop="openDrawer(row)">
                  <Icon name="chevronRight" size="sm" />
                </button>
              </div>
            </template>

            <template #empty>

              <p class="tbl-empty" data-test="table-empty">{{ t('admin.audit.empty') }}</p>
            </template>
          </DataTable>
        </div>
        <!-- The page scrolls (from 1024px, the table fitting its paper): the pager is the paper's foot. -->
        <Pagination v-if="paper.pageScroll.value && total > 0" class="ld-pager" :total="total" :page="page" :page-size="pageSize" :max-page-size="PAGE_SIZE_MAX" @update:page="onPageChange" @update:pageSize="onPageSizeChange" />
      </template>

      <template v-if="!paper.pageScroll.value && total > 0" #pagination>
        <Pagination :total="total" :page="page" :page-size="pageSize" :max-page-size="PAGE_SIZE_MAX" @update:page="onPageChange" @update:pageSize="onPageSizeChange" />
      </template>
    </TablePageLayout>

    <AuditLogDrawer v-model:open="drawer.open" :log="drawerLog" :ids="rowIds" @navigate="(id: number) => (drawer.id = id)" />

    <AuditRangePopover v-model:open="customOpen" :anchor="customAnchor" :start="customStartTime" :end="customEndTime" @apply="onCustomApply" />

    <UiMenu v-model:open="moreOpen" :anchor="moreAnchor" :items="moreItems" :aria-label="t('admin.listDesk.moreActions')" @select="onMore" />

    <!-- Clear confirmation → step-up TOTP -->
    <ConfirmDialog
      :show="clearConfirmVisible"
      :title="t('admin.audit.clearConfirm.title')"
      :message="t('admin.audit.clearConfirm.message')"
      :confirm-text="t('admin.audit.clearAll')"
      :cancel-text="t('common.cancel')"
      danger
      @confirm="onClearConfirmed"
      @cancel="clearConfirmVisible = false"
    />

    <BaseDialog :show="clearTotpVisible" :title="t('admin.audit.clearConfirm.totpTitle')" width="narrow" :z-index="60" @close="cancelClearTotp">
      <div class="audit-totp">
        <p class="audit-totp__hint">{{ t('admin.audit.clearConfirm.totpHint') }}</p>
        <input
          v-model.trim="clearTotpCode"
          type="text"
          inputmode="numeric"
          maxlength="6"
          autocomplete="one-time-code"
          class="input input--num audit-totp__in"
          placeholder="••••••"
          :aria-label="t('admin.audit.clearConfirm.totpTitle')"
          data-test="audit-totp"
          @keyup.enter="submitClear"
        />
      </div>
      <template #footer>
        <UiButton variant="secondary" :disabled="clearing" :label="t('common.cancel')" @click="cancelClearTotp" />
        <UiButton variant="danger" :loading="clearing" :disabled="clearTotpCode.length !== 6" :label="t('admin.audit.clearAll')" data-test="audit-clear-submit" @click="submitClear" />
      </template>
    </BaseDialog>
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * The audit log (batch 3 page guide §1, the list page after the accounts page): one paper holding the tool row, the
 * table and the pager; from 1024px the page scrolls and the header sticks under the bar. Every filter of the old page
 * is kept: the keyword, the window (presets back from now or a custom start and end), the result, the method, the
 * actor's address, the action, the client address and the sign-in method. A row opens its record in the drawer; the
 * super admin's "clear all" (confirm, then a TOTP code) is in the tool row's "more" menu.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMediaQuery } from '@vueuse/core'
import { adminAPI, type AuditLog } from '@/api/admin'
import { totpAPI } from '@/api'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import DataTable from '@/components/common/DataTable.vue'
import type { Column } from '@/components/common/types'
import Pagination from '@/components/common/Pagination.vue'
import Select from '@/components/common/Select.vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import type { MenuItem } from '@/components/ui/types'
import AccountBarChips, { type BarChip } from '@/components/desk/AccountBarChips.vue'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import { usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import '@/components/admin/rowTools.css'
import AuditLogDrawer from '@/components/admin/audit/AuditLogDrawer.vue'
import AuditRangePopover from '@/components/admin/audit/AuditRangePopover.vue'
import { rangeQuery, shortLocal, type AuditRange } from '@/components/admin/audit/auditRange'
import { auditAuthLabel, auditResultText, auditStatusTone, breakPoints } from '@/components/admin/audit/auditRows'
import { useTableViewport } from '@/composables/useTableViewport'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import { formatListDateTime } from '@/utils/format'
import { extractApiErrorMessage } from '@/utils/apiError'
import { vTip } from '@/utils/tip'
import CategoryTag from '@/components/common/CategoryTag.vue'
import { categoryTone } from '@/utils/categoryTone'
import { useAppStore } from '@/stores'
import { useAdminPermission } from '@/composables/useAdminPermission'

const { t } = useI18n()
const { phone, desktop } = useTableViewport()
/** From 1280px the bar has room for the window beside the title (as the ops page). */
const wide = useMediaQuery('(min-width: 1280px)')
const appStore = useAppStore()
const { isSuperAdmin } = useAdminPermission('audit_logs')

const loading = ref(false)
const logs = ref<AuditLog[]>([])
const total = ref(0)
const page = ref(1)
/** The audit log API serves at most 200 a page: the pager offers no more, and the paging goes by the size served (review 11, G3 #1). */
const PAGE_SIZE_MAX = API_PAGE_CAPS.auditLogs
const pageSize = ref(getPersistedPageSize())
const updatedAt = ref<Date | null>(null)
const barStamp = computed(() => (updatedAt.value ? stampTime(updatedAt.value) : null))

type TextKey = 'actor_email' | 'action' | 'client_ip'
type SelectKey = 'method' | 'auth_method' | 'success'
const filters = reactive({
  q: '',
  actor_email: '',
  action: '',
  client_ip: '',
  method: '',
  auth_method: '',
  success: ''
})

/* ---- the window ---- */
const timeRange = ref<AuditRange>('')
const customStartTime = ref('')
const customEndTime = ref('')
const customOpen = ref(false)
const customAnchor = ref<HTMLElement | null>(null)
const barRangeRef = ref<{ $el: HTMLElement } | null>(null)
const rowRangeRef = ref<{ $el: HTMLElement } | null>(null)
const sheetRangeRef = ref<HTMLElement | null>(null)

/** The segmented control writes the presets short, as the ops bar does (30m, 24h, 7d); menus and tags in words. */
const presetLabel = (value: AuditRange) => (value ? t(`admin.ops.timeRange.${value}`) : t('admin.audit.filters.allTime'))
const rangeOptions = computed(() =>
  (['', '30m', '1h', '6h', '24h', '7d', '30d', 'custom'] as AuditRange[]).map((value) => ({
    value,
    label: !value ? t('admin.auditDesk.rangeAll') : value === 'custom' ? t('admin.ops.timeRange.custom') : value
  }))
)
const rangeSelectOptions = computed(() => rangeOptions.value.map((o) => ({ value: o.value, label: presetLabel(o.value) })))

function onRange(value: AuditRange) {
  if (value === 'custom') {
    const seg = (wide.value ? barRangeRef.value : rowRangeRef.value)?.$el
    customAnchor.value = seg?.querySelector<HTMLElement>('.seg__opt[data-value="custom"]') ?? seg ?? sheetRangeRef.value
    customOpen.value = true
    return
  }
  timeRange.value = value
  customStartTime.value = ''
  customEndTime.value = ''
  search()
}

function onCustomApply(start: string, end: string) {
  customStartTime.value = start
  customEndTime.value = end
  timeRange.value = 'custom'
  search()
}

/* ---- the filters ---- */
const methodOptions = computed(() => [
  { value: '', label: t('admin.audit.filters.allMethods') },
  ...['POST', 'PUT', 'PATCH', 'DELETE', 'GET'].map((m) => ({ value: m, label: m }))
])
const authMethodOptions = computed(() => [
  { value: '', label: t('admin.audit.filters.allAuthMethods') },
  { value: 'jwt', label: 'JWT' },
  { value: 'admin_api_key', label: 'Admin API Key' }
])
const resultOptions = computed(() => [
  { value: '', label: t('admin.audit.filters.allResults') },
  { value: 'true', label: t('admin.audit.filters.resultSuccess') },
  { value: 'false', label: t('admin.audit.filters.resultFailure') }
])
const resultSegments = computed(() => resultOptions.value.map((o) => ({ value: o.value, label: o.value ? o.label : t('admin.auditDesk.rangeAll'), tone: categoryTone('outcome', o.value) })))
const textFilters = computed<Array<{ key: TextKey; label: string }>>(() => [
  { key: 'actor_email', label: t('admin.audit.filters.actorEmail') },
  { key: 'action', label: t('admin.audit.filters.action') },
  { key: 'client_ip', label: t('admin.audit.filters.clientIp') }
])
const moreCount = computed(() => [filters.actor_email, filters.action, filters.client_ip, filters.auth_method].filter(Boolean).length)

function setFilter(key: SelectKey, value: unknown) {
  const next = String(value ?? '')
  if (filters[key] === next) return
  filters[key] = next
  search()
}

function setText(key: TextKey, event: Event) {
  const next = (event.target as HTMLInputElement).value.trim()
  if (filters[key] === next) return
  filters[key] = next
  search()
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
function onSearchInput(value: string) {
  filters.q = value
  clearTimeout(searchTimer)
  searchTimer = setTimeout(search, 300)
}

const optionLabel = (options: Array<{ value: string; label: string }>, value: string) => options.find((o) => o.value === value)?.label ?? value

/** The chosen filters, as the bar's chips (the window only when custom: a preset is on its segmented control). */
const barChips = computed<BarChip[]>(() => {
  const out: BarChip[] = []
  if (timeRange.value === 'custom' && customStartTime.value && customEndTime.value) {
    out.push({ key: 'range', label: t('admin.auditDesk.rangeChip'), value: `${shortLocal(customStartTime.value)}–${shortLocal(customEndTime.value)}` })
  }
  if (filters.success) out.push({ key: 'success', label: t('admin.audit.filters.result'), value: optionLabel(resultOptions.value, filters.success) })
  if (filters.method) out.push({ key: 'method', label: t('admin.audit.filters.method'), value: filters.method })
  if (filters.auth_method) out.push({ key: 'auth_method', label: t('admin.audit.filters.authMethod'), value: optionLabel(authMethodOptions.value, filters.auth_method) })
  for (const f of textFilters.value) if (filters[f.key]) out.push({ key: f.key, label: f.label, value: filters[f.key] })
  return out
})
/** A phone has no window control in view: a preset window is a tag too. */
const phoneChips = computed<BarChip[]>(() =>
  timeRange.value && timeRange.value !== 'custom' ? [{ key: 'range', label: t('admin.auditDesk.rangeChip'), value: presetLabel(timeRange.value) }, ...barChips.value] : barChips.value
)

function removeFilter(key: string) {
  if (key === 'range') {
    timeRange.value = ''
    customStartTime.value = ''
    customEndTime.value = ''
  } else if (key in filters) {
    filters[key as keyof typeof filters] = ''
  }
  search()
}

function clearMore() {
  filters.actor_email = ''
  filters.action = ''
  filters.client_ip = ''
  filters.auth_method = ''
  search()
}

function resetFilters() {
  ;(Object.keys(filters) as Array<keyof typeof filters>).forEach((k) => (filters[k] = ''))
  timeRange.value = ''
  customStartTime.value = ''
  customEndTime.value = ''
  search()
}

/* ---- the list ---- */
const columns = computed<Column[]>(() => [
  { key: 'created_at', label: t('admin.audit.columns.time') },
  { key: 'actor', label: t('admin.audit.columns.actor') },
  { key: 'action', label: t('admin.audit.columns.action'), flex: true },
  { key: 'status_code', label: t('admin.audit.columns.result') },
  { key: 'latency_ms', label: t('admin.audit.detail.latency'), class: 'text-right', headerClass: 'text-right' },
  { key: 'client_ip', label: t('admin.audit.columns.clientIp') },
  { key: 'actions', label: t('common.actions') }
])

const statusTone = auditStatusTone
const resultText = (code: number) => auditResultText(code, t)
const authLabel = auditAuthLabel

function buildQuery() {
  return {
    page: page.value,
    page_size: Math.min(pageSize.value, PAGE_SIZE_MAX),
    q: filters.q.trim() || undefined,
    actor_email: filters.actor_email || undefined,
    action: filters.action || undefined,
    client_ip: filters.client_ip || undefined,
    method: filters.method || undefined,
    auth_method: filters.auth_method || undefined,
    success: filters.success || undefined,
    ...rangeQuery(timeRange.value, customStartTime.value, customEndTime.value)
  }
}

let seq = 0
async function fetchLogs() {
  const mine = ++seq
  loading.value = true
  try {
    const res = await adminAPI.audit.list(buildQuery())
    if (mine !== seq) return
    logs.value = res.items
    total.value = res.total
    if (res.page_size > 0) pageSize.value = res.page_size
    updatedAt.value = new Date()
  } catch (err) {
    if (mine === seq) appStore.showError(extractApiErrorMessage(err, t('admin.audit.loadFailed')))
  } finally {
    if (mine === seq) loading.value = false
  }
}

const tableAreaRef = ref<HTMLElement | null>(null)
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => tableRef.value?.tableWrapperEl ?? null, desktop })
const backToList = () => paper.scrollToList(() => tableRef.value?.scrollToTop?.())

function search() {
  clearTimeout(searchTimer)
  page.value = 1
  backToList()
  void fetchLogs()
}

function onPageChange(p: number) {
  page.value = p
  backToList()
  void fetchLogs()
}

function onPageSizeChange(size: number) {
  pageSize.value = size
  page.value = 1
  backToList()
  void fetchLogs()
}

const pageRange = computed(() => ({
  from: total.value ? (page.value - 1) * pageSize.value + 1 : 0,
  to: Math.min(page.value * pageSize.value, total.value),
  total: total.value
}))

/* ---- the drawer ---- */
const drawer = reactive({ open: false, id: 0 })
const rowIds = computed(() => logs.value.map((l) => l.id))
const drawerLog = computed(() => logs.value.find((l) => l.id === drawer.id) ?? null)
function openDrawer(row: AuditLog) {
  drawer.id = row.id
  drawer.open = true
}
const rowClass = (row: AuditLog) => (drawer.open && drawer.id === row.id ? 'is-active' : '')

/* ---- "more": clear all, confirm → TOTP → clear ---- */
const moreOpen = ref(false)
const moreAnchor = ref<HTMLElement | null>(null)
const moreItems = computed<MenuItem[]>(() => [{ key: 'clear', label: t('admin.audit.clearAll'), icon: 'trash', danger: true }])
function openMore(event: MouseEvent) {
  moreAnchor.value = event.currentTarget as HTMLElement
  moreOpen.value = !moreOpen.value
}
function onMore(item: MenuItem) {
  if (item.key === 'clear') void openClearDialog()
}

const clearConfirmVisible = ref(false)
const clearTotpVisible = ref(false)
const clearTotpCode = ref('')
const clearing = ref(false)
const checkingTotpStatus = ref(false)

// As every sensitive action: without 2FA say so (the backend would refuse with TOTP_NOT_SETUP) instead of asking for
// a code that cannot be given.
async function openClearDialog() {
  if (checkingTotpStatus.value) return
  checkingTotpStatus.value = true
  try {
    const status = await totpAPI.getStatus()
    if (!status.enabled) {
      appStore.showError(t('stepUp.notEnabled'))
      return
    }
  } catch (err) {
    appStore.showError(extractApiErrorMessage(err, t('admin.audit.loadFailed')))
    return
  } finally {
    checkingTotpStatus.value = false
  }
  clearConfirmVisible.value = true
}

function onClearConfirmed() {
  clearConfirmVisible.value = false
  clearTotpCode.value = ''
  clearTotpVisible.value = true
}

function cancelClearTotp() {
  if (clearing.value) return
  clearTotpVisible.value = false
}

async function submitClear() {
  if (clearTotpCode.value.length !== 6) return
  clearing.value = true
  try {
    const res = await adminAPI.audit.clear(clearTotpCode.value)
    clearTotpVisible.value = false
    appStore.showSuccess(t('admin.audit.clearConfirm.success', { count: res.deleted }))
    search()
  } catch (err) {
    appStore.showError(extractApiErrorMessage(err, t('admin.audit.clearConfirm.failed')))
    clearTotpCode.value = ''
  } finally {
    clearing.value = false
  }
}

onMounted(fetchLogs)
onBeforeUnmount(() => clearTimeout(searchTimer))

</script>

<style scoped>
.audit-code {
  font-family: var(--tp-code, var(--font-mono));
  overflow-wrap: anywhere;
}
.audit-time {
  color: var(--ink-2);
}
.audit-action {
  min-width: 240px;
  max-width: 440px;
  white-space: normal;
}
.audit-method {
  width: 136px;
}
.audit-table :deep(td:nth-child(2)) {
  min-width: 180px;
}
.audit-totp {
  display: grid;
  gap: 14px;
  padding: 4px 0;
}
.audit-totp__hint {
  margin: 0;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.audit-totp__in {
  height: 44px;
  font-size: 18px;
  letter-spacing: 0.5em;
  text-align: center;
}

</style>

<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): "updated at", refresh; on the outflows the offline withdrawal. -->
    <PageBar :stamp="barStamp" :refreshing="loading">
      <template v-if="!phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="clearDates" />
      </template>
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :label="t('admin.commerceDesk.refresh')" :disabled="loading" data-test="affiliate-refresh" @click="loadRecords" />
        <UiButton
          v-if="props.type === 'transfers' && canManage && has('orders.refund')"
          variant="primary"
          icon="plus"
          class="btn--foldable"
          :label="t('admin.affiliates.withdraw.button')"
          data-test="affiliate-withdraw-open"
          @click="withdrawDialog = true"
        />
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the search, the dates in the bottom sheet. -->
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="barChips.length" @clear-filters="clearDates">
          <template #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ t('admin.affDesk.search') }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input v-model="filters.search" type="text" :placeholder="t('admin.affDesk.search')" class="table-toolbar__input" @input="debounceLoad" />
            </label>
          </template>
          <template #sheet>
            <label class="ld-sheet__field" data-filter="start">
              <span class="ld-sheet__k">{{ t('admin.affDesk.from') }}</span>
              <input v-model="filters.start_at" type="date" class="input" @change="reloadFromFirstPage" />
            </label>
            <label class="ld-sheet__field" data-filter="end">
              <span class="ld-sheet__k">{{ t('admin.affDesk.to') }}</span>
              <input v-model="filters.end_at" type="date" class="input" @change="reloadFromFirstPage" />
            </label>
          </template>
          <template #tags>
            <UiChip v-for="chip in barChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="clearDates" />
          </template>
          <template #info>
            <span>{{ t('common.table.count', { n: pagination.total.toLocaleString() }) }}</span>
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <!-- From 768px the paper's first block: the search and the two dates. -->
        <ListToolRow v-if="!phone" class="aff-tools" :search="filters.search" :placeholder="t('admin.affDesk.search')" :range="pageRange" :sort-hint="null" @update:search="onSearchInput">
          <span class="aff-dates">
            <input v-model="filters.start_at" type="date" class="input cd-date" :aria-label="t('admin.affDesk.from')" v-tip="t('admin.affDesk.from')" data-test="affiliate-start" @change="reloadFromFirstPage" />
            <span class="ld-muted" aria-hidden="true">–</span>
            <input v-model="filters.end_at" type="date" class="input cd-date" :aria-label="t('admin.affDesk.to')" v-tip="t('admin.affDesk.to')" data-test="affiliate-end" @change="reloadFromFirstPage" />
          </span>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
          <DataTable
            ref="tableRef"
            :scroll-label="t(titleKey)"
            :columns="columns"
            :data="records"
            :loading="loading"
            :row-class="rowClass"
            clickable-rows
            :server-side-sort="true"
            default-sort-key="created_at"
            default-sort-order="desc"
            :sort-storage-key="sortStorageKey"
            @sort="handleSort"
            @row-click="onRowClick"
          >
            <template #cell-inviter="{ row }">
              <TableIdentityCell v-if="phone && props.type === 'invites'" :primary="row.inviter_email || `#${row.inviter_id}`" :secondary="[row.inviter_username, `#${row.inviter_id}`].filter(Boolean).join(' · ')" />
              <AffiliateUserCell
                v-else :id="row.inviter_id" :email="row.inviter_email" :username="row.inviter_username" :clickable="props.type !== 'transfers'" @open="(id: number) => openUser(row, id)" />
            </template>
            <template #cell-invitee="{ row }">
              <CellEmpty v-if="row.invitee_id == null" />
              <AffiliateUserCell v-else :id="row.invitee_id" :email="row.invitee_email" :username="row.invitee_username" :clickable="props.type !== 'transfers'" @open="(id: number) => openUser(row, id)" />
            </template>
            <template #cell-user="{ row }">
              <TableIdentityCell v-if="phone" :primary="row.user_email || `#${row.user_id}`" :secondary="[row.username, `#${row.user_id}`].filter(Boolean).join(' · ')" />
              <AffiliateUserCell
                v-else :id="row.user_id" :email="row.user_email" :username="row.username" clickable @open="(id: number) => openUser(row, id)" />
            </template>
            <template #cell-aff_code="{ row }">
              <span v-if="row.aff_code" class="cd-code__t">{{ row.aff_code }}</span>
              <CellEmpty v-else />
            </template>
            <!-- The rebate's order: its number, then the trade number under it. -->
            <template #cell-order="{ row }">
              <CellEmpty v-if="row.order_id == null" />
              <TableIdentityCell v-else-if="phone" class="font-mono" :primary="`#${row.order_id}`" :secondary="row.out_trade_no || undefined" />
              <div v-else class="ld-c">
                <span class="ld-c__p ld-num">#{{ row.order_id }}</span>
                <span v-if="row.out_trade_no" class="ld-c__s cd-code__t">{{ row.out_trade_no }}</span>
              </div>
            </template>
            <template #cell-payment_type="{ row }">
              <CategoryTag v-if="row.payment_type" kind="paymentMethod" :value="row.payment_type" data-test="affiliate-method">{{ t('payment.methods.' + row.payment_type, row.payment_type) }}</CategoryTag>
              <CellEmpty v-else />
            </template>
            <template #cell-order_status="{ row }">
              <OrderStatusBadge v-if="row.order_status" :status="row.order_status" />
              <CellEmpty v-else />
            </template>
            <template #cell-total_rebate="{ row }">
              <span class="ld-num" :class="{ 'amt-paid ld-c__p--strong': row.total_rebate > 0 }">{{ money(row.total_rebate) }}</span>
            </template>
            <template #cell-order_amount="{ row }">
              <CellEmpty v-if="row.order_amount == null" />
              <span v-else class="ld-num">{{ money(row.order_amount) }}</span>
            </template>
            <template #cell-pay_amount="{ row }">
              <CellEmpty v-if="row.pay_amount == null" />
              <span v-else class="ld-num">¥{{ formatAmount(row.pay_amount) }}</span>
            </template>
            <template #cell-rebate_amount="{ row }">
              <span class="ld-num ld-c__p--strong" :class="{ 'amt-paid': row.rebate_amount > 0 }">{{ money(row.rebate_amount) }}</span>
            </template>
            <template #cell-action="{ row }">
              <CategoryTag kind="affiliateOutflow" :value="row.action" data-test="affiliate-outflow">{{ outflowTypeLabel(row.action) }}</CategoryTag>
            </template>
            <template #cell-amount="{ row }">
              <span class="ld-num ld-c__p--strong">{{ money(row.amount) }}</span>
            </template>
            <template v-for="key in AFTER_KEYS" :key="key" #[`cell-${key}`]="{ row }">
              <CellEmpty v-if="row[key] === null || row[key] === undefined" />
              <span v-else class="ld-num">{{ money(row[key]) }}</span>
            </template>
            <!-- The time over its day (as the risk records), so the column stays narrow. -->
            <template #cell-created_at="{ row }">
              <div v-if="row.created_at" class="ld-c">
                <span class="ld-c__p ld-num">{{ timeOf(row.created_at) }}</span>
                <span class="ld-c__s ld-num">{{ dayOf(row.created_at) }}</span>
              </div>
              <CellEmpty v-else />
            </template>
            <template #empty><p class="tbl-empty" data-test="table-empty">{{ t('empty.noData') }}</p></template>
          </DataTable>
        </div>
        <Pagination v-if="paper.pageScroll.value && pagination.total > 0" class="ld-pager" :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" :max-page-size="PAGE_SIZE_MAX" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>

      <template v-if="!paper.pageScroll.value && (pagination.total > 0 || loading)" #pagination>
        <Pagination :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" :max-page-size="PAGE_SIZE_MAX" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </TablePageLayout>

    <AffiliateOfflineWithdrawDialog v-if="props.type === 'transfers'" :show="withdrawDialog" @close="withdrawDialog = false" @success="handleWithdrawSuccess" />

    <AffiliateUserDrawer
      v-model:open="drawer.open"
      :user-id="drawer.userId"
      :index="drawerIndex"
      :count="records.length"
      :record-title-key="titleKey"
      :facts="drawerFacts"
      @step="stepDrawer"
      @error="(message: string) => appStore.showError(message)"
    />
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * The affiliate records (invites, rebates, outflows; batch 3 page guide §1): one list on paper per kind with the search
 * and the dates, two-line user and order cells, amounts right-aligned in tabular digits, the order's status as a dot
 * and its word. A row opens the drawer with the row user's affiliate overview (an e-mail opens it for that user) and
 * the row's facts; the outflows' bar records an offline withdrawal.
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import Icon from '@/components/icons/Icon.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import TableIdentityCell from '@/components/common/TableIdentityCell.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiChip from '@/components/ui/UiChip.vue'
import AccountBarChips, { type BarChip } from '@/components/desk/AccountBarChips.vue'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import { usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import '@/components/admin/commerceDesk/commerceDesk.css'
import CategoryTag from '@/components/common/CategoryTag.vue'
import OrderStatusBadge from '@/components/payment/OrderStatusBadge.vue'
import AffiliateOfflineWithdrawDialog from './AffiliateOfflineWithdrawDialog.vue'
import AffiliateUserCell from './AffiliateUserCell.vue'
import AffiliateUserDrawer, { type AffiliateFact } from './AffiliateUserDrawer.vue'
import type { Column } from '@/components/common/types'
import { useAppStore } from '@/stores/app'
import { useTableViewport } from '@/composables/useTableViewport'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import { affiliatesAPI, type AffiliateInviteRecord, type AffiliateRebateRecord, type AffiliateTransferRecord, type ListAffiliateRecordsParams } from '@/api/admin/affiliates'
import type { PaginatedResponse } from '@/types'
import { extractI18nErrorMessage } from '@/utils/apiError'
import { formatListDateTime } from '@/utils/format'
import { vTip } from '@/utils/tip'
import { useAdminPermission } from '@/composables/useAdminPermission'

type RecordType = 'invites' | 'rebates' | 'transfers'
type AffiliateRecord = AffiliateInviteRecord | AffiliateRebateRecord | AffiliateTransferRecord

const props = defineProps<{
  type: RecordType
}>()
/** The page's title (the route's), naming the table's scroll area. */
const titleKey = computed(() =>
  props.type === 'invites' ? 'nav.affiliateInviteRecords' : props.type === 'rebates' ? 'nav.affiliateRebateRecords' : 'nav.affiliateTransferRecords'
)
/** The outflows' quota after the move, one column each. */
const AFTER_KEYS = ['balance_after', 'available_quota_after', 'frozen_quota_after', 'history_quota_after'] as const

const { t } = useI18n()
const appStore = useAppStore()
const { phone, desktop } = useTableViewport()
// 返利提现需要“退款”权限
const { canManage, has } = useAdminPermission('affiliates')
const loading = ref(false)
const records = ref<AffiliateRecord[]>([])
const filters = reactive({ search: '', start_at: '', end_at: '' })
/** The record APIs serve at most 100 a page: the pager offers no more, and the paging goes by the size served (review 11, G3 #1). */
const PAGE_SIZE_MAX = API_PAGE_CAPS.affiliateRecords
const pagination = reactive({ page: 1, page_size: 20, total: 0 })
const withdrawDialog = ref(false)
const syncedAt = ref<number | null>(null)
let debounceTimer: ReturnType<typeof setTimeout> | null = null

const columns = computed<Column[]>(() => {
  if (props.type === 'invites') {
    return [
      { key: 'inviter', label: t('admin.affiliates.records.inviter'), sortable: true },
      { key: 'invitee', label: t('admin.affiliates.records.invitee'), sortable: true },
      { key: 'aff_code', label: t('admin.affiliates.records.affCode'), sortable: true },
      { key: 'total_rebate', label: t('admin.affiliates.records.totalRebate'), sortable: true, class: 'text-right' },
      { key: 'created_at', label: t('admin.affiliates.records.invitedAt'), sortable: true, flex: true }
    ]
  }
  if (props.type === 'rebates') {
    return [
      { key: 'order', label: t('admin.affiliates.records.order'), sortable: true },
      { key: 'inviter', label: t('admin.affiliates.records.inviter'), sortable: true },
      { key: 'invitee', label: t('admin.affiliates.records.invitee'), sortable: true },
      { key: 'order_amount', label: t('admin.affiliates.records.orderAmount'), sortable: true, class: 'text-right' },
      { key: 'pay_amount', label: t('admin.affiliates.records.payAmount'), sortable: true, class: 'text-right' },
      { key: 'rebate_amount', label: t('admin.affiliates.records.rebateAmount'), class: 'text-right' },
      { key: 'payment_type', label: t('admin.affiliates.records.paymentType'), sortable: true },
      { key: 'order_status', label: t('admin.affiliates.records.orderStatus'), sortable: true },
      { key: 'created_at', label: t('admin.affiliates.records.rebatedAt'), sortable: true, flex: true }
    ]
  }
  return [
    { key: 'user', label: t('admin.affiliates.records.user'), sortable: true },
    { key: 'action', label: t('admin.affiliates.records.outflowType'), sortable: true },
    { key: 'amount', label: t('admin.affiliates.records.transferAmount'), sortable: true, class: 'text-right' },
    { key: 'balance_after', label: t('admin.affiliates.records.balanceAfter'), sortable: true, class: 'text-right' },
    { key: 'available_quota_after', label: t('admin.affiliates.records.availableQuotaAfter'), sortable: true, class: 'text-right' },
    { key: 'frozen_quota_after', label: t('admin.affiliates.records.frozenQuotaAfter'), sortable: true, class: 'text-right' },
    { key: 'history_quota_after', label: t('admin.affiliates.records.historyQuotaAfter'), sortable: true, class: 'text-right' },
    { key: 'created_at', label: t('admin.affiliates.records.transferredAt'), sortable: true, flex: true }
  ]
})

const sortStorageKey = computed(() => `admin-affiliate-${props.type}-table-sort`)

function loadInitialSortState(): { sort_by: string; sort_order: 'asc' | 'desc' } {
  const fallback = { sort_by: 'created_at', sort_order: 'desc' as 'asc' | 'desc' }
  try {
    const raw = localStorage.getItem(sortStorageKey.value)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as { key?: string; order?: string }
    const key = typeof parsed.key === 'string' ? parsed.key : ''
    if (!columns.value.some((column) => column.key === key && column.sortable)) return fallback
    return {
      sort_by: key,
      sort_order: parsed.order === 'asc' ? 'asc' : 'desc'
    }
  } catch {
    return fallback
  }
}

const sortState = reactive(loadInitialSortState())

function userTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return 'UTC'
  }
}

function buildParams(): ListAffiliateRecordsParams {
  return {
    page: pagination.page,
    page_size: Math.min(pagination.page_size, PAGE_SIZE_MAX),
    search: filters.search.trim() || undefined,
    start_at: filters.start_at || undefined,
    end_at: filters.end_at || undefined,
    sort_by: sortState.sort_by,
    sort_order: sortState.sort_order,
    timezone: userTimezone()
  }
}

async function fetchRecords(params: ListAffiliateRecordsParams): Promise<PaginatedResponse<AffiliateRecord>> {
  if (props.type === 'invites') {
    return affiliatesAPI.listInviteRecords(params)
  }
  if (props.type === 'rebates') {
    return affiliatesAPI.listRebateRecords(params)
  }
  return affiliatesAPI.listTransferRecords(params)
}

// Only the latest query writes the rows, the total and the loading state: an earlier one coming back late is dropped.
let recordsSeq = 0
async function loadRecords() {
  const mine = ++recordsSeq
  loading.value = true
  try {
    const res = await fetchRecords(buildParams())
    if (mine !== recordsSeq) return
    records.value = res.items || []
    pagination.total = res.total || 0
    if (res.page_size > 0) pagination.page_size = res.page_size
    syncedAt.value = Date.now()
  } catch (error) {
    if (mine !== recordsSeq) return
    appStore.showError(extractI18nErrorMessage(error, t, 'admin.affiliates.errors', t('common.error')))
  } finally {
    if (mine === recordsSeq) loading.value = false
  }
}

function debounceLoad() {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => reloadFromFirstPage(), 300)
}
function onSearchInput(value: string) {
  filters.search = value
  debounceLoad()
}

function reloadFromFirstPage() {
  pagination.page = 1
  toList()
  void loadRecords()
}

function clearDates() {
  filters.start_at = ''
  filters.end_at = ''
  reloadFromFirstPage()
}

function handlePageChange(page: number) {
  pagination.page = page
  toList()
  void loadRecords()
}

function handlePageSizeChange(size: number) {
  pagination.page_size = size
  pagination.page = 1
  toList()
  void loadRecords()
}

function handleSort(key: string, order: 'asc' | 'desc') {
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  void loadRecords()
}

function handleWithdrawSuccess() {
  withdrawDialog.value = false
  reloadFromFirstPage()
}

function outflowTypeLabel(action: string | null | undefined): string {
  return action === 'withdraw' ? t('admin.affiliates.outflowTypes.withdraw') : t('admin.affiliates.outflowTypes.transfer')
}

function formatAmount(value: number | null | undefined): string {
  return Number(value || 0).toFixed(2)
}
const money = (value: number | null | undefined) => `$${formatAmount(value)}`
/** A list time ("11-29 05:27:29", with the year when not this year) as its time and its day. */
const timeOf = (value: string) => formatListDateTime(value).split(' ').pop() ?? ''
const dayOf = (value: string) => formatListDateTime(value).split(' ').slice(0, -1).join(' ')

// ---- The bar: "updated at", the dates as one chip ----
const barStamp = computed(() => (syncedAt.value === null ? null : stampTime(new Date(syncedAt.value))))
/** Both dates "a – b"; one of them "from a" or "until b". */
const datesText = () =>
  filters.start_at && filters.end_at
    ? `${filters.start_at} – ${filters.end_at}`
    : filters.start_at
      ? t('admin.affDesk.since', { d: filters.start_at })
      : t('admin.affDesk.until', { d: filters.end_at })
const barChips = computed<BarChip[]>(() =>
  filters.start_at || filters.end_at ? [{ key: 'dates', label: t('admin.affDesk.range'), value: datesText() }] : []
)
const pageRange = computed(() => {
  const count = records.value.length
  const from = count ? (pagination.page - 1) * pagination.page_size + 1 : 0
  return { from, to: count ? from + count - 1 : 0, total: pagination.total }
})

// ---- The paper ----
const tableAreaRef = ref<HTMLElement | null>(null)
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => (tableRef.value as { tableWrapperEl?: HTMLElement } | null)?.tableWrapperEl ?? null, desktop })
const toList = () => paper.scrollToList(() => (tableRef.value as { scrollToTop?: () => void } | null)?.scrollToTop?.())

// ---- The drawer: a row's user (the inviter, or the outflow's user), or the user whose e-mail was clicked ----
/**
 * A record's own key (the API gives records no id): the ledger entry, the rebate's order and parties and time, the
 * invite's pair and time. The drawer holds its record by this key and as a snapshot, never by its place in the list.
 */
const recordKey = (row: AffiliateRecord): string => {
  if ('ledger_id' in row) return `ledger:${row.ledger_id}`
  if ('rebate_amount' in row) return `rebate:${row.order_id ?? ''}:${row.out_trade_no}:${row.inviter_id}:${row.invitee_id ?? ''}:${row.created_at}:${row.rebate_amount}`
  return `invite:${row.inviter_id}:${row.invitee_id}:${row.created_at}`
}
const drawer = reactive<{ open: boolean; key: string | null; row: AffiliateRecord | null; userId: number | null }>({ open: false, key: null, row: null, userId: null })
/** Where the drawer's record sits in the list now (previous / next walk from there), -1 when it is not on this page. */
const drawerIndex = computed(() => (drawer.key === null ? -1 : records.value.findIndex((row) => recordKey(row) === drawer.key)))
const rowUser = (row: AffiliateRecord) => ('user_id' in row ? row.user_id : row.inviter_id)
const rowClass = (row: AffiliateRecord) => ({ 'is-active': drawer.open && recordKey(row) === drawer.key })
const openUser = (row: AffiliateRecord, userId: number) => {
  if (!userId) return
  drawer.key = recordKey(row)
  drawer.row = row
  drawer.userId = userId
  drawer.open = true
}
// A new list (another page, a filter, a refresh): the drawer's record is found again by its key and its facts read
// from the new row; a record no longer listed closes the drawer rather than show another record's facts.
watch(records, (rows) => {
  if (!drawer.open || drawer.key === null) return
  const row = rows.find((item) => recordKey(item) === drawer.key)
  if (row) drawer.row = row
  else drawer.open = false
})
let rowClickOnControl = false
const noteRowClickTarget = (event: MouseEvent) => {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [data-stop]')
}
const onRowClick = (row: AffiliateRecord) => {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  openUser(row, rowUser(row))
}
const stepDrawer = (delta: number) => {
  const row = records.value[drawerIndex.value + delta]
  if (row) openUser(row, rowUser(row))
}
/** The record's facts under the overview, in the table's words. */
const drawerFacts = computed<AffiliateFact[]>(() => {
  const row = drawer.row
  if (!row) return []
  const time = row.created_at ? formatListDateTime(row.created_at) : '—'
  if ('ledger_id' in row) {
    return [
      { k: t('admin.affiliates.records.outflowType'), v: outflowTypeLabel(row.action) },
      { k: t('admin.affiliates.records.transferAmount'), v: money(row.amount), num: true },
      ...AFTER_KEYS.map((key) => ({ k: t(`admin.affiliates.records.${key === 'balance_after' ? 'balanceAfter' : key === 'available_quota_after' ? 'availableQuotaAfter' : key === 'frozen_quota_after' ? 'frozenQuotaAfter' : 'historyQuotaAfter'}`), v: row[key] == null ? '—' : money(row[key]), num: true })),
      { k: t('admin.affiliates.records.transferredAt'), v: time, num: true }
    ]
  }
  const invitee = { k: t('admin.affiliates.records.invitee'), v: row.invitee_id == null ? '—' : row.invitee_email || `#${row.invitee_id}` }
  if ('rebate_amount' in row) {
    return [
      { k: t('admin.affiliates.records.order'), v: row.order_id == null ? '—' : [`#${row.order_id}`, row.out_trade_no].filter(Boolean).join(' · '), num: true },
      invitee,
      { k: t('admin.affiliates.records.orderAmount'), v: row.order_amount == null ? '—' : money(row.order_amount), num: true },
      { k: t('admin.affiliates.records.payAmount'), v: row.pay_amount == null ? '—' : `¥${formatAmount(row.pay_amount)}`, num: true },
      { k: t('admin.affiliates.records.rebateAmount'), v: money(row.rebate_amount), num: true },
      { k: t('admin.affiliates.records.paymentType'), v: row.payment_type ? t('payment.methods.' + row.payment_type, row.payment_type) : '—' },
      { k: t('admin.affiliates.records.rebatedAt'), v: time, num: true }
    ]
  }
  return [invitee, { k: t('admin.affiliates.records.affCode'), v: row.aff_code || '—' }, { k: t('admin.affiliates.records.totalRebate'), v: money(row.total_rebate), num: true }, { k: t('admin.affiliates.records.invitedAt'), v: time, num: true }]
})

onMounted(() => {
  void loadRecords()
})
</script>

<style scoped>
/* Two e-mails a row: each takes a second line before the table outgrows 1440 with the nav. */
.ld-table :deep(.cd-wrap) {
  --cd-wrap: 160px;
}
.aff-dates {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
</style>

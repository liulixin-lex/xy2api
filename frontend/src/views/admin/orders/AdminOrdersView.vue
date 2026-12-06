<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): "updated at", refresh; the chosen filters as chips. -->
    <PageBar :stamp="barStamp" :refreshing="ordersLoading">
      <template v-if="!phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeChip" />
      </template>
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :label="t('admin.commerceDesk.refresh')" :disabled="ordersLoading" data-test="orders-refresh" @click="loadOrders" />
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the search, the three filters in the bottom sheet. -->
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="barChips.length" @clear-filters="clearFilters">
          <template #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ t('admin.ordersDesk.search') }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input :value="orderSearch" type="text" :placeholder="t('admin.ordersDesk.search')" class="table-toolbar__input" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
            </label>
          </template>
          <template #sheet>
            <div class="ld-sheet__field" data-filter="status">
              <span class="ld-sheet__k">{{ t('payment.orders.status') }}</span>
              <Select :model-value="orderFilters.status" :options="statusFilterOptions" :aria-label="t('payment.orders.status')" @update:model-value="setFilter('status', $event)" />
            </div>
            <div class="ld-sheet__field" data-filter="payment_type">
              <span class="ld-sheet__k">{{ t('payment.orders.paymentMethod') }}</span>
              <Select :model-value="orderFilters.payment_type" :options="paymentTypeFilterOptions" :aria-label="t('payment.orders.paymentMethod')" @update:model-value="setFilter('payment_type', $event)" />
            </div>
            <div class="ld-sheet__field" data-filter="order_type">
              <span class="ld-sheet__k">{{ t('payment.admin.orderType') }}</span>
              <Select :model-value="orderFilters.order_type" :options="orderTypeFilterOptions" :aria-label="t('payment.admin.orderType')" @update:model-value="setFilter('order_type', $event)" />
            </div>
          </template>
          <template #tags>
            <UiChip v-for="chip in barChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeChip(chip.key)" />
          </template>
          <template #actions>
            <ListColumnSettings test-id="commerce-columns" :columns="optional.columns.value" :is-visible="optional.isVisible" :at-default="optional.atDefault.value" @toggle="optional.toggle" @reset="optional.reset" />
          </template>
          <template #info>
            <span>{{ t('common.table.count', { n: orderPagination.total.toLocaleString() }) }}</span>
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <!-- From 768px the paper's first block: the search, the type, the status, the method. -->
        <ListToolRow v-if="!phone" :search="orderSearch" :placeholder="t('admin.ordersDesk.search')" :range="pageRange" :sort-hint="null" @update:search="onSearchInput">
          <UiSegmented size="sm" :model-value="orderFilters.order_type" :options="orderTypeSegments" :aria-label="t('payment.admin.orderType')" data-test="orders-type-seg" @update:model-value="setFilter('order_type', $event)" />
          <Select size="sm" class="orders-filter" :model-value="orderFilters.status" :options="statusFilterOptions" :aria-label="t('payment.orders.status')" data-filter="status" @update:model-value="setFilter('status', $event)" />
          <Select size="sm" class="orders-filter" :model-value="orderFilters.payment_type" :options="paymentTypeFilterOptions" :aria-label="t('payment.orders.paymentMethod')" data-filter="payment_type" @update:model-value="setFilter('payment_type', $event)" />
          <template #tools>
            <ListColumnSettings test-id="commerce-columns" :columns="optional.columns.value" :is-visible="optional.isVisible" :at-default="optional.atDefault.value" @toggle="optional.toggle" @reset="optional.reset" />
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
          <DataTable
            :head-class="paper.headClass.value"
            ref="tableRef"
            :scroll-label="t('nav.orderManagement')"
            :columns="columns"
            :data="orders"
            :loading="ordersLoading"
            row-key="id"
            :row-class="rowClass"
            clickable-rows
            :sticky-actions-column="!phone"
            @row-click="onRowClick"
          >
            <template #cell-id="{ row }">
              <button type="button" class="ld-link ld-num ld-c__p--strong" :aria-label="t('payment.admin.orderDetail') + ' #' + row.id" data-test="order-open" @click="showOrderDetail(row)">#{{ row.id }}</button>
            </template>
            <template #cell-order_type="{ row }">
              <CategoryTag ink kind="orderType" :value="row.order_type" data-test="order-type">{{ row.order_type === 'subscription' ? t('payment.admin.subscriptionOrder') : t('payment.admin.balanceOrder') }}</CategoryTag>
            </template>
            <template #cell-out_trade_no="{ row }">
              <span class="cd-code__t" data-test="order-trade">{{ row.out_trade_no }}</span>
            </template>
            <!-- The user's e-mail (the user name or the id when it has none), breaking before its '@' inside 180px; the
                 user's notes are a column of their own (optional). -->
            <template #cell-user_email="{ row }">
              <BreakText v-if="row.user_email" :text="row.user_email" kind="email" />
              <span v-else>{{ row.user_name || '#' + row.user_id }}</span>
            </template>
            <template #cell-user_notes="{ row }">
              <BreakText v-if="row.user_notes" :text="row.user_notes" kind="plain" data-test="order-notes" />
              <CellEmpty v-else />
            </template>
            <!-- Paid, then what was credited (with its bonus) and the fee when they differ: one amount read in parts, two
                 lines, its figures on the column's right edge. -->
            <template #cell-pay_amount="{ row }">
              <div class="ld-c ld-c--end">
                <span class="ld-c__p ld-num ld-c__p--strong" :class="{ 'amt-paid': orderIsPaid(row) }">{{ paymentAmountSymbol(row) }}{{ row.pay_amount.toFixed(2) }}</span>
                <span v-if="paidParts(row).length" class="ld-c__s ld-num ord-facts" data-test="order-paid-facts"><template v-for="(part, i) in paidParts(row)" :key="i"><span v-if="i" class="ld-sep">·</span><span>{{ part }}</span></template></span>
              </div>
            </template>
            <template #cell-payment_type="{ row }">
              <CategoryTag kind="paymentMethod" :value="row.payment_type" data-test="order-method">{{ t(paymentMethodLabelKey(row.payment_type, true), row.payment_type) }}</CategoryTag>
            </template>
            <template #cell-status="{ row }">
              <OrderStatusBadge :status="row.status" />
            </template>
            <!-- The refund the user asked for (optional column; the drawer has it too). -->
            <template #cell-refund_amount="{ row }">
              <span v-if="row.status === 'REFUND_REQUESTED' && row.refund_amount" class="ld-num" data-test="order-refund-requested">{{ creditedAmountSymbol }}{{ row.refund_amount.toFixed(2) }}</span>
              <CellEmpty v-else />
            </template>
            <template #cell-created_at="{ value }">
              <span class="ld-num ld-muted">{{ formatListDateTime(value) }}</span>
            </template>
            <!-- The one action the order's state offers; the order's number (or the row) opens its drawer. -->
            <template #cell-actions="{ row }">
              <div class="ld-ops">
                <button
                  v-if="rowAction(row)"
                  type="button"
                  class="ld-op cd-op--text"
                  :class="{ 'cd-op--danger': rowAction(row)?.key === 'refund' }"
                  :disabled="actingIds.has(row.id)"
                  :data-test="`order-${rowAction(row)?.key}`"
                  @click="act(rowAction(row)!.key, row)"
                >
                  <Icon :name="rowAction(row)!.icon" size="sm" :class="{ 'animate-spin': rowAction(row)?.key === 'queryRefund' && actingIds.has(row.id) }" />
                  {{ t(rowAction(row)!.label) }}
                </button>
                <CellEmpty v-else />
              </div>
            </template>
            <template #empty><p class="tbl-empty" data-test="table-empty">{{ t('payment.orders.empty') }}</p></template>
          </DataTable>
        </div>
        <Pagination v-if="paper.pageScroll.value && orderPagination.total > 0" class="ld-pager" :page="orderPagination.page" :total="orderPagination.total" :page-size="orderPagination.page_size" :max-page-size="ORDER_PAGE_SIZE_MAX" @update:page="handleOrderPageChange" @update:pageSize="handleOrderPageSizeChange" />
      </template>

      <template v-if="!paper.pageScroll.value && (orderPagination.total > 0 || ordersLoading)" #pagination>
        <Pagination :page="orderPagination.page" :total="orderPagination.total" :page-size="orderPagination.page_size" :max-page-size="ORDER_PAGE_SIZE_MAX" @update:page="handleOrderPageChange" @update:pageSize="handleOrderPageSizeChange" />
      </template>
    </TablePageLayout>

    <OrderDrawer
      :open="drawer.open"
      :order="drawerOrder"
      :ids="rowIds"
      :logs="orderAuditLogs"
      :loading-logs="detailLoading"
      :action="drawerOrder ? rowAction(drawerOrder) : null"
      :busy="!!drawerOrder && actingIds.has(drawerOrder.id)"
      @update:open="onDrawerOpen"
      @navigate="(id: number) => showOrderDetail(orders.find((o) => o.id === id)!)"
      @act="(key: OrderActionKey, order: AdminOrderRow) => act(key, order)"
    />

    <AdminRefundDialog :show="showRefundDialog" :order="refundTarget" :submitting="refundSubmitting" :require-force="refundRequireForce" :warning="refundWarning" @confirm="handleRefund" @cancel="closeRefundDialog" />
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * Orders (batch 3 page guide §1): the list on paper with the search, the type, the status and the method, the order's
 * id, type and number, the user and the optional notes and requested refund in columns of their own (round 18), the
 * paid amount in two lines, the status as a dot and its word, and per row the one action the order's state offers
 * (cancel, retry, refund, approve or retry a refund, query a pending refund). A row opens the drawer with the order's
 * facts and its audit log (in place of the detail dialog); refunds keep their dialog.
 */
import { ref, reactive, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { adminPaymentAPI } from '@/api/admin/payment'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import { extractI18nErrorMessage } from '@/utils/apiError'
import { paymentMethodLabelKey } from '@/components/payment/paymentFlow'
import { formatListDateTime } from '@/utils/format'
import type { Column } from '@/components/common/types'
import type { SegmentedOption } from '@/components/ui/types'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import Select from '@/components/common/Select.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import AccountBarChips, { type BarChip } from '@/components/desk/AccountBarChips.vue'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import '@/components/admin/commerceDesk/commerceDesk.css'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import { useCdColumns } from '@/components/admin/commerceDesk/useCdColumns'
import BreakText from '@/components/common/BreakText.vue'
import CategoryTag from '@/components/common/CategoryTag.vue'
import OrderStatusBadge from '@/components/payment/OrderStatusBadge.vue'
import { orderIsPaid } from '@/components/payment/orderStatus'
import AdminRefundDialog from '@/components/admin/payment/AdminRefundDialog.vue'
import { currencySymbol } from '@/components/payment/currency'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { useTableViewport } from '@/composables/useTableViewport'
import OrderDrawer, { type AdminOrderRow, type OrderAuditLog } from './OrderDrawer.vue'
import { orderAction, type OrderActionKey } from './orderActions'

const { t } = useI18n()
const appStore = useAppStore()
const { phone, desktop } = useTableViewport()
// 退款、查询退款和重新履约需要“退款”权限；取消订单只需管理权限
const { canManage, has } = useAdminPermission('orders')
const canRefund = computed(() => canManage.value && has('orders.refund'))

const ordersLoading = ref(false)
const orders = ref<AdminOrderRow[]>([])
const orderSearch = ref('')
const orderFilters = reactive({ status: '', payment_type: '', order_type: '' })
/**
 * The orders API serves at most 100 a page and answers with the size asked for: the pager offers no more and the request
 * asks for no more, so the paging goes by the size served (review 11, G3 #1).
 */
const ORDER_PAGE_SIZE_MAX = API_PAGE_CAPS.paymentOrders
const orderPagination = reactive({ page: 1, page_size: 20, total: 0 })
/** The drawer's order as its detail request read it (only for the order the drawer is on). */
const detailOrder = ref<AdminOrderRow | null>(null)
/** The order the refund dialog was opened for, fixed when it opened: the drawer's detail answers never change it. */
const refundTarget = ref<AdminOrderRow | null>(null)
const showRefundDialog = ref(false)
const refundSubmitting = ref(false)
const refundRequireForce = ref(false)
const refundWarning = ref('')
/** Orders with a write in flight (and the reads that follow it): their action is disabled until the new state is in. */
const actingIds = ref(new Set<number>())
const orderAuditLogs = ref<OrderAuditLog[]>([])
const detailLoading = ref(false)
const creditedAmountSymbol = currencySymbol('USD')
const syncedAt = ref<number | null>(null)

function paymentAmountSymbol(order: AdminOrderRow | null | undefined): string {
  return currencySymbol(order?.currency)
}
/** Under the paid amount: what was credited when it differs (with the bonus), and the fee. */
/** Credited (with its bonus) and the fee, when they differ from what was paid: one fact each, the line breaking between them. */
function paidParts(row: AdminOrderRow): string[] {
  const parts: string[] = []
  if (row.amount !== row.pay_amount || (row.bonus_amount ?? 0) > 0) parts.push(t('admin.ordersDesk.credited', { amount: creditedAmountSymbol + row.amount.toFixed(2) }))
  if ((row.bonus_amount ?? 0) > 0) parts.push(t('admin.ordersDesk.bonus', { amount: creditedAmountSymbol + (row.bonus_amount ?? 0).toFixed(2) }))
  if (row.fee_rate > 0) parts.push(t('admin.ordersDesk.fee', { rate: row.fee_rate }))
  return parts
}

/**
 * Round 18 (G1): one field a column — the order's id, type and merchant order number, the user's e-mail, the notes
 * and the requested refund (both optional); the paid amount stays one amount read in two lines (paid; credited ·
 * bonus · fee). No column takes the spare width (G2).
 */
const allColumns = computed<Column[]>(() => [
  { key: 'id', label: t('payment.orders.orderId') },
  { key: 'order_type', label: t('admin.ordersDesk.type') },
  { key: 'out_trade_no', label: t('admin.ordersDesk.tradeNo') },
  { key: 'user_email', label: t('payment.admin.colUser'), wrap: 180 },
  { key: 'user_notes', label: t('admin.ordersDesk.notes'), wrap: 200 },
  { key: 'pay_amount', label: t('payment.orders.payAmount'), align: 'right' },
  { key: 'payment_type', label: t('payment.orders.paymentMethod') },
  { key: 'status', label: t('payment.orders.status') },
  { key: 'refund_amount', label: t('admin.ordersDesk.refundRequestedAmount'), align: 'right' },
  { key: 'created_at', label: t('payment.orders.createdAt') },
  { key: 'actions', label: t('common.actions'), align: 'right', headerClass: 'action-heading' }
])
const optional = useCdColumns({
  storageKey: 'admin-orders-hidden-columns',
  columns: () => [
    { key: 'order_type', label: t('admin.ordersDesk.type') },
    { key: 'out_trade_no', label: t('admin.ordersDesk.tradeNo') },
    { key: 'user_notes', label: t('admin.ordersDesk.notes') },
    { key: 'refund_amount', label: t('admin.ordersDesk.refundRequestedAmount') }
  ],
  defaultHidden: ['user_notes', 'refund_amount']
})
const columns = computed<Column[]>(() =>
  allColumns.value.filter((column) => optional.isVisible(column.key))
)

let debounceTimer: ReturnType<typeof setTimeout> | null = null
function debounceLoadOrders() {
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    orderPagination.page = 1
    toList()
    void loadOrders()
  }, 300)
}
function onSearchInput(value: string) {
  orderSearch.value = value
  debounceLoadOrders()
}

// Only the latest query writes the rows, the total and the loading state: an earlier one coming back late is dropped.
let listSeq = 0
async function loadOrders() {
  const mine = ++listSeq
  ordersLoading.value = true
  try {
    const res = await adminPaymentAPI.getOrders({
      page: orderPagination.page,
      page_size: Math.min(orderPagination.page_size, ORDER_PAGE_SIZE_MAX),
      keyword: orderSearch.value || undefined,
      status: orderFilters.status || undefined,
      payment_type: orderFilters.payment_type || undefined,
      order_type: orderFilters.order_type || undefined
    })
    if (mine !== listSeq) return
    orders.value = (res.data.items || []) as AdminOrderRow[]
    orderPagination.total = res.data.total || 0
    if (res.data.page_size > 0) orderPagination.page_size = res.data.page_size
    syncedAt.value = Date.now()
  } catch (err: unknown) {
    if (mine !== listSeq) return
    appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
  } finally {
    if (mine === listSeq) ordersLoading.value = false
  }
}

function handleOrderPageChange(page: number) {
  orderPagination.page = page
  toList()
  void loadOrders()
}
function handleOrderPageSizeChange(size: number) {
  orderPagination.page_size = size
  orderPagination.page = 1
  toList()
  void loadOrders()
}

const statusFilterOptions = computed(() => [
  { value: '', label: t('payment.admin.allStatuses') },
  { value: 'PENDING', label: t('payment.status.pending') },
  { value: 'PROCESSING', label: t('payment.status.processing') },
  { value: 'PAID', label: t('payment.status.paid') },
  { value: 'COMPLETED', label: t('payment.status.completed') },
  { value: 'EXPIRED', label: t('payment.status.expired') },
  { value: 'CANCELLED', label: t('payment.status.cancelled') },
  { value: 'FAILED', label: t('payment.status.failed') },
  { value: 'REFUNDED', label: t('payment.status.refunded') },
  { value: 'REFUND_REQUESTED', label: t('payment.status.refund_requested') },
  { value: 'REFUND_PENDING', label: t('payment.status.refund_pending') },
  { value: 'REFUND_FAILED', label: t('payment.status.refund_failed') }
])

const paymentTypeFilterOptions = computed(() => [
  { value: '', label: t('payment.admin.allPaymentTypes') },
  { value: 'alipay', label: t('payment.methods.alipay') },
  { value: 'wxpay', label: t('payment.methods.wxpay') },
  { value: 'stripe', label: t(paymentMethodLabelKey('stripe', true)) },
  { value: 'stripe_hosted', label: t(paymentMethodLabelKey('stripe_hosted', true)) },
  { value: 'airwallex', label: t('payment.methods.airwallex') }
])

const orderTypeFilterOptions = computed(() => [
  { value: '', label: t('payment.admin.allOrderTypes') },
  { value: 'balance', label: t('payment.admin.balanceOrder') },
  { value: 'subscription', label: t('payment.admin.subscriptionOrder') }
])
const orderTypeSegments = computed<SegmentedOption<string>[]>(() => [
  { value: '', label: t('admin.listDesk.all') },
  { value: 'balance', label: t('payment.admin.balanceOrder') },
  { value: 'subscription', label: t('payment.admin.subscriptionOrder') }
])

// ---- Filters, shown as chips in the bar ----
type FilterKey = 'status' | 'payment_type' | 'order_type'
const setFilter = (key: FilterKey, value: unknown) => {
  const next = String(value ?? '')
  if (orderFilters[key] === next) return
  orderFilters[key] = next
  orderPagination.page = 1
  toList()
  void loadOrders()
}
const clearFilters = () => {
  orderFilters.status = ''
  orderFilters.payment_type = ''
  orderFilters.order_type = ''
  orderPagination.page = 1
  toList()
  void loadOrders()
}
const optionLabel = (options: { value: string; label: string }[], value: string) => options.find((o) => o.value === value)?.label ?? value
const barChips = computed<BarChip[]>(() => {
  const chips: BarChip[] = []
  if (orderFilters.order_type) chips.push({ key: 'order_type', label: t('payment.admin.orderType'), value: optionLabel(orderTypeFilterOptions.value, orderFilters.order_type) })
  if (orderFilters.status) chips.push({ key: 'status', label: t('payment.orders.status'), value: optionLabel(statusFilterOptions.value, orderFilters.status) })
  if (orderFilters.payment_type) chips.push({ key: 'payment_type', label: t('payment.orders.paymentMethod'), value: optionLabel(paymentTypeFilterOptions.value, orderFilters.payment_type) })
  return chips
})
const removeChip = (key: string) => setFilter(key as FilterKey, '')
const barStamp = computed(() => (syncedAt.value === null ? null : stampTime(new Date(syncedAt.value))))
const pageRange = computed(() => {
  const count = orders.value.length
  const from = count ? (orderPagination.page - 1) * orderPagination.page_size + 1 : 0
  return { from, to: count ? from + count - 1 : 0, total: orderPagination.total }
})

// ---- The paper ----
const tableAreaRef = ref<HTMLElement | null>(null)
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => (tableRef.value as { tableWrapperEl?: HTMLElement } | null)?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(columns.value) })
const toList = () => paper.scrollToList(() => (tableRef.value as { scrollToTop?: () => void } | null)?.scrollToTop?.())

// ---- The row's action and the drawer ----
const rowAction = (row: AdminOrderRow) => orderAction(row.status, { canManage: canManage.value, canRefund: canRefund.value }, row.paid_at)
const drawer = reactive<{ open: boolean; id: number | null }>({ open: false, id: null })
const drawerOrder = computed(() => (drawer.id === null ? null : detailOrder.value?.id === drawer.id ? detailOrder.value : orders.value.find((o) => o.id === drawer.id) ?? null))
const rowIds = computed(() => orders.value.map((o) => o.id))
const rowClass = (row: AdminOrderRow) => ({ 'is-active': drawer.open && drawer.id === row.id })
let rowClickOnControl = false
const noteRowClickTarget = (event: MouseEvent) => {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [data-stop]')
}
const onRowClick = (row: AdminOrderRow) => {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  void showOrderDetail(row)
}

// A detail answer is written only while the drawer is still open on the order it asked for: opening another order,
// closing the drawer and a write's re-read all move the sequence on.
let detailSeq = 0
function showOrderDetail(order: AdminOrderRow) {
  if (!order) return
  detailOrder.value = null
  orderAuditLogs.value = []
  drawer.id = order.id
  drawer.open = true
  void loadDetail(order)
}
async function loadDetail(base: AdminOrderRow) {
  const mine = ++detailSeq
  detailLoading.value = true
  try {
    const res = await adminPaymentAPI.getOrder(base.id)
    if (mine !== detailSeq || !drawer.open || drawer.id !== base.id) return
    const data = res.data as unknown as Record<string, unknown>
    if (data.order) detailOrder.value = { ...base, ...(data.order as AdminOrderRow) }
    orderAuditLogs.value = (data.auditLogs || data.audit_logs || []) as unknown as OrderAuditLog[]
  } catch (_err: unknown) {
    /* keep the list's order data */
  } finally {
    if (mine === detailSeq) detailLoading.value = false
  }
}
function onDrawerOpen(open: boolean) {
  drawer.open = open
  if (open) return
  detailSeq++
  detailLoading.value = false
  detailOrder.value = null
}

/**
 * After a write on an order: its cached detail is dropped (the drawer reads the re-read list row meanwhile), then the
 * list and, when the drawer is on it, the order's detail are read again.
 */
async function afterWrite(id: number) {
  if (detailOrder.value?.id === id) detailOrder.value = null
  const rereads: Promise<void>[] = [loadOrders()]
  if (drawer.open && drawer.id === id) {
    const row = orders.value.find((o) => o.id === id)
    if (row) rereads.push(loadDetail(row))
  }
  await Promise.all(rereads)
}
/** One write at a time per order: its action stays disabled from the click until the order's new state is read. */
async function withActing(id: number, run: () => Promise<void>) {
  if (actingIds.value.has(id)) return
  actingIds.value = new Set(actingIds.value).add(id)
  try {
    await run()
  } finally {
    const next = new Set(actingIds.value)
    next.delete(id)
    actingIds.value = next
  }
}

function act(key: OrderActionKey, order: AdminOrderRow) {
  if (key === 'cancel') void handleCancelOrder(order)
  else if (key === 'retry') void handleRetryOrder(order)
  else if (key === 'queryRefund') void handleQueryRefund(order)
  else openRefundDialog(order)
}

function handleCancelOrder(order: AdminOrderRow) {
  const id = order.id
  return withActing(id, async () => {
    try {
      await adminPaymentAPI.cancelOrder(id)
      appStore.showSuccess(t('payment.admin.orderCancelled'))
    } catch (err: unknown) {
      appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
      return
    }
    await afterWrite(id)
  })
}

function handleRetryOrder(order: AdminOrderRow) {
  const id = order.id
  return withActing(id, async () => {
    try {
      await adminPaymentAPI.retryRecharge(id)
      appStore.showSuccess(t('payment.admin.retrySuccess'))
    } catch (err: unknown) {
      appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
      return
    }
    await afterWrite(id)
  })
}

function openRefundDialog(order: AdminOrderRow) {
  refundTarget.value = { ...order }
  refundRequireForce.value = false
  refundWarning.value = ''
  showRefundDialog.value = true
}

function closeRefundDialog() {
  showRefundDialog.value = false
  refundRequireForce.value = false
  refundWarning.value = ''
}

function isRefundPendingWarning(warning: string | undefined): boolean {
  return /pending|处理中|待/.test(String(warning || '').toLowerCase())
}

async function handleRefund(data: { amount: number; reason: string; deduct_balance: boolean; force: boolean }) {
  const target = refundTarget.value
  if (!target || refundSubmitting.value) return
  const id = target.id
  const params = { amount: data.amount, reason: data.reason, deduct_balance: data.deduct_balance, force: data.force }
  refundSubmitting.value = true
  try {
    const res = await adminPaymentAPI.refundOrder(id, params)
    if (res.data.success) {
      appStore.showSuccess(t('payment.admin.refundSuccess'))
      closeRefundDialog()
      void afterWrite(id)
      return
    }
    if (isRefundPendingWarning(res.data.warning)) {
      appStore.showSuccess(t('payment.admin.refundPending'))
      closeRefundDialog()
      void afterWrite(id)
      return
    }
    if (res.data.require_force) {
      // Backend needs an explicit force confirmation (e.g. the user spent their
      // balance after requesting the refund). Keep the dialog open and surface
      // the force checkbox instead of dropping the admin back to the list.
      refundRequireForce.value = true
      refundWarning.value = res.data.warning || ''
      return
    }
    appStore.showError(res.data.warning || t('common.error'))
  } catch (err: unknown) {
    appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
  } finally {
    refundSubmitting.value = false
  }
}

function handleQueryRefund(order: AdminOrderRow) {
  const id = order.id
  return withActing(id, async () => {
    try {
      const res = await adminPaymentAPI.queryRefund(id)
      if (res.data.success) {
        appStore.showSuccess(t('payment.admin.refundSuccess'))
      } else if (isRefundPendingWarning(res.data.warning)) {
        appStore.showSuccess(t('payment.admin.refundPending'))
      } else {
        appStore.showError(res.data.warning || t('common.error'))
      }
    } catch (err: unknown) {
      appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
      return
    }
    await afterWrite(id)
  })
}

onMounted(() => void loadOrders())
</script>

<style scoped>
@media (min-width: 768px) {
  :deep(.action-heading > div) { padding-inline-end: 8px; }
}
.orders-filter {
  width: 136px;
}
/* The paid amount's parts (credited · bonus · fee) stay on their one line: the amount is two lines at most (G5). */
.ord-facts {
  white-space: nowrap;
}
</style>

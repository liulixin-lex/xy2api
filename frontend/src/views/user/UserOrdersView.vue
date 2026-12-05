<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): "updated at", refresh, the chosen status as a chip; recharging is the
         page's one ink drop. -->
    <PageBar :stamp="barStamp" :refreshing="loading">
      <!-- The slot is always there from 768px (the bar reads whether a page has filters once); the chip inside it
           comes and goes with the status. -->
      <template v-if="!phone" #filters>
        <UiChip v-if="currentFilter" :label="t('payment.orders.status')" :value="statusLabel(currentFilter)" data-test="orders-chip" @remove="setFilter('')" />
      </template>
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :label="t('common.refresh')" :disabled="loading" data-test="orders-refresh" @click="fetchOrders" />
        <UiButton variant="primary" class="btn--foldable" icon="creditCard" :label="t('payment.result.backToRecharge')" data-test="orders-recharge" @click="router.push('/purchase')" />
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the status in the bottom sheet, the chosen one as a tag, the count. -->
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="currentFilter ? 1 : 0" @clear-filters="setFilter('')">
          <template #sheet>
            <div class="pd-sheet-field" data-filter="status">
              <span class="pd-k">{{ t('payment.orders.status') }}</span>
              <Select :model-value="currentFilter" :options="statusFilters" :aria-label="t('payment.orders.status')" @update:model-value="setFilter(String($event ?? ''))" />
            </div>
          </template>
          <template v-if="currentFilter" #tags>
            <UiChip :label="t('payment.orders.status')" :value="statusLabel(currentFilter)" @remove="setFilter('')" />
          </template>
          <template #actions>
            <ListColumnSettings test-id="commerce-columns" :columns="optional.columns.value" :is-visible="optional.isVisible" :at-default="optional.atDefault.value" @toggle="optional.toggle" @reset="optional.reset" />
          </template>
          <template #info>
            <span data-test="orders-count">{{ t('common.table.count', { n: pagination.total.toLocaleString() }) }}</span>
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <!-- From 768px the paper's first block: the status, then the page's range. -->
        <div v-if="!phone" class="pd-tools">
          <UiSegmented size="sm" :model-value="currentFilter" :options="statusSegments" :aria-label="t('payment.orders.status')" data-test="orders-status-seg" @update:model-value="setFilter(String($event))" />
          <span class="pd-tools__sp"></span>
          <span v-if="pagination.total" class="pd-tools__range ld-num" data-test="orders-range">{{ rangeText }}</span>
          <ListColumnSettings test-id="commerce-columns" :columns="optional.columns.value" :is-visible="optional.isVisible" :at-default="optional.atDefault.value" @toggle="optional.toggle" @reset="optional.reset" />
        </div>
        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col">
          <OrderTable ref="orderTableRef" :head-class="paper.headClass.value" :orders="orders" :loading="loading" :scroll-label="t('nav.myOrders')" :is-visible="optional.isVisible">
            <!-- The row's actions: view a hosted checkout, cancel a pending order, ask for a refund. -->
            <template #actions="{ row }">
              <div class="ld-ops pd-order-ops">
                <button v-if="row.payment_type === 'stripe_hosted'" type="button" class="pd-op" data-test="order-view" @click="router.push({ path: '/payment/result', query: { order_id: row.id, out_trade_no: row.out_trade_no } })">
                  <Icon name="arrowRight" size="sm" />{{ t('common.view') }}
                </button>
                <button v-if="row.status === 'PENDING'" type="button" class="pd-op is-danger" data-test="order-cancel" @click="handleCancel(row.id)">
                  <Icon name="x" size="sm" />{{ t('payment.orders.cancel') }}
                </button>
                <button v-if="canRequestRefund(row)" type="button" class="pd-op" data-test="order-refund" @click="openRefundDialog(row)">
                  <Icon name="dollar" size="sm" />{{ t('payment.orders.requestRefund') }}
                </button>
                <CellEmpty class="pd-order-empty" v-if="row.payment_type !== 'stripe_hosted' && row.status !== 'PENDING' && !canRequestRefund(row)" />
              </div>
            </template>
          </OrderTable>
        </div>
        <!-- The page scrolls (from 1024px, the table fitting its paper): the pager is the paper's foot. -->
        <Pagination v-if="paper.pageScroll.value && pagination.total > 0" class="ld-pager" :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" :max-page-size="PAGE_SIZE_MAX" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>

      <template v-if="!paper.pageScroll.value && (pagination.total > 0 || loading)" #pagination>
        <Pagination :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" :max-page-size="PAGE_SIZE_MAX" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </TablePageLayout>

    <!-- Cancel Confirm Dialog -->
    <BaseDialog :show="!!cancelTargetId" :title="t('payment.orders.cancel')" width="narrow" @close="cancelTargetId = null">
      <p class="pd-dlg-text">{{ t('payment.confirmCancel') }}</p>
      <template #footer>
        <div class="pd-dlg-foot">
          <button type="button" class="btn btn--secondary" @click="cancelTargetId = null">{{ t('common.cancel') }}</button>
          <button type="button" class="btn btn--danger" data-test="confirm-cancel" :disabled="actionLoading" @click="confirmCancel">{{ actionLoading ? t('common.processing') : t('payment.orders.cancel') }}</button>
        </div>
      </template>
    </BaseDialog>

    <!-- Refund Dialog: the order's facts, then the reason (required). -->
    <BaseDialog :show="!!refundTarget" :title="t('payment.orders.requestRefund')" @close="refundTarget = null">
      <div v-if="refundTarget" class="pd-refund">
        <dl class="pd-kv">
          <dt>{{ t('payment.orders.orderId') }}</dt>
          <dd class="pd-num">#{{ refundTarget.id }}</dd>
          <dt>{{ t('payment.orders.amount') }}</dt>
          <dd class="pd-num">${{ refundTarget.amount.toFixed(2) }}</dd>
        </dl>
        <label class="pd-refund__field">
          <span class="input-label">{{ t('payment.refundReason') }}</span>
          <textarea v-model="refundReason" rows="3" class="input" :placeholder="t('payment.refundReasonPlaceholder')" data-test="refund-reason" />
        </label>
      </div>
      <template #footer>
        <div class="pd-dlg-foot">
          <button type="button" class="btn btn--secondary" @click="refundTarget = null">{{ t('common.cancel') }}</button>
          <button type="button" class="btn btn--primary" data-test="confirm-refund" :disabled="actionLoading || !refundReason.trim()" @click="confirmRefund">{{ actionLoading ? t('common.processing') : t('payment.orders.requestRefund') }}</button>
        </div>
      </template>
    </BaseDialog>
  </AppLayout>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useAppStore } from '@/stores'
import { paymentAPI } from '@/api/payment'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import { extractI18nErrorMessage } from '@/utils/apiError'
import type { PaymentOrder } from '@/types/payment'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import Pagination from '@/components/common/Pagination.vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Select from '@/components/common/Select.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import '@/components/payment/payDesk.css'
import { useTableViewport } from '@/composables/useTableViewport'
import OrderTable, { ORDER_DEFAULT_HIDDEN } from '@/components/payment/OrderTable.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import { useCdColumns } from '@/components/admin/commerceDesk/useCdColumns'

const { t } = useI18n()
const router = useRouter()
const appStore = useAppStore()

const loading = ref(false)
const actionLoading = ref(false)
const orders = ref<PaymentOrder[]>([])
const refundEligibleProviders = ref<Set<string>>(new Set())
const currentFilter = ref('')
const cancelTargetId = ref<number | null>(null)
const refundTarget = ref<PaymentOrder | null>(null)
const refundReason = ref('')
/**
 * The orders API serves at most 100 a page and answers with the size asked for: the pager offers no more and the request
 * asks for no more, so the paging goes by the size served (review 11, G3 #1).
 */
const PAGE_SIZE_MAX = API_PAGE_CAPS.paymentOrders
const pagination = reactive({ page: 1, page_size: 20, total: 0 })

const { phone, desktop } = useTableViewport()
/** From 768px the table's optional columns (round 18, G1): the order's id (hidden until shown) and its type. */
const optional = useCdColumns({
  storageKey: 'user-orders-hidden-columns',
  columns: () => [
    { key: 'id', label: t('payment.orders.orderId') },
    { key: 'order_type', label: t('payment.admin.orderType') }
  ],
  defaultHidden: ORDER_DEFAULT_HIDDEN
})
const tableAreaRef = ref<HTMLElement | null>(null)
const orderTableRef = ref<InstanceType<typeof OrderTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => orderTableRef.value?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(orderTableRef.value?.columns ?? []) })
/** "Updated at": each list answer. */
const barStamp = ref<string | null>(null)

const statusFilters = computed(() => [
  { value: '', label: t('common.all') },
  { value: 'PENDING', label: t('payment.status.pending') },
  { value: 'PROCESSING', label: t('payment.status.processing') },
  { value: 'COMPLETED', label: t('payment.status.completed') },
  { value: 'FAILED', label: t('payment.status.failed') },
  { value: 'REFUNDED', label: t('payment.status.refunded') },
])

const statusSegments = computed(() => statusFilters.value.map((option) => ({ value: option.value, label: option.label })))
const statusLabel = (value: string) => statusFilters.value.find((option) => option.value === value)?.label ?? value
const rangeText = computed(() => {
  const { page, page_size: size, total } = pagination
  const n = (value: number) => value.toLocaleString('en-US')
  return t('admin.listDesk.range', { from: n((page - 1) * size + 1), to: n(Math.min(page * size, total)), total: n(total) })
})

/** A new status: back to the first page and the top of the list. */
function setFilter(value: string) {
  if (value === currentFilter.value) return
  currentFilter.value = value
  handlePageChange(1)
}

/** Status, page and page size are bound to a request number: only the newest request writes rows, total, errors and loading. */
let ordersSeq = 0

async function fetchOrders() {
  const seq = ++ordersSeq
  loading.value = true
  try {
    const res = await paymentAPI.getMyOrders({
      page: pagination.page,
      page_size: Math.min(pagination.page_size, PAGE_SIZE_MAX),
      status: currentFilter.value || undefined,
    })
    if (seq !== ordersSeq) return
    orders.value = res.data.items || []
    pagination.total = res.data.total || 0
    if (res.data.page_size > 0) pagination.page_size = res.data.page_size
    barStamp.value = stampTime(new Date())
  } catch (err: unknown) {
    if (seq !== ordersSeq) return
    appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
  } finally {
    if (seq === ordersSeq) loading.value = false
  }
}

function handlePageChange(page: number) {
  pagination.page = page
  paper.scrollToList(() => {})
  fetchOrders()
}
function handlePageSizeChange(size: number) { pagination.page_size = size; pagination.page = 1; fetchOrders() }

function handleCancel(orderId: number) { cancelTargetId.value = orderId }

async function confirmCancel() {
  if (!cancelTargetId.value) return
  actionLoading.value = true
  try {
    await paymentAPI.cancelOrder(cancelTargetId.value)
    appStore.showSuccess(t('common.success'))
    cancelTargetId.value = null
    await fetchOrders()
  } catch (err: unknown) {
    appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
  } finally {
    actionLoading.value = false
  }
}

function openRefundDialog(order: PaymentOrder) { refundTarget.value = order; refundReason.value = '' }

async function confirmRefund() {
  if (!refundTarget.value || !refundReason.value.trim()) return
  actionLoading.value = true
  try {
    await paymentAPI.requestRefund(refundTarget.value.id, { reason: refundReason.value.trim() })
    appStore.showSuccess(t('common.success'))
    refundTarget.value = null
    refundReason.value = ''
    await fetchOrders()
  } catch (err: unknown) {
    appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
  } finally {
    actionLoading.value = false
  }
}

function canRequestRefund(order: PaymentOrder): boolean {
  if (order.status !== 'COMPLETED') return false
  if (!order.provider_instance_id) return false
  return refundEligibleProviders.value.has(order.provider_instance_id)
}

async function loadRefundEligibility() {
  try {
    const res = await paymentAPI.getRefundEligibleProviders()
    refundEligibleProviders.value = new Set(res.data.provider_instance_ids || [])
  } catch { /* ignore — default to hiding refund button */ }
}

onMounted(() => { fetchOrders(); loadRefundEligibility() })
</script>

<style scoped>
.pd-order-ops {
  justify-content: flex-start;
  gap: 4px;
}
.pd-order-empty { margin-inline-start: 8px; }
.pd-sheet-field {
  display: grid;
  gap: 6px;
}
.pd-dlg-text {
  margin: 0;
  color: var(--ink-2);
  font-size: var(--fs-ui);
  line-height: 1.6;
}
.pd-dlg-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.pd-refund {
  display: grid;
  gap: 16px;
}
.pd-refund__field {
  display: block;
}
.pd-refund__field textarea {
  resize: vertical;
}
</style>

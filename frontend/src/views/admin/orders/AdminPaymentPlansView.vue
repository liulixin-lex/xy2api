<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): "updated at", refresh, "create plan". -->
    <PageBar :stamp="barStamp" :refreshing="plansLoading">
      <template #actions>
        <ListColumnSettings test-id="commerce-columns" :columns="optional.columns.value" :is-visible="optional.isVisible" :at-default="optional.atDefault.value" @toggle="optional.toggle" @reset="optional.reset" />
        <UiButton variant="ghost" icon="refresh" icon-only :label="t('admin.commerceDesk.refresh')" :disabled="plansLoading" data-test="plans-refresh" @click="loadPlans" />
        <UiButton v-if="canEditPlans" variant="primary" icon="plus" class="btn--foldable" :label="t('payment.admin.createPlan')" data-test="plans-create" @click="openPlanEdit(null)" />
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <template #table>
        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
          <DataTable
            :head-class="paper.headClass.value"
            ref="tableRef"
            :scroll-label="t('nav.paymentPlans')"
            :columns="planColumns"
            :data="plans"
            :loading="plansLoading"
            row-key="id"
            :row-class="rowClass"
            clickable-rows
            :sticky-actions-column="!phone"
            @row-click="onRowClick"
          >
            <template #cell-name="{ value }">
              <BreakText :text="value" kind="name" class="ld-c__p--strong" />
            </template>
            <template #cell-id="{ row }">
              <span class="ld-num">#{{ row.id }}</span>
            </template>
            <template #cell-features="{ row }">
              <span class="ld-num">{{ row.features?.length ?? 0 }}</span>
            </template>
            <!-- The group as its capsule (icon, name, rate: one field, G1); a group no longer there, its id and the
                 word on one line. Round 19: a plan sells a subscription group, so its capsule takes the subscription
                 shade (the owner's choice A); the rate stays in the pocket, the subscription in the tip. -->
            <template #cell-group_id="{ value }">
              <span v-if="isGroupMissing(value)" class="pl-missing">
                <span class="ld-num ld-muted">#{{ value }}</span>
                <span class="ld-state"><StatusDot tone="error" />{{ t('payment.admin.groupMissing') }}</span>
              </span>
              <GroupBadge v-else-if="getGroup(value)" :name="getGroup(value)!.name" :platform="getGroup(value)!.platform" :subscription-type="getGroup(value)!.subscription_type" :rate-multiplier="getGroup(value)!.rate_multiplier" always-show-rate :second-line="false" />
              <CellEmpty v-else />
            </template>
            <!-- The price, then its currency label and the struck original price. -->
            <template #cell-price="{ value, row }">
              <div class="ld-c ld-c--end">
                <span class="ld-c__p ld-num">{{ planCurrencySymbol(row.currency) }}{{ (value ?? 0).toFixed(2) }}</span>
                <span v-if="row.currency || row.original_price" class="ld-c__s ld-num"><template v-if="row.currency">{{ row.currency }}</template><span v-if="row.currency && row.original_price" class="ld-sep">·</span><s v-if="row.original_price">{{ planCurrencySymbol(row.currency) }}{{ row.original_price.toFixed(2) }}</s></span>
              </div>
            </template>
            <template #cell-validity_days="{ value, row }">
              <span class="ld-num">{{ value }} {{ t('payment.admin.' + planUnit(row.validity_unit)) }}</span>
            </template>
            <template #cell-for_sale="{ value, row }">
              <UiSwitch :model-value="!!value" size="sm" :disabled="!canEditPlans" :aria-label="`${t('payment.admin.forSale')} ${row.name}`" data-test="plan-for-sale" @update:model-value="toggleForSale(row)" />
            </template>
            <template #cell-sort_order="{ value }">
              <span class="ld-num ld-muted">{{ value }}</span>
            </template>
            <!-- Only with the right to edit: a read-only admin has no actions column at all. -->
            <template #cell-actions="{ row }">
              <div class="ld-ops">
                <button type="button" class="ld-op cd-op--text cd-op--stack" :aria-label="`${t('common.edit')} ${row.name}`" data-test="row-edit" @click="openPlanEdit(row)">
                  <Icon name="edit" size="sm" /><span class="cd-op__w">{{ t('common.edit') }}</span>
                </button>
                <button type="button" class="ld-op cd-op--text cd-op--stack cd-op--danger" :aria-label="`${t('common.delete')} ${row.name}`" data-test="row-delete" @click="confirmDeletePlan(row)">
                  <Icon name="trash" size="sm" /><span class="cd-op__w">{{ t('common.delete') }}</span>
                </button>
              </div>
            </template>
            <template #empty><p class="tbl-empty" data-test="table-empty">{{ t('empty.noData') }}</p></template>
          </DataTable>
        </div>
      </template>
    </TablePageLayout>

    <PlanDrawer
      v-model:open="drawer.open"
      :plan="drawerPlan"
      :ids="rowIds"
      :groups="groups"
      :can-edit="canEditPlans"
      @navigate="(id: number) => (drawer.id = id)"
      @edit="(plan: SubscriptionPlan) => closeDrawerThen(() => openPlanEdit(plan))"
      @delete="(plan: SubscriptionPlan) => closeDrawerThen(() => confirmDeletePlan(plan))"
    />

    <!-- Plan Edit Dialog -->
    <PlanEditDialog :show="showPlanDialog" :plan="editingPlan" :groups="groups" :payment-config="paymentConfig" @close="showPlanDialog = false" @saved="loadPlans" />

    <ConfirmDialog :show="showDeletePlanDialog" :title="t('payment.admin.deletePlan')" :message="t('payment.admin.deletePlanConfirm')" :confirm-text="t('common.delete')" danger @confirm="handleDeletePlan" @cancel="showDeletePlanDialog = false" />
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * Subscription plans (batch 3 page guide §1): the list on paper (all plans, one request), two-line plan and price
 * cells, the group's badge (or "missing"), the sale switch in the row, edit and delete; a row opens the plan's drawer
 * (description, group limits, features). Create and edit are the plan form dialog.
 */
import { ref, reactive, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { adminPaymentAPI } from '@/api/admin/payment'
import type { AdminPaymentConfig } from '@/api/admin/payment'
import { extractI18nErrorMessage } from '@/utils/apiError'
import adminAPI from '@/api/admin'
import type { SubscriptionPlan } from '@/types/payment'
import type { AdminGroup } from '@/types'
import type { Column } from '@/components/common/types'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import DataTable from '@/components/common/DataTable.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import { useTableViewport } from '@/composables/useTableViewport'
import GroupBadge from '@/components/common/GroupBadge.vue'
import BreakText from '@/components/common/BreakText.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import { useCdColumns } from '@/components/admin/commerceDesk/useCdColumns'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import '@/components/admin/commerceDesk/commerceDesk.css'
import PlanEditDialog from './PlanEditDialog.vue'
import PlanDrawer from './PlanDrawer.vue'
import { currencySymbol } from '@/components/payment/currency'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { useAdminAccessStore } from '@/stores/adminAccess'
import { planUnit } from './planUnit'

const { t } = useI18n()
const { phone, desktop } = useTableViewport()
const appStore = useAppStore()
// 新建、编辑、删除和上下架套餐需要“加减余额”权限
const { canManage, has } = useAdminPermission('orders')
const canEditPlans = computed(() => canManage.value && has('users.balance_adjust'))
const adminAccess = useAdminAccessStore()
const syncedAt = ref<number | null>(null)

function planCurrencySymbol(currency?: string): string {
  return currencySymbol(currency || 'USD')
}

// ==================== Groups ====================

const groups = ref<AdminGroup[]>([])
const paymentConfig = ref<AdminPaymentConfig | null>(null)

async function loadGroups() {
  try {
    groups.value = await adminAPI.groups.getAll()
  } catch {
    /* ignore */
  }
}

async function loadPaymentConfig() {
  // 普通管理员不能读取支付配置：价格预览所需的汇率和手续费来自 /me/access
  if (adminAccess.isOperator) {
    await adminAccess.ensureLoaded()
    const settings = adminAccess.settings
    paymentConfig.value = settings
      ? ({
          subscription_usd_to_cny_rate: settings.payment_subscription_usd_to_cny_rate,
          recharge_fee_rate: settings.payment_recharge_fee_rate
        } as AdminPaymentConfig)
      : null
    return
  }
  try {
    const res = await adminPaymentAPI.getConfig()
    paymentConfig.value = res.data
  } catch {
    /* preview only */
  }
}

function getGroup(id: number): AdminGroup | undefined {
  return groups.value.find((g) => g.id === id)
}

function isGroupMissing(id: number): boolean {
  return id > 0 && !groups.value.find((g) => g.id === id)
}

// ==================== Plans ====================

const plansLoading = ref(false)
const plans = ref<SubscriptionPlan[]>([])
const showPlanDialog = ref(false)
const showDeletePlanDialog = ref(false)
const editingPlan = ref<SubscriptionPlan | null>(null)
const deletingPlanId = ref<number | null>(null)

/**
 * Round 18: one field a column (G1) — the name, the id and the feature count (both optional), the group's capsule as
 * one field; the price stays one amount read in two lines (the price; its currency and the struck original). Figures
 * on the right (G3: the validity too). No column takes the spare width (G2). A read-only admin gets no actions column.
 */
const allPlanColumns = computed((): Column[] => [
  { key: 'name', label: t('payment.admin.planName'), wrap: 200 },
  { key: 'id', label: t('admin.plansDesk.id') },
  { key: 'features', label: t('admin.plansDesk.featureCount'), align: 'right' },
  { key: 'group_id', label: t('payment.admin.group') },
  { key: 'price', label: t('payment.admin.price'), align: 'right' },
  { key: 'validity_days', label: t('payment.admin.validity'), align: 'right' },
  { key: 'for_sale', label: t('payment.admin.forSale') },
  { key: 'sort_order', label: t('payment.admin.sortOrder'), align: 'right' },
  { key: 'actions', label: t('common.actions'), align: 'right', headerClass: 'action-heading' }
])
const optional = useCdColumns({
  storageKey: 'admin-plans-hidden-columns',
  columns: () => [
    { key: 'id', label: t('admin.plansDesk.id') },
    { key: 'features', label: t('admin.plansDesk.featureCount') }
  ],
  defaultHidden: ['id', 'features']
})
const planColumns = computed((): Column[] =>
  allPlanColumns.value.filter((column) => {
    if (column.key === 'actions') return canEditPlans.value
    return optional.isVisible(column.key)
  })
)

async function loadPlans() {
  plansLoading.value = true
  try {
    const res = await adminPaymentAPI.getPlans()
    // Backend returns features as newline-separated string; parse to array
    plans.value = (res.data || []).map((p: Omit<SubscriptionPlan, 'features'> & { features: string | string[] }) => ({
      ...p,
      features: typeof p.features === 'string' ? p.features.split('\n').map((f: string) => f.trim()).filter(Boolean) : p.features || []
    }))
    syncedAt.value = Date.now()
  } catch (err: unknown) {
    appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
  } finally {
    plansLoading.value = false
  }
}

function openPlanEdit(plan: SubscriptionPlan | null) {
  editingPlan.value = plan
  showPlanDialog.value = true
}

/** Quick toggle for_sale from the list */
async function toggleForSale(plan: SubscriptionPlan) {
  try {
    await adminPaymentAPI.updatePlan(plan.id, { for_sale: !plan.for_sale })
    plan.for_sale = !plan.for_sale
  } catch (err: unknown) {
    appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
  }
}

function confirmDeletePlan(plan: SubscriptionPlan) {
  deletingPlanId.value = plan.id
  showDeletePlanDialog.value = true
}
async function handleDeletePlan() {
  if (!deletingPlanId.value) return
  try {
    await adminPaymentAPI.deletePlan(deletingPlanId.value)
    appStore.showSuccess(t('common.deleted'))
    showDeletePlanDialog.value = false
    loadPlans()
  } catch (err: unknown) {
    appStore.showError(extractI18nErrorMessage(err, t, 'payment.errors', t('common.error')))
  }
}

// ---- The bar, the paper and the drawer ----
const barStamp = computed(() => (syncedAt.value === null ? null : stampTime(new Date(syncedAt.value))))
const tableAreaRef = ref<HTMLElement | null>(null)
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => (tableRef.value as { tableWrapperEl?: HTMLElement } | null)?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(planColumns.value) })
const drawer = reactive<{ open: boolean; id: number | null }>({ open: false, id: null })
const drawerPlan = computed(() => (drawer.id === null ? null : plans.value.find((p) => p.id === drawer.id) ?? null))
const rowIds = computed(() => plans.value.map((p) => p.id))
const rowClass = (row: SubscriptionPlan) => ({ 'is-active': drawer.open && drawer.id === row.id })
const closeDrawerThen = (next: () => void) => {
  drawer.open = false
  next()
}
let rowClickOnControl = false
const noteRowClickTarget = (event: MouseEvent) => {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [role="switch"], [data-stop]')
}
const onRowClick = (row: SubscriptionPlan) => {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  drawer.id = row.id
  drawer.open = true
}

// ==================== Lifecycle ====================

onMounted(() => {
  loadGroups()
  loadPaymentConfig()
  loadPlans()
})
</script>

<style scoped>
@media (min-width: 768px) {
  :deep(.action-heading > div) { padding-inline-end: 6px; }
}
/* A plan whose group is gone: its id and the word side by side, one line. */
.pl-missing {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
</style>

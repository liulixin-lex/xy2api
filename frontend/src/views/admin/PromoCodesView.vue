<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): "updated at", refresh, "create"; the status filter as a chip. -->
    <PageBar :stamp="barStamp" :refreshing="loading">
      <template v-if="!phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeChip" />
      </template>
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :label="t('admin.commerceDesk.refresh')" :disabled="loading" data-test="promo-refresh" @click="loadCodes" />
        <UiButton v-if="canIssue" variant="primary" icon="plus" class="btn--foldable" :label="t('admin.promo.createCode')" data-test="promo-create" @click="openCreate" />
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the toolbar's phone form, the status in its bottom sheet. -->
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="barChips.length" @clear-filters="setStatus('')">
          <template v-if="hasIssue" #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ t('admin.promoDesk.search') }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input :value="searchQuery" type="text" :placeholder="t('admin.promoDesk.search')" class="table-toolbar__input" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
            </label>
          </template>
          <template #sheet>
            <div class="ld-sheet__field" data-filter="status">
              <span class="ld-sheet__k">{{ t('admin.promo.columns.status') }}</span>
              <Select :model-value="filters.status" :options="filterStatusOptions" :aria-label="t('admin.promo.columns.status')" @update:model-value="setStatus($event)" />
            </div>
          </template>
          <template #tags>
            <UiChip v-for="chip in barChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeChip()" />
          </template>
          <template #info>
            <span>{{ t('common.table.count', { n: pagination.total.toLocaleString() }) }}</span>
          </template>
          <template #actions>
            <ListColumnSettings :columns="toggleableColumns" :is-visible="columnVisibility.isVisible" :at-default="columnVisibility.atDefault.value" test-id="promo-columns" @toggle="columnVisibility.toggle" @reset="columnVisibility.reset" />
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <!-- From 768px the paper's first block: the search (for those who may issue codes) and the status. -->
        <ListToolRow
          v-if="!phone"
          :class="{ 'cd-no-search': !hasIssue }"
          :search="searchQuery"
          :placeholder="t('admin.promoDesk.search')"
          :range="pageRange"
          :sort-hint="null"
          @update:search="onSearchInput"
        >
          <UiSegmented size="sm" :model-value="filters.status" :options="statusSegments" :aria-label="t('admin.promo.columns.status')" data-test="promo-status-seg" @update:model-value="setStatus($event)" />
          <template #tools>
            <ListColumnSettings :columns="toggleableColumns" :is-visible="columnVisibility.isVisible" :at-default="columnVisibility.atDefault.value" test-id="promo-columns" @toggle="columnVisibility.toggle" @reset="columnVisibility.reset" />
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
          <DataTable
            :head-class="paper.headClass.value"
            ref="tableRef"
            :scroll-label="t('admin.promo.title')"
            :columns="columns"
            :data="codes"
            :loading="loading"
            row-key="id"
            :row-class="rowClass"
            clickable-rows
            :server-side-sort="true"
            :sticky-first-column="!phone"
            :sticky-actions-column="!phone"
            default-sort-key="created_at"
            default-sort-order="desc"
            @sort="handleSort"
            @row-click="onRowClick"
          >
            <template #cell-code="{ row }">
              <span class="cd-code cd-code--pill promo-code" data-test="promo-code">
                <span class="cd-code__t ld-c__p--strong">{{ row.code }}</span>
                <button
                  type="button"
                  class="cd-copy row-tool"
                  :class="{ 'is-done': copiedCode === row.code }"
                  :aria-label="copiedCode === row.code ? t('admin.promo.copied') : t('keys.copyToClipboard')"
                  v-tip="copiedCode === row.code ? t('admin.commerceDesk.copied') : t('admin.commerceDesk.copy')"
                  data-test="promo-copy"
                  @click="copyToClipboard(row.code)"
                >
                  <Icon :name="copiedCode === row.code ? 'check' : 'copy'" size="sm" />
                </button>
              </span>
            </template>

            <template #cell-id="{ row }">
              <span class="ld-num ld-muted" data-test="promo-id">{{ row.id }}</span>
            </template>

            <!-- The notes: whole words, wrapping inside the column's cap at their natural points only. -->
            <template #cell-notes="{ row }">
              <BreakText v-if="row.notes" :text="row.notes" kind="name" class="promo-notes" data-test="promo-notes" />
              <CellEmpty v-else />
            </template>

            <!-- The bonus a sign-up is credited: the paid green. -->
            <template #cell-bonus_amount="{ value }">
              <span class="ld-c__p ld-num ld-c__p--strong" :class="{ 'amt-paid': value > 0 }">${{ value.toFixed(2) }}</span>
            </template>

            <!-- Uses: "used / limit", then what is left; an unlimited code's ∞ says it once. -->
            <template #cell-usage="{ row }">
              <div class="ld-c ld-c--end" data-test="promo-usage">
                <span class="ld-c__p ld-num">{{ row.used_count }} / {{ row.max_uses === 0 ? '∞' : row.max_uses }}</span>
                <span v-if="row.max_uses !== 0" class="ld-c__s ld-num">{{ t('admin.promoDesk.remaining', { n: Math.max(row.max_uses - row.used_count, 0) }) }}</span>
              </div>
            </template>

            <template #cell-status="{ row }">
              <span class="ld-state" :class="{ 'is-quiet': promoState(row, t).tone === 'ok' }">
                <StatusDot :tone="promoState(row, t).tone" />{{ promoState(row, t).label }}
              </span>
            </template>

            <template #cell-expires_at="{ value, row }">
              <span v-if="value" class="ld-num" :class="promoState(row, t).tone === 'back' ? 'ld-warn' : 'ld-muted'">{{ formatListDateTime(value) }}</span>
              <span v-else class="ld-muted">{{ t('admin.promo.neverExpires') }}</span>
            </template>

            <template #cell-created_at="{ value }">
              <span class="ld-num ld-muted">{{ formatListDateTime(value) }}</span>
            </template>

            <template #cell-actions="{ row }">
              <div class="ld-ops">
                <button v-if="canIssue && !phone" type="button" class="ld-op cd-op--text cd-op--stack" :aria-label="`${t('common.edit')} ${row.code}`" data-test="row-edit" @click="handleEdit(row)">
                  <Icon name="edit" size="sm" /><span class="cd-op__w">{{ t('common.edit') }}</span>
                </button>
                <button
                  type="button"
                  class="ld-op cd-op--text cd-op--stack"
                  :class="{ 'is-open': rowMenu.open && rowMenu.row?.id === row.id }"
                  :aria-label="`${t('common.more')} ${row.code}`"
                  aria-haspopup="menu"
                  :aria-expanded="rowMenu.open && rowMenu.row?.id === row.id ? 'true' : 'false'"
                  data-test="row-more"
                  @click="openRowMenu(row, $event)"
                >
                  <Icon name="more" size="sm" /><span class="cd-op__w">{{ t('common.more') }}</span>
                </button>
              </div>
            </template>
            <template #empty><p class="tbl-empty" data-test="table-empty">{{ t('admin.promo.noCodesYet') }}</p></template>
          </DataTable>
        </div>
        <Pagination v-if="paper.pageScroll.value && pagination.total > 0" class="ld-pager" :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>

      <template v-if="!paper.pageScroll.value && (pagination.total > 0 || loading)" #pagination>
        <Pagination :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" @update:page="handlePageChange" @update:pageSize="handlePageSizeChange" />
      </template>
    </TablePageLayout>

    <UiMenu
      :open="rowMenu.open"
      :anchor="rowMenu.anchor"
      :items="rowMenuItems"
      :aria-label="rowMenu.row?.code"
      @update:open="(open: boolean) => (rowMenu.open = open)"
      @select="onRowMenu"
    />

    <PromoDrawer
      v-model:open="drawer.open"
      v-model:tab="drawer.tab"
      :promo="drawerCode"
      :ids="rowIds"
      :can-edit="canIssue"
      :can-delete="canManage"
      @navigate="(id: number) => (drawer.id = id)"
      :link-copied="drawerCode !== null && copiedCode === `link:${drawerCode.id}`"
      @copy-link="(code: PromoCode) => copyRegisterLink(code)"
      @edit="(code: PromoCode) => closeDrawerThen(() => handleEdit(code))"
      @delete="(code: PromoCode) => closeDrawerThen(() => handleDelete(code))"
      @error="(message: string) => appStore.showError(message)"
    />

    <!-- Create -->
    <BaseDialog :show="showCreateDialog" :title="t('admin.promo.createCode')" width="normal" @close="showCreateDialog = false">
      <form id="create-promo-form" ref="createFormRef" class="fd space-y-5" novalidate data-test="promo-create-form" @submit.prevent="handleCreate">
        <div class="fd-row" data-field="code">
          <label class="input-label" for="promo-create-code">{{ t('admin.promo.code') }}</label>
          <div>
            <input id="promo-create-code" v-model="createForm.code" type="text" class="input font-mono uppercase" :placeholder="t('admin.promoDesk.codeHint')" />
          </div>
        </div>
        <div class="fd-row" data-field="bonus">
          <label class="input-label" for="promo-create-bonus">{{ t('admin.promo.bonusAmount') }}</label>
          <input id="promo-create-bonus" v-model.number="createForm.bonus_amount" type="number" step="0.01" min="0" class="input fd-num" data-test="promo-create-bonus" />
          <FormIssueText :issues="issues" field="bonus" />
        </div>
        <div class="fd-row" data-field="max">
          <label class="input-label" for="promo-create-max">{{ t('admin.promo.maxUses') }}</label>
          <input id="promo-create-max" v-model.number="createForm.max_uses" type="number" min="0" class="input fd-num" />
          <FormIssueText v-if="issues.text('max')" :issues="issues" field="max" />
          <p v-else class="input-hint">{{ t('admin.promoDesk.zeroUnlimited') }}</p>
        </div>
        <div class="fd-row" data-field="expires">
          <label class="input-label" for="promo-create-expires">{{ t('admin.promo.expiresAt') }}</label>
          <input id="promo-create-expires" v-model="createForm.expires_at_str" type="datetime-local" class="input fd-date" />
        </div>
        <div class="fd-row" data-field="notes">
          <label class="input-label" for="promo-create-notes">{{ t('admin.promo.notes') }}</label>
          <textarea id="promo-create-notes" v-model="createForm.notes" rows="2" class="input" :placeholder="t('admin.promo.notesPlaceholder')"></textarea>
        </div>
      </form>
      <template #footer>
        <div class="fd-foot">
          <button type="button" class="btn btn--secondary" @click="showCreateDialog = false">{{ t('common.cancel') }}</button>
          <button type="submit" form="create-promo-form" :disabled="creating" class="btn btn--primary" data-test="promo-create-submit">
            {{ creating ? t('common.creating') : t('common.create') }}
          </button>
        </div>
      </template>
    </BaseDialog>

    <!-- Edit -->
    <BaseDialog :show="showEditDialog" :title="t('admin.promo.editCode')" width="normal" @close="closeEditDialog">
      <form id="edit-promo-form" ref="editFormRef" class="fd space-y-5" novalidate data-test="promo-edit-form" @submit.prevent="handleUpdate">
        <div class="fd-row" data-field="code">
          <label class="input-label" for="promo-edit-code">{{ t('admin.promo.code') }}</label>
          <input id="promo-edit-code" v-model="editForm.code" type="text" class="input font-mono uppercase" />
          <FormIssueText :issues="issues" field="code" />
        </div>
        <div class="fd-row" data-field="bonus">
          <label class="input-label" for="promo-edit-bonus">{{ t('admin.promo.bonusAmount') }}</label>
          <input id="promo-edit-bonus" v-model.number="editForm.bonus_amount" type="number" step="0.01" min="0" class="input fd-num" />
          <FormIssueText :issues="issues" field="bonus" />
        </div>
        <div class="fd-row" data-field="max">
          <label class="input-label" for="promo-edit-max">{{ t('admin.promo.maxUses') }}</label>
          <input id="promo-edit-max" v-model.number="editForm.max_uses" type="number" min="0" class="input fd-num" />
          <FormIssueText v-if="issues.text('max')" :issues="issues" field="max" />
          <p v-else class="input-hint">{{ t('admin.promoDesk.zeroUnlimited') }}</p>
        </div>
        <div class="fd-row" data-field="status">
          <label class="input-label">{{ t('admin.promo.status') }}</label>
          <div>
            <UiSegmented :model-value="editForm.status" :options="statusOptions" :aria-label="t('admin.promo.status')" @update:model-value="editForm.status = $event as 'active' | 'disabled'" />
          </div>
        </div>
        <div class="fd-row" data-field="expires">
          <label class="input-label" for="promo-edit-expires">{{ t('admin.promo.expiresAt') }}</label>
          <input id="promo-edit-expires" v-model="editForm.expires_at_str" type="datetime-local" class="input fd-date" />
        </div>
        <div class="fd-row" data-field="notes">
          <label class="input-label" for="promo-edit-notes">{{ t('admin.promo.notes') }}</label>
          <textarea id="promo-edit-notes" v-model="editForm.notes" rows="2" class="input"></textarea>
        </div>
      </form>
      <template #footer>
        <div class="fd-foot">
          <button type="button" class="btn btn--secondary" @click="closeEditDialog">{{ t('common.cancel') }}</button>
          <button type="submit" form="edit-promo-form" :disabled="updating" class="btn btn--primary">
            {{ updating ? t('common.saving') : t('common.save') }}
          </button>
        </div>
      </template>
    </BaseDialog>

    <!-- Delete Confirmation Dialog -->
    <ConfirmDialog
      :show="showDeleteDialog"
      :title="t('admin.promo.deleteCode')"
      :message="t('admin.promo.deleteCodeConfirm')"
      :confirm-text="t('common.delete')"
      :cancel-text="t('common.cancel')"
      danger
      @confirm="confirmDelete"
      @cancel="showDeleteDialog = false"
    />
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * Promo codes (batch 3 page guide §1): the list on paper with the search (for those who may issue codes) and the
 * status, two-line cells, a row's edit and "⋯" (sign-up link, usage records, delete), a drawer per code (its facts and
 * its usage records, page by page), and the create and edit form dialogs with in-place checks.
 */
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { useClipboard } from '@/composables/useClipboard'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { useTableViewport } from '@/composables/useTableViewport'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import { useFormIssues } from '@/composables/useFormIssues'
import FormIssueText from '@/components/desk/list/FormIssueText.vue'
import { adminAPI } from '@/api/admin'
import { formatDateTimeLocalInput, formatListDateTime } from '@/utils/format'
import type { PromoCode } from '@/types'
import type { Column } from '@/components/common/types'
import type { MenuItem, SegmentedOption } from '@/components/ui/types'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Select from '@/components/common/Select.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import BreakText from '@/components/common/BreakText.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import AccountBarChips, { type BarChip } from '@/components/desk/AccountBarChips.vue'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import '@/components/desk/list/formDialog.css'
import '@/components/admin/rowTools.css'
import '@/components/admin/commerceDesk/commerceDesk.css'
import PromoDrawer from '@/components/admin/promo/PromoDrawer.vue'
import { promoRegisterLink, promoState, type PromoDrawerTab } from '@/components/admin/promo/promoState'
import { vTip } from '@/utils/tip'
import { useAdminPermission } from '@/composables/useAdminPermission'

const { t } = useI18n()
const { phone, desktop } = useTableViewport()
const appStore = useAppStore()
const { canManage, has } = useAdminPermission('promo_codes')
// 新建、编辑优惠码和按优惠码搜索需要“生成兑换码”权限
const hasIssue = computed(() => has('redeem_codes.issue'))
const canIssue = computed(() => canManage.value && hasIssue.value)
const { copiedKey: copiedCode, copyToClipboard: clipboardCopy } = useClipboard()

// State
const codes = ref<PromoCode[]>([])
const loading = ref(false)
const creating = ref(false)
const updating = ref(false)
const searchQuery = ref('')
const syncedAt = ref<number | null>(null)

const filters = reactive({
  status: ''
})

const pagination = reactive({
  page: 1,
  page_size: getPersistedPageSize(),
  total: 0
})
const sortState = reactive({
  sort_by: 'created_at',
  sort_order: 'desc' as 'asc' | 'desc'
})

// Dialogs
const showCreateDialog = ref(false)
const showEditDialog = ref(false)
const showDeleteDialog = ref(false)

const editingCode = ref<PromoCode | null>(null)
const deletingCode = ref<PromoCode | null>(null)

// Forms
const createForm = reactive({
  code: '',
  bonus_amount: 1,
  max_uses: 0,
  expires_at_str: '',
  notes: ''
})

const editForm = reactive({
  code: '',
  bonus_amount: 0,
  max_uses: 0,
  status: 'active' as 'active' | 'disabled',
  expires_at_str: '',
  notes: ''
})

// Options
const filterStatusOptions = computed(() => [
  { value: '', label: t('admin.promo.allStatus') },
  { value: 'active', label: t('admin.promo.statusActive') },
  { value: 'disabled', label: t('admin.promo.statusDisabled') }
])
const statusSegments = computed<SegmentedOption<string>[]>(() => [
  { value: '', label: t('admin.listDesk.all') },
  { value: 'active', label: t('admin.promo.statusActive') },
  { value: 'disabled', label: t('admin.promo.statusDisabled') }
])

const statusOptions = computed<SegmentedOption<'active' | 'disabled'>[]>(() => [
  { value: 'active', label: t('admin.promo.statusActive') },
  { value: 'disabled', label: t('admin.promo.statusDisabled') }
])

const allColumns = computed<Column[]>(() => [
  { key: 'code', label: t('admin.promo.columns.code') },
  { key: 'id', label: t('admin.promo.columns.id') },
  { key: 'notes', label: t('admin.promo.columns.notes'), wrap: 200 },
  { key: 'bonus_amount', label: t('admin.promo.columns.bonusAmount'), sortable: true, align: 'right' },
  { key: 'usage', label: t('admin.promo.columns.usage'), align: 'right' },
  { key: 'status', label: t('admin.promo.columns.status'), sortable: true },
  { key: 'expires_at', label: t('admin.promo.columns.expiresAt'), sortable: true },
  { key: 'created_at', label: t('admin.promo.columns.createdAt'), sortable: true },
  { key: 'actions', label: t('admin.promo.columns.actions'), align: 'right' }
])
/** The code and the actions always show; the rest can be hidden (the id is, by default). */
const PINNED_COLUMNS = new Set(['code', 'actions'])
const PROMO_HIDDEN_COLUMNS_KEY = 'promo-hidden-columns'
const toggleableColumns = computed(() => allColumns.value.filter((column) => !PINNED_COLUMNS.has(column.key)))
const columnVisibility = useColumnVisibility({
  keys: computed(() => toggleableColumns.value.map((column) => column.key)),
  wide: { storageKey: PROMO_HIDDEN_COLUMNS_KEY, defaultHidden: ['id'] },
  narrow: { storageKey: `${PROMO_HIDDEN_COLUMNS_KEY}-narrow`, defaultHidden: ['id'] }
})
const columns = computed<Column[]>(() =>
  allColumns.value.filter((column) => PINNED_COLUMNS.has(column.key) || columnVisibility.isVisible(column.key))
)

// API calls
let abortController: AbortController | null = null

const loadCodes = async () => {
  if (abortController) {
    abortController.abort()
  }
  const currentController = new AbortController()
  abortController = currentController
  loading.value = true

  try {
    const response = await adminAPI.promo.list(
      pagination.page,
      pagination.page_size,
      {
        status: filters.status || undefined,
        search: (hasIssue.value && searchQuery.value) || undefined,
        sort_by: sortState.sort_by,
        sort_order: sortState.sort_order
      },
      { signal: currentController.signal }
    )
    if (currentController.signal.aborted || abortController !== currentController) return

    codes.value = response.items
    pagination.total = response.total
    syncedAt.value = Date.now()
  } catch (error: any) {
    if (currentController.signal.aborted || abortController !== currentController || error?.name === 'AbortError' || error?.code === 'ERR_CANCELED') {
      return
    }
    appStore.showError(t('admin.promo.failedToLoad'))
    console.error('Error loading promo codes:', error)
  } finally {
    if (abortController === currentController) {
      loading.value = false
      abortController = null
    }
  }
}

let searchTimeout: ReturnType<typeof setTimeout>
const handleSearch = () => {
  clearTimeout(searchTimeout)
  searchTimeout = setTimeout(() => {
    pagination.page = 1
    toList()
    loadCodes()
  }, 300)
}
const onSearchInput = (value: string) => {
  searchQuery.value = value
  handleSearch()
}

const handlePageChange = (page: number) => {
  pagination.page = page
  toList()
  loadCodes()
}

const handlePageSizeChange = (pageSize: number) => {
  pagination.page_size = pageSize
  pagination.page = 1
  toList()
  loadCodes()
}

const handleSort = (key: string, order: 'asc' | 'desc') => {
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  loadCodes()
}

const setStatus = (value: unknown) => {
  const next = String(value ?? '')
  if (filters.status === next) return
  filters.status = next
  pagination.page = 1
  toList()
  loadCodes()
}
const barChips = computed<BarChip[]>(() =>
  filters.status ? [{ key: 'status', label: t('admin.promo.columns.status'), value: filters.status === 'active' ? t('admin.promo.statusActive') : t('admin.promo.statusDisabled') }] : []
)
const removeChip = () => setStatus('')
const barStamp = computed(() => (syncedAt.value === null ? null : stampTime(new Date(syncedAt.value))))
const pageRange = computed(() => {
  const count = codes.value.length
  const from = count ? (pagination.page - 1) * pagination.page_size + 1 : 0
  return { from, to: count ? from + count - 1 : 0, total: pagination.total }
})

// ---- The paper: from 1024px the page scrolls and the header sticks under the bar while the table fits ----
const tableAreaRef = ref<HTMLElement | null>(null)
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => (tableRef.value as { tableWrapperEl?: HTMLElement } | null)?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(columns.value) })
const toList = () => paper.scrollToList(() => (tableRef.value as { scrollToTop?: () => void } | null)?.scrollToTop?.())

// ---- The drawer ----
const drawer = reactive<{ open: boolean; id: number | null; tab: PromoDrawerTab }>({ open: false, id: null, tab: 'overview' })
const drawerCode = computed(() => (drawer.id === null ? null : codes.value.find((code) => code.id === drawer.id) ?? null))
const rowIds = computed(() => codes.value.map((code) => code.id))
const rowClass = (row: PromoCode) => ({ 'is-active': drawer.open && drawer.id === row.id })
const openDrawer = (row: PromoCode, tab: PromoDrawerTab = 'overview') => {
  drawer.id = row.id
  drawer.tab = tab
  drawer.open = true
}
const closeDrawerThen = (next: () => void) => {
  drawer.open = false
  next()
}
let rowClickOnControl = false
const noteRowClickTarget = (event: MouseEvent) => {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [data-stop]')
}
const onRowClick = (row: PromoCode) => {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  openDrawer(row)
}

// ---- A row's "⋯": edit (a phone, where the pencil goes), the sign-up link, usage records, delete ----
const rowMenu = reactive<{ open: boolean; row: PromoCode | null; anchor: HTMLElement | null }>({ open: false, row: null, anchor: null })
const openRowMenu = (row: PromoCode, event: MouseEvent) => {
  const anchor = event.currentTarget as HTMLElement
  const same = rowMenu.open && rowMenu.row?.id === row.id
  rowMenu.row = row
  rowMenu.anchor = anchor
  rowMenu.open = !same
}
const rowMenuItems = computed<MenuItem[]>(() => {
  const items: MenuItem[] = []
  if (phone.value && canIssue.value) items.push({ key: 'edit', label: t('common.edit'), icon: 'edit' })
  items.push({ key: 'link', label: t('admin.promo.copyRegisterLink'), icon: 'link' })
  items.push({ key: 'usages', label: t('admin.promo.viewUsages'), icon: 'eye' })
  if (canManage.value) items.push({ key: 'delete', label: t('common.delete'), icon: 'trash', danger: true, separator: true })
  return items
})
const onRowMenu = (item: MenuItem) => {
  const row = rowMenu.row
  rowMenu.open = false
  if (!row) return
  if (item.key === 'edit') handleEdit(row)
  else if (item.key === 'link') copyRegisterLink(row, true)
  else if (item.key === 'usages') handleViewUsages(row)
  else if (item.key === 'delete') handleDelete(row)
}

const copyToClipboard = (text: string) => {
  void clipboardCopy(text)
}

// ---- In-place checks of the form dialogs ----
const createFormRef = ref<HTMLElement | null>(null)
const editFormRef = ref<HTMLElement | null>(null)
const issues = useFormIssues({
  root: () => (showEditDialog.value ? editFormRef.value : createFormRef.value),
  fallback: (message) => appStore.showError(message)
})
/** The bonus is a number of at least 0, the uses a whole number of at least 0 (the fields' own min). */
const checkAmounts = (form: { bonus_amount: number; max_uses: number }) => {
  if (!Number.isFinite(form.bonus_amount) || form.bonus_amount < 0) return issues.fail('bonus', t('admin.promoDesk.bonusInvalid'))
  if (!Number.isInteger(form.max_uses) || form.max_uses < 0) return issues.fail('max', t('admin.promoDesk.maxInvalid'))
  return true
}

// Create
const openCreate = () => {
  issues.clear()
  showCreateDialog.value = true
}
const handleCreate = async () => {
  if (!checkAmounts(createForm)) return
  creating.value = true
  try {
    await adminAPI.promo.create({
      code: createForm.code || undefined,
      bonus_amount: createForm.bonus_amount,
      max_uses: createForm.max_uses,
      expires_at: createForm.expires_at_str ? Math.floor(new Date(createForm.expires_at_str).getTime() / 1000) : undefined,
      notes: createForm.notes || undefined
    })
    appStore.showSuccess(t('admin.promo.codeCreated'))
    showCreateDialog.value = false
    resetCreateForm()
    loadCodes()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.promo.failedToCreate'))
  } finally {
    creating.value = false
  }
}

const resetCreateForm = () => {
  createForm.code = ''
  createForm.bonus_amount = 1
  createForm.max_uses = 0
  createForm.expires_at_str = ''
  createForm.notes = ''
}

// Edit
const handleEdit = (code: PromoCode) => {
  issues.clear()
  editingCode.value = code
  editForm.code = code.code
  editForm.bonus_amount = code.bonus_amount
  editForm.max_uses = code.max_uses
  editForm.status = code.status
  editForm.expires_at_str = code.expires_at ? formatDateTimeLocalInput(Math.floor(new Date(code.expires_at).getTime() / 1000)) : ''
  editForm.notes = code.notes || ''
  showEditDialog.value = true
}

const closeEditDialog = () => {
  showEditDialog.value = false
  editingCode.value = null
}

const handleUpdate = async () => {
  if (!editingCode.value) return
  if (!editForm.code.trim()) {
    issues.fail('code', t('admin.promoDesk.codeRequired'))
    return
  }
  if (!checkAmounts(editForm)) return

  updating.value = true
  try {
    await adminAPI.promo.update(editingCode.value.id, {
      code: editForm.code,
      bonus_amount: editForm.bonus_amount,
      max_uses: editForm.max_uses,
      status: editForm.status,
      expires_at: editForm.expires_at_str ? Math.floor(new Date(editForm.expires_at_str).getTime() / 1000) : 0,
      notes: editForm.notes
    })
    appStore.showSuccess(t('admin.promo.codeUpdated'))
    closeEditDialog()
    loadCodes()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.promo.failedToUpdate'))
  } finally {
    updating.value = false
  }
}

// Copy Register Link
const copyRegisterLink = (code: PromoCode, fromMenu = false) => {
  // The drawer's button answers in place; a menu item closes, so that copy says so in a toast.
  void clipboardCopy(promoRegisterLink(code.code), { key: `link:${code.id}`, toast: fromMenu ? t('admin.promo.registerLinkCopied') : undefined })
}

// Delete
const handleDelete = (code: PromoCode) => {
  deletingCode.value = code
  showDeleteDialog.value = true
}

const confirmDelete = async () => {
  if (!deletingCode.value) return

  try {
    await adminAPI.promo.delete(deletingCode.value.id)
    appStore.showSuccess(t('admin.promo.codeDeleted'))
    showDeleteDialog.value = false
    deletingCode.value = null
    loadCodes()
  } catch (error: any) {
    appStore.showError(error.response?.data?.detail || t('admin.promo.failedToDelete'))
  }
}

// View Usages: the drawer's usage records
const handleViewUsages = (code: PromoCode) => openDrawer(code, 'usages')

onMounted(() => {
  loadCodes()
})

onUnmounted(() => {
  clearTimeout(searchTimeout)
  abortController?.abort()
})
</script>

<style scoped>
.promo-code {
  white-space: nowrap;
}
.promo-notes {
  color: var(--ink-2);
}
/* Without the right to issue codes there is no search (as before): the tool row starts with the status. */
.cd-no-search :deep(.ld-search) {
  display: none;
}
.fd .fd-date {
  max-width: 240px;
}
</style>

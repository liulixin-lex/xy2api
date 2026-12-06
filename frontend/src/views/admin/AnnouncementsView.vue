<template>
  <AppLayout>
    <!-- The floating bar (batch 3 page guide §1): the chosen status as a chip (from 768px), "updated at", refresh and
         the one primary action, create. -->
    <PageBar :stamp="barStamp">
      <template v-if="!phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeFilter" />
      </template>
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :loading="loading" :label="t('common.refresh')" data-test="ann-refresh" @click="loadAnnouncements" />
        <UiButton v-if="canManage" variant="primary" icon="plus" class="btn--foldable" :label="t('admin.announcements.createAnnouncement')" data-test="ann-create" @click="openCreateDialog" />
      </template>
    </PageBar>

    <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <!-- A phone (mobile list plan): the search and the status in one row, the count below. -->
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="filters.status ? 1 : 0" @clear-filters="removeFilter('status')">
          <template #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ t('admin.announcements.searchAnnouncements') }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input :value="searchQuery" type="search" :placeholder="t('admin.announcements.searchAnnouncements')" class="table-toolbar__input" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
            </label>
          </template>
          <template #sheet>
            <div class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.announcements.status') }}</span>
              <Select :model-value="filters.status" :options="statusFilterOptions" :aria-label="t('admin.announcements.status')" @update:model-value="setStatus($event)" />
            </div>
          </template>
          <template #tags>
            <UiChip v-for="chip in barChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeFilter(chip.key)" />
          </template>
          <template #info>
            <span>{{ t('common.table.count', { n: pagination.total.toLocaleString() }) }}</span>
          </template>
          <template #actions>
            <ListColumnSettings :columns="toggleableColumns" :is-visible="columnVisibility.isVisible" :at-default="columnVisibility.atDefault.value" test-id="ann-columns" @toggle="columnVisibility.toggle" @reset="columnVisibility.reset" />
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <ListToolRow
          v-if="!phone"
          :search="searchQuery"
          :placeholder="t('admin.announcements.searchAnnouncements')"
          :range="pageRange"
          :sort-hint="null"
          @update:search="onSearchInput"
        >
          <UiSegmented size="sm" :model-value="filters.status" :options="statusSegments" :aria-label="t('admin.announcements.status')" data-test="ann-status-seg" @update:model-value="setStatus($event)" />
          <template #tools>
            <ListColumnSettings :columns="toggleableColumns" :is-visible="columnVisibility.isVisible" :at-default="columnVisibility.atDefault.value" test-id="ann-columns" @toggle="columnVisibility.toggle" @reset="columnVisibility.reset" />
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col">
          <DataTable
            :head-class="paper.headClass.value"
            ref="tableRef"
            :scroll-label="t('admin.announcements.title')"
            :columns="columns"
            :data="announcements"
            :loading="loading"
            row-key="id"
            :row-class="rowClass"
            clickable-rows
            :server-side-sort="true"
            :sort="tableSort"
            :sticky-first-column="!phone"
            :sticky-actions-column="!phone"
            @sort="handleSort"
            @row-click="openDrawer"
          >
            <template #cell-title="{ value }">
              <BreakText :text="value" kind="name" class="ann-title" data-test="ann-title" />
            </template>

            <template #cell-id="{ row }">
              <span class="ld-num ld-muted" data-test="ann-id">{{ row.id }}</span>
            </template>

            <template #cell-status="{ value }">
              <span class="ld-state" :class="{ 'is-quiet': value !== 'active' }"><StatusDot :tone="announcementTone(value)" />{{ announcementStatusLabel(value, t) }}</span>
            </template>

            <template #cell-notify_mode="{ row }">
              <CategoryTag kind="notifyMode" :value="row.notify_mode" data-test="ann-notify">{{ row.notify_mode === 'popup' ? t('admin.announcements.notifyModeLabels.popup') : t('admin.announcements.notifyModeLabels.silent') }}</CategoryTag>
            </template>

            <template #cell-targeting="{ row }">
              <span :class="{ 'ld-muted': !(row.targeting?.any_of?.length) }">{{ targetingSummary(row.targeting) }}</span>
            </template>

            <!-- The start over the end; the header names them ("开始 / 结束"), each row only the values. -->
            <template #cell-timeRange="{ row }">
              <div class="ld-c" data-test="ann-window">
                <span class="ld-c__p ld-num">{{ row.starts_at ? formatListDateTime(row.starts_at) : t('admin.announcements.timeImmediate') }}</span>
                <span class="ld-c__s ld-num">{{ row.ends_at ? formatListDateTime(row.ends_at) : t('admin.announcements.timeNever') }}</span>
              </div>
            </template>

            <template #cell-created_at="{ value }">
              <span class="ld-num ld-muted">{{ formatListDateTime(value) }}</span>
            </template>

            <template #header-actions>
              <span class="sr-only">{{ t('admin.announcements.columns.actions') }}</span>
            </template>
            <template #cell-actions="{ row }">
              <div class="ld-ops">
                <button v-if="canManage" type="button" class="ld-op cd-op--text cd-op--stack" :aria-label="t('common.edit')" data-test="ann-edit" @click.stop="openEditDialog(row)">
                  <Icon name="edit" size="sm" /><span class="cd-op__w">{{ t('common.edit') }}</span>
                </button>
                <button type="button" class="ld-op cd-op--text cd-op--stack" :class="{ 'is-open': menu.open && menu.id === row.id }" :aria-label="t('admin.listDesk.moreActions')" aria-haspopup="menu" :aria-expanded="menu.open && menu.id === row.id ? 'true' : 'false'" data-test="ann-more" @click.stop="openRowMenu(row, $event)">
                  <Icon name="more" size="sm" /><span class="cd-op__w">{{ t('common.more') }}</span>
                </button>
              </div>
            </template>

            <template #empty>

              <p class="tbl-empty" data-test="table-empty">{{ t('announcements.empty') }}</p>
            </template>
          </DataTable>
        </div>
        <Pagination
          v-if="paper.pageScroll.value && pagination.total > 0"
          class="ld-pager"
          :page="pagination.page"
          :total="pagination.total"
          :page-size="pagination.page_size"
          @update:page="handlePageChange"
          @update:pageSize="handlePageSizeChange"
        />
      </template>

      <template v-if="!paper.pageScroll.value && pagination.total > 0" #pagination>
        <Pagination
          :page="pagination.page"
          :total="pagination.total"
          :page-size="pagination.page_size"
          @update:page="handlePageChange"
          @update:pageSize="handlePageSizeChange"
        />
      </template>
    </TablePageLayout>

    <AnnouncementDrawer
      v-model:open="drawer.open"
      v-model:tab="drawer.tab"
      :item="drawerItem"
      :ids="rowIds"
      :groups="subscriptionGroups"
      :can-manage="canManage"
      @navigate="(id: number) => (drawer.id = id)"
      @act="onAct"
      @saved="onSaved"
    />

    <UiMenu v-model:open="menu.open" :anchor="menu.anchor" :items="rowMenuItems" :aria-label="t('admin.listDesk.moreActions')" @select="onRowMenu" />

<!-- Create / edit (batch 3 page guide §4): the form on one label grid, the footer stuck at the bottom. -->
    <BaseDialog
      :show="showEditDialog"
      :title="isEditing ? t('admin.announcements.editAnnouncement') : t('admin.announcements.createAnnouncement')"
      width="wide"
      @close="closeEdit"
    >
      <form id="announcement-form" class="fd ann-form" @submit.prevent="handleSave">
        <div class="fd-row">
          <label class="input-label" for="ann-f-title">{{ t('admin.announcements.form.title') }}</label>
          <input id="ann-f-title" v-model="form.title" type="text" class="input" required data-test="ann-form-title" />
        </div>
        <div class="fd-row">
          <label class="input-label" for="ann-f-content">{{ t('admin.announcements.form.content') }}</label>
          <textarea id="ann-f-content" v-model="form.content" rows="6" class="input" required data-test="ann-form-content"></textarea>
        </div>
        <div class="fd-row">
          <span class="input-label">{{ t('admin.announcements.form.status') }}</span>
          <UiSegmented v-model="form.status" size="sm" :options="statusOptions" :aria-label="t('admin.announcements.form.status')" class="ann-form__seg" />
        </div>
        <div class="fd-row">
          <span class="input-label">{{ t('admin.announcements.form.notifyMode') }}</span>
          <UiSegmented v-model="form.notify_mode" size="sm" :options="notifyModeOptions" :aria-label="t('admin.announcements.form.notifyMode')" class="ann-form__seg" />
          <p class="input-hint">{{ t('admin.announcements.form.notifyModeHint') }}</p>
        </div>
        <div class="fd-row">
          <label class="input-label" for="ann-f-starts">{{ t('admin.announcements.form.startsAt') }}</label>
          <input id="ann-f-starts" v-model="form.starts_at_str" type="datetime-local" max="9999-12-31T23:59" class="input input--num ann-form__time" />
          <p class="input-hint">{{ t('admin.announcements.form.startsAtHint') }}</p>
        </div>
        <div class="fd-row">
          <label class="input-label" for="ann-f-ends">{{ t('admin.announcements.form.endsAt') }}</label>
          <input id="ann-f-ends" v-model="form.ends_at_str" type="datetime-local" max="9999-12-31T23:59" class="input input--num ann-form__time" />
          <p class="input-hint">{{ t('admin.announcements.form.endsAtHint') }}</p>
        </div>
        <AnnouncementTargetingEditor v-model="form.targeting" :groups="subscriptionGroups" />
      </form>

      <template #footer>
        <UiButton variant="secondary" :label="t('common.cancel')" @click="closeEdit" />
        <UiButton variant="primary" type="submit" form="announcement-form" :loading="saving" :label="saving ? t('common.saving') : t('common.save')" data-test="ann-form-save" />
      </template>
    </BaseDialog>

    <!-- Delete Confirmation -->
    <ConfirmDialog
      :show="showDeleteDialog"
      :title="t('admin.announcements.deleteAnnouncement')"
      :message="t('admin.announcements.deleteConfirm')"
      :confirm-text="t('common.delete')"
      :cancel-text="t('common.cancel')"
      danger
      @confirm="confirmDelete"
      @cancel="showDeleteDialog = false"
    />

    <!-- Read Status Dialog -->
    <AnnouncementReadStatusDialog
      :show="showReadStatusDialog"
      :announcement-id="readStatusAnnouncementId"
      @close="showReadStatusDialog = false"
    />

    <AnnouncementPopup
      :announcement="previewAnnouncement"
      preview
      @close="previewAnnouncement = null"
    />
  </AppLayout>
</template>

<script setup lang="ts">
/**
 * Announcements (batch 3 page guide §1, the list page after the accounts page): one paper holding the tool row (the
 * search and the status), the table and the pager; from 1024px the page scrolls and the header sticks under the bar.
 * A row opens the announcement in the drawer (overview, quick edit); the pencil opens the full editor, the row's "⋯"
 * the preview, the read status and delete. Every existing action, filter, sort and the editor's audience rules stay.
 */
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { adminAPI } from '@/api/admin'
import { formatListDateTime, parseDateTimeLocalInput } from '@/utils/format'
import type { AdminGroup, Announcement, AnnouncementTargeting } from '@/types'
import type { Column } from '@/components/common/types'

import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import BaseDialog from '@/components/common/BaseDialog.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import Select from '@/components/common/Select.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import BreakText from '@/components/common/BreakText.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiChip from '@/components/ui/UiChip.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import type { MenuItem } from '@/components/ui/types'
import AccountBarChips, { type BarChip } from '@/components/desk/AccountBarChips.vue'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import '@/components/desk/list/formDialog.css'
import '@/components/admin/commerceDesk/commerceDesk.css'
import CategoryTag from '@/components/common/CategoryTag.vue'
import { useTableViewport } from '@/composables/useTableViewport'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import { useAdminPermission } from '@/composables/useAdminPermission'

import AnnouncementTargetingEditor from '@/components/admin/announcements/AnnouncementTargetingEditor.vue'
import AnnouncementReadStatusDialog from '@/components/admin/announcements/AnnouncementReadStatusDialog.vue'
import AnnouncementDrawer, { type AnnouncementAct } from '@/components/admin/announcements/drawer/AnnouncementDrawer.vue'
import { announcementPatch, announcementStatusLabel, announcementTone, draftOf } from '@/components/admin/announcements/announcementRows'
import AnnouncementPopup from '@/components/common/AnnouncementPopup.vue'

const { t } = useI18n()
const { phone, desktop } = useTableViewport()
const appStore = useAppStore()
const { canManage } = useAdminPermission('announcements')

const announcements = ref<Announcement[]>([])
const loading = ref(false)

const filters = reactive({
  status: '',
})
const searchQuery = ref('')

const pagination = reactive({
  page: 1,
  page_size: getPersistedPageSize(),
  total: 0,
  pages: 0
})

const sortState = reactive({
  sort_by: 'created_at',
  sort_order: 'desc' as 'asc' | 'desc'
})

const statusFilterOptions = computed(() => [
  { value: '', label: t('admin.announcements.allStatus') },
  { value: 'draft', label: t('admin.announcements.statusLabels.draft') },
  { value: 'active', label: t('admin.announcements.statusLabels.active') },
  { value: 'archived', label: t('admin.announcements.statusLabels.archived') }
])

const statusOptions = computed(() => [
  { value: 'draft', label: t('admin.announcements.statusLabels.draft') },
  { value: 'active', label: t('admin.announcements.statusLabels.active') },
  { value: 'archived', label: t('admin.announcements.statusLabels.archived') }
])

const notifyModeOptions = computed(() => [
  { value: 'silent', label: t('admin.announcements.notifyModeLabels.silent') },
  { value: 'popup', label: t('admin.announcements.notifyModeLabels.popup') }
])

const allColumns = computed<Column[]>(() => [
  { key: 'title', label: t('admin.announcements.columns.title'), sortable: true, wrap: 360 },
  { key: 'id', label: t('admin.announcements.columns.id') },
  { key: 'status', label: t('admin.announcements.columns.status'), sortable: true },
  { key: 'notify_mode', label: t('admin.announcements.columns.notifyMode'), sortable: true },
  { key: 'targeting', label: t('admin.announcements.columns.targeting') },
  { key: 'timeRange', label: t('admin.annDesk.window') },
  { key: 'created_at', label: t('admin.announcements.columns.createdAt'), sortable: true },
  { key: 'actions', label: t('admin.announcements.columns.actions'), align: 'right' }
])
/** The title and the actions always show; the rest can be hidden (the id is, by default). */
const PINNED_COLUMNS = new Set(['title', 'actions'])
const ANNOUNCEMENT_HIDDEN_COLUMNS_KEY = 'announcement-hidden-columns'
const toggleableColumns = computed(() => allColumns.value.filter((column) => !PINNED_COLUMNS.has(column.key)))
const columnVisibility = useColumnVisibility({
  keys: computed(() => toggleableColumns.value.map((column) => column.key)),
  wide: { storageKey: ANNOUNCEMENT_HIDDEN_COLUMNS_KEY, defaultHidden: ['id'] },
  narrow: { storageKey: `${ANNOUNCEMENT_HIDDEN_COLUMNS_KEY}-narrow`, defaultHidden: ['id'] }
})
const columns = computed<Column[]>(() =>
  allColumns.value.filter((column) => PINNED_COLUMNS.has(column.key) || columnVisibility.isVisible(column.key))
)

const statusSegments = computed(() => statusFilterOptions.value.map((o) => ({ value: o.value, label: o.value ? o.label : t('admin.listDesk.all') })))
const tableSort = computed(() => ({ key: sortState.sort_by, order: sortState.sort_order }))
const updatedAt = ref<Date | null>(null)
const barStamp = computed(() => (updatedAt.value ? stampTime(updatedAt.value) : null))

const barChips = computed<BarChip[]>(() =>
  filters.status ? [{ key: 'status', label: t('admin.announcements.status'), value: announcementStatusLabel(filters.status, t) }] : []
)
function setStatus(value: unknown) {
  const next = String(value ?? '')
  if (filters.status === next) return
  filters.status = next
  handleStatusChange()
}
function removeFilter(key: string) {
  if (key === 'status') setStatus('')
}

const targetingSummary = (targeting: AnnouncementTargeting) => {
  const anyOf = targeting?.any_of ?? []
  if (!anyOf || anyOf.length === 0) return t('admin.announcements.targetingSummaryAll')
  return t('admin.announcements.targetingSummaryCustom', { groups: anyOf.length })
}

// ===== CRUD / list =====
let currentController: AbortController | null = null

async function loadAnnouncements() {
  currentController?.abort()
  const requestController = new AbortController()
  currentController = requestController
  const { signal } = requestController

  try {
    loading.value = true
    const res = await adminAPI.announcements.list(pagination.page, pagination.page_size, {
      status: filters.status || undefined,
      search: searchQuery.value || undefined,
      sort_by: sortState.sort_by,
      sort_order: sortState.sort_order
    }, { signal })

    if (signal.aborted || currentController !== requestController) return

    announcements.value = res.items
    updatedAt.value = new Date()
    pagination.total = res.total
    pagination.pages = res.pages
    pagination.page = res.page
    // The page size stays the one asked for (review 11, P3-03): a response with another size (a server cap, a fixture)
    // must not leave the per-page select on a value it does not offer ("请选择").
  } catch (error: any) {
    if (
      signal.aborted ||
      currentController !== requestController ||
      error?.name === 'AbortError' ||
      error?.code === 'ERR_CANCELED'
    ) {
      return
    }
    console.error('Error loading announcements:', error)
    appStore.showError(error.response?.data?.detail || t('admin.announcements.failedToLoad'))
  } finally {
    if (currentController === requestController) {
      loading.value = false
      currentController = null
    }
  }
}

const tableAreaRef = ref<HTMLElement | null>(null)
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => tableRef.value?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(columns.value) })
const backToList = () => paper.scrollToList(() => tableRef.value?.scrollToTop?.())
const pageRange = computed(() => ({
  from: pagination.total ? (pagination.page - 1) * pagination.page_size + 1 : 0,
  to: Math.min(pagination.page * pagination.page_size, pagination.total),
  total: pagination.total
}))

function handlePageChange(page: number) {
  pagination.page = page
  backToList()
  loadAnnouncements()
}

function handlePageSizeChange(pageSize: number) {
  pagination.page_size = pageSize
  pagination.page = 1
  loadAnnouncements()
}

function handleStatusChange() {
  pagination.page = 1
  backToList()
  loadAnnouncements()
}

function handleSort(key: string, order: 'asc' | 'desc') {
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  loadAnnouncements()
}

let searchDebounceTimer: number | null = null
function onSearchInput(value: string) {
  searchQuery.value = value
  if (searchDebounceTimer) window.clearTimeout(searchDebounceTimer)
  searchDebounceTimer = window.setTimeout(() => {
    pagination.page = 1
    backToList()
    loadAnnouncements()
  }, 300)
}

// ===== Create/Edit dialog =====
const showEditDialog = ref(false)
const saving = ref(false)
const editingAnnouncement = ref<Announcement | null>(null)

const isEditing = computed(() => !!editingAnnouncement.value)

const form = reactive({
  title: '',
  content: '',
  status: 'draft',
  notify_mode: 'silent',
  starts_at_str: '',
  ends_at_str: '',
  targeting: { any_of: [] } as AnnouncementTargeting
})

const subscriptionGroups = ref<AdminGroup[]>([])

async function loadSubscriptionGroups() {
  try {
    const all = await adminAPI.groups.getAll()
    subscriptionGroups.value = (all || []).filter((g) => g.subscription_type === 'subscription')
  } catch (error: any) {
    console.error('Error loading groups:', error)
    // not fatal
  }
}

function resetForm() {
  form.title = ''
  form.content = ''
  form.status = 'draft'
  form.notify_mode = 'silent'
  form.starts_at_str = ''
  form.ends_at_str = ''
  form.targeting = { any_of: [] }
}

function fillFormFromAnnouncement(a: Announcement) {
  Object.assign(form, draftOf(a))
}

function openCreateDialog() {
  editingAnnouncement.value = null
  resetForm()
  showEditDialog.value = true
}

function openEditDialog(row: Announcement) {
  editingAnnouncement.value = row
  fillFormFromAnnouncement(row)
  showEditDialog.value = true
}

function closeEdit() {
  showEditDialog.value = false
  editingAnnouncement.value = null
}

function buildCreatePayload() {
  const startsAt = parseDateTimeLocalInput(form.starts_at_str)
  const endsAt = parseDateTimeLocalInput(form.ends_at_str)

  return {
    title: form.title,
    content: form.content,
    status: form.status as any,
    notify_mode: form.notify_mode as any,
    targeting: form.targeting,
    starts_at: startsAt ?? undefined,
    ends_at: endsAt ?? undefined
  }
}

function buildUpdatePayload(original: Announcement) {
  return announcementPatch(original, form)
}

async function handleSave() {
  // Frontend validation for targeting (to avoid ANNOUNCEMENT_INVALID_TARGET)
  const anyOf = form.targeting?.any_of ?? []
  if (anyOf.length > 50) {
    appStore.showError(t('admin.announcements.failedToCreate'))
    return
  }
  for (const g of anyOf) {
    const allOf = g?.all_of ?? []
    if (allOf.length > 50) {
      appStore.showError(t('admin.announcements.failedToCreate'))
      return
    }
  }

  saving.value = true
  try {
    if (!editingAnnouncement.value) {
      const payload = buildCreatePayload()
      await adminAPI.announcements.create(payload)
      appStore.showSuccess(t('common.success'))
      showEditDialog.value = false
      await loadAnnouncements()
      return
    }

    const original = editingAnnouncement.value
    const payload = buildUpdatePayload(original)
    await adminAPI.announcements.update(original.id, payload)
    appStore.showSuccess(t('common.success'))
    showEditDialog.value = false
    editingAnnouncement.value = null
    await loadAnnouncements()
  } catch (error: any) {
    console.error('Failed to save announcement:', error)
    appStore.showError(error.response?.data?.detail || (editingAnnouncement.value ? t('admin.announcements.failedToUpdate') : t('admin.announcements.failedToCreate')))
  } finally {
    saving.value = false
  }
}

// ===== Delete =====
const showDeleteDialog = ref(false)
const deletingAnnouncement = ref<Announcement | null>(null)

function handleDelete(row: Announcement) {
  deletingAnnouncement.value = row
  showDeleteDialog.value = true
}

async function confirmDelete() {
  if (!deletingAnnouncement.value) return

  try {
    await adminAPI.announcements.delete(deletingAnnouncement.value.id)
    appStore.showSuccess(t('common.success'))
    showDeleteDialog.value = false
    deletingAnnouncement.value = null
    await loadAnnouncements()
  } catch (error: any) {
    console.error('Failed to delete announcement:', error)
    appStore.showError(error.response?.data?.detail || t('admin.announcements.failedToDelete'))
  }
}

// ===== Read status =====
const showReadStatusDialog = ref(false)
const readStatusAnnouncementId = ref<number | null>(null)
const previewAnnouncement = ref<Announcement | null>(null)

function openPreview(row: Announcement) {
  previewAnnouncement.value = row
}

function openReadStatus(row: Announcement) {
  readStatusAnnouncementId.value = row.id
  showReadStatusDialog.value = true
}

// ===== Drawer and the row's "⋯" =====
const drawer = reactive({ open: false, id: 0, tab: 'overview' as 'overview' | 'edit' })
const rowIds = computed(() => announcements.value.map((a) => a.id))
const drawerItem = computed(() => announcements.value.find((a) => a.id === drawer.id) ?? null)
function openDrawer(row: Announcement) {
  drawer.id = row.id
  drawer.open = true
}
const rowClass = (row: Announcement) => (drawer.open && drawer.id === row.id ? 'is-active' : '')
function onSaved(item: Announcement) {
  const i = announcements.value.findIndex((a) => a.id === item.id)
  if (i >= 0) announcements.value.splice(i, 1, item)
}
function onAct(act: AnnouncementAct, item: Announcement) {
  if (act === 'preview') openPreview(item)
  else if (act === 'reads') openReadStatus(item)
  else if (act === 'edit') {
    drawer.open = false
    openEditDialog(item)
  } else {
    drawer.open = false
    handleDelete(item)
  }
}

const menu = reactive({ open: false, id: 0, anchor: null as HTMLElement | null })
const rowMenuItems = computed<MenuItem[]>(() => [
  { key: 'preview', label: t('admin.announcements.preview'), icon: 'eye' },
  { key: 'reads', label: t('admin.announcements.readStatus'), icon: 'chartBar' },
  ...(canManage.value ? [{ key: 'delete', label: t('common.delete'), icon: 'trash' as const, danger: true, separator: true }] : [])
])
function openRowMenu(row: Announcement, event: MouseEvent) {
  const same = menu.open && menu.id === row.id
  menu.id = row.id
  menu.anchor = event.currentTarget as HTMLElement
  menu.open = !same
}
function onRowMenu(item: MenuItem) {
  const row = announcements.value.find((a) => a.id === menu.id)
  if (row) onAct(item.key as AnnouncementAct, row)
}

onMounted(async () => {
  await loadSubscriptionGroups()
  await loadAnnouncements()
})

onUnmounted(() => {
  if (searchDebounceTimer) window.clearTimeout(searchDebounceTimer)
  currentController?.abort()
})
</script>

<style scoped>
.ann-title {
  color: var(--ink-1);
  font-size: var(--fs-ui);
  font-weight: var(--fw-strong);
  line-height: 18px;
}
@media (max-width: 767px) {
  .ann-title {
    display: block;
    width: max-content;
    min-width: min-content;
    max-width: 42vw;
    white-space: normal;
  }
}
.ann-form {
  display: grid;
  gap: 16px;
}
.ann-form__seg {
  justify-self: start;
}
.ann-form__time {
  max-width: 260px;
}
</style>


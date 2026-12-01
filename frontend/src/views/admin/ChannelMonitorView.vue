<template>
  <AppLayout>
    <!-- The floating bar: the title, the V2 configuration / V1 probing switch (the system's mode in its ⓘ); on V1 the
         "updated at", refresh, add and the chosen filters; on V2 the "unsaved" capsule and save. On a phone the closed
         bar shows the chosen view and opens to both (the phone shell). -->
    <PageBar :stamp="adminMonitorTab === 'legacy' ? barStamp : null">
      <template #scope>
        <span class="cm-scope">
          <UiSegmented v-model="adminMonitorTab" size="sm" :options="tabOptions" :aria-label="t('channelMonitorV2.admin.tabAria')" data-test="monitor-tabs" />
          <UiHint :text="isV1Mode ? t('channelMonitorV2.admin.descriptionV1') : t('channelMonitorV2.admin.descriptionV2')" />
        </span>
      </template>
      <template v-if="adminMonitorTab === 'legacy' && !phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeBarChip" />
      </template>
      <template #actions>
        <template v-if="adminMonitorTab === 'legacy'">
          <UiButton icon-only icon="refresh" variant="ghost" :label="t('common.refresh')" :loading="loading" data-test="monitor-refresh" @click="reload" />
          <UiButton v-if="canManage" variant="primary" icon="plus" class="btn--foldable" :label="t('admin.channelMonitor.createButton')" data-test="monitor-create" @click="openCreateDialog" />
        </template>
        <SettingsSaveBar v-else-if="v2State.canManage" form="monitor-v2-form" :dirty="v2State.dirty" :saving="v2State.saving" :disabled="v2State.loading || !v2State.dirty" />
      </template>
    </PageBar>

    <SwapIn>
    <MonitorSettingsPanel v-if="adminMonitorTab === 'v2'" form-id="monitor-v2-form" @state="v2State = $event" />

    <TablePageLayout v-else class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value">
      <template v-if="phone" #filters>
        <TableToolbar compact filter-sheet :filter-count="sheetChips.length" @clear-filters="clearSheetFilters">
          <template #search>
            <label class="table-toolbar__search-box">
              <span class="sr-only">{{ t('admin.channelMonitor.searchPlaceholder') }}</span>
              <Icon name="search" size="sm" class="table-toolbar__search-icon" />
              <input :value="searchQuery" type="text" :placeholder="t('admin.channelMonitor.searchPlaceholder')" class="table-toolbar__input" @input="onSearchInput(($event.target as HTMLInputElement).value)" />
            </label>
          </template>
          <template #sheet>
            <div class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.channelMonitor.columns.provider') }}</span>
              <Select :model-value="providerFilter" :options="providerFilterOptions" :aria-label="t('admin.channelMonitor.columns.provider')" @update:model-value="setFilter('provider', String($event ?? ''))" />
            </div>
            <div class="ld-sheet__field">
              <span class="ld-sheet__k">{{ t('admin.channelMonitor.columns.enabled') }}</span>
              <Select :model-value="enabledFilter" :options="enabledFilterOptions" :aria-label="t('admin.channelMonitor.columns.enabled')" @update:model-value="setFilter('enabled', String($event ?? ''))" />
            </div>
          </template>
          <template #tags>
            <UiChip v-for="chip in sheetChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeBarChip(chip.key)" />
          </template>
          <template #info>
            <span>{{ t('common.table.count', { n: pagination.total.toLocaleString() }) }}</span>
          </template>
          <template #actions>
            <button type="button" class="table-toolbar__icon-btn table-toolbar__icon" :aria-label="t('admin.channelMonitor.template.manageButton')" data-test="monitor-templates" @click="showTemplateManager = true">
              <Icon name="cog" size="md" />
            </button>
          </template>
        </TableToolbar>
      </template>

      <template #table>
        <ListToolRow
          v-if="!phone"
          :search="searchQuery"
          :placeholder="t('admin.channelMonitor.searchPlaceholder')"
          :range="pageRange"
          @update:search="onSearchInput"
        >
          <Select :model-value="providerFilter" :options="providerFilterOptions" :placeholder="t('admin.channelMonitor.allProviders')" :aria-label="t('admin.channelMonitor.columns.provider')" size="sm" class="ld-select" data-test="monitor-provider-filter" @update:model-value="setFilter('provider', String($event ?? ''))" />
          <UiSegmented :model-value="enabledFilter" size="sm" class="seg--tone" :options="enabledSegments" :aria-label="t('admin.channelMonitor.columns.enabled')" data-test="monitor-enabled-filter" @update:model-value="setFilter('enabled', $event)" />
          <template #tools>
            <button type="button" class="ld-tool-btn-text" data-test="monitor-templates" @click="showTemplateManager = true">
              <Icon name="cog" size="sm" />{{ t('admin.channelMonitor.template.manageButton') }}
            </button>
          </template>
        </ListToolRow>

        <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col" @click.capture="noteRowClickTarget">
        <DataTable
          ref="dataTableRef"
          :scroll-label="t('admin.channelMonitor.title')"
          :columns="columns"
          :data="monitors"
          :loading="loading"
          row-key="id"
          clickable-rows
          :row-class="monitorRowClass"
          :sticky-actions-column="!phone"
          @row-click="onRowClick"
        >
          <!-- The monitor: its name, then its group; a key that can no longer be read says so in the error ink. -->
          <template #cell-name="{ row, value }">
            <div v-if="!phone" class="ld-c cm-name">
              <span class="ld-c__p ld-c__p--strong">{{ value }}</span>
              <span v-if="row.api_key_decrypt_failed" class="ld-c__s ld-err">{{ t('admin.monitorDesk.keyUnavailable') }}</span>
              <span v-else-if="row.group_name" class="ld-c__s">{{ row.group_name }}</span>
            </div>
            <div v-else class="max-w-[240px]"><TableIdentityCell :primary="value" :secondary="row.group_name || undefined" /></div>
          </template>

          <!-- The provider as a tag in its platform hue, then how it is checked (a quota mode in the info ink, a probe quiet). -->
          <template #cell-provider="{ row }">
            <div class="ld-c provider-cell">
              <span class="ld-c__p"><span class="mprov" :data-pf="row.provider"><ProviderIcon :provider="row.provider" :size="12" />{{ providerLabel(row.provider) }}</span></span>
              <span class="ld-c__s cm-mode" :class="{ 'is-quota': row.check_mode !== 'probe' }" :data-mode="row.check_mode"><span :class="{ 'text-(--info-ink)': row.check_mode !== 'probe' }">{{ checkModeLabel(row.check_mode) }}</span></span>
            </div>
          </template>

          <template #cell-primary_model="{ row }">
            <MonitorPrimaryModelCell :row="row" />
          </template>

          <template #cell-availability_7d="{ row }">
            <span class="ld-num" :class="readingInk(availabilityBand(checkedAvailability(row.primary_status, row.availability_7d)))">{{ formatAvailability(row) }}</span>
          </template>

          <template #cell-latency="{ row }">
            <span class="ld-num" :class="readingInk(latencyBand(row.primary_latency_ms, 'response'))">{{ formatLatency(row.primary_latency_ms) }}</span>
          </template>

          <template #cell-enabled="{ row }">
            <!-- The label is the switch's 40px touch area (a click on it clicks the switch). -->
            <label class="cm-switch">
              <UiSwitch :model-value="row.enabled" :disabled="!canManage" :aria-label="t('admin.channelMonitor.columns.enabled')" class="disabled:cursor-not-allowed disabled:opacity-60" @update:model-value="toggleEnabled(row)" />
            </label>
          </template>

          <template #cell-actions="{ row }">
            <MonitorActionsCell
              v-if="canManage"
              :row="row"
              :running="runningId === row.id"
              :duplicating="duplicatingIds.has(row.id)"
              @run="handleRunNow"
              @duplicate="handleDuplicate"
              @edit="openEditDialog"
              @delete="handleDelete"
            />
          </template>

          <template #empty>

            <p class="tbl-empty" data-test="table-empty">{{ t('admin.channelMonitor.noMonitorsYet') }}</p>
          </template>
        </DataTable>
        </div>
        <Pagination v-if="paper.pageScroll.value && pagination.total > 0" class="ld-pager" :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" :max-page-size="PAGE_SIZE_MAX" @update:page="onPageChange" @update:pageSize="onPageSizeChange" />
      </template>

      <template v-if="!paper.pageScroll.value && (pagination.total > 0 || loading)" #pagination>
        <Pagination :page="pagination.page" :total="pagination.total" :page-size="pagination.page_size" :max-page-size="PAGE_SIZE_MAX" @update:page="onPageChange" @update:pageSize="onPageSizeChange" />
      </template>
    </TablePageLayout>
    </SwapIn>

    <MonitorDrawer
      v-model:open="drawer.open"
      :monitor="drawerMonitor"
      :ids="rowIds"
      :can-manage="canManage"
      :can-see-endpoint="canSeeEndpoint"
      :running="!!drawerMonitor && runningId === drawerMonitor.id"
      :duplicating="!!drawerMonitor && duplicatingIds.has(drawerMonitor.id)"
      @navigate="(id: number) => (drawer.id = id)"
      @run="handleRunNow"
      @duplicate="handleDuplicate"
      @edit="(row: ChannelMonitor) => closeDrawerThen(() => openEditDialog(row))"
      @delete="(row: ChannelMonitor) => closeDrawerThen(() => handleDelete(row))"
    />

    <MonitorFormDialog
      :show="showDialog"
      :monitor="editing"
      @close="closeDialog"
      @saved="reload"
    />

    <MonitorTemplateManagerDialog
      :show="showTemplateManager"
      @close="showTemplateManager = false"
      @updated="reload"
    />

    <MonitorRunResultDialog
      :show="showRunResult"
      :results="runResults"
      @close="showRunResult = false"
    />

    <ConfirmDialog
      :show="showDeleteDialog"
      :title="t('common.delete')"
      :message="deleteConfirmMessage"
      :confirm-text="t('common.delete')"
      :cancel-text="t('common.cancel')"
      :danger="true"
      @confirm="confirmDelete"
      @cancel="showDeleteDialog = false"
    />
  </AppLayout>
</template>

<script setup lang="ts">
import SwapIn from '@/components/ui/SwapIn'
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { extractApiErrorMessage } from '@/utils/apiError'
import { adminAPI } from '@/api/admin'
import type {
  ChannelMonitor,
  CheckResult,
  ListParams,
  Provider,
} from '@/api/admin/channelMonitor'
import type { Column } from '@/components/common/types'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import { stampTime } from '@/components/layout/shellBar'
import AccountBarChips, { type BarChip } from '@/components/desk/AccountBarChips.vue'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import { usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import MonitorDrawer from '@/components/admin/monitor/drawer/MonitorDrawer.vue'
import UiHint from '@/components/ui/UiHint.vue'
import SettingsSaveBar from '@/components/desk/settings/SettingsSaveBar.vue'
import type { MonitorSettingsState } from '@/features/channel-monitor-v2/MonitorSettingsPanel.vue'
import Select from '@/components/common/Select.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { categoryTone } from '@/utils/categoryTone'
import UiChip from '@/components/ui/UiChip.vue'
import { useAdminAccessStore } from '@/stores/adminAccess'
import {
  PROVIDER_OPENAI,
  PROVIDER_ANTHROPIC,
  PROVIDER_GEMINI,
  PROVIDER_GROK,
  PROVIDER_ANTIGRAVITY,
  PROVIDER_KIMI,
  PROVIDER_ZHIPU,
  PROVIDER_DEEPSEEK,
  PROVIDER_MINIMAX,
  PROVIDER_OPENCODE_GO,
} from '@/constants/channelMonitor'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import Icon from '@/components/icons/Icon.vue'
import TableIdentityCell from '@/components/common/TableIdentityCell.vue'
import { useTableViewport } from '@/composables/useTableViewport'
import MonitorFormDialog from '@/components/admin/monitor/MonitorFormDialog.vue'
import MonitorTemplateManagerDialog from '@/components/admin/monitor/MonitorTemplateManagerDialog.vue'
import MonitorRunResultDialog from '@/components/admin/monitor/MonitorRunResultDialog.vue'
import MonitorPrimaryModelCell from '@/components/admin/monitor/MonitorPrimaryModelCell.vue'
import MonitorActionsCell from '@/components/admin/monitor/MonitorActionsCell.vue'
import { availabilityBand, checkedAvailability, latencyBand, readingInk } from '@/components/admin/monitor/monitorStatus'
import ProviderIcon from '@/components/user/monitor/ProviderIcon.vue'
import '@/components/user/monitor/monitorDesk.css'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import { useChannelMonitorFormat } from '@/composables/useChannelMonitorFormat'
import MonitorSettingsPanel from '@/features/channel-monitor-v2/MonitorSettingsPanel.vue'
import { isChannelMonitorV1Mode } from '@/utils/featureFlags'
import { useAdminPermission } from '@/composables/useAdminPermission'

const { t } = useI18n()
const { phone, desktop } = useTableViewport()
const appStore = useAppStore()
const { canManage } = useAdminPermission('channels')
const isV1Mode = computed(() => isChannelMonitorV1Mode())
const adminMonitorTab = ref<'v2' | 'legacy'>(isChannelMonitorV1Mode() ? 'legacy' : 'v2')
const {
  providerLabel,
  checkModeLabel,
  formatLatency,
  formatAvailability,
} = useChannelMonitorFormat()
const canSeeEndpoint = computed(() => useAdminAccessStore().can('accounts.upstream_address'))
/** The V2 panel's state, for the bar's save (the panel reports it). */
const v2State = ref<MonitorSettingsState>({ loading: true, saving: false, dirty: false, canManage: false })
const tabOptions = computed(() => [
  { value: 'v2' as const, label: t('channelMonitorV2.admin.tabV2') },
  { value: 'legacy' as const, label: isV1Mode.value ? t('channelMonitorV2.admin.tabV1Active') : t('channelMonitorV2.admin.tabV1History') }
])
const providerFilterOptions = computed(() => [
  { value: '', label: t('admin.channelMonitor.allProviders') },
  ...[PROVIDER_OPENAI, PROVIDER_ANTHROPIC, PROVIDER_GEMINI, PROVIDER_GROK, PROVIDER_ANTIGRAVITY, PROVIDER_KIMI, PROVIDER_ZHIPU, PROVIDER_DEEPSEEK, PROVIDER_MINIMAX, PROVIDER_OPENCODE_GO].map((value) => ({ value, label: t(`monitorCommon.providers.${value}`) }))
])
const enabledFilterOptions = computed(() => [
  { value: '', label: t('admin.channelMonitor.allStatus') },
  { value: 'true', label: t('admin.channelMonitor.onlyEnabled') },
  { value: 'false', label: t('admin.channelMonitor.onlyDisabled') }
])
const enabledSegments = computed(() => enabledFilterOptions.value.map((option) => ({ value: option.value as '' | 'true' | 'false', label: option.value ? option.label : t('admin.proxiesDesk.all'), tone: categoryTone('switchState', option.value) })))

const monitors = ref<ChannelMonitor[]>([])
const loading = ref(false)
const runningId = ref<number | null>(null)
const searchQuery = ref('')
const providerFilter = ref<Provider | ''>('')
const enabledFilter = ref<'' | 'true' | 'false'>('')
/** The list API serves at most 100 a page: the pager offers no more, and the paging goes by the size served (review 11, G3 #1). */
const PAGE_SIZE_MAX = API_PAGE_CAPS.channelMonitors
const pagination = reactive({ page: 1, page_size: getPersistedPageSize(), total: 0 })

const showDialog = ref(false)
const showTemplateManager = ref(false)
const editing = ref<ChannelMonitor | null>(null)
const showDeleteDialog = ref(false)
const deleting = ref<ChannelMonitor | null>(null)
const showRunResult = ref(false)
const runResults = ref<CheckResult[]>([])
const duplicatingIds = reactive(new Set<number>())

let abortController: AbortController | null = null
let searchTimeout: ReturnType<typeof setTimeout> | null = null

const columns = computed<Column[]>(() => [
  { key: 'name', label: t('admin.channelMonitor.columns.name'), sortable: false, flex: true },
  { key: 'provider', label: t('admin.channelMonitor.columns.provider'), sortable: false },
  { key: 'primary_model', label: t('admin.channelMonitor.columns.primaryModel'), sortable: false },
  { key: 'availability_7d', label: t('admin.channelMonitor.columns.availability7d'), sortable: false, class: 'text-right' },
  { key: 'latency', label: t('admin.channelMonitor.columns.latency'), sortable: false, class: 'text-right' },
  { key: 'enabled', label: t('admin.channelMonitor.columns.enabled'), sortable: false },
  { key: 'actions', label: t('admin.channelMonitor.columns.actions'), sortable: false },
])

const deleteConfirmMessage = computed(() => {
  const name = deleting.value?.name || ''
  return t('admin.channelMonitor.deleteConfirm', { name })
})

async function reload() {
  if (abortController) abortController.abort()
  const ctrl = new AbortController()
  abortController = ctrl
  loading.value = true
  try {
    const params: ListParams = {
      page: pagination.page,
      page_size: Math.min(pagination.page_size, PAGE_SIZE_MAX),
    }
    if (providerFilter.value) params.provider = providerFilter.value
    if (enabledFilter.value === 'true') params.enabled = true
    if (enabledFilter.value === 'false') params.enabled = false
    if (searchQuery.value.trim()) params.search = searchQuery.value.trim()

    const res = await adminAPI.channelMonitor.list(params, { signal: ctrl.signal })
    if (ctrl.signal.aborted || abortController !== ctrl) return
    monitors.value = res.items || []
    pagination.total = res.total
    if (res.page_size > 0) pagination.page_size = res.page_size
    syncedAt.value = Date.now()
  } catch (err: unknown) {
    const e = err as { name?: string; code?: string }
    if (e?.name === 'AbortError' || e?.code === 'ERR_CANCELED') return
    appStore.showError(extractApiErrorMessage(err, t('admin.channelMonitor.loadError')))
  } finally {
    if (abortController === ctrl) {
      loading.value = false
      abortController = null
    }
  }
}

function handleSearch() {
  if (searchTimeout) clearTimeout(searchTimeout)
  searchTimeout = setTimeout(() => {
    pagination.page = 1
    scrollToList()
    reload()
  }, 300)
}

function onPageChange(page: number) {
  pagination.page = page
  scrollToList()
  reload()
}

// ---- The floating bar: "updated at" (each list read), the chosen filters as chips ----
const syncedAt = ref<number | null>(null)
const barStamp = computed(() => (syncedAt.value === null ? null : stampTime(new Date(syncedAt.value))))
const barChips = computed<BarChip[]>(() => {
  const chips: BarChip[] = []
  if (providerFilter.value) chips.push({ key: 'provider', label: t('admin.channelMonitor.columns.provider'), value: providerLabel(providerFilter.value) })
  if (enabledFilter.value) chips.push({ key: 'enabled', label: t('admin.channelMonitor.columns.enabled'), value: enabledFilterOptions.value.find((option) => option.value === enabledFilter.value)?.label ?? '' })
  if (searchQuery.value.trim()) chips.push({ key: 'search', label: t('admin.proxiesDesk.searchChip'), value: searchQuery.value.trim() })
  return chips
})
/** A phone's chosen filters, under its toolbar (its search shows in the field itself). */
const sheetChips = computed(() => barChips.value.filter((chip) => chip.key !== 'search'))
function clearSheetFilters() {
  providerFilter.value = ''
  enabledFilter.value = ''
  applyFilters()
}
function applyFilters() {
  pagination.page = 1
  scrollToList()
  void reload()
}
function setFilter(key: 'provider' | 'enabled', value: string) {
  if (key === 'provider') {
    if (providerFilter.value === value) return
    providerFilter.value = value as Provider | ''
  } else {
    if (enabledFilter.value === value) return
    enabledFilter.value = value as '' | 'true' | 'false'
  }
  applyFilters()
}
function removeBarChip(key: string) {
  if (key === 'search') searchQuery.value = ''
  else if (key === 'provider') providerFilter.value = ''
  else enabledFilter.value = ''
  applyFilters()
}
function onSearchInput(value: string) {
  searchQuery.value = value
  handleSearch()
}
const pageRange = computed(() => {
  const count = monitors.value.length
  const from = count ? (pagination.page - 1) * pagination.page_size + 1 : 0
  return { from, to: count ? from + count - 1 : 0, total: pagination.total }
})

// ---- The paper: from 1024px the page scrolls and the header sticks under the bar while the table fits ----
const tableAreaRef = ref<HTMLElement | null>(null)
const dataTableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => dataTableRef.value?.tableWrapperEl ?? null, desktop })
const scrollToList = () => paper.scrollToList(() => dataTableRef.value?.scrollToTop?.())

// ---- The drawer: a row opens it, the row stays marked ----
const drawer = reactive<{ open: boolean; id: number | null }>({ open: false, id: null })
const drawerMonitor = computed(() => (drawer.id === null ? null : monitors.value.find((monitor) => monitor.id === drawer.id) ?? null))
const rowIds = computed(() => monitors.value.map((monitor) => monitor.id))
watch(drawerMonitor, (monitor) => {
  if (!monitor && drawer.open) drawer.open = false
})
function closeDrawerThen(next: () => void) {
  drawer.open = false
  next()
}
let rowClickOnControl = false
function noteRowClickTarget(event: MouseEvent) {
  const target = event.target as Element | null
  rowClickOnControl = !!target?.closest('button, a, input, label, select, textarea, [role="button"], [role="switch"], [data-stop]')
}
function onRowClick(row: ChannelMonitor) {
  const onControl = rowClickOnControl
  rowClickOnControl = false
  if (onControl || (window.getSelection()?.toString() ?? '') !== '') return
  drawer.id = row.id
  drawer.open = true
}
const monitorRowClass = (row: ChannelMonitor) => ({ 'is-active': drawer.open && drawer.id === row.id })

function onPageSizeChange(size: number) {
  pagination.page_size = size
  pagination.page = 1
  reload()
}

function openCreateDialog() {
  editing.value = null
  showDialog.value = true
}

function openEditDialog(row: ChannelMonitor) {
  editing.value = row
  showDialog.value = true
}

function closeDialog() {
  showDialog.value = false
  editing.value = null
}

async function toggleEnabled(row: ChannelMonitor) {
  const next = !row.enabled
  try {
    await adminAPI.channelMonitor.update(row.id, { enabled: next })
    row.enabled = next
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
  }
}

async function handleRunNow(row: ChannelMonitor) {
  if (!isV1Mode.value) {
    appStore.showError(t('admin.channelMonitor.runFailed'))
    return
  }
  if (runningId.value != null) return
  runningId.value = row.id
  try {
    const res = await adminAPI.channelMonitor.runNow(row.id)
    runResults.value = res.results || []
    showRunResult.value = true
    appStore.showSuccess(t('admin.channelMonitor.runSuccess'))
    // Refresh row to get latest status from backend
    void reload()
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('admin.channelMonitor.runFailed')))
  } finally {
    runningId.value = null
  }
}

async function handleDuplicate(row: ChannelMonitor) {
  if (row.api_key_decrypt_failed) {
    appStore.showError(t('admin.channelMonitor.duplicateKeyUnavailable'))
    return
  }
  if (duplicatingIds.has(row.id)) return

  duplicatingIds.add(row.id)
  try {
    const duplicate = await adminAPI.channelMonitor.duplicate(row.id)
    appStore.showSuccess(t('admin.channelMonitor.duplicateSuccess', { name: duplicate.name }))
    await reload()
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('admin.channelMonitor.duplicateFailed')))
  } finally {
    duplicatingIds.delete(row.id)
  }
}

function handleDelete(row: ChannelMonitor) {
  deleting.value = row
  showDeleteDialog.value = true
}

async function confirmDelete() {
  if (!deleting.value) return
  try {
    await adminAPI.channelMonitor.del(deleting.value.id)
    appStore.showSuccess(t('admin.channelMonitor.deleteSuccess'))
    showDeleteDialog.value = false
    deleting.value = null
    reload()
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('common.error')))
  }
}

watch(adminMonitorTab, (tab) => {
  if (tab === 'legacy' && monitors.value.length === 0) void reload()
})
onMounted(() => {
  if (adminMonitorTab.value === 'legacy') void reload()
})
onUnmounted(() => {
  if (searchTimeout) clearTimeout(searchTimeout)
  abortController?.abort()
})
</script>

<style scoped>
.cm-scope {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.cm-name {
  max-width: 280px; /* wraps inside (listDesk .ld-c) */
}
.cm-switch {
  display: inline-flex;
  align-items: center;
  cursor: pointer;
}
@media (pointer: coarse) {
  .cm-switch {
    min-height: 40px;
    margin: -8px 0;
  }
}
</style>

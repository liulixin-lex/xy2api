<template>
  <AppLayout>
    <!-- The floating bar (batch 3): the two views as tabs. The events: the chosen filters as chips, refresh, and the
         bulk bar while events are checked. The configuration: the settings page's "unsaved" capsule, reset and save. -->
    <!-- The events carry "updated at" as every list page does; the configuration none. The stamp coming and going with
         the tab also makes the bar fit its new actions again (it re-fits on a new stamp, not on new action buttons). -->
    <PageBar :bulk="bulkOn" :stamp="activeTab === 'events' ? eventsStamp : null">
      <template v-if="!(loadErrors.config && !draft)" #scope>
        <div class="pa-tabs" v-roving-tabs role="tablist" :aria-label="t('admin.promptAudit.title')">
          <button
            v-for="tab in pageTabs"
            :key="tab.id"
            type="button"
            role="tab"
            class="pa-tab"
            :class="{ 'is-on': activeTab === tab.id }"
            :aria-selected="activeTab === tab.id"
            :data-test="`tab-${tab.id}`"
            @click="activeTab = tab.id"
          >
            {{ tab.label }}
          </button>
        </div>
      </template>
      <template v-if="activeTab === 'events' && !phone && barChips.length" #filters>
        <AccountBarChips :chips="barChips" @remove="removeBarChip" />
      </template>
      <template v-if="activeTab === 'events'" #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :loading="loading.events" :label="t('common.refresh')" data-test="events-refresh" @click="loadEvents" />
      </template>
      <template v-else-if="draft && activeTab === 'config' && superOnly" #actions>
        <span v-if="dirty" class="pa-dirty" role="status" data-test="settings-dirty"><i class="pa-dirty__dot" aria-hidden="true"></i>{{ t('admin.promptAudit.saveBar.dirty') }}</span>
        <UiButton variant="ghost" :disabled="!dirty || loading.saving" :label="t('common.reset')" @click="resetDraft" />
        <UiButton variant="primary" icon="check" class="btn--foldable" :loading="loading.saving" :disabled="!dirty || loading.saving" :label="loading.saving ? t('common.saving') : t('common.save')" data-test="save-config" @click="saveConfig" />
      </template>
      <template v-if="bulkOn" #bulk>
        <UiBulkBar :count="selectedEventIds.length" data-test="events-bulk-bar" @clear="selectedEventIds = []">
          <button type="button" class="btn btn--ghost btn--sm pa-bulk__danger" :disabled="loading.deleting" data-test="delete-batch" @click="requestBatchDelete">
            <Icon name="trash" size="sm" />{{ t('common.delete') }}
          </button>
        </UiBulkBar>
      </template>
    </PageBar>

    <div class="pa">
      <div v-if="loadErrors.config && !draft" role="alert" class="paper"><div class="pa-sec pa-error">
        <p>{{ loadErrors.config }}</p>
        <UiButton variant="secondary" size="sm" :label="t('admin.promptAudit.actions.retry')" @click="loadConfig" />
      </div></div>

      <template v-else>
        <div v-show="activeTab === 'config'" v-swap-in="activeTab" class="pa-panel pa-panel--desk" data-test="tab-panel-config">
          <!-- The settings desk (3B): the run switches, then the runtime, the node pool and the policy, a paper each. -->
          <SettingsSection v-if="draft" :title="t('admin.promptAudit.tabs.config')" class="pa-switches">
            <template #actions>
              <span class="pa-ver ld-num">{{ t('admin.promptAudit.configVersion', { version: draft.config_version }) }}<template v-if="savedAt(draft.updated_at)"><span class="ld-sep">·</span>{{ formatDate(draft.updated_at) }}</template></span>
            </template>
            <SettingsRow :label="t('admin.promptAudit.saveBar.enabled')" control="switch">
              <UiSwitch :model-value="draft.enabled" :disabled="!superOnly" :aria-label="t('admin.promptAudit.saveBar.enabled')" data-test="enabled-toggle" @update:model-value="setEnabled" />
            </SettingsRow>
            <SettingsRow :label="t('admin.promptAudit.saveBar.blocking')" :hint="t('admin.promptAudit.blockingConfirm.message')" control="switch">
              <UiSwitch :model-value="draft.blocking_enabled" :disabled="!superOnly || !draft.enabled" :aria-label="t('admin.promptAudit.saveBar.blocking')" data-test="blocking-toggle" @update:model-value="setBlocking" />
            </SettingsRow>
            <SettingsRow :label="t('admin.promptAudit.saveBar.blockingLatestTurnOnly')" control="switch">
              <UiSwitch :model-value="draft.blocking_latest_turn_only" :disabled="!superOnly || !draft.enabled || !draft.blocking_enabled" :aria-label="t('admin.promptAudit.saveBar.blockingLatestTurnOnly')" data-test="blocking-latest-turn-only-toggle" @update:model-value="replaceDraft({ ...draft!, blocking_latest_turn_only: $event })" />
            </SettingsRow>
            <SettingsRow :label="t('admin.promptAudit.saveBar.storePass')" control="switch">
              <UiSwitch :model-value="draft.store_pass_events" :disabled="!superOnly" :aria-label="t('admin.promptAudit.saveBar.storePass')" data-test="store-pass-toggle" @update:model-value="replaceDraft({ ...draft!, store_pass_events: $event })" />
            </SettingsRow>
          </SettingsSection>

          <RuntimeOverview :runtime="runtime" :loading="loading.runtime" :error="loadErrors.runtime" @refresh="loadRuntime" />

          <template v-if="draft">
            <EndpointPool
              :endpoints="draft.endpoints"
              :probe-results="probeResults"
              :probing-ids="probingIds"
              :readonly="!superOnly"
              @update:endpoints="updateEndpoints"
              @probe="runProbe"
            />
            <PolicyPanel :draft="draft" :groups="groups" :groups-error="loadErrors.groups" @update:draft="replaceDraft" />
          </template>

        </div>

        <div v-show="activeTab === 'events'" v-swap-in="activeTab" class="pa-panel" data-test="tab-panel-events">
          <div v-if="draft?.enabled && !draft.store_pass_events" data-test="pass-events-disabled-notice" role="status" class="paper"><div class="pa-sec pa-notice">
            <span class="ld-state"><StatusDot tone="back" />{{ t('admin.promptAudit.events.passEventsDisabled') }}</span>
            <UiButton variant="secondary" size="sm" :label="t('admin.promptAudit.events.openConfiguration')" @click="activeTab = 'config'" />
          </div></div>
          <EventWorkspace
            :events="events.items"
            :total="events.total"
            :page="events.page"
            :page-size="events.page_size"
            :filters="filters"
            :selected-ids="selectedEventIds"
            :loading="loading.events"
            :error="loadErrors.events"
            :can-delete="superOnly"
            :active-id="drawer.open ? drawer.id : null"
            @filters-change="handleFiltersChanged"
            @search="applyEventFilters"
            @selection="selectedEventIds = $event"
            @page="changePage"
            @page-size="changePageSize"
            @view="openEvent"
            @delete="requestSingleDelete"
            @preview-delete="requestFilterDeletePreview"
          />
        </div>
      </template>
    </div>

    <ConfirmDialog
      :show="showBlockingConfirmation"
      :title="t('admin.promptAudit.blockingConfirm.title')"
      :message="t('admin.promptAudit.blockingConfirm.message')"
      :confirm-text="t('admin.promptAudit.blockingConfirm.confirm')"
      danger
      @confirm="confirmBlocking"
      @cancel="showBlockingConfirmation = false"
    />
    <ConfirmDialog
      :show="deleteRequest.mode !== ''"
      :title="t('admin.promptAudit.events.deleteConfirmTitle')"
      :message="t('admin.promptAudit.events.deleteConfirmMessage', { count: deleteRequest.ids.length })"
      :confirm-text="t('common.delete')"
      danger
      @confirm="confirmIDDelete"
      @cancel="clearDeleteRequest"
    />
    <FilterDeleteDialog
      :show="showFilterDelete"
      :initial-filters="filters"
      :preview="deletePreview"
      :previewing="loading.previewing"
      :deleting="loading.deleting"
      @close="closeFilterDelete"
      @preview="runFilterDeletePreview"
      @confirm="confirmFilterDelete"
      @criteria-change="clearDeletePreview"
    />
    <EventDetailDrawer
      :open="drawer.open"
      :event="activeEvent"
      :loading="loading.detail"
      :ids="eventIds"
      :current-id="drawer.id"
      @update:open="(open: boolean) => (open ? null : closeEventDetail())"
      @navigate="openEvent"
    />
  </AppLayout>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { vSwapIn } from '@/utils/swapIn'
import { vRovingTabs } from '@/utils/rovingTabs'
import { useI18n } from 'vue-i18n'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import UiBulkBar from '@/components/ui/UiBulkBar.vue'
import Icon from '@/components/icons/Icon.vue'
import AccountBarChips from '@/components/desk/AccountBarChips.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import '@/components/desk/settings/desk.css'
import { eventFilterChips, withoutChip, type EventFilterChip } from './eventFilters'
import '@/components/desk/list/listDesk.css'
import { useAppStore } from '@/stores/app'
import { extractApiErrorCode, extractApiErrorMessage } from '@/utils/apiError'
import RuntimeOverview from './components/RuntimeOverview.vue'
import EndpointPool from './components/EndpointPool.vue'
import PolicyPanel from './components/PolicyPanel.vue'
import EventWorkspace from './components/EventWorkspace.vue'
import EventDetailDrawer from './components/EventDetailDrawer.vue'
import FilterDeleteDialog from './components/FilterDeleteDialog.vue'
import promptAuditAPI from './api'
import { useAdminAccessStore } from '@/stores/adminAccess'
import type {
  PromptAuditDraft,
  PromptAuditEndpointDraft,
  PromptAuditEvent,
  PromptAuditGroup,
  PromptAuditRuntime,
  PromptDeletePreview,
  PromptEventFilters,
  PromptEventPage,
  PromptLoadErrors,
  PromptProbeResult,
} from './types'
import { buildUpdateRequest, cloneData, configToDraft, draftFingerprint, emptyEventFilters } from './viewModel'

const { t, locale } = useI18n()
const appStore = useAppStore()
const adminAccess = useAdminAccessStore()
// 保存配置、探测端点和删除事件只有超级管理员可以操作
const superOnly = computed(() => !adminAccess.isOperator)
type PromptAuditPageTab = 'config' | 'events'
const activeTab = ref<PromptAuditPageTab>('events')
/** Below 768 the bar's filter chips give way to the events' own phone tool row; the configuration's actions stay in the bar. */
const wideBar = useMediaQuery('(min-width: 768px)')
const phone = computed(() => !wideBar.value)
/** A configuration never saved carries Go's zero time (0001-01-01): no time to show then. */
const savedAt = (value?: string | null) => !!value && !value.startsWith('0001-')
const pageTabs = computed(() => [
  { id: 'events' as const, label: t('admin.promptAudit.tabs.events') },
  { id: 'config' as const, label: t('admin.promptAudit.tabs.config') },
])
const serverConfig = ref<PromptAuditDraft | null>(null)
const draft = ref<PromptAuditDraft | null>(null)
const runtime = ref<PromptAuditRuntime | null>(null)
const groups = ref<PromptAuditGroup[]>([])
const events = reactive<PromptEventPage>({ items: [], total: 0, page: 1, page_size: 20, pages: 0 })
const filters = ref<PromptEventFilters>(emptyEventFilters())
const appliedFilters = ref<PromptEventFilters>(emptyEventFilters())
const selectedEventIds = ref<number[]>([])
const activeEvent = ref<PromptAuditEvent | null>(null)
const drawer = reactive<{ open: boolean; id: number | null }>({ open: false, id: null })
const probeResults = reactive<Record<string, PromptProbeResult>>({})
const probingIds = ref<string[]>([])
const showFilterDelete = ref(false)
/**
 * The delete-by-filter preview with what it was read for: the dialog's criteria key and the criteria as sent (a
 * relative window keeps the bounds resolved for this preview). Only a preview whose key matches the confirm is used.
 */
const deletePreviewState = ref<{ key: string; filters: PromptEventFilters; preview: PromptDeletePreview } | null>(null)
const deletePreview = computed(() => deletePreviewState.value?.preview ?? null)
const showBlockingConfirmation = ref(false)
const deleteRequest = reactive<{ mode: '' | 'single' | 'batch'; ids: number[] }>({ mode: '', ids: [] })
const loading = reactive({ config: false, runtime: false, groups: false, events: false, saving: false, detail: false, deleting: false, previewing: false })
const loadErrors = reactive<PromptLoadErrors>({ config: '', runtime: '', groups: '', events: '' })
const dirty = computed(() => draftFingerprint(draft.value) !== draftFingerprint(serverConfig.value))

function errorMessage(error: unknown, fallbackKey: string): string {
  const code = extractApiErrorCode(error)
  if (code) {
    const key = `admin.promptAudit.errors.${code}`
    const translated = t(key)
    if (translated !== key) return translated
  }
  return extractApiErrorMessage(error, t(fallbackKey))
}

async function loadConfig() {
  loading.config = true
  loadErrors.config = ''
  try {
    const config = await promptAuditAPI.getConfig()
    serverConfig.value = configToDraft(config)
    draft.value = configToDraft(config)
  } catch (error) {
    loadErrors.config = errorMessage(error, 'admin.promptAudit.errors.loadConfig')
  } finally {
    loading.config = false
  }
}
async function loadRuntime() {
  loading.runtime = true
  loadErrors.runtime = ''
  try { runtime.value = await promptAuditAPI.getRuntime() }
  catch (error) { loadErrors.runtime = errorMessage(error, 'admin.promptAudit.errors.loadRuntime') }
  finally { loading.runtime = false }
}
async function loadGroups() {
  loading.groups = true
  loadErrors.groups = ''
  try { groups.value = await promptAuditAPI.listGroups() }
  catch (error) { loadErrors.groups = errorMessage(error, 'admin.promptAudit.errors.loadGroups') }
  finally { loading.groups = false }
}
// Only the latest query writes the events, the paging, the selection, the error and the loading state.
let eventsSeq = 0
const eventsSyncedAt = ref<number | null>(null)
const eventsStamp = computed(() => (eventsSyncedAt.value === null ? null : stampTime(new Date(eventsSyncedAt.value))))
async function loadEvents() {
  const mine = ++eventsSeq
  loading.events = true
  loadErrors.events = ''
  try {
    const result = await promptAuditAPI.listEvents(appliedFilters.value, events.page, events.page_size)
    if (mine !== eventsSeq) return
    Object.assign(events, result)
    selectedEventIds.value = []
    eventsSyncedAt.value = Date.now()
  } catch (error) {
    if (mine !== eventsSeq) return
    loadErrors.events = errorMessage(error, 'admin.promptAudit.errors.loadEvents')
  } finally {
    if (mine === eventsSeq) loading.events = false
  }
}
async function loadInitial() {
  await Promise.allSettled([loadConfig(), loadRuntime(), loadGroups(), loadEvents()])
}

function replaceDraft(value: PromptAuditDraft) { draft.value = cloneData(value) }
function updateEndpoints(value: PromptAuditEndpointDraft[]) {
  if (!draft.value) return
  replaceDraft({ ...draft.value, endpoints: value })
}
function setEnabled(value: boolean) {
  if (!draft.value) return
  replaceDraft({ ...draft.value, enabled: value, blocking_enabled: value ? draft.value.blocking_enabled : false })
}
function setBlocking(value: boolean) {
  if (!draft.value || !draft.value.enabled) return
  if (value && !draft.value.blocking_enabled) { showBlockingConfirmation.value = true; return }
  replaceDraft({ ...draft.value, blocking_enabled: value })
}
function confirmBlocking() {
  showBlockingConfirmation.value = false
  if (draft.value) replaceDraft({ ...draft.value, blocking_enabled: true })
}
function resetDraft() {
  if (serverConfig.value) draft.value = cloneData(serverConfig.value)
}
async function saveConfig() {
  if (!draft.value || !dirty.value) return
  loading.saving = true
  try {
    const saved = await promptAuditAPI.updateConfig(buildUpdateRequest(draft.value))
    serverConfig.value = configToDraft(saved)
    draft.value = configToDraft(saved)
    appStore.showSuccess(t('admin.promptAudit.messages.saved'))
    await loadRuntime()
  } catch (error) {
    const code = extractApiErrorCode(error)
    appStore.showError(errorMessage(error, code === 'prompt_audit_config_conflict' ? 'admin.promptAudit.errors.prompt_audit_config_conflict' : 'admin.promptAudit.errors.saveConfig'))
  } finally {
    loading.saving = false
  }
}
async function runProbe(endpoint: PromptAuditEndpointDraft) {
  if (probingIds.value.includes(endpoint.id)) return
  probingIds.value = [...probingIds.value, endpoint.id]
  try {
    const result = await promptAuditAPI.probeEndpoint(endpoint)
    probeResults[endpoint.id] = result
    if (result.ok) appStore.showSuccess(t('admin.promptAudit.messages.probeSucceeded'))
    else appStore.showError(`${result.error_code || result.status}: ${result.message}`)
  } catch (error) {
    appStore.showError(errorMessage(error, 'admin.promptAudit.errors.probe'))
  } finally {
    probingIds.value = probingIds.value.filter((id) => id !== endpoint.id)
  }
}

function handleFiltersChanged(value: PromptEventFilters) {
  filters.value = cloneData(value)
  clearDeletePreview()
}
function applyEventFilters(value: PromptEventFilters) {
  filters.value = cloneData(value)
  appliedFilters.value = cloneData(value)
  events.page = 1
  clearDeletePreview()
  void loadEvents()
}
function changePage(value: number) { events.page = value; void loadEvents() }
function changePageSize(value: number) { events.page_size = value; events.page = 1; void loadEvents() }
/** A row opens its event in the drawer (read from the event's own endpoint); previous / next walk the page. */
let detailSeq = 0
async function openEvent(id: number) {
  const mine = ++detailSeq
  drawer.id = id
  drawer.open = true
  loading.detail = true
  activeEvent.value = null
  try {
    const event = await promptAuditAPI.getEvent(id)
    if (mine === detailSeq) activeEvent.value = event
  } catch (error) {
    if (mine !== detailSeq) return
    appStore.showError(errorMessage(error, 'admin.promptAudit.errors.loadDetail'))
    closeEventDetail()
  } finally {
    if (mine === detailSeq) loading.detail = false
  }
}
function closeEventDetail() { drawer.open = false; activeEvent.value = null }
const eventIds = computed(() => events.items.map((event) => event.id))

/* The events' bulk bar and the bar's filter chips (from 768px). */
const bulkOn = computed(() => activeTab.value === 'events' && superOnly.value && selectedEventIds.value.length > 0)
const barChips = computed(() => eventFilterChips(filters.value, t))
function removeBarChip(key: string) {
  applyEventFilters(withoutChip(filters.value, key as EventFilterChip['key']))
}
function requestSingleDelete(id: number) { deleteRequest.mode = 'single'; deleteRequest.ids = [id] }
function requestBatchDelete() { if (selectedEventIds.value.length) { deleteRequest.mode = 'batch'; deleteRequest.ids = [...selectedEventIds.value] } }
function clearDeleteRequest() { deleteRequest.mode = ''; deleteRequest.ids = [] }
async function confirmIDDelete() {
  const mode = deleteRequest.mode
  const ids = [...deleteRequest.ids]
  clearDeleteRequest()
  if (!mode || ids.length === 0) return
  loading.deleting = true
  try {
    const result = mode === 'single' ? await promptAuditAPI.deleteEvent(ids[0]) : await promptAuditAPI.batchDeleteEvents(ids)
    appStore.showSuccess(t('admin.promptAudit.messages.deleted', { count: result.deleted_events }))
    await Promise.allSettled([loadEvents(), loadRuntime()])
  } catch (error) { appStore.showError(errorMessage(error, 'admin.promptAudit.errors.delete')) }
  finally { loading.deleting = false }
}
// Every change of the criteria, and closing or opening the dialog, moves the sequence on: a preview read before it is
// dropped when it comes back, so an old token never returns for criteria the admin has since changed.
let previewSeq = 0
function clearDeletePreview() {
  previewSeq++
  deletePreviewState.value = null
  loading.previewing = false
}
function requestFilterDeletePreview() {
  clearDeletePreview()
  showFilterDelete.value = true
}
function closeFilterDelete() {
  showFilterDelete.value = false
  clearDeletePreview()
}
async function runFilterDeletePreview(value: PromptEventFilters, key: string = JSON.stringify(value)) {
  const sent = cloneData(value)
  const mine = ++previewSeq
  deletePreviewState.value = null
  loading.previewing = true
  try {
    const preview = await promptAuditAPI.previewDelete(sent)
    if (mine !== previewSeq) return
    deletePreviewState.value = { key, filters: sent, preview }
  } catch (error) {
    if (mine !== previewSeq) return
    deletePreviewState.value = null
    appStore.showError(errorMessage(error, 'admin.promptAudit.errors.previewDelete'))
  } finally {
    if (mine === previewSeq) loading.previewing = false
  }
}
async function confirmFilterDelete(filters?: PromptEventFilters, key: string | undefined = filters ? JSON.stringify(filters) : undefined) {
  if (loading.deleting) return
  const shown = deletePreviewState.value
  const mine = previewSeq
  loading.deleting = true
  try {
    // The preview on screen is used only when it was read for exactly these criteria. Otherwise (none yet, or read
    // for other criteria) a token is minted for the criteria the dialog just sent, then deleted with in one action.
    let target = shown && (key === undefined || shown.key === key) ? shown : null
    if (!target && filters && key !== undefined) {
      const sent = cloneData(filters)
      const preview = await promptAuditAPI.previewDelete(sent)
      // The criteria changed (or the dialog closed) while the token was minted: nothing is deleted.
      if (mine !== previewSeq) return
      target = { key, filters: sent, preview }
    }
    if (!target) return
    const result = await promptAuditAPI.deleteEventsByFilter(target.filters, target.preview)
    closeFilterDelete()
    appStore.showSuccess(t('admin.promptAudit.messages.deleted', { count: result.deleted_events }))
    await Promise.allSettled([loadEvents(), loadRuntime()])
  } catch (error) {
    clearDeletePreview()
    appStore.showError(errorMessage(error, 'admin.promptAudit.errors.deleteConfirmation'))
  } finally { loading.deleting = false }
}
function formatDate(value: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(value))
}

onMounted(loadInitial)
</script>

<style scoped>
/* Prompt audit (batch 3): the events as the list page type (EventWorkspace), the configuration as the settings page
   type — the run switches, the runtime, the node pool and the policy, a desk section each, the save in the bar. */
.pa-panel {
  display: grid;
  /* One column no wider than the page: the events table scrolls inside its paper, never the page. */
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
/* The configuration reads as the settings page: its papers at most 1280 wide, centred, spaced by the desk itself. */
.pa-panel--desk {
  display: block;
  max-width: 1280px;
  margin: 0 auto;
}
.pa-bulk__danger {
  color: var(--err-ink);
}
.pa-sec {
  padding: 4px 24px 20px;
}
.pa-error {
  display: grid;
  justify-items: start;
  gap: 10px;
  padding-top: 18px;
  color: var(--err-ink);
  font-size: var(--fs-small);
}
.pa-error p {
  margin: 0;
}
.pa-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 14px;
  padding-bottom: 14px;
  color: var(--ink-1);
  font-size: var(--fs-small);
}
.pa-ver {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.pa-tabs {
  display: inline-flex;
  gap: 2px;
}
.pa-tab {
  min-height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--seg-radius, var(--r-ctl));
  background: transparent;
  color: var(--ink-2);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
  cursor: pointer;
}
.pa-tab:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.pa-tab.is-on {
  background: var(--seg-thumb-bg, var(--ink-1));
  color: var(--seg-thumb-ink, var(--ink-inverse));
}
.pa-tab:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.pa-dirty {
  display: inline-flex;
  height: 28px;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border-radius: 999px;
  background: var(--warn-soft);
  color: var(--warn-ink);
  font-size: var(--fs-small);
  white-space: nowrap;
}
.pa-dirty__dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--warn);
}
@media (max-width: 767px) {
  .pa-sec {
    padding-left: 16px;
    padding-right: 16px;
  }
}
</style>


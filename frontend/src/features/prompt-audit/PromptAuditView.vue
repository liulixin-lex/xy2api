<template>
  <AppLayout>
    <!-- The floating bar (batch 3): the two views as tabs; on the configuration, the settings page's "unsaved" capsule,
         reset and save. -->
    <PageBar>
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
      <template v-if="draft && activeTab === 'config' && superOnly && !phone" #actions>
        <span v-if="dirty" class="pa-dirty" role="status" data-test="settings-dirty"><i class="pa-dirty__dot" aria-hidden="true"></i>{{ t('admin.promptAudit.saveBar.dirty') }}</span>
        <UiButton variant="ghost" :disabled="!dirty || loading.saving" :label="t('common.reset')" @click="resetDraft" />
        <UiButton variant="primary" :loading="loading.saving" :disabled="!dirty || loading.saving" :label="loading.saving ? t('common.saving') : t('common.save')" data-test="save-config" @click="saveConfig" />
      </template>
    </PageBar>

    <div class="pa set-desk">
      <div v-if="loadErrors.config && !draft" role="alert" class="paper"><div class="pa-sec pa-error">
        <p>{{ loadErrors.config }}</p>
        <UiButton variant="secondary" size="sm" :label="t('admin.promptAudit.actions.retry')" @click="loadConfig" />
      </div></div>

      <template v-else>
        <div v-show="activeTab === 'config'" class="pa-panel" data-test="tab-panel-config">
          <!-- The run switches (they were the old bottom bar's), then the runtime, the endpoints, the policy. -->
          <SettingsSection v-if="draft" :title="t('admin.promptAudit.tabs.config')" class="pa-switches">
            <template #actions>
              <span class="pa-ver ld-num">{{ t('admin.promptAudit.configVersion', { version: draft.config_version }) }}<template v-if="savedAt(draft.updated_at)"><span class="ld-sep">·</span>{{ formatDate(draft.updated_at) }}</template></span>
            </template>
            <SettingsRow :label="t('admin.promptAudit.saveBar.enabled')" control="switch">
              <UiSwitch :model-value="draft.enabled" :disabled="!superOnly" :aria-label="t('admin.promptAudit.saveBar.enabled')" data-test="enabled-toggle" @update:model-value="setEnabled" />
            </SettingsRow>
            <SettingsRow :label="t('admin.promptAudit.saveBar.blocking')" control="switch">
              <UiSwitch :model-value="draft.blocking_enabled" :disabled="!superOnly || !draft.enabled" :aria-label="t('admin.promptAudit.saveBar.blocking')" data-test="blocking-toggle" @update:model-value="setBlocking" />
            </SettingsRow>
            <SettingsRow :label="t('admin.promptAudit.saveBar.blockingLatestTurnOnly')" control="switch">
              <UiSwitch :model-value="draft.blocking_latest_turn_only" :disabled="!superOnly || !draft.enabled || !draft.blocking_enabled" :aria-label="t('admin.promptAudit.saveBar.blockingLatestTurnOnly')" data-test="blocking-latest-turn-only-toggle" @update:model-value="replaceDraft({ ...draft!, blocking_latest_turn_only: $event })" />
            </SettingsRow>
            <SettingsRow :label="t('admin.promptAudit.saveBar.storePass')" control="switch">
              <UiSwitch :model-value="draft.store_pass_events" :disabled="!superOnly" :aria-label="t('admin.promptAudit.saveBar.storePass')" data-test="store-pass-toggle" @update:model-value="replaceDraft({ ...draft!, store_pass_events: $event })" />
            </SettingsRow>
          </SettingsSection>

          <section class="paper"><div class="pa-sec">
            <RuntimeOverview :runtime="runtime" :loading="loading.runtime" :error="loadErrors.runtime" @refresh="loadRuntime" />
          </div></section>

          <template v-if="draft">
            <section class="paper"><div class="pa-sec">
              <EndpointPool
                :endpoints="draft.endpoints"
                :probe-results="probeResults"
                :probing-ids="probingIds"
                :readonly="!superOnly"
                @update:endpoints="updateEndpoints"
                @probe="runProbe"
              />
            </div></section>
            <section class="paper"><div class="pa-sec">
              <p v-if="loadErrors.groups" role="alert" class="pa-warn"><StatusDot tone="back" />{{ loadErrors.groups }}</p>
              <PolicyPanel :draft="draft" :groups="groups" @update:draft="replaceDraft" />
            </div></section>
          </template>

          <!-- A phone's bar has room for the tabs only: the capsule, reset and save stick to the bottom of the panel. -->
          <div v-if="draft && superOnly && phone" class="pa-acts" data-test="pa-phone-actions">
            <span v-if="dirty" class="pa-dirty" role="status" data-test="settings-dirty"><i class="pa-dirty__dot" aria-hidden="true"></i>{{ t('admin.promptAudit.saveBar.dirty') }}</span>
            <span class="pa-acts__gap"></span>
            <UiButton variant="ghost" :disabled="!dirty || loading.saving" :label="t('common.reset')" @click="resetDraft" />
            <UiButton variant="primary" :loading="loading.saving" :disabled="!dirty || loading.saving" :label="loading.saving ? t('common.saving') : t('common.save')" data-test="save-config" @click="saveConfig" />
          </div>
        </div>

        <div v-show="activeTab === 'events'" class="pa-panel" data-test="tab-panel-events">
          <div v-if="draft?.enabled && !draft.store_pass_events" data-test="pass-events-disabled-notice" role="status" class="paper"><div class="pa-sec pa-notice">
            <span class="ld-state"><StatusDot tone="back" />{{ t('admin.promptAudit.events.passEventsDisabled') }}</span>
            <UiButton variant="secondary" size="sm" :label="t('admin.promptAudit.events.openConfiguration')" @click="activeTab = 'config'" />
          </div></div>
          <section class="paper"><div class="pa-sec">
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
              @filters-change="handleFiltersChanged"
              @search="applyEventFilters"
              @selection="selectedEventIds = $event"
              @page="changePage"
              @page-size="changePageSize"
              @view="openEvent"
              @delete="requestSingleDelete"
              @batch-delete="requestBatchDelete"
              @preview-delete="requestFilterDeletePreview"
            />
          </div></section>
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
    <EventDetailDialog :show="showEventDetail" :event="activeEvent" :loading="loading.detail" @close="closeEventDetail" />
  </AppLayout>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { vRovingTabs } from '@/utils/rovingTabs'
import { useI18n } from 'vue-i18n'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import SettingsSection from '@/views/admin/settings/desk/SettingsSection.vue'
import SettingsRow from '@/views/admin/settings/desk/SettingsRow.vue'
import '@/views/admin/settings/desk/desk.css'
import '@/components/admin/listDesk/listDesk.css'
import { useAppStore } from '@/stores/app'
import { extractApiErrorCode, extractApiErrorMessage } from '@/utils/apiError'
import RuntimeOverview from './components/RuntimeOverview.vue'
import EndpointPool from './components/EndpointPool.vue'
import PolicyPanel from './components/PolicyPanel.vue'
import EventWorkspace from './components/EventWorkspace.vue'
import EventDetailDialog from './components/EventDetailDialog.vue'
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
/** Below 768 the floating bar holds the tabs only; the configuration's actions move to the panel's foot. */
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
const showEventDetail = ref(false)
const probeResults = reactive<Record<string, PromptProbeResult>>({})
const probingIds = ref<string[]>([])
const showFilterDelete = ref(false)
const deletePreview = ref<PromptDeletePreview | null>(null)
const deletePreviewFilters = ref<PromptEventFilters | null>(null)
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
async function loadEvents() {
  loading.events = true
  loadErrors.events = ''
  try {
    const result = await promptAuditAPI.listEvents(appliedFilters.value, events.page, events.page_size)
    Object.assign(events, result)
    selectedEventIds.value = []
  } catch (error) {
    loadErrors.events = errorMessage(error, 'admin.promptAudit.errors.loadEvents')
  } finally {
    loading.events = false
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
async function openEvent(id: number) {
  showEventDetail.value = true
  loading.detail = true
  activeEvent.value = null
  try { activeEvent.value = await promptAuditAPI.getEvent(id) }
  catch (error) { appStore.showError(errorMessage(error, 'admin.promptAudit.errors.loadDetail')); showEventDetail.value = false }
  finally { loading.detail = false }
}
function closeEventDetail() { showEventDetail.value = false; activeEvent.value = null }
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
function clearDeletePreview() {
  deletePreview.value = null
  deletePreviewFilters.value = null
}
function requestFilterDeletePreview() {
  clearDeletePreview()
  showFilterDelete.value = true
}
function closeFilterDelete() {
  showFilterDelete.value = false
  clearDeletePreview()
}
async function runFilterDeletePreview(value: PromptEventFilters) {
  loading.previewing = true
  try {
    deletePreview.value = await promptAuditAPI.previewDelete(value)
    deletePreviewFilters.value = cloneData(value)
  } catch (error) {
    clearDeletePreview()
    appStore.showError(errorMessage(error, 'admin.promptAudit.errors.previewDelete'))
  } finally { loading.previewing = false }
}
async function confirmFilterDelete(filters?: PromptEventFilters) {
  if (loading.deleting) return
  loading.deleting = true
  try {
    let preview = deletePreview.value
    let previewFilters = deletePreviewFilters.value ? cloneData(deletePreviewFilters.value) : null
    // One-click path: no fresh preview (never requested, or cleared by a
    // criteria change) — mint the confirmation token on the fly from the
    // criteria the dialog just emitted, then delete in the same action.
    if ((!preview || !previewFilters) && filters) {
      preview = await promptAuditAPI.previewDelete(filters)
      previewFilters = cloneData(filters)
    }
    if (!preview || !previewFilters) return
    const result = await promptAuditAPI.deleteEventsByFilter(previewFilters, preview)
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
/* Prompt audit (batch 3): the configuration as the settings page type (run switches as a desk section, the save in the
   bar), the runtime, endpoints, policy and events each on a paper; the older markup inside reaches the theme's state
   inks and square corners through the settings desk's token bridge (.set-desk, desk.css). */
.pa {
  max-width: 1600px;
  margin: 0 auto;
}
.pa-panel {
  display: grid;
  /* One column no wider than the page: the events table scrolls inside its paper, never the page. */
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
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
.pa-warn {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 16px 0 0;
  color: var(--warn-ink);
  font-size: var(--fs-small);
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
.pa-acts {
  position: sticky;
  bottom: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px calc(10px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--line);
  background: var(--surface-base);
}
.pa-acts__gap {
  flex: 1;
}
@media (max-width: 767px) {
  .pa-sec {
    padding-left: 16px;
    padding-right: 16px;
  }
}
</style>


<template>
  <SettingsSection :title="t('admin.promptAudit.pool.title')" :hint="t('admin.promptAudit.pool.description')" data-test="prompt-pool">
    <template v-if="!readonly" #actions>
      <UiButton variant="secondary" size="sm" icon="plus" :label="t('admin.promptAudit.pool.add')" data-test="add-endpoint" @click="openCreate" />
    </template>

    <p v-if="endpoints.length === 0" class="pa-ep__empty">{{ t('admin.promptAudit.pool.empty') }}</p>
    <SettingsRow v-for="(endpoint, order) in endpoints" :key="endpoint.id" class="pa-ep" :data-test="`endpoint-${endpoint.id}`">
      <template #label>
        <span class="pa-ep__name">
          <span class="ld-num pa-ep__n">{{ order + 1 }}</span>
          <span class="pa-ep__title">{{ endpoint.name }}</span>
        </span>
      </template>

      <div class="pa-ep__line">
        <dl class="pa-ep__facts">
          <div>
            <dt>{{ t('admin.promptAudit.pool.baseUrl') }}</dt>
            <dd class="pa-ep__code"><BreakText :text="endpoint.base_url" kind="path" /></dd>
          </div>
          <div>
            <dt>{{ t('admin.promptAudit.pool.model') }}</dt>
            <dd class="pa-ep__code">{{ endpoint.model }}</dd>
          </div>
          <div class="text-right">
            <dt>{{ t('admin.promptAudit.pool.timeout') }}</dt>
            <dd class="ld-num">{{ endpoint.timeout_ms }}</dd>
          </div>
          <div class="text-right">
            <dt>{{ t('admin.promptAudit.pool.inputLimit') }}</dt>
            <dd class="ld-num">{{ endpoint.input_limit }}</dd>
          </div>
          <div>
            <dt>{{ t('admin.promptAudit.pool.apiKey') }}</dt>
            <dd>
              <span class="ld-state" :class="{ 'is-quiet': !credentialInvalid(endpoint) }">
                <StatusDot :tone="credentialInvalid(endpoint) ? 'error' : hasCredential(endpoint) ? 'ok' : 'off'" />
                {{ credentialInvalid(endpoint) ? t('admin.promptAudit.pool.invalid') : hasCredential(endpoint) ? t('admin.promptAudit.pool.configured') : t('admin.promptAudit.pool.missing') }}
              </span>
            </dd>
          </div>
        </dl>
        <div class="pa-ep__acts">
          <UiSwitch :model-value="endpoint.enabled" :disabled="readonly" size="sm" :aria-label="t('admin.promptAudit.pool.toggleNode', { name: endpoint.name })" data-test="endpoint-toggle" @update:model-value="toggleEndpoint(endpoint.id)" />
          <template v-if="!readonly">
            <UiButton variant="secondary" size="sm" :disabled="probingIds.includes(endpoint.id)" :label="probingIds.includes(endpoint.id) ? t('admin.promptAudit.pool.probing') : t('admin.promptAudit.pool.probe')" data-test="endpoint-probe" @click="$emit('probe', endpoint)">
              <span class="pa-ep__probe-label"><span aria-hidden="true">{{ t('admin.promptAudit.pool.probing') }}</span><span aria-hidden="true">{{ t('admin.promptAudit.pool.probe') }}</span><span>{{ probingIds.includes(endpoint.id) ? t('admin.promptAudit.pool.probing') : t('admin.promptAudit.pool.probe') }}</span></span>
            </UiButton>
            <button type="button" class="ld-op" :aria-label="t('admin.promptAudit.pool.edit')" v-tip="t('admin.promptAudit.pool.edit')" data-test="endpoint-edit" @click="openEdit(endpoint)">
              <Icon name="edit" size="sm" />
            </button>
            <button type="button" class="ld-op pa-ep__del" :aria-label="t('common.delete')" v-tip="t('common.delete')" data-test="endpoint-delete" @click="removing = endpoint">
              <Icon name="trash" size="sm" />
            </button>
          </template>
        </div>
      </div>
      <p v-if="probingIds.includes(endpoint.id)" class="pa-ep__probe" role="status">{{ t('admin.promptAudit.pool.probeProgress') }}</p>
      <p v-else-if="probeResults[endpoint.id]" class="pa-ep__probe" :class="probeResults[endpoint.id].ok ? 'is-ok' : 'is-err'" data-test="endpoint-probe-result">
        <StatusDot :tone="probeResults[endpoint.id].ok ? 'ok' : 'error'" />
        <span>{{ t('admin.promptAudit.pool.probeResult', { status: probeResults[endpoint.id].status, http: probeResults[endpoint.id].http_status || '—', latency: probeResults[endpoint.id].latency_ms }) }}<span class="ld-sep">·</span>{{ probeResults[endpoint.id].message }}</span>
      </p>
    </SettingsRow>
  </SettingsSection>

  <!-- The node editor (batch 3 page guide §4, the form dialog): the label column and the control column on one grid,
       a missing or out-of-range value told under its own field. -->
  <BaseDialog :show="Boolean(editing)" :title="editingIndex < 0 ? t('admin.promptAudit.pool.add') : t('admin.promptAudit.pool.edit')" width="wide" @close="closeEditor">
    <form v-if="editing" ref="formRef" class="fd fd--wide pa-ed" novalidate data-test="endpoint-form" @submit.prevent="saveEditor">
      <div class="fd-row" data-field="name">
        <label class="input-label" for="pa-ed-name">{{ t('admin.promptAudit.pool.name') }}</label>
        <div>
          <input id="pa-ed-name" v-model="editing.name" class="input" :class="{ 'input-error': issues.is('name') }" :aria-invalid="issues.is('name') || undefined" :aria-label="t('admin.promptAudit.pool.name')" />
          <p v-if="issues.text('name')" class="input-error-text" role="alert">{{ issues.text('name') }}</p>
        </div>
      </div>
      <div class="fd-row" data-field="id">
        <label class="input-label" for="pa-ed-id">{{ t('admin.promptAudit.pool.id') }}</label>
        <div>
          <input id="pa-ed-id" v-model="editing.id" class="input pa-ed__code" :class="{ 'input-error': issues.is('id') }" :disabled="editingIndex >= 0" :aria-invalid="issues.is('id') || undefined" :aria-label="t('admin.promptAudit.pool.id')" />
          <p v-if="issues.text('id')" class="input-error-text" role="alert">{{ issues.text('id') }}</p>
        </div>
      </div>
      <div class="fd-row" data-field="base_url">
        <label class="input-label" for="pa-ed-url">{{ t('admin.promptAudit.pool.baseUrl') }}</label>
        <div>
          <input id="pa-ed-url" v-model="editing.base_url" class="input pa-ed__code" :class="{ 'input-error': issues.is('base_url') }" inputmode="url" :aria-invalid="issues.is('base_url') || undefined" :aria-label="t('admin.promptAudit.pool.baseUrl')" />
          <p v-if="issues.text('base_url')" class="input-error-text" role="alert">{{ issues.text('base_url') }}</p>
        </div>
      </div>
      <div class="fd-row" data-field="model">
        <label class="input-label" for="pa-ed-model">{{ t('admin.promptAudit.pool.model') }}</label>
        <div>
          <input id="pa-ed-model" v-model="editing.model" class="input pa-ed__code" :placeholder="DEFAULT_GUARD_MODEL" :aria-label="t('admin.promptAudit.pool.model')" />
        </div>
      </div>

      <div class="fd-row pa-ed__sep" data-field="token">
        <label class="input-label" for="pa-ed-key">{{ t('admin.promptAudit.pool.apiKey') }}</label>
        <div>
          <input id="pa-ed-key" v-model="editing.token" class="input" type="password" autocomplete="new-password" :placeholder="editing.has_token ? (editing.token_status === 'invalid' ? t('admin.promptAudit.pool.reenterSecret') : t('admin.promptAudit.pool.keepSecret')) : ''" :aria-label="t('admin.promptAudit.pool.apiKey')" />
          <p class="input-hint">{{ t('admin.promptAudit.pool.secretHint') }}</p>
        </div>
      </div>
      <div class="fd-row" v-if="editing.has_token" data-field="clear_token">
        <span class="input-label">{{ t('admin.promptDesk.savedKey') }}</span>
        <div class="pa-ed__switch">
          <UiSwitch v-model="editing.clear_token" :label="t('admin.promptAudit.pool.clearSecret')" :aria-label="t('admin.promptAudit.pool.clearSecret')" data-test="endpoint-clear-token" />
        </div>
      </div>

      <div class="fd-row pa-ed__sep" data-field="timeout_ms">
        <label class="input-label" for="pa-ed-timeout">{{ t('admin.promptAudit.pool.timeout') }}</label>
        <div>
          <input id="pa-ed-timeout" v-model.number="editing.timeout_ms" class="input input--num pa-ed__num" type="number" min="100" max="30000" :class="{ 'input-error': issues.is('timeout_ms') }" :aria-invalid="issues.is('timeout_ms') || undefined" :aria-label="t('admin.promptAudit.pool.timeout')" />
          <p v-if="issues.text('timeout_ms')" class="input-error-text" role="alert">{{ issues.text('timeout_ms') }}</p>
        </div>
      </div>
      <div class="fd-row" data-field="input_limit">
        <label class="input-label" for="pa-ed-limit">{{ t('admin.promptAudit.pool.inputLimit') }}</label>
        <div>
          <input id="pa-ed-limit" v-model.number="editing.input_limit" class="input input--num pa-ed__num" type="number" min="128" max="100000" :class="{ 'input-error': issues.is('input_limit') }" :aria-invalid="issues.is('input_limit') || undefined" :aria-label="t('admin.promptAudit.pool.inputLimit')" />
          <p v-if="issues.text('input_limit')" class="input-error-text" role="alert">{{ issues.text('input_limit') }}</p>
        </div>
      </div>
      <button type="submit" class="sr-only" tabindex="-1">{{ t('common.save') }}</button>
    </form>
    <template #footer>
      <UiButton variant="secondary" :label="t('common.cancel')" @click="closeEditor" />
      <UiButton variant="primary" :label="t('common.save')" data-test="save-endpoint" @click="saveEditor" />
    </template>
  </BaseDialog>

  <ConfirmDialog
    :show="removing !== null"
    :title="t('admin.promptDesk.removeNode')"
    :message="removing ? t('admin.promptAudit.pool.deleteConfirm', { name: removing.name }) : ''"
    :confirm-text="t('common.delete')"
    danger
    @confirm="confirmRemove"
    @cancel="removing = null"
  />
</template>

<script setup lang="ts">
/**
 * The prompt audit's node pool (batch 3 page guide §2, on the settings desk): one row per node in the order they are
 * tried — its name and address on the left, its model, limits and key state, its switch and its actions on the right,
 * the last probe under them. Editing a node opens the form dialog; removing one asks first. Changes stay in the draft
 * until the page saves.
 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '@/components/common/BaseDialog.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import BreakText from '@/components/common/BreakText.vue'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import '@/components/desk/list/formDialog.css'
import { useFormIssues } from '@/composables/useFormIssues'
import { useAppStore } from '@/stores/app'
import { vTip } from '@/utils/tip'
import type { PromptAuditEndpointDraft, PromptProbeResult } from '../types'
import { cloneData, createDefaultEndpoint, DEFAULT_GUARD_MODEL } from '../viewModel'

const props = defineProps<{
  endpoints: PromptAuditEndpointDraft[]
  probeResults: Record<string, PromptProbeResult>
  probingIds: string[]
  /** Operators: no probe, edit or delete (the config is super-admin only). */
  readonly?: boolean
}>()
const emit = defineEmits<{
  (event: 'update:endpoints', value: PromptAuditEndpointDraft[]): void
  (event: 'probe', endpoint: PromptAuditEndpointDraft): void
}>()
const { t } = useI18n()
const appStore = useAppStore()
const editing = ref<PromptAuditEndpointDraft | null>(null)
const editingIndex = ref(-1)
const removing = ref<PromptAuditEndpointDraft | null>(null)
const formRef = ref<HTMLFormElement | null>(null)
const issues = useFormIssues({ root: () => formRef.value, fallback: (message) => appStore.showError(message) })

function openCreate() {
  issues.clear()
  editingIndex.value = -1
  editing.value = createDefaultEndpoint(props.endpoints.length + 1)
}
function openEdit(endpoint: PromptAuditEndpointDraft) {
  issues.clear()
  editingIndex.value = props.endpoints.findIndex((item) => item.id === endpoint.id)
  editing.value = cloneData(endpoint)
}
function closeEditor() {
  editing.value = null
  editingIndex.value = -1
  issues.clear()
}
const inRange = (value: unknown, min: number, max: number) => Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max

/** The checks the old editor made silently (it would not save), now told on the field. */
function validate(value: PromptAuditEndpointDraft): boolean {
  if (!value.name.trim()) return issues.fail('name', t('admin.promptDesk.required'))
  if (!value.id.trim()) return issues.fail('id', t('admin.promptDesk.required'))
  if (editingIndex.value < 0 && props.endpoints.some((item) => item.id === value.id.trim())) return issues.fail('id', t('admin.promptDesk.duplicateId'))
  if (!value.base_url.trim()) return issues.fail('base_url', t('admin.promptDesk.required'))
  if (!inRange(value.timeout_ms, 100, 30000)) return issues.fail('timeout_ms', t('admin.promptDesk.between', { min: 100, max: 30000 }))
  if (!inRange(value.input_limit, 128, 100000)) return issues.fail('input_limit', t('admin.promptDesk.between', { min: 128, max: 100000 }))
  return true
}
function saveEditor() {
  if (!editing.value || !validate(editing.value)) return
  const next = props.endpoints.map((item) => cloneData(item))
  const value = cloneData(editing.value)
  if (value.token.trim()) value.clear_token = false
  if (editingIndex.value < 0) next.push(value)
  else next.splice(editingIndex.value, 1, value)
  emit('update:endpoints', next)
  closeEditor()
}
function toggleEndpoint(id: string) {
  emit('update:endpoints', props.endpoints.map((item) => item.id === id ? { ...item, enabled: !item.enabled } : cloneData(item)))
}
function confirmRemove() {
  const endpoint = removing.value
  removing.value = null
  if (!endpoint) return
  emit('update:endpoints', props.endpoints.filter((item) => item.id !== endpoint.id).map((item) => cloneData(item)))
}
function hasCredential(endpoint: PromptAuditEndpointDraft): boolean {
  return Boolean(endpoint.token.trim() || (endpoint.has_token && !endpoint.clear_token))
}
function credentialInvalid(endpoint: PromptAuditEndpointDraft): boolean {
  return endpoint.token_status === 'invalid' && !endpoint.token.trim() && !endpoint.clear_token
}
</script>

<style scoped>
.pa-ep__empty {
  margin: 0 0 8px;
  padding: 18px 0;
  color: var(--ink-3);
  font-size: var(--fs-ui);
}
.pa-ep :deep(.set-row__k) {
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 2px;
}
.pa-ep__name {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.pa-ep__n {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.pa-ep__title {
  overflow-wrap: anywhere;
}
.pa-ep__probe-label { display: inline-grid; }
.pa-ep__probe-label > span { grid-area: 1 / 1; }
.pa-ep__probe-label > [aria-hidden] { visibility: hidden; }
.pa-ep__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 20px;
}
.pa-ep__facts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 24px;
  margin: 0;
}
.pa-ep__facts > div {
  display: grid;
  gap: 1px;
}
.pa-ep__facts dt {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.pa-ep__facts dd {
  margin: 0;
  color: var(--ink-1);
  font-size: var(--fs-small);
}
.pa-ep__code {
  font-family: var(--tp-code, var(--font-mono));
  overflow-wrap: anywhere;
}
.pa-ep__acts {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
}
.pa-ep__acts > :first-child {
  margin-right: 6px;
}
.pa-ep__del:hover:not(:disabled) {
  color: var(--err-ink);
}
.pa-ep__probe {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  color: var(--ink-2);
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.pa-ep__probe.is-err {
  color: var(--err-ink);
}
.pa-ed {
  display: grid;
  gap: 16px;
}
.pa-ed__sep {
  padding-top: 16px;
  border-top: 1px solid var(--line);
}
.pa-ed__code {
  font-family: var(--tp-code, var(--font-mono));
}
.pa-ed__num {
  width: 160px;
}
.pa-ed__switch {
  display: flex;
  min-height: 36px;
  align-items: center;
}
</style>

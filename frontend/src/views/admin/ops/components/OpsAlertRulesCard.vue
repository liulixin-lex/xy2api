<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import BaseDialog from '@/components/common/BaseDialog.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import Select, { type SelectOption } from '@/components/common/Select.vue'
import { adminAPI } from '@/api'
import { opsAPI } from '@/api/admin/ops'
import type { AlertRule, MetricType, Operator } from '../types'
import type { OpsSeverity } from '@/api/admin/ops'
import { formatDateTime } from '../utils/opsFormatters'
import Icon from '@/components/icons/Icon.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import FormIssueText from '@/components/desk/list/FormIssueText.vue'
import { useFormIssues } from '@/composables/useFormIssues'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import BreakText from '@/components/common/BreakText.vue'
import { useOpsTableFit } from '../utils/opsTableFit'
import '@/components/desk/settings/desk.css'
import '@/components/desk/list/listDesk.css'
import '@/components/desk/list/formDialog.css'
import { vTip } from '@/utils/tip'

const { t } = useI18n()
const appStore = useAppStore()


const loading = ref(false)
const rules = ref<AlertRule[]>([])

async function load() {
  loading.value = true
  try {
    rules.value = await opsAPI.listAlertRules()
  } catch (err: any) {
    console.error('[OpsAlertRulesCard] Failed to load rules', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.alertRules.loadFailed'))
    rules.value = []
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  load()
  loadGroups()
})

const sortedRules = computed(() => {
  return [...rules.value].sort((a, b) => (b.id || 0) - (a.id || 0))
})
const tableBox = ref<HTMLElement | null>(null)
useOpsTableFit(tableBox, [sortedRules])

const showEditor = ref(false)
const saving = ref(false)
const editingId = ref<number | null>(null)
const draft = ref<AlertRule | null>(null)
/** The rule's last change, read in the editor (round 18: the list keeps one field a column). */
const editingUpdatedAt = computed(() => (editingId.value == null ? '' : rules.value.find((r) => r.id === editingId.value)?.updated_at || ''))

type MetricGroup = 'system' | 'group' | 'account'

interface MetricDefinition {
  type: MetricType
  group: MetricGroup
  label: string
  description: string
  recommendedOperator: Operator
  recommendedThreshold: number
  unit?: string
}

const groupMetricTypes = new Set<MetricType>([
  'group_available_accounts',
  'group_available_ratio',
  'group_rate_limit_ratio'
])

function parsePositiveInt(value: unknown): number | null {
  if (value == null) return null
  if (typeof value === 'boolean') return null
  const n = typeof value === 'number' ? value : Number.parseInt(String(value), 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

const groupOptionsBase = ref<SelectOption[]>([])

async function loadGroups() {
  try {
    const list = await adminAPI.groups.getAll()
    groupOptionsBase.value = list.map((g) => ({ value: g.id, label: g.name }))
  } catch (err) {
    console.error('[OpsAlertRulesCard] Failed to load groups', err)
    groupOptionsBase.value = []
  }
}

const isGroupMetricSelected = computed(() => {
  const metricType = draft.value?.metric_type
  return metricType ? groupMetricTypes.has(metricType) : false
})

const draftGroupId = computed<number | null>({
  get() {
    return parsePositiveInt(draft.value?.filters?.group_id)
  },
  set(value) {
    if (!draft.value) return
    if (value == null) {
      if (!draft.value.filters) return
      delete draft.value.filters.group_id
      if (Object.keys(draft.value.filters).length === 0) {
        delete draft.value.filters
      }
      return
    }
    if (!draft.value.filters) draft.value.filters = {}
    draft.value.filters.group_id = value
  }
})

const groupOptions = computed<SelectOption[]>(() => {
  if (isGroupMetricSelected.value) return groupOptionsBase.value
  return [{ value: null, label: t('admin.ops.alertRules.form.allGroups') }, ...groupOptionsBase.value]
})

const metricDefinitions = computed(() => {
  return [
    // System-level metrics
    {
      type: 'success_rate',
      group: 'system',
      label: t('admin.ops.alertRules.metrics.successRate'),
      description: t('admin.ops.alertRules.metricDescriptions.successRate'),
      recommendedOperator: '<',
      recommendedThreshold: 99,
      unit: '%'
    },
    {
      type: 'error_rate',
      group: 'system',
      label: t('admin.ops.alertRules.metrics.errorRate'),
      description: t('admin.ops.alertRules.metricDescriptions.errorRate'),
      recommendedOperator: '>',
      recommendedThreshold: 1,
      unit: '%'
    },
    {
      type: 'upstream_error_rate',
      group: 'system',
      label: t('admin.ops.alertRules.metrics.upstreamErrorRate'),
      description: t('admin.ops.alertRules.metricDescriptions.upstreamErrorRate'),
      recommendedOperator: '>',
      recommendedThreshold: 1,
      unit: '%'
    },
    {
      type: 'cpu_usage_percent',
      group: 'system',
      label: t('admin.ops.alertRules.metrics.cpu'),
      description: t('admin.ops.alertRules.metricDescriptions.cpu'),
      recommendedOperator: '>',
      recommendedThreshold: 80,
      unit: '%'
    },
    {
      type: 'memory_usage_percent',
      group: 'system',
      label: t('admin.ops.alertRules.metrics.memory'),
      description: t('admin.ops.alertRules.metricDescriptions.memory'),
      recommendedOperator: '>',
      recommendedThreshold: 80,
      unit: '%'
    },
    {
      type: 'concurrency_queue_depth',
      group: 'system',
      label: t('admin.ops.alertRules.metrics.queueDepth'),
      description: t('admin.ops.alertRules.metricDescriptions.queueDepth'),
      recommendedOperator: '>',
      recommendedThreshold: 10
    },

    // Group-level metrics (requires group_id filter)
    {
      type: 'group_available_accounts',
      group: 'group',
      label: t('admin.ops.alertRules.metrics.groupAvailableAccounts'),
      description: t('admin.ops.alertRules.metricDescriptions.groupAvailableAccounts'),
      recommendedOperator: '<',
      recommendedThreshold: 1
    },
    {
      type: 'group_available_ratio',
      group: 'group',
      label: t('admin.ops.alertRules.metrics.groupAvailableRatio'),
      description: t('admin.ops.alertRules.metricDescriptions.groupAvailableRatio'),
      recommendedOperator: '<',
      recommendedThreshold: 50,
      unit: '%'
    },
    {
      type: 'group_rate_limit_ratio',
      group: 'group',
      label: t('admin.ops.alertRules.metrics.groupRateLimitRatio'),
      description: t('admin.ops.alertRules.metricDescriptions.groupRateLimitRatio'),
      recommendedOperator: '>',
      recommendedThreshold: 10,
      unit: '%'
    },

    // Account-level metrics
    {
      type: 'account_rate_limited_count',
      group: 'account',
      label: t('admin.ops.alertRules.metrics.accountRateLimitedCount'),
      description: t('admin.ops.alertRules.metricDescriptions.accountRateLimitedCount'),
      recommendedOperator: '>',
      recommendedThreshold: 0
    },
    {
      type: 'account_error_count',
      group: 'account',
      label: t('admin.ops.alertRules.metrics.accountErrorCount'),
      description: t('admin.ops.alertRules.metricDescriptions.accountErrorCount'),
      recommendedOperator: '>',
      recommendedThreshold: 0
    },
    {
      type: 'account_error_ratio',
      group: 'account',
      label: t('admin.ops.alertRules.metrics.accountErrorRatio'),
      description: t('admin.ops.alertRules.metricDescriptions.accountErrorRatio'),
      recommendedOperator: '>',
      recommendedThreshold: 5,
      unit: '%'
    },
    {
      type: 'account_temp_unscheduled_count',
      group: 'account',
      label: t('admin.ops.alertRules.metrics.accountTempUnscheduledCount'),
      description: t('admin.ops.alertRules.metricDescriptions.accountTempUnscheduledCount'),
      recommendedOperator: '>',
      recommendedThreshold: 0
    },
    {
      type: 'overload_account_count',
      group: 'account',
      label: t('admin.ops.alertRules.metrics.overloadAccountCount'),
      description: t('admin.ops.alertRules.metricDescriptions.overloadAccountCount'),
      recommendedOperator: '>',
      recommendedThreshold: 0
    }
  ] satisfies MetricDefinition[]
})

const selectedMetricDefinition = computed(() => {
  const metricType = draft.value?.metric_type
  if (!metricType) return null
  return metricDefinitions.value.find((m) => m.type === metricType) ?? null
})

const metricOptions = computed(() => {
  const buildGroup = (group: MetricGroup): SelectOption[] => {
    const items = metricDefinitions.value.filter((m) => m.group === group)
    if (items.length === 0) return []
    const headerValue = `__group__${group}`
    return [
      {
        value: headerValue,
        label: t(`admin.ops.alertRules.metricGroups.${group}`),
        disabled: true,
        kind: 'group'
      },
      ...items.map((m) => ({ value: m.type, label: m.label }))
    ]
  }

  return [...buildGroup('system'), ...buildGroup('group'), ...buildGroup('account')]
})

const operatorOptions = computed(() => {
  const ops: Operator[] = ['>', '>=', '<', '<=', '==', '!=']
  return ops.map((o) => ({ value: o, label: o }))
})

const severityOptions = computed(() => {
  const sev: OpsSeverity[] = ['P0', 'P1', 'P2', 'P3']
  return sev.map((s) => ({ value: s, label: s }))
})

const windowOptions = computed(() => {
  const windows = [1, 5, 60]
  return windows.map((m) => ({ value: m, label: `${m}m` }))
})

function newRuleDraft(): AlertRule {
  return {
    name: '',
    description: '',
    enabled: true,
    metric_type: 'error_rate',
    operator: '>',
    threshold: 1,
    window_minutes: 1,
    sustained_minutes: 2,
    severity: 'P1',
    cooldown_minutes: 10,
    notify_email: true
  }
}

function openCreate() {
  issues.clear()
  editingId.value = null
  draft.value = newRuleDraft()
  showEditor.value = true
}

function openEdit(rule: AlertRule) {
  issues.clear()
  editingId.value = rule.id ?? null
  draft.value = JSON.parse(JSON.stringify(rule))
  showEditor.value = true
}

const editorValidation = computed(() => {
  const errors: string[] = []
  const r = draft.value
  if (!r) return { valid: true, errors }
  if (!r.name || !r.name.trim()) errors.push(t('admin.ops.alertRules.validation.nameRequired'))
  if (!r.metric_type) errors.push(t('admin.ops.alertRules.validation.metricRequired'))
  if (groupMetricTypes.has(r.metric_type) && !parsePositiveInt(r.filters?.group_id)) {
    errors.push(t('admin.ops.alertRules.validation.groupIdRequired'))
  }
  if (!r.operator) errors.push(t('admin.ops.alertRules.validation.operatorRequired'))
  if (!(typeof r.threshold === 'number' && Number.isFinite(r.threshold)))
    errors.push(t('admin.ops.alertRules.validation.thresholdRequired'))
  if (!(typeof r.window_minutes === 'number' && Number.isFinite(r.window_minutes) && [1, 5, 60].includes(r.window_minutes))) {
    errors.push(t('admin.ops.alertRules.validation.windowRange'))
  }
  if (!(typeof r.sustained_minutes === 'number' && Number.isInteger(r.sustained_minutes) && r.sustained_minutes >= 1 && r.sustained_minutes <= 1440)) {
    errors.push(t('admin.ops.alertRules.validation.sustainedRange'))
  }
  if (!(typeof r.cooldown_minutes === 'number' && Number.isInteger(r.cooldown_minutes) && r.cooldown_minutes >= 0 && r.cooldown_minutes <= 1440)) {
    errors.push(t('admin.ops.alertRules.validation.cooldownRange'))
  }
  return { valid: errors.length === 0, errors }
})

/** Each problem of the editor told on its own field (the same checks and messages as editorValidation). */
function errOf(field: 'name' | 'threshold' | 'sustained' | 'cooldown'): string {
  const r = draft.value
  if (!r) return ''
  if (field === 'name') return !r.name || !r.name.trim() ? t('admin.ops.alertRules.validation.nameRequired') : ''
  if (field === 'threshold') return typeof r.threshold === 'number' && Number.isFinite(r.threshold) ? '' : t('admin.ops.alertRules.validation.thresholdRequired')
  if (field === 'sustained') return typeof r.sustained_minutes === 'number' && Number.isInteger(r.sustained_minutes) && r.sustained_minutes >= 1 && r.sustained_minutes <= 1440 ? '' : t('admin.ops.alertRules.validation.sustainedRange')
  return typeof r.cooldown_minutes === 'number' && Number.isInteger(r.cooldown_minutes) && r.cooldown_minutes >= 0 && r.cooldown_minutes <= 1440 ? '' : t('admin.ops.alertRules.validation.cooldownRange')
}
/** A bad number shows as it is typed (FormIssueText's text); a save that fails names its first wrong field there and
 *  takes the focus to it (useFormIssues), the missing name among them. A problem with no field of its own is a toast. */
const formRef = ref<HTMLElement | null>(null)
const issues = useFormIssues({ root: () => formRef.value, fallback: (text) => appStore.showError(text) })
const FIELDS = ['name', 'threshold', 'sustained', 'cooldown'] as const

function metricLabel(type: string): string {
  return metricDefinitions.value.find((m) => m.type === type)?.label ?? type
}
function groupLabel(id: unknown): string {
  const n = parsePositiveInt(id)
  return groupOptionsBase.value.find((g) => g.value === n)?.label ?? `#${n}`
}

async function save() {
  if (!draft.value) return
  if (!editorValidation.value.valid) {
    const field = FIELDS.find((f) => errOf(f))
    if (field) return issues.fail(field, errOf(field))
    appStore.showError(editorValidation.value.errors[0] || t('admin.ops.alertRules.validation.invalid'))
    return
  }
  saving.value = true
  try {
    if (editingId.value) {
      await opsAPI.updateAlertRule(editingId.value, draft.value)
    } else {
      await opsAPI.createAlertRule(draft.value)
    }
    showEditor.value = false
    draft.value = null
    editingId.value = null
    await load()
    appStore.showSuccess(t('admin.ops.alertRules.saveSuccess'))
  } catch (err: any) {
    console.error('[OpsAlertRulesCard] Failed to save rule', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.alertRules.saveFailed'))
  } finally {
    saving.value = false
  }
}

const showDeleteConfirm = ref(false)
const pendingDelete = ref<AlertRule | null>(null)

function requestDelete(rule: AlertRule) {
  pendingDelete.value = rule
  showDeleteConfirm.value = true
}

async function confirmDelete() {
  if (!pendingDelete.value?.id) return
  try {
    await opsAPI.deleteAlertRule(pendingDelete.value.id)
    showDeleteConfirm.value = false
    pendingDelete.value = null
    await load()
    appStore.showSuccess(t('admin.ops.alertRules.deleteSuccess'))
  } catch (err: any) {
    console.error('[OpsAlertRulesCard] Failed to delete rule', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.alertRules.deleteFailed'))
  }
}

function cancelDelete() {
  showDeleteConfirm.value = false
  pendingDelete.value = null
}
</script>

<template>
  <!-- Batch 3: the rules on the settings desk (components/desk/settings): one section, a row per rule (its name and
       description left, its condition, timing, level and state right, edit and delete at the end); the editor is a
       form dialog on one label grid with each problem told on its field. -->
  <div class="ops-set ar" data-test="ops-alert-rules">
    <SettingsSection :title="t('admin.opsDesk.rulesCount', { n: sortedRules.length })" :hint="t('admin.ops.alertRules.description')">
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :loading="loading" :label="t('common.refresh')" @click="load" />
        <UiButton variant="primary" icon="plus" :disabled="loading" :label="t('admin.ops.alertRules.create')" @click="openCreate" />
      </template>

      <p v-if="loading && !sortedRules.length" class="ar-empty">{{ t('admin.ops.alertRules.loading') }}</p>
      <p v-else-if="sortedRules.length === 0" class="set-empty">{{ t('admin.ops.alertRules.empty') }}</p>
      <!-- Round 18 (G1): a table, one field a column — the name, level, condition (metric, comparison and threshold as one
           expression), group, window, sustained samples, cool-down, state and mail; the description and the last
           change are read in the editor. Every column as wide as its content, the room left before the actions (G2). -->
      <div v-else ref="tableBox" class="ops-tbl-wrap ar-tbl">
        <table class="ops-tbl ops-tbl--fit" data-test="ops-alert-rules-table">
          <thead>
            <tr>
              <th scope="col" data-col="name">{{ t('admin.ops.alertRules.form.name') }}</th>
              <th scope="col" data-col="severity">{{ t('admin.ops.alertRules.form.severity') }}</th>
              <th scope="col" data-col="condition">{{ t('admin.ops.alertRules.columns.condition') }}</th>
              <th scope="col" data-col="group">{{ t('admin.ops.board.filter.group') }}</th>
              <th scope="col" data-col="window" class="is-num">{{ t('admin.ops.alertRules.columns.window') }}</th>
              <th scope="col" data-col="sustained" class="is-num">{{ t('admin.ops.alertRules.columns.sustained') }}</th>
              <th scope="col" data-col="cooldown" class="is-num">{{ t('admin.ops.alertRules.columns.cooldown') }}</th>
              <th scope="col" data-col="state">{{ t('admin.ops.alertRules.columns.state') }}</th>
              <th scope="col" data-col="notify">{{ t('admin.ops.alertRules.columns.notify') }}</th>
              <th class="ops-fill" aria-hidden="true"></th>
              <th scope="col" class="ops-act"><span class="sr-only">{{ t('common.actions') }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in sortedRules" :key="row.id" class="ar-row" :data-rule="row.id">
              <td data-col="name" class="ar-name"><span class="ops-wrap" style="--ops-wrap: 240px"><BreakText :text="row.name" kind="plain" /></span></td>
              <td data-col="severity"><span class="ar-sev" :data-sev="row.severity">{{ row.severity }}</span></td>
              <td data-col="condition" class="ar-cond"><b>{{ metricLabel(row.metric_type) }}</b><span class="ar-op">{{ row.operator }}</span><span class="ld-num">{{ row.threshold }}</span></td>
              <td data-col="group" :class="{ 'ops-dim': !row.filters?.group_id }">
                <span v-if="row.filters?.group_id" class="ops-wrap" style="--ops-wrap: 170px"><BreakText :text="groupLabel(row.filters.group_id)" kind="name" /></span>
                <template v-else>{{ t('admin.ops.alertRules.form.allGroups') }}</template>
              </td>
              <td data-col="window" class="is-num ld-num">{{ row.window_minutes }}</td>
              <td data-col="sustained" class="is-num ld-num">{{ row.sustained_minutes }}</td>
              <td data-col="cooldown" class="is-num ld-num">{{ row.cooldown_minutes }}</td>
              <td data-col="state"><span class="ld-state" :class="{ 'is-quiet': row.enabled }"><StatusDot :tone="row.enabled ? 'ok' : 'off'" />{{ row.enabled ? t('common.enabled') : t('common.disabled') }}</span></td>
              <td data-col="notify">
                <span class="ar-mail" :class="{ 'is-off': !row.notify_email }" v-tip="t('admin.ops.alertRules.form.notifyEmail')" :aria-label="`${t('admin.ops.alertRules.form.notifyEmail')} ${row.notify_email ? t('common.enabled') : t('common.disabled')}`" role="img">
                  <Icon name="mail" size="sm" />
                </span>
              </td>
              <td class="ops-fill" aria-hidden="true"></td>
              <td class="ops-act">
                <div class="ld-ops">
                  <button type="button" class="ld-op" :aria-label="t('common.edit')" v-tip="t('common.edit')" @click="openEdit(row)"><Icon name="edit" size="sm" /></button>
                  <button type="button" class="ld-op ar-del" :aria-label="t('common.delete')" v-tip="t('common.delete')" @click="requestDelete(row)"><Icon name="trash" size="sm" /></button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </SettingsSection>

    <BaseDialog
      :show="showEditor"
      :title="editingId ? t('admin.ops.alertRules.editTitle') : t('admin.ops.alertRules.createTitle')"
      width="wide"
      @close="showEditor = false"
    >
      <div v-if="draft" ref="formRef" class="fd ar-form">
        <div class="fd-row" data-field="name">
          <label class="input-label" for="ar-f-name">{{ t('admin.ops.alertRules.form.name') }}</label>
          <input id="ar-f-name" v-model="draft.name" class="input" type="text" :aria-invalid="issues.is('name') ? 'true' : undefined" />
          <FormIssueText :issues="issues" field="name" />
        </div>
        <div class="fd-row">
          <label class="input-label" for="ar-f-desc">{{ t('admin.ops.alertRules.form.description') }}</label>
          <input id="ar-f-desc" v-model="draft.description" class="input" type="text" />
          <p v-if="editingUpdatedAt" class="input-hint" data-test="ar-updated-at">{{ t('admin.ops.alertRules.columns.updatedAt') }} <span class="ld-num">{{ formatDateTime(editingUpdatedAt) }}</span></p>
        </div>
        <div class="fd-row">
          <label class="input-label">{{ t('admin.ops.alertRules.form.metric') }}</label>
          <Select v-model="draft.metric_type" :options="metricOptions" />
          <p v-if="selectedMetricDefinition" class="input-hint">
            {{ selectedMetricDefinition.description }}
            {{ t('admin.ops.alertRules.hints.recommended', { operator: selectedMetricDefinition.recommendedOperator, threshold: selectedMetricDefinition.recommendedThreshold, unit: selectedMetricDefinition.unit || '' }) }}
          </p>
        </div>
        <div class="fd-row">
          <label class="input-label">{{ t('admin.ops.alertRules.form.operator') }}</label>
          <UiSegmented v-model="draft.operator" size="sm" :options="operatorOptions" :aria-label="t('admin.ops.alertRules.form.operator')" class="ar-seg" />
        </div>
        <div class="fd-row" data-field="threshold">
          <label class="input-label" for="ar-f-threshold">{{ t('admin.ops.alertRules.form.threshold') }}</label>
          <input id="ar-f-threshold" v-model.number="draft.threshold" class="input input--num ar-num" type="number" :aria-invalid="errOf('threshold') || issues.is('threshold') ? 'true' : undefined" />
          <FormIssueText :issues="issues" field="threshold" :text="errOf('threshold')" />
        </div>
        <div class="fd-row">
          <label class="input-label">{{ t('admin.ops.alertRules.form.groupId') }}<span v-if="isGroupMetricSelected" class="ar-req" aria-hidden="true">*</span></label>
          <Select v-model="draftGroupId" :options="groupOptions" searchable :placeholder="t('admin.ops.alertRules.form.groupPlaceholder')" :error="isGroupMetricSelected && !draftGroupId" />
          <p class="input-hint" :class="{ 'input-error-text': isGroupMetricSelected && !draftGroupId }">
            {{ isGroupMetricSelected ? t('admin.ops.alertRules.hints.groupRequired') : t('admin.ops.alertRules.hints.groupOptional') }}
          </p>
        </div>
        <div class="fd-row">
          <label class="input-label">{{ t('admin.ops.alertRules.form.severity') }}</label>
          <UiSegmented v-model="draft.severity" size="sm" :options="severityOptions" :aria-label="t('admin.ops.alertRules.form.severity')" class="ar-seg" />
        </div>
        <div class="fd-row">
          <label class="input-label">{{ t('admin.ops.alertRules.form.window') }}</label>
          <UiSegmented v-model="draft.window_minutes" size="sm" :options="windowOptions" :aria-label="t('admin.ops.alertRules.form.window')" class="ar-seg" />
        </div>
        <div class="fd-row" data-field="sustained">
          <label class="input-label" for="ar-f-sustained">{{ t('admin.ops.alertRules.form.sustained') }}</label>
          <input id="ar-f-sustained" v-model.number="draft.sustained_minutes" class="input input--num ar-num" type="number" min="1" max="1440" :aria-invalid="errOf('sustained') || issues.is('sustained') ? 'true' : undefined" />
          <FormIssueText :issues="issues" field="sustained" :text="errOf('sustained')" />
        </div>
        <div class="fd-row" data-field="cooldown">
          <label class="input-label" for="ar-f-cooldown">{{ t('admin.ops.alertRules.form.cooldown') }}</label>
          <input id="ar-f-cooldown" v-model.number="draft.cooldown_minutes" class="input input--num ar-num" type="number" min="0" max="1440" :aria-invalid="errOf('cooldown') || issues.is('cooldown') ? 'true' : undefined" />
          <FormIssueText :issues="issues" field="cooldown" :text="errOf('cooldown')" />
        </div>
        <div class="fd-row">
          <span class="input-label">{{ t('admin.ops.alertRules.form.enabled') }}</span>
          <UiSwitch v-model="draft.enabled" :aria-label="t('admin.ops.alertRules.form.enabled')" class="ar-switch" />
        </div>
        <div class="fd-row">
          <span class="input-label">{{ t('admin.ops.alertRules.form.notifyEmail') }}</span>
          <UiSwitch v-model="draft.notify_email" :aria-label="t('admin.ops.alertRules.form.notifyEmail')" class="ar-switch" />
        </div>
      </div>

      <template #footer>
        <UiButton variant="secondary" :disabled="saving" :label="t('common.cancel')" @click="showEditor = false" />
        <UiButton variant="primary" :loading="saving" :label="saving ? t('common.saving') : t('common.save')" @click="save" />
      </template>
    </BaseDialog>

    <ConfirmDialog
      :show="showDeleteConfirm"
      :title="t('admin.ops.alertRules.deleteConfirmTitle')"
      :message="t('admin.ops.alertRules.deleteConfirmMessage')"
      :confirmText="t('common.delete')"
      :cancelText="t('common.cancel')"
      danger
      @confirm="confirmDelete"
      @cancel="cancelDelete"
    />
  </div>
</template>

<style scoped>
.ops-set :deep(.set-sec) {
  --set-k-w: 220px;
  --set-pad-x: 0px;
  background: transparent;
  box-shadow: none;
}
.ops-set :deep(.set-sec)::before,
.ops-set :deep(.set-sec)::after {
  display: none;
}
.ops-set :deep(.set-sec > *) {
  background: transparent;
}
.ar-empty {
  padding: 24px 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
  text-align: center;
}
.ar-tbl {
  margin: 0 calc(-1 * var(--set-pad-x, 0px));
}
.ar-name {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.ar-cond {
  color: var(--ink-1);
  white-space: nowrap; /* a reading (metric, operator, threshold) never breaks inside itself */
}
.ar-cond b {
  font-weight: var(--fw-medium);
}
.ar-op {
  margin: 0 6px;
  color: var(--ink-3);
  font-family: var(--tp-code, var(--font-mono));
}
.ar-tbl .ops-act {
  padding-top: 3px;
  padding-bottom: 3px;
  vertical-align: middle;
}
.ar-tbl td {
  vertical-align: middle;
}
/* The severity by weight of meaning: P0 red, P1 amber, the rest stay quiet */
.ar-sev[data-sev='P0'] {
  color: var(--err-ink);
  font-weight: var(--fw-medium);
}
.ar-sev[data-sev='P1'] {
  color: var(--warn-ink);
  font-weight: var(--fw-medium);
}
.ar-mail {
  display: inline-grid;
  color: var(--ink-2);
}
.ar-mail.is-off {
  color: var(--ink-4);
}
.ar-del:hover:not(:disabled) {
  color: var(--err-ink);
}
.ar-form {
  display: grid;
  gap: 16px;
}
.ar-seg,
.ar-switch {
  justify-self: start;
}
.ar-num {
  max-width: 180px;
}
.ar-req {
  margin-left: 4px;
  color: var(--err-ink);
}
</style>

<template>
  <BaseDialog :show="show" :title="t('admin.promptAudit.events.filterDeleteDialogTitle')" width="wide" @close="$emit('close')">
    <!-- The form dialog (batch 3 page guide §4): the window, then the conditions, on one label | control grid; the
         preview's facts under them. -->
    <div class="fd fd--wide pa-fd" data-test="filter-delete-form">
      <div class="fd-row" data-field="range">
        <!-- The label and its ⓘ in one label cell (a block whose first child is the label takes the form's grid). -->
        <span class="input-label pa-fd__k">{{ t('admin.promptAudit.events.filterTimeRange') }}<UiHint :text="t('admin.promptAudit.events.filterTimeRangeHint')" /></span>
        <div class="pa-fd__v">
          <div class="pa-fd__seg" role="radiogroup" :aria-label="t('admin.promptAudit.events.filterTimeRange')">
            <label v-for="option in DELETE_RANGE_PRESETS" :key="option.id" class="pa-fd__opt">
              <input v-model="preset" type="radio" name="prompt-delete-range" :value="option.id" class="pa-fd__radio" :data-test="`range-preset-${option.id}`" @change="criteriaChanged" />
              <span>{{ t(`admin.promptAudit.events.timePresets.${option.id}`) }}</span>
            </label>
          </div>
          <div v-if="preset === 'custom'" class="pa-fd__range" data-test="custom-range">
            <label class="pa-fd__when">
              <span class="pa-fd__when-k">{{ t('admin.promptAudit.events.startAt') }}</span>
              <input v-model="local.start_at" type="datetime-local" class="input input--num" :class="{ 'input-error': !rangeValid }" :aria-label="t('admin.promptAudit.events.startAt')" @change="criteriaChanged" />
            </label>
            <label class="pa-fd__when">
              <span class="pa-fd__when-k">{{ t('admin.promptAudit.events.endAt') }}</span>
              <input v-model="local.end_at" type="datetime-local" class="input input--num" :class="{ 'input-error': !rangeValid }" :aria-label="t('admin.promptAudit.events.endAt')" @change="criteriaChanged" />
            </label>
          </div>
          <p v-if="!rangeValid" class="input-error-text" role="alert">{{ t('admin.promptAudit.events.customRangeInvalid') }}</p>
        </div>
      </div>

      <div class="fd-row pa-fd__sep">
        <label class="input-label">{{ t('admin.promptAudit.events.decision') }}</label>
        <Select v-model="local.decision" class="pa-fd__sel" :options="decisionOptions" :aria-label="t('admin.promptAudit.events.decision')" data-test="delete-decision" @change="criteriaChanged" />
      </div>
      <div class="fd-row">
        <label class="input-label">{{ t('admin.promptAudit.events.risk') }}</label>
        <Select v-model="local.risk_level" class="pa-fd__sel" :options="riskOptions" :aria-label="t('admin.promptAudit.events.risk')" data-test="delete-risk" @change="criteriaChanged" />
      </div>
      <div class="fd-row">
        <label class="input-label" for="pa-fd-endpoint">{{ t('admin.promptAudit.events.endpoint') }}</label>
        <input id="pa-fd-endpoint" v-model="local.endpoint" type="text" class="input pa-fd__in" :aria-label="t('admin.promptAudit.events.endpoint')" @input="criteriaChanged" />
      </div>
      <div class="fd-row">
        <label class="input-label" for="pa-fd-keyword">{{ t('admin.promptAudit.events.keyword') }}</label>
        <input id="pa-fd-keyword" v-model="local.keyword" type="text" class="input pa-fd__in" :aria-label="t('admin.promptAudit.events.keyword')" @input="criteriaChanged" />
      </div>
      <!-- The ids keep exactly what was typed (a number input would read bad input as empty, dropping the condition):
           anything but a positive whole number is marked in place and stops the preview and the delete. -->
      <div class="fd-row" v-for="f in idFields" :key="f.key" :data-field="f.key">
        <label class="input-label" :for="`pa-fd-${f.key}`">{{ f.label }}</label>
        <div>
          <input
            :id="`pa-fd-${f.key}`"
            v-model="local[f.key]"
            type="text"
            inputmode="numeric"
            class="input input--num pa-fd__num"
            :class="{ 'input-error': idIssues.includes(f.key) }"
            :aria-invalid="idIssues.includes(f.key) ? 'true' : undefined"
            :aria-describedby="idIssues.includes(f.key) ? `pa-fd-${f.key}-err` : undefined"
            :data-test="`delete-${f.key}`"
            @input="criteriaChanged"
          />
          <p v-if="idIssues.includes(f.key)" :id="`pa-fd-${f.key}-err`" class="input-error-text" role="alert">{{ t('admin.promptAudit.events.idInvalid', { field: f.label }) }}</p>
        </div>
      </div>

      <div class="fd-row pa-fd__sep" data-field="preview">
        <span class="input-label">{{ t('admin.promptDesk.previewRow') }}</span>
        <div v-if="preview" class="pa-fd__result" data-test="delete-preview-result">
          <p class="pa-fd__count">{{ t('admin.promptAudit.events.filterDeleteCount', { count: preview.matched_count }) }}</p>
          <dl class="ld-kv pa-fd__kv">
            <dt>{{ t('admin.promptAudit.events.snapshotMax') }}</dt>
            <dd class="ld-num">{{ preview.snapshot_max_id }}</dd>
            <dt>Filter SHA-256</dt>
            <dd class="pa-fd__code">{{ preview.filter_hash }}</dd>
            <dt>{{ t('admin.promptAudit.events.expiresAt') }}</dt>
            <dd class="ld-num">{{ formatDate(preview.expires_at) }}</dd>
          </dl>
          <p class="set-note set-note--warn">{{ t('admin.promptAudit.events.filterDeleteWarning') }}</p>
        </div>
        <p v-else class="pa-fd__empty" data-test="delete-preview-empty">{{ t('admin.promptAudit.events.filterDeleteNeedPreview') }}</p>
      </div>
    </div>

    <template #footer>
      <!-- Why the delete waits, then the actions: on a narrow dialog the reason takes its own line above them. -->
      <div class="pa-fd__foot">
        <p v-if="confirmDisabledReason" class="pa-fd__why" data-test="confirm-disabled-reason">{{ t(confirmDisabledReason) }}</p>
        <div class="pa-fd__acts">
          <UiButton variant="secondary" :label="t('common.cancel')" @click="$emit('close')" />
          <UiButton variant="secondary" :disabled="!canPreview || previewing || deleting" :loading="previewing" :label="previewing ? t('admin.promptAudit.events.filterDeletePreviewing') : t('admin.promptAudit.events.filterDeletePreviewAction')" data-test="run-delete-preview" @click="requestPreview" />
          <UiButton
            variant="danger"
            :disabled="confirmDisabled"
            :loading="deleting"
            :title="confirmDisabledReason ? t(confirmDisabledReason) : undefined"
            :label="deleting ? t('common.submitting') : t('admin.promptAudit.events.confirmFilterDelete')"
            data-test="confirm-filter-delete"
            @click="requestConfirm"
          />
        </div>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
/**
 * Delete by filter (batch 3 page guide §4, the form dialog). The window defaults to "older than 7 days" unless the
 * list already has an explicit range (then it is the custom one); the decision, risk, entry, keyword, group and user
 * narrow it. Confirming needs no preview first (the page mints the token on the fly); a preview shows the matched
 * count, the snapshot's high-water mark, the filter hash and when its token expires, and any change of the criteria
 * discards it.
 */
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Select from '@/components/common/Select.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiHint from '@/components/ui/UiHint.vue'
import '@/components/desk/list/formDialog.css'
import '@/components/desk/list/listDesk.css'
import type { PromptDeletePreview, PromptEventFilters } from '../types'
import {
  DELETE_RANGE_PRESETS,
  cloneData,
  deleteCriteriaKey,
  emptyEventFilters,
  hasExplicitDeleteRange,
  invalidIdFilters,
  resolveDeleteRangeFilters,
  type DeleteRangePreset,
} from '../viewModel'

const props = defineProps<{
  show: boolean
  initialFilters: PromptEventFilters
  preview: PromptDeletePreview | null
  previewing: boolean
  deleting: boolean
}>()
const emit = defineEmits<{
  (event: 'close'): void
  /** The criteria with the window resolved, and the key of what was chosen (the page binds a preview to it). */
  (event: 'preview', value: PromptEventFilters, key: string): void
  (event: 'confirm', value: PromptEventFilters, key: string): void
  (event: 'criteria-change'): void
}>()
const { t, locale } = useI18n()

const preset = ref<DeleteRangePreset>('7d')
const local = reactive<PromptEventFilters>(emptyEventFilters())

watch(
  () => props.show,
  (visible) => {
    if (!visible) return
    const initial = cloneData(props.initialFilters)
    // Only inherit an explicit list-filter range; otherwise default to the
    // seven-day preset so a careless click can never target everything.
    preset.value = hasExplicitDeleteRange(initial) ? 'custom' : '7d'
    Object.assign(local, initial)
  },
  { immediate: true },
)

const decisionOptions = computed(() => [
  { value: '', label: t('common.all') },
  ...(['pass', 'flag', 'critical'] as const).map((value) => ({ value, label: t(`admin.promptAudit.decisions.${value}`) })),
])
const riskOptions = computed(() => [
  { value: '', label: t('common.all') },
  ...(['low', 'medium', 'high', 'critical'] as const).map((value) => ({ value, label: t(`admin.promptAudit.riskLevels.${value}`) })),
])

const idFields = computed(() => [
  { key: 'group_id' as const, label: t('admin.promptAudit.events.groupId') },
  { key: 'user_id' as const, label: t('admin.promptAudit.events.userId') },
])
const rangeValid = computed(() => preset.value !== 'custom' || hasExplicitDeleteRange(local))
const idIssues = computed(() => invalidIdFilters(local))
const canPreview = computed(() => rangeValid.value && idIssues.value.length === 0)

// One-click flow: a valid criteria selection is enough to confirm — the parent
// mints the server-side confirmation token on the fly. The button stays
// disabled only when the range is invalid, work is in flight, or a fresh
// preview already proved there is nothing to delete.
const confirmDisabled = computed(
  () => !canPreview.value || props.previewing || props.deleting || (props.preview !== null && props.preview.matched_count === 0),
)
const confirmDisabledReason = computed(() => {
  if (props.previewing || props.deleting) return ''
  if (!rangeValid.value) return 'admin.promptAudit.events.filterDeleteConfirmInvalidRange'
  if (idIssues.value.length) return 'admin.promptAudit.events.filterDeleteConfirmInvalidId'
  if (props.preview && props.preview.matched_count === 0) return 'admin.promptAudit.events.filterDeleteConfirmNoMatches'
  return ''
})

function criteriaChanged() {
  emit('criteria-change')
}
function requestPreview() {
  if (!canPreview.value) return
  emit('preview', resolveDeleteRangeFilters(local, preset.value), deleteCriteriaKey(local, preset.value))
}
function requestConfirm() {
  if (confirmDisabled.value) return
  emit('confirm', resolveDeleteRangeFilters(local, preset.value), deleteCriteriaKey(local, preset.value))
}
function formatDate(value: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(value))
}
</script>

<style scoped>
.pa-fd {
  display: grid;
  gap: 16px;
}
.pa-fd__k {
  display: flex;
  align-items: center;
  gap: 6px;
}
.fd .pa-fd__k {
  display: flex;
}
.pa-fd__v {
  display: grid;
  gap: 10px;
}
.pa-fd__sep {
  padding-top: 16px;
  border-top: 1px solid var(--line);
}
/* The window's presets: a quiet segmented row (the settings desk's), wrapping on a narrow dialog. */
.pa-fd__seg {
  display: inline-flex;
  flex-wrap: wrap;
  align-self: flex-start;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--line-strong);
  border-radius: 16px;
}
/* The radio itself stays in the form (keyboard, checked state) but out of sight: its pill is the label. */
.pa-fd__opt {
  position: relative;
}
.pa-fd__radio {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.pa-fd__opt > span {
  display: inline-block;
  min-height: 28px;
  padding: 0 12px;
  border-radius: var(--r-round);
  color: var(--ink-2);
  font-size: var(--fs-small);
  line-height: 28px;
  white-space: nowrap;
  cursor: pointer;
}
.pa-fd__opt:hover > input:not(:checked) + span {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.pa-fd__opt > input:checked + span {
  background: var(--ink-1);
  color: var(--ink-inverse);
}
.pa-fd__opt > input:focus-visible + span {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.pa-fd__range {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 16px;
}
.pa-fd__when {
  display: grid;
  gap: 4px;
}
.pa-fd__when-k {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.pa-fd__sel,
.pa-fd__in {
  max-width: 320px;
}
.pa-fd__num {
  width: 160px;
}
.pa-fd__result {
  display: grid;
  gap: 8px;
}
.pa-fd__count {
  margin: 0;
  padding-top: 8px;
  color: var(--err-ink);
  font-size: var(--fs-ui);
  font-weight: var(--fw-medium);
}
.pa-fd__kv {
  grid-template-columns: 132px minmax(0, 1fr);
}
.pa-fd__code {
  font-family: var(--tp-code, var(--font-mono));
  overflow-wrap: anywhere;
}
.pa-fd__empty {
  margin: 0;
  padding-top: 8px;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.pa-fd__foot {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px 12px;
  min-width: 0;
}
.pa-fd__acts {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 12px;
  margin-left: auto;
}
.pa-fd__why {
  flex: 1 1 240px;
  min-width: 0;
  margin: 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
</style>

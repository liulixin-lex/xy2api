<template>
  <section class="set-sub" data-sq-ttft-rule>
    <h3 class="set-sub__title">{{ t('admin.schedQuality.ttftRule.title') }}<SettingsHint :text="t('admin.schedQuality.ttftRule.hint')" /></h3>
    <div v-if="conflict || saveFailed" class="set-note set-note--err set-inline-acts" role="status" data-sq-ttft-failed>
      <span class="sq-fail-word text-sm">{{ t('admin.schedQuality.result.failed') }}</span>
      <span v-if="saveMessage" class="text-sm text-gray-700 dark:text-gray-300">{{ saveMessage }}</span>
      <button v-if="conflict" type="button" class="btn btn-secondary btn-sm" data-sq-ttft-reload @click="reload">{{ t('admin.schedQuality.action.reload') }}</button>
    </div>
    <!-- A relaxation the confirm dialog declined: the values stay as typed and are marked until saved or put back. -->
    <div v-if="unsaved" class="set-note set-note--warn" role="status" data-sq-ttft-unsaved>
      {{ t('admin.schedQuality.ttftRule.unsaved') }}
    </div>
    <div v-if="loadFailed" class="set-inline-acts">
      <span class="sq-fail-word text-sm">{{ t('admin.schedQuality.result.failed') }}</span>
      <button type="button" class="btn btn-secondary btn-sm" data-sq-ttft-retry @click="reload">{{ t('admin.schedQuality.action.retry') }}</button>
    </div>
    <div v-else-if="record">
      <SettingsRow
        v-for="field in FIELDS"
        :key="field"
        :label-for="ids[field]"
        :label="t(`admin.schedQuality.ttftRule.${field}`)"
        :hint="t(`admin.schedQuality.ttftRule.${field}Hint`)"
        :data-sq-ttft-field="field"
      >
        <span class="set-inline-acts">
          <input
            :id="ids[field]"
            v-model="form[field]"
            type="number"
            step="1"
            :disabled="saving"
            :aria-invalid="!valid[field]"
            :aria-describedby="!valid[field] || outside[field] ? `${ids[field]}-note` : undefined"
            :placeholder="record.defaults ? display(record.defaults[field]) : undefined"
            :class="['input w-24 py-1.5 text-right sq-num', { 'input-error': !valid[field], 'border-amber-500 dark:border-amber-500': valid[field] && unsaved && changed(field) }]"
            :data-sq-ttft-input="field"
            :data-sq-ttft-unsaved-input="valid[field] && unsaved && changed(field) ? '' : undefined"
            @input="edited[field] = true"
          />
          <span class="text-sm sq-text-3">{{ t('admin.schedQuality.ttftRule.unit.percent') }}</span>
          <span v-if="!valid[field]" :id="`${ids[field]}-note`" class="sq-fail-word text-xs" data-sq-ttft-invalid>{{ t(`admin.schedQuality.ttftRule.legal.${field}`) }}</span>
          <span v-else-if="outside[field]" :id="`${ids[field]}-note`" class="text-xs text-amber-700 dark:text-amber-400" data-sq-ttft-outside>
            {{ outsideNote(field) }}
          </span>
        </span>
      </SettingsRow>
      <p v-if="record.defaults" class="set-meta set-meta--row" data-sq-ttft-defaults>
        {{ t('admin.schedQuality.ttftRule.defaults', {
          confidence: display(record.defaults.confidence),
          tolerance: display(record.defaults.tolerance)
        }) }}
      </p>
    </div>

    <ConfirmDialog
      :show="confirming"
      :title="t('admin.schedQuality.ttftRule.confirmTitle')"
      :message="t('admin.schedQuality.ttftRule.confirmMessage')"
      :confirm-text="t('admin.schedQuality.ttftRule.confirmSave')"
      danger
      @confirm="settleConfirm(true)"
      @cancel="settleConfirm(false)"
    />
  </section>
</template>

<script setup lang="ts">
/**
 * The first-output line's global settings in the scheduling card (GET | PUT /admin/sched-quality/ttft-rule),
 * built like the group dialog's quality gate block (GroupSchedPolicyField): loaded on its own, saved as a separate
 * request with the version when SettingsView has saved the page (`save()`); a 409 shows "失败 + 重新载入", any
 * other failure "失败" with the backend's message.
 *
 * Confidence and tolerance read as percentages; the margin over the peers is not shown (the rules in force do not
 * compare with peers) and goes back as loaded. Values outside the legal ranges (50 < confidence < 100,
 * 0 < tolerance < 100) frame the input red and are not saved; values outside the replayed range are allowed with a
 * note that no data supports them (a range of one value, when only it was replayed, is named as that value). Raising
 * any value makes accounts less likely to go to the rear (relaxing): a pure or mixed relaxation asks first, since saving it
 * clears every first-output rear and trial and judges them again. Declining keeps the typed values, marked as not
 * saved, like a failed save keeps them.
 */
import { computed, reactive, ref, shallowRef, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import SettingsRow from '@/views/admin/settings/desk/SettingsRow.vue'
import SettingsHint from '@/views/admin/settings/desk/SettingsHint.vue'
import schedQualityAPI from '@/api/admin/schedQuality'
import type { BackendTTFTRule, SchedTTFTRuleUpdateValues } from '@/api/admin/schedQualityTypes'
import { useAppStore } from '@/stores/app'
import { extractApiErrorMessage } from '@/utils/apiError'
import {
  TTFT_RULE_FIELDS as FIELDS,
  outsideReplayed,
  ttftRuleChange,
  ttftRuleInputValid,
  ttftRulePercent as display,
  type TTFTRuleShownField
} from './schedTTFTRule'

const { t } = useI18n()
const appStore = useAppStore()
const ids = { confidence: `sq-ttft-c-${useId()}`, tolerance: `sq-ttft-p-${useId()}` }

const record = shallowRef<BackendTTFTRule | null>(null)
const loadFailed = ref(false)
// The last save stopped at the confirm dialog's cancel.
const declined = ref(false)
// A PUT is on its way: the inputs wait for it, so its answer (filled back in) cannot overwrite newer typing.
const saving = ref(false)
const conflict = ref(false)
const saveFailed = ref(false)
const saveMessage = ref('')
const form = reactive<Record<TTFTRuleShownField, string>>({ confidence: '', tolerance: '' })
// The inputs show rounded values; a field the user has not typed in keeps the API value as is.
const edited = reactive<Record<TTFTRuleShownField, boolean>>({ confidence: false, tolerance: false })

function fill(rule: BackendTTFTRule) {
  for (const field of FIELDS) {
    form[field] = display(rule[field])
    edited[field] = false
  }
}

async function reload() {
  loadFailed.value = false
  try {
    const value = await schedQualityAPI.getTTFTRule()
    record.value = value
    conflict.value = false
    saveFailed.value = false
    saveMessage.value = ''
    declined.value = false
    fill(value)
  } catch {
    loadFailed.value = true
  }
}
void reload()

const valid = computed(() => Object.fromEntries(FIELDS.map((field) => [field, ttftRuleInputValid(field, form[field])])) as Record<TTFTRuleShownField, boolean>)
// Nothing loaded (still loading, or the load failed and shows its retry): nothing to check or save, so the page saves.
const isValid = computed(() => !record.value || FIELDS.every((field) => valid.value[field]))

const current = computed<SchedTTFTRuleUpdateValues>(() => {
  const saved = record.value
  const value = (field: TTFTRuleShownField) => (saved && !edited[field] ? saved[field] : Number((Number(form[field]) / 100).toFixed(6)))
  // The margin is not shown and the rules in force do not use it, but the previous rules read it after a rollback: the
  // loaded value goes back as it is. An answer without it sends the default the same answer gives (the backend requires
  // the key); without either the key is left out and the backend refuses the save. Never a made-up 0.
  return { confidence: value('confidence'), tolerance: value('tolerance'), peer_margin: saved?.peer_margin ?? saved?.defaults?.peer_margin }
})

/** Declined, and the values still differ from the saved ones: the note and the marked inputs show. */
const unsaved = computed(() => declined.value && !!record.value && ttftRuleChange(record.value, current.value) !== 'none')
const changed = (field: TTFTRuleShownField) => !!record.value && current.value[field] !== record.value[field]

const outside = computed(() =>
  Object.fromEntries(FIELDS.map((field) => [field, outsideReplayed(record.value?.replayed?.[field], current.value[field])])) as Record<TTFTRuleShownField, boolean>
)

/**
 * The note on a value outside the replayed range, from the range the API gives: one value (rule 4.0 was replayed on
 * its defaults only) reads as that value, a span as before.
 */
const outsideNote = (field: TTFTRuleShownField) => {
  const range = record.value?.replayed?.[field]
  if (!range) return ''
  const [min, max] = range.map(display)
  return min === max
    ? t('admin.schedQuality.ttftRule.outsidePoint', { value: min })
    : t('admin.schedQuality.ttftRule.outside', { range: t('admin.schedQuality.ttftRule.range.percent', { min, max }) })
}

// ---- Relaxing asks first ----
const confirming = ref(false)
let settle: ((ok: boolean) => void) | null = null
const confirmRelax = () => new Promise<boolean>((resolve) => {
  settle = resolve
  confirming.value = true
})
function settleConfirm(ok: boolean) {
  confirming.value = false
  settle?.(ok)
  settle = null
}

/** Saves the settings when they changed. Returns false when they were not saved (invalid, declined, conflict, failure). */
async function save(): Promise<boolean> {
  const saved = record.value
  if (!saved) return true
  const next = current.value
  const change = ttftRuleChange(saved, next)
  // Untouched settings send nothing, so they never hold up the page's save.
  if (change === 'none') return true
  if (!isValid.value) return false
  if ((change === 'relax' || change === 'mixed') && !(await confirmRelax())) {
    declined.value = true
    return false
  }
  declined.value = false
  saveFailed.value = false
  saveMessage.value = ''
  saving.value = true
  try {
    const result = await schedQualityAPI.updateTTFTRule({ expected_version: saved.version, ...next })
    // Merged: an answer without the defaults or the replayed ranges keeps the ones loaded.
    const merged = { ...saved, ...result }
    record.value = merged
    fill(merged)
    conflict.value = false
    if (result.change === 'relax' || result.change === 'mixed') {
      appStore.showInfo(t('admin.schedQuality.ttftRule.savedRelaxed', { n: result.cleared ?? 0 }), 6000)
    }
    return true
  } catch (error) {
    if ((error as { status?: number })?.status === 409) conflict.value = true
    else {
      saveFailed.value = true
      saveMessage.value = extractApiErrorMessage(error, '')
    }
    return false
  } finally {
    saving.value = false
  }
}

/** Puts focus on the first invalid input (SettingsView, before saving the page). */
function focusInvalid() {
  const field = FIELDS.find((name) => !valid.value[name])
  if (field) document.getElementById(ids[field])?.focus()
}

/** The last save was refused (conflict or another failure), as opposed to declined or not needed. */
const failed = computed(() => conflict.value || saveFailed.value)

defineExpose({ save, valid: isValid, failed, unsaved, focusInvalid })
</script>

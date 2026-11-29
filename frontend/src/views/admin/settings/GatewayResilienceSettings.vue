<template>
  <SettingsSection
    :title="t('admin.resilience.settings.title')"
    :hint="t('admin.resilience.settings.hint')"
    heading-id="gateway-resilience-title"
    data-testid="gateway-resilience-settings"
  >
    <template #actions>
      <RouterLink to="/admin/ops" class="set-link">{{ t('admin.resilience.settings.openPanel') }}</RouterLink>
    </template>
    <div v-if="loading && !loaded" class="set-loading-row" role="status" :aria-label="t('common.loading')"><span class="set-spin"></span></div>
    <div v-if="loadFailed" class="set-note set-note--err set-inline-acts" role="alert">
      <span>{{ t('admin.resilience.settings.loadFailed') }}</span>
      <button type="button" class="btn btn-secondary btn-sm" :disabled="loading || saving" @click="load">{{ t('admin.resilience.settings.reload') }}</button>
    </div>
    <div v-if="loaded && draft" class="set-flow">
      <SettingsRow :label="t('admin.resilience.settings.enabled')" :hint="t('admin.resilience.settings.enabledHint')" control="switch">
        <Toggle v-model="draft.enabled" :disabled="saving" :aria-label="t('admin.resilience.settings.enabled')" data-testid="resilience-enabled" />
      </SettingsRow>

      <div class="set-blocks">
        <div v-for="section in sections" :key="section.key" class="set-block" :data-testid="`resilience-card-${section.key}`">
          <SettingsRow :label="t(`admin.resilience.settings.sections.${section.key}`)" :hint="t(`admin.resilience.settings.sections.${section.key}Hint`)" control="switch">
            <Toggle
              v-if="section.get"
              :model-value="section.get(draft)"
              :disabled="saving || !draft.enabled"
              :aria-label="t(`admin.resilience.settings.sections.${section.key}`)"
              :data-testid="`resilience-section-${section.key}`"
              @update:model-value="(v: boolean) => draft && section.set?.(draft, v)"
            />
          </SettingsRow>
          <div v-if="fieldsOf(section.key).length || section.key === 'keepalive'" class="set-rows">
            <SettingsRow v-for="field in fieldsOf(section.key)" :key="field.key" :label-for="`resilience-${field.key}`" :label="t(`admin.resilience.settings.fields.${field.key}`)" :hint='(field.hint) ? t(`admin.resilience.settings.fields.${field.key}Hint`) : ""'>
              <input
                :id="`resilience-${field.key}`"
                :value="field.get(draft)"
                type="number"
                :min="field.min"
                :max="field.max"
                step="1"
                class="input"
                :disabled="saving || (field.followsSwitch && section.get ? !section.get(draft) : false)"
                :data-testid="`resilience-field-${field.key}`"
                @input="onNumber(field, ($event.target as HTMLInputElement).value)"
              >
            </SettingsRow>
            <template v-if="section.key === 'budget'">
              <SettingsRow label-for="resilience-budget-start" :label="t('admin.resilience.settings.fields.budgetStart')" :hint="t('admin.resilience.settings.fields.budgetStartHint')">
                <select id="resilience-budget-start" v-model="draft.budget.budget_start" class="input" :disabled="saving" data-testid="resilience-field-budgetStart">
                  <option value="arrival">arrival</option><option value="body_eof">body_eof</option>
                </select>
              </SettingsRow>
              <SettingsRow label-for="resilience-budget-attribution" :label="t('admin.resilience.settings.fields.budgetAttribution')" :hint="t('admin.resilience.settings.fields.budgetAttributionHint')">
                <select id="resilience-budget-attribution" v-model="draft.budget.budget_cut_attribution" class="input" :disabled="saving" data-testid="resilience-field-budgetAttribution">
                  <option value="off">off</option><option value="observe">observe</option><option value="enforce">enforce</option>
                </select>
              </SettingsRow>
            </template>
            <SettingsRow v-if="section.key === 'keepalive'" label-for="resilience-edges" :label="t('admin.resilience.settings.fields.edges')" :hint="t('admin.resilience.settings.fields.edgesHint')">
              <input id="resilience-edges" v-model="edgesText" type="text" class="input" :disabled="saving" data-testid="resilience-field-edges">
            </SettingsRow>
          </div>
          <div v-if="switchesOf(section.key).length" class="set-rows">
            <SettingsRow
              v-for="sw in switchesOf(section.key)"
              :key="sw.key"
              :label="t(`admin.resilience.settings.switches.${sw.key}`)"
              :hint="t(`admin.resilience.settings.switches.${sw.key}Hint`)"
              control="switch"
            >
              <Toggle
                :model-value="sw.get(draft)"
                :disabled="saving || !draft.enabled || (section.get ? !section.get(draft) : false)"
                :aria-label="t(`admin.resilience.settings.switches.${sw.key}`)"
                :data-testid="`resilience-switch-${sw.key}`"
                @update:model-value="(v: boolean) => draft && sw.set(draft, v)"
              />
            </SettingsRow>
          </div>
        </div>

        <div class="set-block" data-testid="resilience-card-collaborationPlaintext">
          <!-- A field row, not a switch row: the consent paragraphs sit under the switch, and a narrow sheet's switch row
               would squeeze the label beside them to one character a line. -->
          <SettingsRow :label="t('admin.resilience.settings.sections.collaborationPlaintext')" :hint="[t('admin.resilience.settings.sections.collaborationPlaintextHint'), t('admin.resilience.settings.sections.collaborationPlaintextScope'), t('admin.resilience.settings.sections.collaborationPlaintextOff')].filter(Boolean).join('\n')" class="rs-switch-block" data-testid="resilience-row-collaborationPlaintext">
            <div class="rs-switch-line">
              <Toggle
                v-model="draft.collaboration_plaintext.enabled"
                :disabled="saving || !draft.enabled"
                :aria-label="t('admin.resilience.settings.sections.collaborationPlaintext')"
                data-testid="resilience-section-collaborationPlaintext"
                aria-describedby="resilience-collaboration-consent"
              />
            </div>
            <CollaborationPlaintextConsent id="resilience-collaboration-consent" />
          </SettingsRow>
          <SettingsRow label-for="resilience-collaborationModels" :label="t('admin.resilience.settings.fields.collaborationModels')" :hint="t('admin.resilience.settings.fields.collaborationModelsHint')">
            <span
                class="set-count"
                :class="draft.collaboration_plaintext.models.length > COLLAB_MODELS_MAX ? 'text-red-700 dark:text-red-300' : ''"
                data-testid="resilience-collaborationModels-count"
              >{{ draft.collaboration_plaintext.models.length }}/{{ COLLAB_MODELS_MAX }}</span>
            <textarea
              id="resilience-collaborationModels"
              v-model="collabModelsText"
              rows="3"
              class="input font-mono text-xs"
              :disabled="saving"
              spellcheck="false"
              autocomplete="off"
              data-testid="resilience-field-collaborationModels"
            />
            <p
              v-if="draft.enabled && draft.collaboration_plaintext.enabled && !draft.collaboration_plaintext.models.length"
              class="mt-1 text-xs text-amber-700 dark:text-amber-300"
              data-testid="resilience-collaborationModels-empty"
            >{{ t('admin.resilience.settings.fields.collaborationModelsEmpty') }}</p>
          </SettingsRow>
        </div>

        <CollaborationSettingsFields v-model="collab" :disabled="saving || !draft.enabled || collabUnsupported" :unsupported="collabUnsupported" />

        <div class="set-block" data-testid="resilience-card-fcoCompat">
          <div class="set-block__head">
            <h3 class="set-sub__title">{{ t('admin.resilience.settings.sections.fcoCompat') }}<UiHint :text="[t('admin.resilience.settings.sections.fcoCompatHint'), t('admin.resilience.settings.sections.fcoCompatScope')].join('\n')" /></h3>
          </div>
          <SettingsRow :label="t('admin.resilience.settings.fields.fcoCompatMode')">
            <div class="set-choices" role="radiogroup" :aria-label="t('admin.resilience.settings.fields.fcoCompatMode')">
              <label
                v-for="mode in FCO_COMPAT_MODES"
                :key="mode"
                class="set-choice"
                :data-testid="`resilience-fcoCompat-mode-${mode}`"
              >
                <input
                  v-model="draft.fco_compat.mode"
                  type="radio"
                  name="resilience-fco-compat-mode"
                  :value="mode"
                  :disabled="saving || !draft.enabled"
                  :data-testid="`resilience-field-fcoCompatMode-${mode}`"
                >
                <span class="set-choice__k">{{ t(`admin.resilience.settings.fcoCompatModes.${mode}`) }}</span>
                <span class="set-choice__v">{{ t(`admin.resilience.settings.fcoCompatModes.${mode}Hint`) }}</span>
              </label>
            </div>
          </SettingsRow>
          <SettingsRow label-for="resilience-fcoCompatName" :label="t('admin.resilience.settings.fields.fcoCompatNames')" :hint="t('admin.resilience.settings.fields.fcoCompatNamesHint', { max: FCO_COMPAT_MAX_ADMIN_NAMES })">
            <span class="set-count" data-testid="resilience-fcoCompatNames-count">{{ draft.fco_compat.admin_names.length }}/{{ FCO_COMPAT_MAX_ADMIN_NAMES }}</span>
            <div class="set-inline-acts set-inline-acts--field">
              <input
                id="resilience-fcoCompatName"
                v-model="fcoNameInput"
                type="text"
                class="input font-mono text-xs"
                :disabled="saving"
                spellcheck="false"
                autocomplete="off"
                :aria-invalid="fcoNameError ? 'true' : undefined"
                data-testid="resilience-field-fcoCompatName"
                @keydown.enter.prevent="addFCOName"
              >
              <button type="button" class="btn btn-secondary btn-sm shrink-0" :disabled="saving || !fcoNameInput" data-testid="resilience-fcoCompatName-add" @click="addFCOName">{{ t('admin.resilience.settings.fields.fcoCompatAdd') }}</button>
            </div>
            <p v-if="fcoNameError" role="alert" class="mt-1 text-xs text-red-700 dark:text-red-300" data-testid="resilience-fcoCompatName-error">{{ fcoNameError }}</p>
            <div v-if="draft.fco_compat.admin_names.length" class="mt-2 flex flex-wrap gap-2" data-testid="resilience-fcoCompatNames">
              <span
                v-for="name in draft.fco_compat.admin_names"
                :key="name"
                class="set-tag"
              >
                <span class="font-mono">{{ name }}</span>
                <button
                  type="button"
                  class="shrink-0 rounded text-gray-400 hover:text-red-600 dark:hover:text-red-400"
                  :disabled="saving"
                  :aria-label="t('admin.resilience.settings.fields.fcoCompatRemove', { name })"
                  :title="t('admin.resilience.settings.fields.fcoCompatRemove', { name })"
                  :data-testid="`resilience-fcoCompatName-remove-${name}`"
                  @click="removeFCOName(name)"
                >
                  <Icon name="x" size="xs" :stroke-width="2" />
                </button>
              </span>
            </div>
            <p v-else class="set-meta" data-testid="resilience-fcoCompatNames-empty">{{ t('admin.resilience.settings.fields.fcoCompatNamesEmpty') }}</p>
          </SettingsRow>
        </div>
      </div>

      <details class="set-advanced" @toggle="onAdvancedToggle">
        <summary class="set-advanced__sum">{{ t('admin.resilience.settings.advanced') }}<UiHint :text="t('admin.resilience.settings.advancedHint')" /></summary>
        <label for="resilience-json" class="sr-only">{{ t('admin.resilience.settings.advanced') }}</label>
        <textarea id="resilience-json" v-model="advancedText" rows="14" class="input mt-3 font-mono text-xs" :disabled="saving" spellcheck="false" data-testid="resilience-json" />
        <div class="set-inline-acts set-inline-acts--end">
          <button type="button" class="btn btn-secondary btn-sm" :disabled="saving" data-testid="resilience-apply-json" @click="applyAdvanced">{{ t('admin.resilience.settings.applyAdvanced') }}</button>
          <button type="button" class="btn btn-ghost btn-sm" :disabled="saving || !defaults" @click="resetDefaults">{{ t('admin.resilience.settings.resetDefaults') }}</button>
        </div>
      </details>

      <div class="set-actions">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="saving || loading || !dirty" data-testid="resilience-save" @click="save">{{ saving ? t('common.saving') : t('admin.resilience.settings.save') }}</button>
        <p v-if="error" role="alert" class="text-sm text-red-700 dark:text-red-300">{{ error }}</p>
        <p v-else-if="saved && !dirty" role="status" class="text-sm text-emerald-700 dark:text-emerald-300">{{ t('admin.resilience.settings.saved') }}</p>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { adminAPI } from '@/api/admin'
import type { GatewayResilienceSettingsDocument } from '@/api/admin/resilience'
import Toggle from '@/components/common/Toggle.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import UiHint from '@/components/ui/UiHint.vue'
import CollaborationPlaintextConsent from '@/components/common/CollaborationPlaintextConsent.vue'
import CollaborationSettingsFields from './CollaborationSettingsFields.vue'
import { readCollaborationSettings, collaborationDefaults, patchCollaborationSettings, validCollaborationEdit, mergeCollaborationEdit, sameValue } from '@/utils/collaborationSettings'
import Icon from '@/components/icons/Icon.vue'
import { extractApiErrorMessage } from '@/utils/apiError'
import {
  FCO_COMPAT_MAX_ADMIN_NAMES,
  FCO_COMPAT_MODES,
  fcoCompatAdminNameProblem,
  isFCOCompatMode
} from '@/utils/fcoCompat'

type Settings = GatewayResilienceSettingsDocument

// A card without get/set has no switch of its own (its switches still follow the master switch).
interface SectionDef {
  key: string
  get?: (s: Settings) => boolean
  set?: (s: Settings, v: boolean) => void
}

interface SwitchField {
  key: string
  section: string
  get: (s: Settings) => boolean
  set: (s: Settings, v: boolean) => void
}

interface NumberField {
  key: string
  section: string
  min: number
  max: number
  hint?: boolean
  /** Only takes effect while the card switch is on, so it is greyed out with it. */
  followsSwitch?: boolean
  get: (s: Settings) => number
  set: (s: Settings, v: number) => void
}

const { t } = useI18n()
const draft = ref<Settings | null>(null)
const defaults = ref<Settings | null>(null)
const baseline = ref('')
const serverCollab = ref<unknown>(undefined)
const advancedText = ref('')
const loading = ref(false), saving = ref(false), loaded = ref(false), loadFailed = ref(false), saved = ref(false)
const error = ref('')
const collabModelsText = ref('')
const fcoNameInput = ref('')
const fcoNameError = ref('')
let disposed = false

// Mirrors resilience.CollaborationPlaintextSettings validation; the server stays authoritative.
const COLLAB_MODELS_MAX = 16
const COLLAB_MODEL_MAX_CHARS = 128

const sections: SectionDef[] = [
  { key: 'session', get: (s) => s.session.enabled, set: (s, v) => { s.session.enabled = v } },
  { key: 'lastResort', get: (s) => s.last_resort.enabled, set: (s, v) => { s.last_resort.enabled = v } },
  { key: 'anthropicLatencyHold', get: (s) => s.anthropic_latency_hold.enabled, set: (s, v) => { s.anthropic_latency_hold.enabled = v } },
  { key: 'sameSiteHold', get: (s) => s.same_site_hold.enabled, set: (s, v) => { s.same_site_hold.enabled = v } },
  { key: 'balance', get: (s) => s.balance.enabled, set: (s, v) => { s.balance.enabled = v } },
  { key: 'budget', get: (s) => s.budget.enabled, set: (s, v) => { s.budget.enabled = v } },
  { key: 'failure', get: (s) => s.failure.decision_v2, set: (s, v) => { s.failure.decision_v2 = v } },
  { key: 'stream' },
  { key: 'keepalive', get: (s) => s.keepalive.enabled, set: (s, v) => { s.keepalive.enabled = v } },
  { key: 'stall', get: (s) => s.stall.enabled, set: (s, v) => { s.stall.enabled = v } },
  { key: 'disconnect', get: (s) => s.disconnect.enabled, set: (s, v) => { s.disconnect.enabled = v } },
  { key: 'errors', get: (s) => s.errors.enabled, set: (s, v) => { s.errors.enabled = v } },
  { key: 'capability', get: (s) => s.capability.stream_only_learning, set: (s, v) => { s.capability.stream_only_learning = v } },
  { key: 'fallbackGroup', get: (s) => s.fallback_group.enabled, set: (s, v) => { s.fallback_group.enabled = v } },
  { key: 'cacheAware', get: (s) => s.reservation.cache_aware_estimate, set: (s, v) => { s.reservation.cache_aware_estimate = v } },
  { key: 'outputP99', get: (s) => s.reservation.output_p99_cap, set: (s, v) => { s.reservation.output_p99_cap = v } }
]

// Ranges mirror resilience.Settings.Validate; the server stays authoritative.
const numberFields: NumberField[] = [
  { key: 'balancePause', section: 'balance', min: 30, max: 3600, hint: true, get: (s) => s.balance.pause_seconds, set: (s, v) => { s.balance.pause_seconds = v } },
  { key: 'maxAttempts', section: 'budget', min: 1, max: 10, get: (s) => s.budget.max_attempts, set: (s, v) => { s.budget.max_attempts = v } },
  { key: 'preOutputBudget', section: 'budget', min: 60, max: 290, get: (s) => s.budget.pre_output_budget_seconds, set: (s, v) => { s.budget.pre_output_budget_seconds = v } },
  { key: 'keepaliveDelay', section: 'keepalive', min: 5, max: 60, get: (s) => s.keepalive.delay_seconds, set: (s, v) => { s.keepalive.delay_seconds = v } },
  { key: 'keepaliveInterval', section: 'keepalive', min: 5, max: 30, get: (s) => s.keepalive.interval_seconds, set: (s, v) => { s.keepalive.interval_seconds = v } },
  { key: 'textStall', section: 'stall', min: 30, max: 280, get: (s) => s.stall.text_stall_seconds, set: (s, v) => { s.stall.text_stall_seconds = v } },
  { key: 'partialDrain', section: 'disconnect', min: 1, max: 3600, get: (s) => s.disconnect.partial_drain_max_seconds, set: (s, v) => { s.disconnect.partial_drain_max_seconds = v } },
  { key: 'abuseThreshold', section: 'disconnect', min: 1, max: 100000, get: (s) => s.disconnect.abuse_guard.threshold_per_hour, set: (s, v) => { s.disconnect.abuse_guard.threshold_per_hour = v } },
  { key: 'negativeCache', section: 'errors', min: 1, max: 60, get: (s) => s.errors.negative_cache_seconds, set: (s, v) => { s.errors.negative_cache_seconds = v } },
  { key: 'codexRetryAfterCap', section: 'errors', min: 0, max: 30, hint: true, followsSwitch: true, get: (s) => s.errors.codex_retry_after_cap_seconds, set: (s, v) => { s.errors.codex_retry_after_cap_seconds = v } },
  { key: 'learnTtl', section: 'capability', min: 600, max: 86400, hint: true, followsSwitch: true, get: (s) => s.capability.learn_ttl_seconds, set: (s, v) => { s.capability.learn_ttl_seconds = v } },
  { key: 'returnStable', section: 'fallbackGroup', min: 1, max: 86400, get: (s) => s.fallback_group.return_stable_seconds, set: (s, v) => { s.fallback_group.return_stable_seconds = v } }
]

const switchFields: SwitchField[] = [
  { key: 'postOutputRebind', section: 'session', get: (s) => s.session.post_output_rebind, set: (s, v) => { s.session.post_output_rebind = v } },
  { key: 'preludeStaging', section: 'stream', get: (s) => s.stream.prelude_staging, set: (s, v) => { s.stream.prelude_staging = v } },
  { key: 'nativePreludeWhitelist', section: 'stream', get: (s) => s.stream.native_prelude_whitelist, set: (s, v) => { s.stream.native_prelude_whitelist = v } },
  { key: 'strictTerminal', section: 'stream', get: (s) => s.stream.strict_terminal, set: (s, v) => { s.stream.strict_terminal = v } },
  { key: 'failedFrameRetryAfter', section: 'errors', get: (s) => s.errors.failed_frame_retry_after, set: (s, v) => { s.errors.failed_frame_retry_after = v } }
]

function fieldsOf(section: string): NumberField[] {
  return numberFields.filter((field) => field.section === section)
}

function switchesOf(section: string): SwitchField[] {
  return switchFields.filter((field) => field.section === section)
}

// Reading defaults must not add an unsupported section to an older server's document.
const collab = computed({
  get: () => readCollaborationSettings(draft.value?.collab) ?? collaborationDefaults(),
  set: (value) => { if (draft.value) draft.value.collab = patchCollaborationSettings(draft.value.collab, value) }
})

const collabUnsupported = computed(() => readCollaborationSettings(draft.value?.collab) === null)

const dirty = computed(() => draft.value !== null && JSON.stringify(draft.value) !== baseline.value)

const edgesText = computed({
  get: () => draft.value?.keepalive.edges.join(', ') ?? '',
  set: (value: string) => {
    if (!draft.value) return
    draft.value.keepalive.edges = value.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
  }
})

// One model per line (commas also split). The text stays as typed; the draft gets the
// trimmed list without blanks or case-insensitive duplicates, since matching ignores case.
function parseCollabModels(text: string): string[] {
  const seen = new Set<string>()
  const models: string[] = []
  for (const raw of text.split(/[\n,]/)) {
    const model = raw.trim()
    const key = model.toLowerCase()
    if (!model || seen.has(key)) continue
    seen.add(key)
    models.push(model)
  }
  return models
}

watch(collabModelsText, (text) => {
  if (draft.value) draft.value.collaboration_plaintext.models = parseCollabModels(text)
})

watch(fcoNameInput, () => { fcoNameError.value = '' })

// The list stays sorted like the server stores it (byte order), so a save round-trip is not dirty.
function addFCOName() {
  if (!draft.value || !fcoNameInput.value) return
  const name = fcoNameInput.value
  const names = draft.value.fco_compat.admin_names
  const problem = fcoCompatAdminNameProblem(name, names)
  if (problem) {
    fcoNameError.value = t(`admin.resilience.settings.fcoCompatNameErrors.${problem}`, { max: FCO_COMPAT_MAX_ADMIN_NAMES })
    return
  }
  draft.value.fco_compat.admin_names = [...names, name].sort()
  fcoNameInput.value = ''
}

function removeFCOName(name: string) {
  if (!draft.value) return
  draft.value.fco_compat.admin_names = draft.value.fco_compat.admin_names.filter((item) => item !== name)
}

function syncCollabModelsText() {
  collabModelsText.value = draft.value?.collaboration_plaintext.models.join('\n') ?? ''
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

// fco_compat is checked apart: documents saved before it existed have no such section.
type SettingsDocument = Omit<Settings, 'fco_compat'> & { fco_compat?: unknown }
type FCOCompatSection = Settings['fco_compat']

function isSettings(value: unknown): value is SettingsDocument {
  if (!value || typeof value !== 'object') return false
  const s = value as Partial<Settings>
  return typeof s.enabled === 'boolean' && !!s.budget && !!s.keepalive && !!s.errors && !!s.disconnect &&
    !!s.fallback_group && !!s.reservation && !!s.session && !!s.last_resort && !!s.anthropic_latency_hold && !!s.same_site_hold && !!s.balance && !!s.stall &&
    !!s.failure && !!s.stream && !!s.capability && Array.isArray(s.collaboration_plaintext?.models)
}

// The mode is checked on save; the names are checked where they enter the draft.
function isFCOCompatSection(value: unknown): value is FCOCompatSection {
  return !!value && typeof value === 'object' && Array.isArray((value as Partial<FCOCompatSection>).admin_names)
}

const fcoCompatDefaults = (): FCOCompatSection => ({ mode: 'reactive', admin_names: [] })

// A server answer without a usable section renders with the defaults (mirrors resilience.Defaults).
function withFCOCompat(doc: SettingsDocument): Settings {
  return {
    ...doc,
    fco_compat: isFCOCompatSection(doc.fco_compat) ? doc.fco_compat : fcoCompatDefaults()
  }
}

function accept(settings: Settings, defaultSettings?: Settings) {
  draft.value = clone(settings)
  serverCollab.value = settings.collab === undefined ? undefined : clone(settings.collab)
  baseline.value = JSON.stringify(draft.value)
  advancedText.value = JSON.stringify(draft.value, null, 2)
  syncCollabModelsText()
  fcoNameError.value = ''
  if (defaultSettings) defaults.value = clone(defaultSettings)
}

function onNumber(field: NumberField, raw: string) {
  if (!draft.value) return
  const value = Number(raw)
  field.set(draft.value, Number.isFinite(value) ? value : 0)
}

function onAdvancedToggle(event: Event) {
  if ((event.target as HTMLDetailsElement).open && draft.value) {
    advancedText.value = JSON.stringify(draft.value, null, 2)
  }
}

function applyAdvanced() {
  error.value = ''
  let parsed: unknown
  try {
    parsed = JSON.parse(advancedText.value)
  } catch {
    parsed = undefined
  }
  if (!draft.value || !isSettings(parsed)) {
    error.value = t('admin.resilience.settings.invalidJson')
    return
  }
  // Server responses are tolerant; only a changed collaboration section is an edit.
  const rawCollab = parsed.collab === undefined ? draft.value.collab : parsed.collab
  const collabChanged = !sameValue(rawCollab, draft.value.collab)
  if (collabChanged && !validCollaborationEdit(rawCollab, serverCollab.value)) {
    error.value = t('admin.resilience.settings.invalidJson')
    return
  }
  const nextCollab = collabChanged ? mergeCollaborationEdit(draft.value.collab, rawCollab) : rawCollab
  if (collabChanged && !validCollaborationEdit(nextCollab, serverCollab.value)) {
    error.value = t('admin.resilience.settings.invalidJson')
    return
  }
  // A document without the section (saved before it existed) keeps the current one.
  const fco = parsed.fco_compat === undefined ? clone(draft.value.fco_compat) : parsed.fco_compat
  if (!isFCOCompatSection(fco)) {
    error.value = t('admin.resilience.settings.invalidJson')
    return
  }
  // Check every name, then de-duplicate and sort like the server, so the count and the cap see the stored list.
  for (const name of fco.admin_names as unknown[]) {
    const problem = typeof name === 'string' ? fcoCompatAdminNameProblem(name, []) : 'invalid'
    if (problem) {
      error.value = t(`admin.resilience.settings.fcoCompatNameErrors.${problem}`, { max: FCO_COMPAT_MAX_ADMIN_NAMES })
      return
    }
  }
  const names = [...new Set(fco.admin_names)].sort()
  if (names.length > FCO_COMPAT_MAX_ADMIN_NAMES) {
    error.value = t('admin.resilience.settings.invalidFcoCompatNamesCount', { max: FCO_COMPAT_MAX_ADMIN_NAMES })
    return
  }
  draft.value = clone(withFCOCompat({
    ...parsed,
    ...(nextCollab === undefined ? {} : { collab: nextCollab }),
    fco_compat: { ...fco, admin_names: names }
  }))
  syncCollabModelsText()
}

function resetDefaults() {
  if (!defaults.value) return
  const currentCollab = draft.value?.collab
  const resetCollab = readCollaborationSettings(currentCollab)
    ? patchCollaborationSettings(currentCollab, readCollaborationSettings(defaults.value.collab) ?? collaborationDefaults())
    : currentCollab
  draft.value = clone(defaults.value)
  delete draft.value.collab
  if (resetCollab !== undefined && (currentCollab !== undefined || Object.keys(resetCollab as object).length)) {
    draft.value.collab = resetCollab
  }
  advancedText.value = JSON.stringify(draft.value, null, 2)
  syncCollabModelsText()
}

function validate(settings: Settings): string {
  for (const field of numberFields) {
    const value = field.get(settings)
    if (!Number.isInteger(value) || value < field.min || value > field.max) {
      return t('admin.resilience.settings.invalidNumber', {
        field: t(`admin.resilience.settings.fields.${field.key}`), min: field.min, max: field.max
      })
    }
  }
  const models = settings.collaboration_plaintext.models
  if (models.length > COLLAB_MODELS_MAX) {
    return t('admin.resilience.settings.invalidCollaborationModelsCount', { max: COLLAB_MODELS_MAX })
  }
  const tooLong = models.find((model) => [...model].length > COLLAB_MODEL_MAX_CHARS)
  if (tooLong !== undefined) {
    return t('admin.resilience.settings.invalidCollaborationModelLength', { max: COLLAB_MODEL_MAX_CHARS })
  }
  // Every entry point already checks the names; this is the last check before the server's.
  const fco = settings.fco_compat
  if (!isFCOCompatMode(fco.mode)) return t('admin.resilience.settings.invalidFcoCompatMode')
  const names = fco.admin_names
  if (names.length > FCO_COMPAT_MAX_ADMIN_NAMES) {
    return t('admin.resilience.settings.invalidFcoCompatNamesCount', { max: FCO_COMPAT_MAX_ADMIN_NAMES })
  }
  for (const name of names) {
    const problem = typeof name === 'string' ? fcoCompatAdminNameProblem(name, []) : 'invalid'
    if (problem) return t(`admin.resilience.settings.fcoCompatNameErrors.${problem}`, { max: FCO_COMPAT_MAX_ADMIN_NAMES })
  }
  return ''
}

async function load() {
  if (loading.value || saving.value) return
  loading.value = true; loadFailed.value = false
  try {
    const result = await adminAPI.resilience.getSettings()
    if (disposed) return
    if (!isSettings(result?.settings)) throw new Error('unexpected gateway resilience settings')
    accept(withFCOCompat(result.settings), isSettings(result.defaults) ? withFCOCompat(result.defaults) : undefined)
    loaded.value = true
  } catch {
    if (!disposed) loadFailed.value = true
  } finally {
    if (!disposed) loading.value = false
  }
}

async function save() {
  if (saving.value || loading.value || !dirty.value || !draft.value) return
  error.value = ''; saved.value = false
  const invalid = validate(draft.value)
  if (invalid) {
    error.value = invalid
    return
  }
  saving.value = true
  try {
    const payload = clone(draft.value)
    // Unsupported server values stay visible in JSON, but cannot block unrelated saves.
    if (collabUnsupported.value) delete payload.collab
    const result = await adminAPI.resilience.updateSettings(payload)
    if (disposed) return
    if (!isSettings(result?.settings)) throw new Error('unexpected gateway resilience settings')
    accept(withFCOCompat(result.settings), isSettings(result.defaults) ? withFCOCompat(result.defaults) : undefined)
    saved.value = true
  } catch (cause) {
    if (!disposed) error.value = extractApiErrorMessage(cause, t('admin.resilience.settings.saveFailed'))
  } finally {
    if (!disposed) saving.value = false
  }
}

onMounted(load)
onBeforeUnmount(() => { disposed = true })
</script>

<style scoped>
/* A switch with paragraphs under it: a field row whose label keeps the switch rows' line height. */
.rs-switch-block :deep(.set-row__k) {
  min-height: 32px;
}
.rs-switch-line {
  display: flex;
  align-items: center;
}
</style>

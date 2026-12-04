<template>
  <!-- The V2 monitor's settings on the settings desk (batch 3 page guide §2): a sticky section directory on the left,
       one paper per section on the right, label | control rows with the long notes in ⓘ. The page's floating bar
       holds the "unsaved" capsule and the save button, which submits this form. -->
  <div v-if="loading" class="paper msp-loading" role="status" :aria-label="t('channelMonitorV2.settings.loading')">
    <span class="msp-spin"></span>
  </div>
  <form v-else-if="draft" :id="formId" novalidate data-test="monitor-v2-form" @submit.prevent="save">
    <SettingsDesk :aria-label="t('channelMonitorV2.settings.title')">
      <div class="set-flow">
        <SettingsSection :title="t('admin.monitorDesk.sections.run')">
          <SettingsRow v-if="!systemModeV2" :label="t('admin.monitorDesk.systemMode')" :hint="t('channelMonitorV2.settings.modeBanner', { mode: systemModeLabel, modeV2: t('channelMonitorV2.settings.modeV2') })">
            <span class="msp-mode" role="status" data-test="monitor-v2-mode">
              <StatusDot tone="back" />{{ systemModeLabel }}
              <RouterLink class="set-link" to="/admin/settings">{{ t('admin.settings.tabs.features') }}</RouterLink>
            </span>
          </SettingsRow>
          <SettingsRow :label="t('channelMonitorV2.settings.enableTitle')" :hint="t('channelMonitorV2.settings.enableHint')" control="switch">
            <UiSwitch v-model="draft.enabled" :disabled="!canManage" :aria-label="t('channelMonitorV2.settings.enableTitle')" />
          </SettingsRow>
          <SettingsRow :label="t('channelMonitorV2.settings.refreshTitle')" :hint="t('channelMonitorV2.settings.refreshHint')">
            <div class="msp-inline">
              <UiSegmented v-model="draft.refresh_interval_seconds" size="sm" :options="refreshOptions" :aria-label="t('channelMonitorV2.settings.refreshAria')" data-test="monitor-v2-refresh" />
            </div>
          </SettingsRow>
        </SettingsSection>

        <SettingsSection :title="t('channelMonitorV2.settings.platformsTitle')" :hint="t('channelMonitorV2.settings.platformsHint')">
          <SettingsRow v-for="platform in draft.platforms" :key="platform.platform" :label="platformLabel(platform.platform)">
            <div class="msp-plat" :data-platform="platform.platform">
              <UiSwitch v-model="platform.enabled" size="sm" :disabled="!canManage" :aria-label="platformLabel(platform.platform)" />
              <!-- The named models, whole: the field grows with its list (no line cut). -->
              <textarea
                class="input set-autogrow msp-plat__in"
                :value="platform.models.join(', ')"
                rows="1"
                spellcheck="false"
                :disabled="!canManage"
                :aria-label="`${platformLabel(platform.platform)} · ${t('admin.monitorDesk.models')}`"
                :placeholder="t('channelMonitorV2.settings.modelsPlaceholder')"
                @change="setModels(platform, $event)"
              ></textarea>
              <span class="msp-plat__k">{{ platform.models.length ? t('channelMonitorV2.settings.badgeOther') : t('channelMonitorV2.settings.badgeAllModels') }}</span>
            </div>
          </SettingsRow>
          <SettingsRow :label="t('channelMonitorV2.settings.userContractTitle')" :hint="contractHint">
            <span class="msp-read">{{ namedModelCount === 0 ? t('channelMonitorV2.settings.namedModelsEmpty') : t('channelMonitorV2.settings.namedModelsCount', { count: namedModelCount }) }}</span>
          </SettingsRow>
        </SettingsSection>

        <SettingsSection :title="t('channelMonitorV2.settings.groupsTitle')">
          <template v-if="draft.group_ids.length" #actions>
            <button type="button" class="set-link" :disabled="!canManage" @click="draft.group_ids = []">{{ t('channelMonitorV2.settings.groupsAll') }}</button>
          </template>
          <SettingsRow :label="draft.group_ids.length ? t('channelMonitorV2.settings.groupsSelected', { count: draft.group_ids.length }) : t('channelMonitorV2.settings.groupsAll')" stack>
            <div v-if="groups.length" class="msp-groups-frame">
              <div class="msp-groups">
                <label v-for="group in groups" :key="group.id" class="msp-check msp-group">
                  <input type="checkbox" class="ld-check" :disabled="!canManage" :checked="draft.group_ids.includes(group.id)" @change="toggleGroup(group.id)" />
                  <BreakText class="msp-group__name" :text="group.name" kind="name" />
                  <small class="msp-group__platform">{{ platformLabel(group.platform) }}</small>
                  <small class="msp-group__id">#{{ group.id }}</small>
                </label>
              </div>
            </div>
            <p v-else class="msp-read">{{ t('channelMonitorV2.settings.groupsEmpty') }}</p>
          </SettingsRow>
        </SettingsSection>

        <SettingsSection :title="t('channelMonitorV2.settings.errorsTitle')" :hint="t('channelMonitorV2.settings.errorsHint')">
          <SettingsRow :label="t('channelMonitorV2.settings.ignoredSummary', { ignored: draft.ignored_error_categories?.length || 0, counted: countedErrorCategoryCount })" stack>
            <div class="msp-checks">
              <label v-for="category in errorCategories" :key="category" class="msp-check">
                <input type="checkbox" class="ld-check" :disabled="!canManage" :checked="isCategoryIgnored(category)" @change="toggleIgnoredCategory(category)" />
                <span class="msp-check__name">{{ categoryLabel(category) }}</span>
                <small class="msp-check__meta ld-code">{{ category }}</small>
              </label>
            </div>
          </SettingsRow>
        </SettingsSection>

        <SettingsSection :title="t('channelMonitorV2.settings.healthTitle')" :hint="t('channelMonitorV2.settings.healthHint')">
          <SettingsRow :label="t('channelMonitorV2.settings.fields.minimumSample')" label-for="msp-min-sample">
            <input id="msp-min-sample" v-model.number="draft.health_thresholds.minimum_sample" class="input msp-num" type="number" min="1" max="10000" :disabled="!canManage" />
          </SettingsRow>
          <SettingsRow :label="t('channelMonitorV2.settings.fields.warningError')" label-for="msp-warn-err">
            <span class="msp-unit"><input id="msp-warn-err" v-model.number="warningErrorPercent" class="input msp-num" type="number" min="0" max="100" step="0.1" :disabled="!canManage" />%</span>
          </SettingsRow>
          <SettingsRow :label="t('channelMonitorV2.settings.fields.criticalError')" label-for="msp-crit-err">
            <span class="msp-unit"><input id="msp-crit-err" v-model.number="criticalErrorPercent" class="input msp-num" type="number" min="0" max="100" step="0.1" :disabled="!canManage" />%</span>
          </SettingsRow>
          <SettingsRow :label="t('channelMonitorV2.settings.fields.targetTtft')" label-for="msp-target-ttft">
            <span class="msp-unit"><input id="msp-target-ttft" v-model.number="draft.health_thresholds.target_ttft_ms" class="input msp-num" type="number" min="1" step="100" :disabled="!canManage" />ms</span>
          </SettingsRow>
          <SettingsRow :label="t('channelMonitorV2.settings.fields.warningTtft')" label-for="msp-warn-ttft">
            <span class="msp-unit"><input id="msp-warn-ttft" v-model.number="draft.health_thresholds.warning_ttft_ms" class="input msp-num" type="number" min="1" step="100" :disabled="!canManage" />ms</span>
          </SettingsRow>
          <SettingsRow :label="t('channelMonitorV2.settings.fields.criticalTtft')" label-for="msp-crit-ttft">
            <span class="msp-unit"><input id="msp-crit-ttft" v-model.number="draft.health_thresholds.critical_ttft_ms" class="input msp-num" type="number" min="1" step="100" :disabled="!canManage" />ms</span>
          </SettingsRow>
          <SettingsRow :label="t('channelMonitorV2.settings.fields.warningCache')" label-for="msp-warn-cache">
            <span class="msp-unit"><input id="msp-warn-cache" v-model.number="warningCachePercent" class="input msp-num" type="number" min="0" max="100" step="0.1" :disabled="!canManage" />%</span>
          </SettingsRow>
          <SettingsRow :label="t('channelMonitorV2.settings.fields.criticalCache')" label-for="msp-crit-cache">
            <span class="msp-unit"><input id="msp-crit-cache" v-model.number="criticalCachePercent" class="input msp-num" type="number" min="0" max="100" step="0.1" :disabled="!canManage" />%</span>
          </SettingsRow>
        </SettingsSection>
      </div>
    </SettingsDesk>
  </form>
</template>

<script setup lang="ts">
import BreakText from '@/components/common/BreakText.vue'
/**
 * The V2 channel monitor's configuration (the channel monitor page's V2 tab), on the settings desk. The page renders the
 * floating bar's save (SettingsSaveBar, submitting this form by its id) from the state this panel reports.
 */
import { computed, onMounted, ref, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import SettingsDesk from '@/components/desk/settings/SettingsDesk.vue'
import SettingsSection from '@/components/desk/settings/SettingsSection.vue'
import SettingsRow from '@/components/desk/settings/SettingsRow.vue'
import '@/components/desk/list/listDesk.css'
import { useAppStore } from '@/stores/app'
import { extractApiErrorMessage } from '@/utils/apiError'
import { getChannelMonitorMode, isChannelMonitorV2Mode } from '@/utils/featureFlags'
import {
  getConfig,
  updateConfig,
  MONITOR_ERROR_CATEGORIES,
  type MonitorConfig,
} from '@/api/channelMonitorV2'
import { adminAPI } from '@/api/admin'
import type { AdminGroup } from '@/types'
import { useAdminPermission } from '@/composables/useAdminPermission'

export interface MonitorSettingsState {
  loading: boolean
  saving: boolean
  dirty: boolean
  canManage: boolean
}

const props = withDefaults(defineProps<{ formId?: string }>(), { formId: 'monitor-v2-form' })
const emit = defineEmits<{ state: [value: MonitorSettingsState] }>()
const { t, te } = useI18n()
const appStore = useAppStore()
const { canManage } = useAdminPermission('channels')
const loading = ref(true)
const saving = ref(false)
const draft = ref<MonitorConfig | null>(null)
const original = ref('')
const groups = ref<AdminGroup[]>([])

const dirty = computed(() => (draft.value ? JSON.stringify(draft.value) !== original.value : false))
watchEffect(() => emit('state', { loading: loading.value, saving: saving.value, dirty: dirty.value, canManage: canManage.value }))
const formId = computed(() => props.formId)
const refreshOptions = [
  { value: 60, label: '1 min' },
  { value: 300, label: '5 min' }
]
/** The user page's contract, one line per promise, folded into the row's ⓘ. */
const contractHint = computed(() =>
  (['health', 'trend', 'latency', 'models'] as const).map((key) => `· ${t(`channelMonitorV2.settings.userContract.${key}`)}`).join('\n')
)
const namedModelCount = computed(
  () => draft.value?.platforms.filter((p) => p.enabled).reduce((sum, p) => sum + p.models.length, 0) || 0
)
const errorCategories = MONITOR_ERROR_CATEGORIES
const countedErrorCategoryCount = computed(
  () => errorCategories.length - (draft.value?.ignored_error_categories?.length || 0)
)
/** System settings mode must be v2 for aggregation to run; config remains editable for prep. */
const systemModeV2 = computed(() => isChannelMonitorV2Mode())
const systemModeLabel = computed(() => {
  if (!appStore.cachedPublicSettings?.channel_monitor_enabled) {
    return t('channelMonitorV2.settings.modeClosed')
  }
  return getChannelMonitorMode() === 'v1'
    ? t('channelMonitorV2.settings.modeV1')
    : t('channelMonitorV2.settings.modeV2')
})
const defaultThresholds = {
  minimum_sample: 50,
  warning_error_rate: 0.05,
  critical_error_rate: 0.20,
  target_ttft_ms: 3000,
  warning_ttft_ms: 3000,
  critical_ttft_ms: 10000,
  // Higher is better: below 85% watch, below 60% critical.
  warning_cache_rate: 0.85,
  critical_cache_rate: 0.60,
  error_weight: 0.60,
  ttft_weight: 0.20,
  cache_weight: 0.20,
}

/** Factory ignored categories (matches backend DefaultChannelMonitorV2IgnoredErrorCategories). */
const defaultIgnoredErrorCategories = [
  'authentication',
  'client_cancelled',
  'content_policy',
  'context_limit',
  'group_access',
  'model_unsupported',
  'not_found',
  'quota_or_balance',
] as const
function percentModel(key: 'warning_error_rate' | 'critical_error_rate' | 'warning_cache_rate' | 'critical_cache_rate') {
  return computed({
    get: () => ((draft.value?.health_thresholds?.[key] ?? defaultThresholds[key]) * 100),
    set: (value: number) => {
      if (!draft.value) return
      draft.value.health_thresholds[key] = Math.max(0, Math.min(100, Number(value) || 0)) / 100
    },
  })
}
const warningErrorPercent = percentModel('warning_error_rate')
const criticalErrorPercent = percentModel('critical_error_rate')
const warningCachePercent = percentModel('warning_cache_rate')
const criticalCachePercent = percentModel('critical_cache_rate')

function setModels(platform: MonitorConfig['platforms'][number], event: Event) {
  platform.models = [
    ...new Set(
      (event.target as HTMLTextAreaElement).value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
    ),
  ].sort()
}

function toggleGroup(id: number) {
  if (!draft.value) return
  draft.value.group_ids = draft.value.group_ids.includes(id)
    ? draft.value.group_ids.filter((value) => value !== id)
    : [...draft.value.group_ids, id].sort((a, b) => a - b)
}

function isCategoryIgnored(category: string): boolean {
  return Boolean(draft.value?.ignored_error_categories?.includes(category))
}

function toggleIgnoredCategory(category: string) {
  if (!draft.value) return
  const current = new Set(draft.value.ignored_error_categories || [])
  if (current.has(category)) current.delete(category)
  else current.add(category)
  draft.value.ignored_error_categories = [...current].sort()
}

function categoryLabel(category: string) {
  const key = `channelMonitorV2.errorCategories.${category}`
  return te(key) ? t(key) : category
}

function platformLabel(value: string) {
  return (
    {
      anthropic: 'Claude',
      openai: 'OpenAI',
      grok: 'Grok',
      kiro: 'Kiro',
      gemini: 'Gemini',
      antigravity: 'Antigravity',
      kimi: 'Kimi',
      zhipu: 'Zhipu GLM',
      deepseek: 'DeepSeek',
      minimax: 'MiniMax',
      composite: 'Composite',
    } as Record<string, string>
  )[value] || value
}

function normalizeConfig(value: MonitorConfig): MonitorConfig {
  const ignored = value.ignored_error_categories
  return {
    ...value,
    health_thresholds: { ...defaultThresholds, ...(value.health_thresholds || {}) },
    // Preserve explicit empty arrays from the server (operator cleared all).
    ignored_error_categories: [
      ...(ignored == null ? [...defaultIgnoredErrorCategories] : ignored),
    ].sort(),
  }
}

async function load() {
  loading.value = true
  try {
    const [value, groupRows] = await Promise.all([getConfig(), adminAPI.groups.getAllIncludingInactive()])
    const normalized = normalizeConfig(value)
    draft.value = structuredClone(normalized)
    groups.value = groupRows
    original.value = JSON.stringify(normalized)
  } catch (error) {
    appStore.showError(extractApiErrorMessage(error, t('channelMonitorV2.settings.loadFailed')))
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!draft.value || !canManage.value || saving.value) return
  saving.value = true
  try {
    const payload = normalizeConfig(draft.value)
    const value = await updateConfig(payload)
    const normalized = normalizeConfig(value)
    draft.value = structuredClone(normalized)
    original.value = JSON.stringify(normalized)
    appStore.showSuccess(t('channelMonitorV2.settings.saveSuccess'))
  } catch (error) {
    appStore.showError(extractApiErrorMessage(error, t('channelMonitorV2.settings.saveFailed')))
    await load()
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.msp-loading {
  display: grid;
  min-height: 240px;
  place-items: center;
}
.msp-spin {
  width: 20px;
  height: 20px;
  border: 2px solid var(--line-strong);
  border-top-color: var(--ink-2);
  border-radius: var(--r-round);
  animation: msp-spin 0.8s linear infinite;
}
@keyframes msp-spin {
  to {
    transform: rotate(360deg);
  }
}
.msp-mode {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  color: var(--warn-ink);
  font-size: var(--fs-small);
}
.msp-read {
  margin: 0;
  color: var(--ink-2);
  font-size: var(--fs-small);
  line-height: 20px;
}
/* A platform's row: its switch, its named models, what the rest becomes. */
.msp-plat {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.msp-plat__in {
  min-width: 0;
  flex: 1 1 280px;
  font-family: var(--font-mono);
  font-size: var(--fs-micro);
  line-height: 18px;
}
.msp-inline {
  display: flex;
}
.msp-plat__k {
  flex: none;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
/* The groups and the error categories: check boxes two to a line, each name whole. */
.msp-checks {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 2px 16px;
}
.msp-check {
  display: flex;
  min-height: 36px;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  color: var(--ink-1);
  font-size: var(--fs-small);
  cursor: pointer;
}
.msp-groups-frame { container-type: inline-size; overflow-x: auto; }
.msp-groups {
  display: grid;
  grid-template-columns: max-content fit-content(32rem) max-content max-content;
  column-gap: 14px;
}
.msp-group {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  column-gap: inherit;
}
.msp-group__platform, .msp-group__id { font-size: var(--fs-micro); color: var(--ink-3); white-space: nowrap; }
.msp-group__id { text-align: right; font-variant-numeric: tabular-nums; }
@container (max-width: 480px) {
  .msp-groups { grid-template-columns: max-content max-content minmax(max-content, 1fr); column-gap: 8px; }
  .msp-group {
    grid-template-areas: "check name name" ". platform id";
    row-gap: 1px;
    padding-block: 6px;
  }
  .msp-group input { grid-area: check; }
  .msp-group__name { grid-area: name; }
  .msp-group__platform { grid-area: platform; }
  .msp-group__id { grid-area: id; text-align: left; }
}
.msp-check__name {
  min-width: 0;
  overflow-wrap: anywhere;
}
.msp-check__meta {
  margin-left: auto;
  flex: none;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.msp-num {
  width: 120px;
  text-align: right;
}
.msp-unit {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink-3);
  font-size: var(--fs-small);
}
@media (pointer: coarse) {
  .msp-check {
    min-height: 40px;
  }
}
</style>

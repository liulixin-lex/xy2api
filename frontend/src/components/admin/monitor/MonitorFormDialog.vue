<template>
  <BaseDialog
    :show="show"
    :title="editing ? t('admin.channelMonitor.editTitle') : t('admin.channelMonitor.createTitle')"
    width="wide"
    @close="$emit('close')"
  >
    <form id="channel-monitor-form" @submit.prevent="handleSubmit" class="fd fd--wide space-y-4">
      <div class="fd-row">
        <label class="input-label">{{ t('admin.channelMonitor.form.name') }} <span class="mfd-req">*</span></label>
        <input v-model="form.name" type="text" required class="input" :placeholder="t('admin.channelMonitor.form.namePlaceholder')" />
      </div>

      <!-- 检测模式：probe（探活）/ quota（仅配额）/ quota_probe（探活+配额） -->
      <div class="fd-row">
        <label class="input-label">{{ t('admin.channelMonitor.form.checkMode') }}</label>
        <div class="grid gap-3 sm:grid-cols-3" data-testid="monitor-check-mode">
          <button
            v-for="opt in checkModeOptions"
            :key="opt.value"
            type="button"
            :data-testid="`monitor-check-mode-${opt.value}`"
            :aria-pressed="form.check_mode === opt.value"
            :disabled="opt.disabled"
            class="mfd-opt mfd-opt--stack"
            :class="{ 'is-on': form.check_mode === opt.value }"
            @click="selectCheckMode(opt.value)"
          >
            <span class="block text-sm font-semibold">{{ opt.label }}</span>
            <span class="mt-0.5 block text-xs opacity-80">{{ opt.hint }}</span>
          </button>
        </div>
      </div>

      <div class="fd-row">
        <label class="input-label">{{ t('admin.channelMonitor.form.provider') }} <span class="mfd-req">*</span></label>
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <button
            v-for="opt in providerOptions"
            :key="opt.value"
            type="button"
            :data-testid="`monitor-provider-${opt.value}`"
            :aria-pressed="form.provider === opt.value"
            class="mfd-opt"
            :class="{ 'is-on': form.provider === opt.value }"
            @click="selectProvider(opt.value)"
          >
            <ProviderIcon :provider="opt.value" :size="18" />
            <span>{{ opt.label }}</span>
          </button>
        </div>
      </div>

      <!-- 配额模式数据源：关联账号（复用账号侧用量/余额服务） -->
      <div class="fd-row" v-if="usesQuotaMode">
        <label class="input-label">
          {{ t('admin.channelMonitor.form.linkedAccount') }} <span class="mfd-req">*</span>
        </label>
        <div data-testid="monitor-linked-account">
          <Select
            v-model="accountSelectValue"
            :options="accountOptions"
            :placeholder="t('admin.channelMonitor.form.linkedAccountPlaceholder')"
            :disabled="!canLinkAccount"
            remote
            :loading="accountsLoading"
            @search="onAccountSearch"
          />
        </div>
        <p class="input-hint">{{ t('admin.channelMonitor.form.linkedAccountHint') }}</p>
        <p v-if="form.provider === PROVIDER_OPENAI" class="mfd-warn">
          {{ t('admin.channelMonitor.form.openAIQuotaProbeHint') }}
        </p>
        <p v-if="accountHydrationFailed" class="mfd-warn">
          {{ t('admin.channelMonitor.form.linkedAccountMissing') }}
        </p>
        <p v-if="canLinkAccount && accountOptions.length === 0 && !accountsLoading && !accountSearchQuery" class="mfd-warn">
          {{ t('admin.channelMonitor.form.linkedAccountEmpty') }}
        </p>
      </div>

      <div class="fd-row" v-if="supportsMonitorResponses(form.provider) && usesProbePart">
        <label class="input-label">{{ t('admin.channelMonitor.form.apiMode') }}</label>
        <div class="grid gap-3 sm:grid-cols-2">
          <button
            v-for="opt in apiModeOptions"
            :key="opt.value"
            type="button"
            :aria-pressed="form.api_mode === opt.value"
            class="mfd-opt mfd-opt--stack"
            :class="{ 'is-on': form.api_mode === opt.value }"
            @click="form.api_mode = opt.value"
          >
            <span class="block text-sm font-semibold">{{ opt.label }}</span>
            <span class="mt-0.5 block text-xs opacity-80">{{ opt.hint }}</span>
          </button>
        </div>
      </div>

      <!-- 编辑时没有“显示上游地址”权限：不显示地址（后端保留原地址） -->
      <div class="fd-row" v-if="usesProbePart && (!editing || canSeeEndpoint)">
        <label class="input-label">{{ t('admin.channelMonitor.form.endpoint') }} <span class="mfd-req">*</span></label>
        <div class="flex gap-2">
          <input v-model="form.endpoint" data-testid="monitor-endpoint" type="text" required class="input flex-1" :placeholder="t('admin.channelMonitor.form.endpointPlaceholder')" />
          <button type="button" @click="useCurrentDomain" class="btn btn--secondary whitespace-nowrap">
            {{ t('admin.channelMonitor.form.useCurrentDomain') }}
          </button>
        </div>
      </div>

      <p v-if="headersDropped" class="mfd-warn" data-testid="monitor-headers-dropped">
        {{ t('admin.operatorAccess.monitorHeadersDropped') }}
      </p>

      <div class="fd-row" v-if="usesProbePart">
        <label class="input-label">
          {{ t('admin.channelMonitor.form.apiKey') }}<span v-if="!editing" class="mfd-req"> *</span>
        </label>
        <div class="flex gap-2">
          <input
            v-model="form.api_key"
            type="password"
            :required="!editing"
            class="input flex-1"
            :placeholder="editing ? t('admin.channelMonitor.form.apiKeyEditPlaceholder') : t('admin.channelMonitor.form.apiKeyPlaceholder')"
          />
          <button type="button" @click="openMyKeyPicker" class="btn btn--secondary whitespace-nowrap">
            {{ t('admin.channelMonitor.form.useMyKey') }}
          </button>
        </div>
        <p v-if="editing && editing.api_key_masked" class="input-hint">{{ editing.api_key_masked }}</p>
      </div>

      <div class="fd-row" v-if="usesProbePart">
        <label class="input-label">{{ t('admin.channelMonitor.form.primaryModel') }} <span class="mfd-req">*</span></label>
        <input
          v-model="form.primary_model"
          data-testid="monitor-primary-model"
          type="text"
          required
          class="input font-medium"
          :placeholder="t('admin.channelMonitor.form.primaryModelPlaceholder')"
        />
      </div>

      <div class="fd-row" v-if="usesProbePart">
        <label class="input-label">{{ t('admin.channelMonitor.form.extraModels') }}</label>
        <ModelTagInput
          :models="form.extra_models"
          :platform="form.provider"
          :placeholder="t('admin.channelMonitor.form.extraModelsPlaceholder')"
          @update:models="form.extra_models = $event"
        />
      </div>

      <div class="fd-row">
        <label class="input-label">{{ t('admin.channelMonitor.form.groupName') }}</label>
        <input v-model="form.group_name" type="text" class="input" :placeholder="t('admin.channelMonitor.form.groupNamePlaceholder')" />
      </div>

      <div class="fd-row">
        <label class="input-label">{{ t('admin.channelMonitor.form.intervalSeconds') }} <span class="mfd-req">*</span></label>
        <input v-model.number="form.interval_seconds" type="number" min="15" max="3600" required class="input" />
        <p class="input-hint">{{ t('admin.channelMonitor.form.intervalSecondsHint') }}</p>
      </div>

      <div class="fd-row">
        <label class="input-label">{{ t('admin.channelMonitor.form.jitterSeconds') }}</label>
        <input v-model.number="form.jitter_seconds" type="number" min="0" :max="maxJitterSeconds" class="input" />
        <p class="input-hint">{{ t('admin.channelMonitor.form.jitterSecondsHint') }}</p>
      </div>

      <div v-if="usesProbePart" class="grid gap-3 sm:grid-cols-2" data-testid="virtual-latency-range">
        <div class="fd-row">
          <label class="input-label">{{ t('admin.channelMonitor.form.virtualLatencyMinMs') }}</label>
          <input v-model.number="form.virtual_latency_min_ms" type="number" min="0" max="3600000" required class="input" />
        </div>
        <div class="fd-row">
          <label class="input-label">{{ t('admin.channelMonitor.form.virtualLatencyMaxMs') }}</label>
          <input v-model.number="form.virtual_latency_max_ms" type="number" min="0" max="3600000" required class="input" />
        </div>
        <p class="input-hint sm:col-span-2">{{ t('admin.channelMonitor.form.virtualLatencyHint') }}</p>
      </div>

      <div v-if="usesProbePart" class="grid gap-3 sm:grid-cols-2" data-testid="virtual-degraded-range">
        <div class="fd-row">
          <label class="input-label">{{ t('admin.channelMonitor.form.virtualDegradedMinChecks') }}</label>
          <input v-model.number="form.virtual_degraded_min_checks" type="number" min="0" max="100000" required class="input" />
        </div>
        <div class="fd-row">
          <label class="input-label">{{ t('admin.channelMonitor.form.virtualDegradedMaxChecks') }}</label>
          <input v-model.number="form.virtual_degraded_max_checks" type="number" min="0" max="100000" required class="input" />
        </div>
        <p class="input-hint sm:col-span-2">{{ t('admin.channelMonitor.form.virtualDegradedHint') }}</p>
      </div>

      <div class="fd-row fd-row--switch">
        <label class="input-label mb-0">{{ t('admin.channelMonitor.form.enabled') }}</label>
        <UiSwitch v-model="form.enabled" />
      </div>

      <!-- 高级设置区：请求模板 + 自定义 headers/body（仅探活模式有意义） -->
      <details v-if="usesProbePart" class="mfd-adv">
        <summary class="mfd-adv__sum">
          {{ t('admin.channelMonitor.advanced.section') }}
        </summary>
        <p class="input-hint">{{ t('admin.channelMonitor.advanced.sectionHint') }}</p>

        <div class="mt-4 space-y-4">
          <div class="fd-row">
            <label class="input-label">{{ t('admin.channelMonitor.templateField.label') }}</label>
            <Select
              v-model="templateSelectValue"
              :options="templateOptions"
              :placeholder="t('admin.channelMonitor.templateField.placeholder')"
            />
            <p class="input-hint">{{ t('admin.channelMonitor.templateField.applyHint') }}</p>
            <p v-if="hasSuperOnlyTemplates" class="mfd-warn" data-testid="monitor-template-super-only">
              {{ t('admin.operatorAccess.templateApplySuperOnly') }}
            </p>
          </div>

          <MonitorAdvancedRequestConfig
            :provider="form.provider"
            :api-mode="form.api_mode"
            :extra-headers="form.extra_headers"
            :body-override-mode="form.body_override_mode"
            :body-override="form.body_override"
            @update:extra-headers="form.extra_headers = $event"
            @update:body-override-mode="form.body_override_mode = $event"
            @update:body-override="form.body_override = $event"
          />
        </div>
      </details>
    </form>

    <template #footer>
      <div class="flex justify-end gap-3">
        <button @click="$emit('close')" type="button" class="btn btn--secondary">
          {{ t('common.cancel') }}
        </button>
        <button
          type="submit"
          form="channel-monitor-form"
          :disabled="submitting"
          class="btn btn--primary"
        >
          {{ submitting
            ? t('common.submitting')
            : editing ? t('common.update') : t('common.create') }}
        </button>
      </div>
    </template>
  </BaseDialog>

  <MonitorKeyPickerDialog
    :show="showKeyPicker"
    :loading="myKeysLoading"
    :keys="myActiveKeys"
    :provider="form.provider"
    :user-group-rates="userGroupRates"
    @close="showKeyPicker = false"
    @pick="pickMyKey"
  />
</template>

<script setup lang="ts">
import '@/components/desk/list/formDialog.css'
import { ref, reactive, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { extractApiErrorMessage } from '@/utils/apiError'
import { adminAPI } from '@/api/admin'
import { keysAPI } from '@/api/keys'
import { userGroupsAPI } from '@/api/groups'
import type {
  BodyOverrideMode,
  ChannelMonitor,
  CreateParams,
  APIMode,
  CheckMode,
  Provider,
  UpdateParams,
} from '@/api/admin/channelMonitor'
import type { ChannelMonitorTemplate } from '@/api/admin/channelMonitorTemplate'
import type { ApiKey } from '@/types'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Select from '@/components/common/Select.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import ModelTagInput from '@/components/admin/channel/ModelTagInput.vue'
import MonitorKeyPickerDialog from '@/components/admin/monitor/MonitorKeyPickerDialog.vue'
import MonitorAdvancedRequestConfig from '@/components/admin/monitor/MonitorAdvancedRequestConfig.vue'
import ProviderIcon from '@/components/user/monitor/ProviderIcon.vue'
import { useAdminAccessStore } from '@/stores/adminAccess'
import { operatorAccountErrorMessage } from '@/components/account/operatorAccountRules'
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
  API_MODE_CHAT_COMPLETIONS,
  API_MODE_RESPONSES,
  supportsMonitorResponses,
  CHECK_MODE_PROBE,
  CHECK_MODE_QUOTA,
  CHECK_MODE_QUOTA_PROBE,
  DEFAULT_GROK_ENDPOINT,
  DEFAULT_GROK_MODEL,
  DEFAULT_KIMI_ENDPOINT,
  DEFAULT_ZHIPU_ENDPOINT,
  DEFAULT_DEEPSEEK_ENDPOINT,
  DEFAULT_MINIMAX_ENDPOINT,
  DEFAULT_OPENCODE_GO_ENDPOINT,
  DEFAULT_INTERVAL_SECONDS,
} from '@/constants/channelMonitor'

const props = defineProps<{
  show: boolean
  monitor: ChannelMonitor | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'saved'): void
}>()

const { t } = useI18n()
const appStore = useAppStore()

// System-configured default interval for new monitors. Falls back to the static
// constant when public settings haven't loaded yet or store the legacy 0 value.
const systemDefaultInterval = computed<number>(() => {
  const configured = appStore.cachedPublicSettings?.channel_monitor_default_interval_seconds
  return configured && configured > 0 ? configured : DEFAULT_INTERVAL_SECONDS
})

// editing is true when we have an existing monitor
const editing = computed<ChannelMonitor | null>(() => props.monitor)
const adminAccess = useAdminAccessStore()
// 普通管理员编辑监控：没有“显示上游地址”权限时不显示地址
const canSeeEndpoint = computed(() => adminAccess.can('accounts.upstream_address'))
// 普通管理员修改地址、服务商或接口模式时，只保留本次填写的请求头（"******" 是未重填的已存值）
const MASKED_HEADER_VALUE = '******'
const monitorNetworkChanged = computed(() => {
  const m = editing.value
  if (!m) return false
  const endpointChanged = canSeeEndpoint.value && form.endpoint.trim() !== (m.endpoint || '').trim()
  return endpointChanged || form.provider !== m.provider || form.api_mode !== normalizeAPIMode(m.api_mode)
})
const headersDropped = computed(() => adminAccess.isOperator && monitorNetworkChanged.value)
// Linking an account to a quota monitor needs accounts:view (the account list and the backend rule).
const canLinkAccount = computed(() => adminAccess.can('accounts:view'))
// Operators cannot attach a template that carries extra headers (super admin only).
function templateHasHeaders(tpl: ChannelMonitorTemplate): boolean {
  return Object.keys(tpl.extra_headers || {}).length > 0 || (tpl.body_override === '******' || Object.keys(tpl.body_override || {}).length > 0)
}
function templateIsSuperOnly(tpl: ChannelMonitorTemplate): boolean {
  return adminAccess.isOperator && templateHasHeaders(tpl)
}

const submitting = ref(false)

// API key picker
const showKeyPicker = ref(false)
const myKeysLoading = ref(false)
const myActiveKeys = ref<ApiKey[]>([])
const userGroupRates = ref<Record<number, number>>({})

interface MonitorForm {
  name: string
  provider: Provider
  api_mode: APIMode
  check_mode: CheckMode
  account_id: number | null
  endpoint: string
  api_key: string
  primary_model: string
  extra_models: string[]
  group_name: string
  interval_seconds: number
  jitter_seconds: number
  enabled: boolean
  virtual_enabled: boolean
  virtual_latency_min_ms: number
  virtual_latency_max_ms: number
  virtual_degraded_min_checks: number
  virtual_degraded_max_checks: number
  // 高级设置快照
  template_id: number | null
  extra_headers: Record<string, string>
  body_override_mode: BodyOverrideMode
  body_override: Record<string, unknown> | '******' | null
}

const form = reactive<MonitorForm>({
  name: '',
  provider: PROVIDER_ANTHROPIC,
  api_mode: API_MODE_CHAT_COMPLETIONS,
  check_mode: CHECK_MODE_PROBE,
  account_id: null,
  endpoint: '',
  api_key: '',
  primary_model: '',
  extra_models: [],
  group_name: '',
  interval_seconds: systemDefaultInterval.value,
  jitter_seconds: 0,
  enabled: true,
  virtual_enabled: false,
  virtual_latency_min_ms: 1000,
  virtual_latency_max_ms: 3000,
  virtual_degraded_min_checks: 0,
  virtual_degraded_max_checks: 0,
  template_id: null,
  extra_headers: {},
  body_override_mode: 'off',
  body_override: null,
})

// quota / quota_probe 需要关联账号；probe / quota_probe 需要探活字段。
const usesQuotaMode = computed(() => form.check_mode !== CHECK_MODE_PROBE)
const usesProbePart = computed(() => form.check_mode !== CHECK_MODE_QUOTA)

// jitter 上限与后端校验一致：interval - jitter 不得低于最小检测间隔 15 秒。
const maxJitterSeconds = computed<number>(() => Math.max(0, (form.interval_seconds || 0) - 15))

let suppressFormWatchers = false

// 可用模板列表（进入 dialog 时一次性拉取 cache；按 provider / api mode 过滤）。
const templatesCache = ref<ChannelMonitorTemplate[]>([])
const templatesLoading = ref(false)

const templateOptions = computed(() => {
  const items = templatesCache.value.filter((t) => {
    if (t.provider !== form.provider) return false
    if (!supportsMonitorResponses(form.provider)) return true
    return normalizeAPIMode(t.api_mode) === form.api_mode
  })
  return [
    { value: '', label: t('admin.channelMonitor.templateField.none') },
    ...items.map((t) => ({ value: String(t.id), label: templateOptionLabel(t), disabled: templateIsSuperOnly(t) })),
  ]
})
const hasSuperOnlyTemplates = computed(() => templateOptions.value.some((opt) => 'disabled' in opt && opt.disabled))

async function loadTemplates() {
  if (templatesCache.value.length > 0) return
  templatesLoading.value = true
  try {
    const { items } = await adminAPI.channelMonitorTemplate.list()
    templatesCache.value = items
  } catch (err: unknown) {
    // 模板拉取失败不阻塞监控表单，用户可以不选模板
    console.warn('load monitor templates failed', err)
  } finally {
    templatesLoading.value = false
  }
}

// 模板下拉绑定：value 是 string（Select 组件约束），需要与 number | null 互转。
const templateSelectValue = computed<string>({
  get: () => (form.template_id == null ? '' : String(form.template_id)),
  set: (raw: string) => {
    if (raw === '') {
      form.template_id = null
      return
    }
    const id = Number(raw)
    if (!Number.isFinite(id)) return
    const picked = templatesCache.value.find((t) => t.id === id)
    if (picked && templateIsSuperOnly(picked)) return
    form.template_id = id
    // 应用模板 = 拷贝快照
    const tpl = templatesCache.value.find((t) => t.id === id)
    if (tpl) {
      suppressFormWatchers = true
      form.api_mode = normalizeAPIMode(tpl.api_mode)
      form.template_id = id
      form.extra_headers = { ...(tpl.extra_headers || {}) }
      form.body_override_mode = tpl.body_override_mode
      form.body_override = tpl.body_override === '******' ? '******' : tpl.body_override ? { ...tpl.body_override } : null
      suppressFormWatchers = false
    }
  },
})

const apiModeOptions = computed<{ value: APIMode; label: string; hint: string }[]>(() => [
  {
    value: API_MODE_CHAT_COMPLETIONS,
    label: t('admin.channelMonitor.form.apiModeChatCompletions'),
    hint: t('admin.channelMonitor.form.apiModeChatCompletionsHint'),
  },
  {
    value: API_MODE_RESPONSES,
    label: t('admin.channelMonitor.form.apiModeResponses'),
    hint: t('admin.channelMonitor.form.apiModeResponsesHint'),
  },
])

function normalizeAPIMode(mode: APIMode | undefined | null): APIMode {
  return mode === API_MODE_RESPONSES ? API_MODE_RESPONSES : API_MODE_CHAT_COMPLETIONS
}


function templateOptionLabel(tpl: ChannelMonitorTemplate): string {
  if (!supportsMonitorResponses(tpl.provider)) return tpl.name
  const labelKey = normalizeAPIMode(tpl.api_mode) === API_MODE_RESPONSES
    ? 'admin.channelMonitor.form.apiModeResponses'
    : 'admin.channelMonitor.form.apiModeChatCompletions'
  return `${tpl.name} · ${t(labelKey)}`
}

function clearRequestSnapshot() {
  form.template_id = null
  form.extra_headers = {}
  form.body_override_mode = 'off'
  form.body_override = null
}

interface ProviderOption {
  value: Provider
  label: string
}

const providerOptions = computed<ProviderOption[]>(() => [
  { value: PROVIDER_ANTHROPIC, label: t('monitorCommon.providers.anthropic') },
  { value: PROVIDER_OPENAI, label: t('monitorCommon.providers.openai') },
  { value: PROVIDER_GEMINI, label: t('monitorCommon.providers.gemini') },
  { value: PROVIDER_GROK, label: t('monitorCommon.providers.grok') },
  { value: PROVIDER_ANTIGRAVITY, label: t('monitorCommon.providers.antigravity') },
  { value: PROVIDER_KIMI, label: t('monitorCommon.providers.kimi') },
  { value: PROVIDER_ZHIPU, label: t('monitorCommon.providers.zhipu') },
  { value: PROVIDER_DEEPSEEK, label: t('monitorCommon.providers.deepseek') },
  { value: PROVIDER_MINIMAX, label: t('monitorCommon.providers.minimax') },
  { value: PROVIDER_OPENCODE_GO, label: t('monitorCommon.providers.opencode_go') },
])

// 国产 provider 预填的官方 endpoint（仅探活侧；配额模式 endpoint 可留空）。
const PROVIDER_DEFAULT_ENDPOINTS: Partial<Record<Provider, string>> = {
  [PROVIDER_KIMI]: DEFAULT_KIMI_ENDPOINT,
  [PROVIDER_ZHIPU]: DEFAULT_ZHIPU_ENDPOINT,
  [PROVIDER_DEEPSEEK]: DEFAULT_DEEPSEEK_ENDPOINT,
  [PROVIDER_MINIMAX]: DEFAULT_MINIMAX_ENDPOINT,
  [PROVIDER_OPENCODE_GO]: DEFAULT_OPENCODE_GO_ENDPOINT,
}

interface CheckModeOption {
  value: CheckMode
  label: string
  hint: string
  disabled: boolean
}

// Quota modes need a linked account: a new one needs accounts:view, a stored one may stay.
const canKeepOrLinkAccount = computed(() => canLinkAccount.value || (editing.value?.account_id ?? 0) > 0)

const checkModeOptions = computed<CheckModeOption[]>(() => [
  {
    value: CHECK_MODE_PROBE,
    label: t('admin.channelMonitor.form.checkModeProbe'),
    hint: t('admin.channelMonitor.form.checkModeProbeHint'),
    // antigravity 无探活 adapter，仅配额模式。
    disabled: form.provider === PROVIDER_ANTIGRAVITY,
  },
  {
    value: CHECK_MODE_QUOTA,
    label: t('admin.channelMonitor.form.checkModeQuota'),
    hint: t('admin.channelMonitor.form.checkModeQuotaHint'),
    // 没有账号查看权限时不能关联新账号：只保留已关联账号的配额监控
    disabled: !canKeepOrLinkAccount.value,
  },
  {
    value: CHECK_MODE_QUOTA_PROBE,
    label: t('admin.channelMonitor.form.checkModeQuotaProbe'),
    hint: t('admin.channelMonitor.form.checkModeQuotaProbeHint'),
    // antigravity 无探活 adapter，只支持配额模式。
    disabled: form.provider === PROVIDER_ANTIGRAVITY || !canKeepOrLinkAccount.value,
  },
])


function selectCheckMode(mode: CheckMode) {
  if (checkModeOptions.value.find((opt) => opt.value === mode)?.disabled) return
  form.check_mode = mode
  if (!usesQuotaMode.value) form.account_id = null
}

// --- 关联账号选择器 ---

interface LinkedAccount {
  id: number
  name: string
}

const linkedAccounts = ref<LinkedAccount[]>([])
const accountsLoading = ref(false)
// 当前搜索词（用于空态文案区分「平台无账号」与「搜索无命中」）。
const accountSearchQuery = ref('')
// 已绑定账号回填失败（getById 失败或平台失配）时提示用户重新选择。
const accountHydrationFailed = ref(false)
// 固定选项：已绑定/已选中但不在当前结果页里的账号，保证搜索后 label 仍可见。
const pinnedAccount = ref<LinkedAccount | null>(null)
let accountSearchSeq = 0
let accountSearchAbort: AbortController | null = null
const hydrationAttempted = new Set<number>()

const accountOptions = computed(() => {
  const opts = linkedAccounts.value.map((a) => ({
    value: String(a.id),
    label: `${a.name} (#${a.id})`,
  }))
  const pinned = pinnedAccount.value
  if (pinned && !linkedAccounts.value.some((a) => a.id === pinned.id)) {
    opts.unshift({ value: String(pinned.id), label: pinned.name ? `${pinned.name} (#${pinned.id})` : `#${pinned.id}` })
  }
  return opts
})

// Select 组件绑定 string，与 number | null 互转。
const accountSelectValue = computed<string>({
  get: () => (form.account_id == null ? '' : String(form.account_id)),
  set: (raw: string) => {
    if (raw === '') {
      form.account_id = null
      pinnedAccount.value = null
      accountHydrationFailed.value = false
      return
    }
    const id = Number(raw)
    if (Number.isFinite(id)) {
      form.account_id = id
      pinnedAccount.value = linkedAccounts.value.find((a) => a.id === id) ?? pinnedAccount.value
    }
  },
})

// 服务端搜索当前 provider 平台的账号（支持关键字，避免大分页截断取不齐）。
// seq + abort 防止快速切换 provider / 连续输入时乱序响应覆盖新结果。
// 失败不阻塞表单：下拉为空 + 空态提示。
async function loadLinkedAccounts(search = '') {
  if (!usesQuotaMode.value || !props.show) return
  if (!canLinkAccount.value) {
    // No accounts:view: keep the stored link as it is, without loading accounts.
    if (form.account_id != null) pinnedAccount.value = { id: form.account_id, name: '' }
    return
  }
  accountSearchQuery.value = search
  const seq = ++accountSearchSeq
  accountSearchAbort?.abort()
  const controller = new AbortController()
  accountSearchAbort = controller
  accountsLoading.value = true
  try {
    const res = await adminAPI.accounts.list(
      1,
      50,
      { platform: form.provider, ...(search ? { search } : {}) },
      { signal: controller.signal },
    )
    if (seq !== accountSearchSeq) return
    linkedAccounts.value = (res.items || []).map((a) => ({ id: a.id, name: a.name }))
    await ensureSelectedAccountHydrated()
  } catch (err: unknown) {
    if (controller.signal.aborted) return
    console.warn('load linked accounts failed', err)
    if (!search) linkedAccounts.value = []
  } finally {
    if (seq === accountSearchSeq) accountsLoading.value = false
  }
}

// 编辑已有 quota 监控时，已绑定账号可能不在搜索结果第一页：用 getById
// 回填为固定选项，绑定不因分页截断而丢失。仅当账号确实无法加载或平台
// 失配时才清空绑定（带可见提示），否则绑定只在用户显式切换 provider 时清空。
async function ensureSelectedAccountHydrated() {
  const id = form.account_id
  if (id == null || !usesQuotaMode.value) return
  if (linkedAccounts.value.some((a) => a.id === id) || pinnedAccount.value?.id === id) return
  if (hydrationAttempted.has(id)) return
  hydrationAttempted.add(id)
  try {
    const account = await adminAPI.accounts.getById(id)
    if (form.account_id !== id) return
    if (String(account.platform) !== form.provider) {
      form.account_id = null
      pinnedAccount.value = null
      accountHydrationFailed.value = true
      return
    }
    pinnedAccount.value = { id: account.id, name: account.name }
  } catch {
    if (form.account_id === id) {
      form.account_id = null
      pinnedAccount.value = null
      accountHydrationFailed.value = true
    }
  }
}

function onAccountSearch(query: string) {
  void loadLinkedAccounts(query)
}

watch(
  () => [props.show, form.provider, form.check_mode] as const,
  ([show, provider], prev) => {
    const [prevShow, prevProvider] = prev ?? []
    if (!show) {
      accountSearchAbort?.abort()
      return
    }
    // 弹窗重开 / provider 真正变化时重置回填状态（check_mode 变化不重置，
    // 避免 probe↔quota 切换时无谓地重拉列表）。
    if (show !== prevShow || provider !== prevProvider) {
      hydrationAttempted.clear()
      accountHydrationFailed.value = false
      pinnedAccount.value = null
    }
    void loadLinkedAccounts()
  },
  { immediate: true },
)

function selectProvider(provider: Provider) {
  if (form.provider === provider) return
  const previousProvider = form.provider
  const clearGrokEndpoint =
    previousProvider === PROVIDER_GROK && form.endpoint === DEFAULT_GROK_ENDPOINT
  const clearGrokModel =
    previousProvider === PROVIDER_GROK && form.primary_model === DEFAULT_GROK_MODEL
  const clearPrevDefaultEndpoint =
    !!PROVIDER_DEFAULT_ENDPOINTS[previousProvider] && form.endpoint === PROVIDER_DEFAULT_ENDPOINTS[previousProvider]
  form.provider = provider
  // 关联账号与平台绑定：切换 provider 时显式清空（这是唯一主动清空的入口）。
  form.account_id = null
  pinnedAccount.value = null
  accountHydrationFailed.value = false
  // antigravity 仅配额模式：切到它时强制 quota（checkModeOptions 同步禁用其余项）。
  if (provider === PROVIDER_ANTIGRAVITY && form.check_mode !== CHECK_MODE_QUOTA) {
    form.check_mode = CHECK_MODE_QUOTA
  }
  // 对称还原：从 antigravity 切走时撤掉强制 quota，否则编辑存量 antigravity
  // 监控换平台后仍停留在 quota（目标平台未必支持），update 会携带残留配置。
  // 同步清掉 quota 占位模型（loadFromMonitor 回填的 'quota'），否则切回
  // probe 后拿 'quota' 当探活模型（与离开 grok 清 DEFAULT_GROK_MODEL 同理）。
  if (previousProvider === PROVIDER_ANTIGRAVITY && form.check_mode === CHECK_MODE_QUOTA) {
    form.check_mode = CHECK_MODE_PROBE
    if (form.primary_model.trim() === 'quota') form.primary_model = ''
  }
  if (provider === PROVIDER_GROK) {
    if (!form.endpoint.trim()) form.endpoint = DEFAULT_GROK_ENDPOINT
    if (!form.primary_model.trim()) form.primary_model = DEFAULT_GROK_MODEL
    return
  }
  if (clearGrokEndpoint || clearPrevDefaultEndpoint) form.endpoint = ''
  if (clearGrokModel) form.primary_model = ''
  const defaultEndpoint = PROVIDER_DEFAULT_ENDPOINTS[provider]
  if (defaultEndpoint && !form.endpoint.trim()) form.endpoint = defaultEndpoint
}

// Clear api_key whenever provider changes to avoid cross-provider key mismatch.
// Editing mode loads api_key='' via loadFromMonitor and only sets it on user
// typing, so clearing on provider change is always a safe no-op until the user
// picks a new key.
// 同时清空 template_id（模板有 provider 归属，跨平台不通用）。
watch(() => form.provider, () => {
  if (suppressFormWatchers) return
  form.api_key = ''
  if (!supportsMonitorResponses(form.provider)) {
    form.api_mode = API_MODE_CHAT_COMPLETIONS
  }
  clearRequestSnapshot()
}, { flush: 'sync' })

watch(() => form.api_mode, () => {
  if (suppressFormWatchers) return
  if (supportsMonitorResponses(form.provider)) {
    clearRequestSnapshot()
  }
}, { flush: 'sync' })

function resetForm() {
  suppressFormWatchers = true
  form.name = ''
  form.provider = PROVIDER_ANTHROPIC
  form.api_mode = API_MODE_CHAT_COMPLETIONS
  form.check_mode = CHECK_MODE_PROBE
  form.account_id = null
  pinnedAccount.value = null
  accountHydrationFailed.value = false
  form.endpoint = ''
  form.api_key = ''
  form.primary_model = ''
  form.extra_models = []
  form.group_name = ''
  form.interval_seconds = systemDefaultInterval.value
  form.jitter_seconds = 0
  form.enabled = true
  form.virtual_enabled = false
  form.virtual_latency_min_ms = 1000
  form.virtual_latency_max_ms = 3000
  form.virtual_degraded_min_checks = 0
  form.virtual_degraded_max_checks = 0
  form.template_id = null
  form.extra_headers = {}
  form.body_override_mode = 'off'
  form.body_override = null
  suppressFormWatchers = false
}

function loadFromMonitor(m: ChannelMonitor) {
  suppressFormWatchers = true
  form.name = m.name
  form.provider = m.provider
  form.api_mode = normalizeAPIMode(m.api_mode)
  form.check_mode = m.check_mode || CHECK_MODE_PROBE
  form.account_id = m.account_id ?? null
  form.endpoint = m.endpoint
  form.api_key = ''
  form.primary_model = m.primary_model
  form.extra_models = [...(m.extra_models || [])]
  form.group_name = m.group_name || ''
  form.interval_seconds = m.interval_seconds || systemDefaultInterval.value
  form.jitter_seconds = m.jitter_seconds || 0
  form.enabled = m.enabled
  form.virtual_enabled = m.virtual_enabled ?? false
  form.virtual_latency_min_ms = m.virtual_latency_min_ms ?? 1000
  form.virtual_latency_max_ms = m.virtual_latency_max_ms ?? 3000
  form.virtual_degraded_min_checks = m.virtual_degraded_min_checks ?? 0
  form.virtual_degraded_max_checks = m.virtual_degraded_max_checks ?? 0
  form.template_id = m.template_id ?? null
  form.extra_headers = { ...(m.extra_headers || {}) }
  form.body_override_mode = m.body_override_mode || 'off'
  form.body_override = m.body_override === '******' ? '******' : m.body_override ? { ...m.body_override } : null
  suppressFormWatchers = false
}

// Re-sync form whenever the dialog is opened or the target monitor changes.
// 同时拉取模板列表（cache 过的话一次性返回）。
watch(
  () => [props.show, props.monitor] as const,
  ([show, m]) => {
    if (!show) return
    void loadTemplates()
    if (m) loadFromMonitor(m)
    else resetForm()
  },
  { immediate: true },
)

function useCurrentDomain() {
  form.endpoint = window.location.origin
}

async function openMyKeyPicker() {
  showKeyPicker.value = true
  if (myActiveKeys.value.length > 0) return
  myKeysLoading.value = true
  try {
    const [res, rates] = await Promise.all([
      keysAPI.list(1, 100, { status: 'active' }),
      userGroupsAPI.getUserGroupRates(),
    ])
    const items = res.items || []
    const now = Date.now()
    myActiveKeys.value = items.filter(k => {
      if (k.status !== 'active') return false
      if (!k.expires_at) return true
      return new Date(k.expires_at).getTime() > now
    })
    userGroupRates.value = rates
  } catch (err: unknown) {
    appStore.showError(extractApiErrorMessage(err, t('admin.channelMonitor.form.noActiveKey')))
  } finally {
    myKeysLoading.value = false
  }
}

function pickMyKey(k: ApiKey) {
  form.api_key = k.key
  showKeyPicker.value = false
}

function buildPayload(): CreateParams {
  return {
    name: form.name.trim(),
    provider: form.provider,
    api_mode: supportsMonitorResponses(form.provider) ? form.api_mode : API_MODE_CHAT_COMPLETIONS,
    check_mode: form.check_mode,
    account_id: usesQuotaMode.value ? form.account_id : null,
    endpoint: usesProbePart.value ? form.endpoint.trim() : '',
    api_key: usesProbePart.value ? form.api_key.trim() : '',
    primary_model: usesProbePart.value ? form.primary_model.trim() : 'quota',
    extra_models: usesProbePart.value ? form.extra_models : [],
    group_name: form.group_name.trim(),
    enabled: form.enabled,
    virtual_enabled: form.virtual_enabled,
    virtual_latency_min_ms: form.virtual_latency_min_ms,
    virtual_latency_max_ms: form.virtual_latency_max_ms,
    virtual_degraded_min_checks: form.virtual_degraded_min_checks,
    virtual_degraded_max_checks: form.virtual_degraded_max_checks,
    interval_seconds: form.interval_seconds,
    jitter_seconds: form.jitter_seconds || 0,
    template_id: usesProbePart.value ? form.template_id : null,
    extra_headers: form.extra_headers,
    body_override_mode: form.body_override_mode,
    body_override: form.body_override,
  }
}

async function handleSubmit() {
  if (submitting.value) return
  if (!form.name.trim()) {
    appStore.showError(t('admin.channelMonitor.nameRequired'))
    return
  }
  if (usesQuotaMode.value && form.account_id == null) {
    appStore.showError(t('admin.channelMonitor.linkedAccountRequired'))
    return
  }
  if (usesProbePart.value && !form.primary_model.trim()) {
    appStore.showError(t('admin.channelMonitor.primaryModelRequired'))
    return
  }
  if (!Number.isInteger(form.virtual_latency_min_ms) || !Number.isInteger(form.virtual_latency_max_ms) || form.virtual_latency_min_ms < 0 || form.virtual_latency_max_ms < form.virtual_latency_min_ms || form.virtual_latency_max_ms > 3600000) {
    appStore.showError(t('admin.channelMonitor.form.virtualLatencyInvalid'))
    return
  }
  const degradedRangeDisabled = form.virtual_degraded_min_checks === 0 && form.virtual_degraded_max_checks === 0
  if (!Number.isInteger(form.virtual_degraded_min_checks) || !Number.isInteger(form.virtual_degraded_max_checks) || (!degradedRangeDisabled && (form.virtual_degraded_min_checks < 1 || form.virtual_degraded_max_checks < form.virtual_degraded_min_checks || form.virtual_degraded_max_checks > 100000))) {
    appStore.showError(t('admin.channelMonitor.form.virtualDegradedInvalid'))
    return
  }

  submitting.value = true
  try {
    const target = editing.value
    if (target) {
      const { api_key, ...rest } = buildPayload()
      const req: UpdateParams = { ...rest }
      // Only send api_key if user typed a new value
      if (api_key) req.api_key = api_key
      // template_id=null 用 clear_template=true 明确告诉后端清空（pointer 语义）
      if (usesProbePart.value && form.template_id == null) {
        req.clear_template = true
        delete req.template_id
      }
      // account_id 同理：probe 模式不带账号，update 发 0 显式解绑存量关联
      // （后端 0=清空、null=不动）。仅 update——create 发 0 会落 &0 触发 FK 违约。
      if (!usesQuotaMode.value) req.account_id = 0
      // 没有账号查看权限：已关联的账号保持不变（不提交）
      else if (!canLinkAccount.value) delete req.account_id
      // 普通管理员：模板未改动时不提交 template_id（含请求头的模板只有超级管理员可以关联）
      if (adminAccess.isOperator && req.template_id != null && req.template_id === (target.template_id ?? null)) delete req.template_id
      if (!canSeeEndpoint.value) delete req.endpoint
      if (headersDropped.value) {
        req.extra_headers = Object.fromEntries(
          Object.entries(req.extra_headers || {}).filter(([, value]) => value !== MASKED_HEADER_VALUE),
        )
      }
      await adminAPI.channelMonitor.update(target.id, req)
      appStore.showSuccess(t('admin.channelMonitor.updateSuccess'))
    } else {
      await adminAPI.channelMonitor.create(buildPayload())
      appStore.showSuccess(t('admin.channelMonitor.createSuccess'))
    }
    emit('saved')
    emit('close')
  } catch (err: unknown) {
    appStore.showError(operatorAccountErrorMessage(err, t) || extractApiErrorMessage(err, t('common.error')))
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.mfd-req {
  color: var(--err-ink);
}
.mfd-warn {
  margin: 4px 0 0;
  color: var(--warn-ink);
  font-size: var(--fs-micro);
  line-height: 18px;
}
/* A choice among a few (check mode, provider, API mode): a quiet tile; the chosen one in the accent's soft fill and
   edge. The provider keeps its own mark (ProviderIcon); no tile is tinted by its provider. */
.mfd-opt {
  display: flex;
  min-height: 40px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 12px;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--line-strong);
  color: var(--ink-2);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
  text-align: left;
  cursor: pointer;
}
.mfd-opt:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.mfd-opt.is-on {
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--accent) 55%, var(--line-strong));
  color: var(--ink-1);
}
.mfd-opt:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.mfd-opt:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.mfd-opt--stack {
  display: block;
}
.mfd-opt--stack > span + span {
  color: var(--ink-3);
  font-weight: normal;
}
.mfd-adv {
  padding: 12px 14px;
  border: 1px solid var(--line);
  background: var(--surface-raised);
}
.mfd-adv__sum {
  color: var(--ink-1);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
  cursor: pointer;
}
</style>

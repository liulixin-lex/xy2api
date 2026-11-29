<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { opsAPI } from '@/api/admin/ops'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Select from '@/components/common/Select.vue'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import SettingsSection from '@/views/admin/settings/desk/SettingsSection.vue'
import SettingsRow from '@/views/admin/settings/desk/SettingsRow.vue'
import SettingsHint from '@/views/admin/settings/desk/SettingsHint.vue'
import FormIssueText from '@/components/admin/listDesk/FormIssueText.vue'
import { useFormIssues } from '@/composables/useFormIssues'
import '@/views/admin/settings/desk/desk.css'
import type { OpsAlertRuntimeSettings, EmailNotificationConfig, AlertSeverity, OpsAdvancedSettings, OpsMetricThresholds } from '../types'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { useAdminAccessStore } from '@/stores/adminAccess'

const { t } = useI18n()
const appStore = useAppStore()
// 普通管理员：邮件通知和高级设置只读，保存只提交预警运行设置和指标阈值
const { canManage } = useAdminPermission('ops')
const adminAccess = useAdminAccessStore()
const canEditSuperSections = computed(() => !adminAccess.isOperator)

const props = defineProps<{
  show: boolean
}>()

const emit = defineEmits<{
  close: []
  saved: []
}>()

const loading = ref(false)
const settingsLoaded = ref(false)
const saving = ref(false)

// 运行时设置
const runtimeSettings = ref<OpsAlertRuntimeSettings | null>(null)
// 邮件通知配置
const emailConfig = ref<EmailNotificationConfig | null>(null)
// 高级设置
const advancedSettings = ref<OpsAdvancedSettings | null>(null)
// 指标阈值配置
const metricThresholds = ref<OpsMetricThresholds>({
  sla_percent_min: 99.5,
  ttft_p99_ms_max: 500,
  request_error_rate_percent_max: 5,
  upstream_error_rate_percent_max: 5
})

// 加载所有配置
async function loadAllSettings() {
  settingsLoaded.value = false
  loading.value = true
  try {
    const [runtime, email, advanced, thresholds] = await Promise.all([
      opsAPI.getAlertRuntimeSettings(),
      opsAPI.getEmailNotificationConfig(),
      opsAPI.getAdvancedSettings(),
      opsAPI.getMetricThresholds()
    ])
    runtimeSettings.value = runtime
    emailConfig.value = email
    advancedSettings.value = advanced
    // 兼容旧 payload：后端未返回该字段时补默认值，保证表单可绑定
    if (advancedSettings.value && !advancedSettings.value.openai_account_quota_auto_pause) {
      advancedSettings.value.openai_account_quota_auto_pause = { default_threshold_5h: 0, default_threshold_7d: 0 }
    }
    // 如果后端返回了阈值，使用后端的值；否则保持默认值
    if (thresholds && Object.keys(thresholds).length > 0) {
        metricThresholds.value = {
          sla_percent_min: thresholds.sla_percent_min ?? 99.5,
          ttft_p99_ms_max: thresholds.ttft_p99_ms_max ?? 500,
          request_error_rate_percent_max: thresholds.request_error_rate_percent_max ?? 5,
          upstream_error_rate_percent_max: thresholds.upstream_error_rate_percent_max ?? 5
        }
    }
    settingsLoaded.value = true
  } catch (err: any) {
    console.error('[OpsSettingsDialog] Failed to load settings', err)
    appStore.showError(err?.response?.data?.detail || t('admin.ops.settings.loadFailed'))
  } finally {
    loading.value = false
  }
}

// 监听弹窗打开
watch(() => props.show, (show) => {
  if (show) {
    loadAllSettings()
  }
})

// 邮件输入
const alertRecipientInput = ref('')
const reportRecipientInput = ref('')

// 严重级别选项
const severityOptions: Array<{ value: AlertSeverity | ''; label: string }> = [
  { value: '', label: t('admin.ops.email.minSeverityAll') },
  { value: 'critical', label: t('common.critical') },
  { value: 'warning', label: t('common.warning') },
  { value: 'info', label: t('common.info') }
]

// 验证邮箱
function isValidEmailAddress(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

// 添加收件人
function addRecipient(target: 'alert' | 'report') {
  if (!emailConfig.value) return
  const raw = (target === 'alert' ? alertRecipientInput.value : reportRecipientInput.value).trim()
  if (!raw) return

  if (!isValidEmailAddress(raw)) {
    appStore.showError(t('common.invalidEmail'))
    return
  }

  const normalized = raw.toLowerCase()
  const list = target === 'alert' ? emailConfig.value.alert.recipients : emailConfig.value.report.recipients
  if (!list.includes(normalized)) {
    list.push(normalized)
  }
  if (target === 'alert') alertRecipientInput.value = ''
  else reportRecipientInput.value = ''
}

// 移除收件人
function removeRecipient(target: 'alert' | 'report', email: string) {
  if (!emailConfig.value) return
  const list = target === 'alert' ? emailConfig.value.alert.recipients : emailConfig.value.report.recipients
  const idx = list.indexOf(email)
  if (idx >= 0) list.splice(idx, 1)
}

// OpenAI 账号配额自动暂停：后端按 0~1 分数存储，UI 按百分比(0~100)展示
const quotaAutoPause5hPercent = computed<number | null>({
  get() {
    const v = advancedSettings.value?.openai_account_quota_auto_pause?.default_threshold_5h
    return v && v > 0 ? Math.round(v * 1000) / 10 : null
  },
  set(val) {
    if (!advancedSettings.value?.openai_account_quota_auto_pause) return
    advancedSettings.value.openai_account_quota_auto_pause.default_threshold_5h = val != null && val > 0 ? val / 100 : 0
  }
})
const quotaAutoPause7dPercent = computed<number | null>({
  get() {
    const v = advancedSettings.value?.openai_account_quota_auto_pause?.default_threshold_7d
    return v && v > 0 ? Math.round(v * 1000) / 10 : null
  },
  set(val) {
    if (!advancedSettings.value?.openai_account_quota_auto_pause) return
    advancedSettings.value.openai_account_quota_auto_pause.default_threshold_7d = val != null && val > 0 ? val / 100 : 0
  }
})

// 验证
const validation = computed(() => {
  const errors: string[] = []

  // 验证运行时设置
  if (runtimeSettings.value) {
    const evalSeconds = runtimeSettings.value.evaluation_interval_seconds
    if (!Number.isFinite(evalSeconds) || evalSeconds < 1 || evalSeconds > 86400) {
      errors.push(t('admin.ops.runtime.validation.evalIntervalRange'))
    }
  }

  // 邮件配置: 启用但无收件人时不阻断保存, 保存时会自动禁用

  // 验证高级设置
  if (advancedSettings.value) {
    const { error_log_retention_days, minute_metrics_retention_days, hourly_metrics_retention_days } = advancedSettings.value.data_retention
    if (error_log_retention_days < 0 || error_log_retention_days > 365) {
      errors.push(t('admin.ops.settings.validation.retentionDaysRange'))
    }
    if (minute_metrics_retention_days < 0 || minute_metrics_retention_days > 365) {
      errors.push(t('admin.ops.settings.validation.retentionDaysRange'))
    }
    if (hourly_metrics_retention_days < 0 || hourly_metrics_retention_days > 365) {
      errors.push(t('admin.ops.settings.validation.retentionDaysRange'))
    }

    const { default_threshold_5h, default_threshold_7d } = advancedSettings.value.openai_account_quota_auto_pause
    if (default_threshold_5h < 0 || default_threshold_5h > 1 || default_threshold_7d < 0 || default_threshold_7d > 1) {
      errors.push(t('admin.ops.settings.validation.openaiQuotaAutoPauseRange'))
    }
  }

  // 验证指标阈值
  if (metricThresholds.value.sla_percent_min != null && (metricThresholds.value.sla_percent_min < 0 || metricThresholds.value.sla_percent_min > 100)) {
    errors.push(t('admin.ops.settings.validation.slaMinPercentRange'))
  }
  if (metricThresholds.value.ttft_p99_ms_max != null && metricThresholds.value.ttft_p99_ms_max < 0) {
    errors.push(t('admin.ops.settings.validation.ttftP99MaxRange'))
  }
  if (metricThresholds.value.request_error_rate_percent_max != null && (metricThresholds.value.request_error_rate_percent_max < 0 || metricThresholds.value.request_error_rate_percent_max > 100)) {
    errors.push(t('admin.ops.settings.validation.requestErrorRateMaxRange'))
  }
  if (metricThresholds.value.upstream_error_rate_percent_max != null && (metricThresholds.value.upstream_error_rate_percent_max < 0 || metricThresholds.value.upstream_error_rate_percent_max > 100)) {
    errors.push(t('admin.ops.settings.validation.upstreamErrorRateMaxRange'))
  }

  return { valid: errors.length === 0, errors }
})

const formRef = ref<HTMLElement | null>(null)
const issues = useFormIssues({ root: () => formRef.value, fallback: (text) => appStore.showError(text) })
// Batch 3: each bad value is told on its own row (the same checks and messages as the list above), as it is typed.
const fieldErr = computed(() => {
  const out: Partial<Record<'eval' | 'quota' | 'sla' | 'ttft' | 'req' | 'up', string>> = {}
  const evalSeconds = runtimeSettings.value?.evaluation_interval_seconds
  if (runtimeSettings.value && (!Number.isFinite(evalSeconds) || (evalSeconds as number) < 1 || (evalSeconds as number) > 86400)) out.eval = t('admin.ops.runtime.validation.evalIntervalRange')
  const pause = advancedSettings.value?.openai_account_quota_auto_pause
  if (pause && (pause.default_threshold_5h < 0 || pause.default_threshold_5h > 1 || pause.default_threshold_7d < 0 || pause.default_threshold_7d > 1)) out.quota = t('admin.ops.settings.validation.openaiQuotaAutoPauseRange')
  const m = metricThresholds.value
  const outOf = (v: number | null | undefined, max?: number) => v != null && (v < 0 || (max !== undefined && v > max))
  if (outOf(m.sla_percent_min, 100)) out.sla = t('admin.ops.settings.validation.slaMinPercentRange')
  if (outOf(m.ttft_p99_ms_max)) out.ttft = t('admin.ops.settings.validation.ttftP99MaxRange')
  if (outOf(m.request_error_rate_percent_max, 100)) out.req = t('admin.ops.settings.validation.requestErrorRateMaxRange')
  if (outOf(m.upstream_error_rate_percent_max, 100)) out.up = t('admin.ops.settings.validation.upstreamErrorRateMaxRange')
  return out
})
type RetentionKey = 'error_log_retention_days' | 'minute_metrics_retention_days' | 'hourly_metrics_retention_days'
const retentionFields: Array<{ key: RetentionKey; label: string }> = [
  { key: 'error_log_retention_days', label: 'admin.ops.settings.errorLogRetentionDays' },
  { key: 'minute_metrics_retention_days', label: 'admin.ops.settings.minuteMetricsRetentionDays' },
  { key: 'hourly_metrics_retention_days', label: 'admin.ops.settings.hourlyMetricsRetentionDays' }
]
function retentionBad(key: RetentionKey) {
  const v = advancedSettings.value?.data_retention[key]
  return v !== undefined && (v < 0 || v > 365)
}
type IgnoreKey = 'ignore_count_tokens_errors' | 'ignore_context_canceled' | 'ignore_no_available_accounts' | 'ignore_insufficient_balance_errors'
const ignoreFields: Array<{ key: IgnoreKey; label: string; hint: string }> = [
  { key: 'ignore_count_tokens_errors', label: 'admin.ops.settings.ignoreCountTokensErrors', hint: 'admin.ops.settings.ignoreCountTokensErrorsHint' },
  { key: 'ignore_context_canceled', label: 'admin.ops.settings.ignoreContextCanceled', hint: 'admin.ops.settings.ignoreContextCanceledHint' },
  { key: 'ignore_no_available_accounts', label: 'admin.ops.settings.ignoreNoAvailableAccounts', hint: 'admin.ops.settings.ignoreNoAvailableAccountsHint' },
  { key: 'ignore_insufficient_balance_errors', label: 'admin.ops.settings.ignoreInsufficientBalanceErrors', hint: 'admin.ops.settings.ignoreInsufficientBalanceErrorsHint' }
]
const refreshOptions = computed(() => [
  { value: 15, label: t('admin.ops.settings.refreshInterval15s') },
  { value: 30, label: t('admin.ops.settings.refreshInterval30s') },
  { value: 60, label: t('admin.ops.settings.refreshInterval60s') }
])

// 保存所有配置
async function saveAllSettings() {
  if (loading.value || !settingsLoaded.value || saving.value) return
  if (!validation.value.valid) {
    // The first wrong row (from the top) takes the focus and its message; one with no row of its own is a toast.
    const err = fieldErr.value
    const bad = [
      ...(['eval', 'sla', 'ttft', 'req', 'up'] as const).filter((k) => err[k]).map((k) => [k, err[k]!] as const),
      ...retentionFields.filter((f) => retentionBad(f.key)).map((f) => [f.key, t('admin.ops.settings.validation.retentionDaysRange')] as const),
      ...(err.quota ? [['quota', err.quota] as const] : [])
    ][0]
    if (bad) return issues.fail(bad[0], bad[1])
    appStore.showError(validation.value.errors[0])
    return
  }

  saving.value = true
  try {
    // 无收件人时自动禁用邮件通知
    if (emailConfig.value && canEditSuperSections.value) {
      if (emailConfig.value.alert.enabled && emailConfig.value.alert.recipients.length === 0) {
        emailConfig.value.alert.enabled = false
      }
      if (emailConfig.value.report.enabled && emailConfig.value.report.recipients.length === 0) {
        emailConfig.value.report.enabled = false
      }
    }
    await Promise.all([
      runtimeSettings.value ? opsAPI.updateAlertRuntimeSettings(runtimeSettings.value) : Promise.resolve(),
      emailConfig.value && canEditSuperSections.value ? opsAPI.updateEmailNotificationConfig(emailConfig.value) : Promise.resolve(),
      advancedSettings.value && canEditSuperSections.value ? opsAPI.updateAdvancedSettings(advancedSettings.value) : Promise.resolve(),
      opsAPI.updateMetricThresholds(metricThresholds.value)
    ])
    appStore.showSuccess(t('admin.ops.settings.saveSuccess'))
    emit('saved')
    emit('close')
  } catch (err: any) {
    console.error('[OpsSettingsDialog] Failed to save settings', err)
    appStore.showError(err?.response?.data?.message || err?.response?.data?.detail || t('admin.ops.settings.saveFailed'))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <BaseDialog :show="show" :title="t('admin.ops.settings.title')" width="wide" @close="emit('close')">
    <div v-if="loading" class="ops-set__loading">{{ t('common.loading') }}</div>

    <!-- Batch 3: the settings desk's sections and rows (views/admin/settings/desk), flattened into the dialog: each
         section a block between hairlines, the label left and the control right, every description in ⓘ, a bad value
         told on its own row. -->
    <div v-else-if="runtimeSettings && emailConfig && advancedSettings" ref="formRef" class="ops-set" data-test="ops-settings-form">
      <SettingsSection :title="t('admin.ops.settings.dataCollection')">
        <SettingsRow data-field="eval" :label="t('admin.ops.settings.evaluationInterval')" :hint="t('admin.ops.settings.evaluationIntervalHint')" label-for="ops-set-eval">
          <input id="ops-set-eval" v-model.number="runtimeSettings.evaluation_interval_seconds" type="number" min="1" max="86400" class="input input--num w-40" :aria-invalid="fieldErr.eval ? 'true' : undefined" />
          <FormIssueText :issues="issues" field="eval" :text="fieldErr.eval" />
        </SettingsRow>
      </SettingsSection>

      <fieldset :disabled="!canEditSuperSections" class="ops-set__fs" data-test="ops-email-settings">
        <SettingsSection :title="t('admin.ops.settings.alertConfig')">
          <SettingsRow :label="t('admin.ops.settings.enableAlert')" control="switch">
            <UiSwitch v-model="emailConfig.alert.enabled" :aria-label="t('admin.ops.settings.enableAlert')" :disabled="!canEditSuperSections" />
          </SettingsRow>
          <div v-if="emailConfig.alert.enabled" class="set-nest">
            <SettingsRow :label="t('admin.ops.settings.alertRecipients')" :hint="t('admin.ops.settings.recipientsHint')" label-for="ops-set-alert-to">
              <div class="ops-set__add">
                <input id="ops-set-alert-to" v-model="alertRecipientInput" type="email" class="input" :placeholder="t('admin.ops.settings.emailPlaceholder')" @keydown.enter.prevent="addRecipient('alert')" />
                <UiButton variant="secondary" :label="t('common.add')" @click="addRecipient('alert')" />
              </div>
              <ul v-if="emailConfig.alert.recipients.length" class="set-tags">
                <li v-for="email in emailConfig.alert.recipients" :key="email" class="set-tag">
                  {{ email }}
                  <button type="button" :aria-label="`${t('common.remove')} ${email}`" @click="removeRecipient('alert', email)"><Icon name="x" size="xs" /></button>
                </li>
              </ul>
            </SettingsRow>
            <SettingsRow :label="t('admin.ops.settings.minSeverity')">
              <Select v-model="emailConfig.alert.min_severity" :options="severityOptions" class="ops-set__select" />
            </SettingsRow>
          </div>
        </SettingsSection>

        <SettingsSection :title="t('admin.ops.settings.reportConfig')">
          <SettingsRow :label="t('admin.ops.settings.enableReport')" control="switch">
            <UiSwitch v-model="emailConfig.report.enabled" :aria-label="t('admin.ops.settings.enableReport')" :disabled="!canEditSuperSections" />
          </SettingsRow>
          <div v-if="emailConfig.report.enabled" class="set-nest">
            <SettingsRow :label="t('admin.ops.settings.reportRecipients')" :hint="t('admin.ops.settings.recipientsHint')" label-for="ops-set-report-to">
              <div class="ops-set__add">
                <input id="ops-set-report-to" v-model="reportRecipientInput" type="email" class="input" :placeholder="t('admin.ops.settings.emailPlaceholder')" @keydown.enter.prevent="addRecipient('report')" />
                <UiButton variant="secondary" :label="t('common.add')" @click="addRecipient('report')" />
              </div>
              <ul v-if="emailConfig.report.recipients.length" class="set-tags">
                <li v-for="email in emailConfig.report.recipients" :key="email" class="set-tag">
                  {{ email }}
                  <button type="button" :aria-label="`${t('common.remove')} ${email}`" @click="removeRecipient('report', email)"><Icon name="x" size="xs" /></button>
                </li>
              </ul>
            </SettingsRow>
            <SettingsRow :label="t('admin.ops.settings.dailySummary')">
              <div class="ops-set__pair">
                <UiSwitch v-model="emailConfig.report.daily_summary_enabled" :aria-label="t('admin.ops.settings.dailySummary')" :disabled="!canEditSuperSections" />
                <input v-if="emailConfig.report.daily_summary_enabled" v-model="emailConfig.report.daily_summary_schedule" type="text" class="input input--num ops-set__cron" placeholder="0 9 * * *" :aria-label="t('admin.ops.settings.dailySummary')" />
              </div>
            </SettingsRow>
            <SettingsRow :label="t('admin.ops.settings.weeklySummary')">
              <div class="ops-set__pair">
                <UiSwitch v-model="emailConfig.report.weekly_summary_enabled" :aria-label="t('admin.ops.settings.weeklySummary')" :disabled="!canEditSuperSections" />
                <input v-if="emailConfig.report.weekly_summary_enabled" v-model="emailConfig.report.weekly_summary_schedule" type="text" class="input input--num ops-set__cron" placeholder="0 9 * * 1" :aria-label="t('admin.ops.settings.weeklySummary')" />
              </div>
            </SettingsRow>
          </div>
        </SettingsSection>
      </fieldset>

      <SettingsSection :title="t('admin.ops.settings.metricThresholds')" :hint="t('admin.ops.settings.metricThresholdsHint')">
        <SettingsRow data-field="sla" :label="t('admin.ops.settings.slaMinPercent')" :hint="t('admin.ops.settings.slaMinPercentHint')" label-for="ops-set-sla">
          <input id="ops-set-sla" v-model.number="metricThresholds.sla_percent_min" type="number" min="0" max="100" step="0.1" class="input input--num w-40" :aria-invalid="fieldErr.sla ? 'true' : undefined" />
          <FormIssueText :issues="issues" field="sla" :text="fieldErr.sla" />
        </SettingsRow>
        <SettingsRow data-field="ttft" :label="t('admin.ops.settings.ttftP99MaxMs')" :hint="t('admin.ops.settings.ttftP99MaxMsHint')" label-for="ops-set-ttft">
          <input id="ops-set-ttft" v-model.number="metricThresholds.ttft_p99_ms_max" type="number" min="0" step="50" class="input input--num w-40" :aria-invalid="fieldErr.ttft ? 'true' : undefined" />
          <FormIssueText :issues="issues" field="ttft" :text="fieldErr.ttft" />
        </SettingsRow>
        <SettingsRow data-field="req" :label="t('admin.ops.settings.requestErrorRateMaxPercent')" :hint="t('admin.ops.settings.requestErrorRateMaxPercentHint')" label-for="ops-set-req">
          <input id="ops-set-req" v-model.number="metricThresholds.request_error_rate_percent_max" type="number" min="0" max="100" step="0.1" class="input input--num w-40" :aria-invalid="fieldErr.req ? 'true' : undefined" />
          <FormIssueText :issues="issues" field="req" :text="fieldErr.req" />
        </SettingsRow>
        <SettingsRow data-field="up" :label="t('admin.ops.settings.upstreamErrorRateMaxPercent')" :hint="t('admin.ops.settings.upstreamErrorRateMaxPercentHint')" label-for="ops-set-up">
          <input id="ops-set-up" v-model.number="metricThresholds.upstream_error_rate_percent_max" type="number" min="0" max="100" step="0.1" class="input input--num w-40" :aria-invalid="fieldErr.up ? 'true' : undefined" />
          <FormIssueText :issues="issues" field="up" :text="fieldErr.up" />
        </SettingsRow>
      </SettingsSection>

      <fieldset :disabled="!canEditSuperSections" class="ops-set__fs" data-test="ops-advanced-settings">
        <SettingsSection :title="t('admin.ops.settings.advancedSettings')">
          <div class="set-sub"><h3 class="set-sub__title">{{ t('admin.ops.settings.dataRetention') }}<SettingsHint :text="t('admin.ops.settings.retentionDaysHint')" /></h3></div>
          <SettingsRow :label="t('admin.ops.settings.enableCleanup')" control="switch">
            <UiSwitch v-model="advancedSettings.data_retention.cleanup_enabled" :aria-label="t('admin.ops.settings.enableCleanup')" :disabled="!canEditSuperSections" />
          </SettingsRow>
          <div v-if="advancedSettings.data_retention.cleanup_enabled" class="set-nest">
            <SettingsRow :label="t('admin.ops.settings.cleanupSchedule')" :hint="t('admin.ops.settings.cleanupScheduleHint')" label-for="ops-set-cron">
              <input id="ops-set-cron" v-model="advancedSettings.data_retention.cleanup_schedule" type="text" class="input input--num ops-set__cron" placeholder="0 2 * * *" />
            </SettingsRow>
          </div>
          <SettingsRow v-for="f in retentionFields" :key="f.key" :data-field="f.key" :label="t(f.label)" :label-for="`ops-set-${f.key}`">
            <input :id="`ops-set-${f.key}`" v-model.number="advancedSettings.data_retention[f.key]" type="number" min="0" max="365" class="input input--num w-32" :aria-invalid="retentionBad(f.key) ? 'true' : undefined" />
            <FormIssueText :issues="issues" :field="f.key" :text="retentionBad(f.key) ? t('admin.ops.settings.validation.retentionDaysRange') : ''" />
          </SettingsRow>

          <div class="set-sub"><h3 class="set-sub__title">{{ t('admin.ops.settings.aggregation') }}</h3></div>
          <SettingsRow :label="t('admin.ops.settings.enableAggregation')" :hint="t('admin.ops.settings.aggregationHint')" control="switch">
            <UiSwitch v-model="advancedSettings.aggregation.aggregation_enabled" :aria-label="t('admin.ops.settings.enableAggregation')" :disabled="!canEditSuperSections" />
          </SettingsRow>

          <div class="set-sub">
            <h3 class="set-sub__title">{{ t('admin.ops.settings.openaiQuotaAutoPause') }}<SettingsHint :text="`${t('admin.ops.settings.openaiQuotaAutoPauseHint')}\n${t('admin.ops.settings.openaiQuotaAutoPauseThresholdHint')}`" /></h3>
          </div>
          <SettingsRow :label="t('admin.ops.settings.openaiQuotaAutoPauseDefault5h')" label-for="ops-set-q5h">
            <input id="ops-set-q5h" v-model.number="quotaAutoPause5hPercent" type="number" min="0" max="100" step="0.1" class="input input--num w-32" data-testid="ops-quota-auto-pause-5h" :aria-invalid="fieldErr.quota ? 'true' : undefined" />
          </SettingsRow>
          <SettingsRow data-field="quota" :label="t('admin.ops.settings.openaiQuotaAutoPauseDefault7d')" label-for="ops-set-q7d">
            <input id="ops-set-q7d" v-model.number="quotaAutoPause7dPercent" type="number" min="0" max="100" step="0.1" class="input input--num w-32" data-testid="ops-quota-auto-pause-7d" :aria-invalid="fieldErr.quota ? 'true' : undefined" />
            <FormIssueText :issues="issues" field="quota" :text="fieldErr.quota" />
          </SettingsRow>

          <div class="set-sub"><h3 class="set-sub__title">{{ t('admin.ops.settings.errorFiltering') }}</h3></div>
          <SettingsRow v-for="f in ignoreFields" :key="f.key" :label="t(f.label)" :hint="t(f.hint)" control="switch">
            <UiSwitch v-model="advancedSettings[f.key]" :aria-label="t(f.label)" :disabled="!canEditSuperSections" />
          </SettingsRow>

          <div class="set-sub"><h3 class="set-sub__title">{{ t('admin.ops.settings.autoRefresh') }}</h3></div>
          <SettingsRow :label="t('admin.ops.settings.enableAutoRefresh')" :hint="t('admin.ops.settings.enableAutoRefreshHint')" control="switch">
            <UiSwitch v-model="advancedSettings.auto_refresh_enabled" :aria-label="t('admin.ops.settings.enableAutoRefresh')" :disabled="!canEditSuperSections" />
          </SettingsRow>
          <div v-if="advancedSettings.auto_refresh_enabled" class="set-nest">
            <SettingsRow :label="t('admin.ops.settings.refreshInterval')">
              <Select v-model="advancedSettings.auto_refresh_interval_seconds" :options="refreshOptions" class="ops-set__select" />
            </SettingsRow>
          </div>

          <div class="set-sub"><h3 class="set-sub__title">{{ t('admin.ops.settings.dashboardCards') }}</h3></div>
          <SettingsRow :label="t('admin.ops.settings.displayAlertEvents')" :hint="t('admin.ops.settings.displayAlertEventsHint')" control="switch">
            <UiSwitch v-model="advancedSettings.display_alert_events" :aria-label="t('admin.ops.settings.displayAlertEvents')" :disabled="!canEditSuperSections" />
          </SettingsRow>
          <SettingsRow :label="t('admin.ops.settings.displayOpenAITokenStats')" :hint="t('admin.ops.settings.displayOpenAITokenStatsHint')" control="switch">
            <UiSwitch v-model="advancedSettings.display_openai_token_stats" :aria-label="t('admin.ops.settings.displayOpenAITokenStats')" :disabled="!canEditSuperSections" />
          </SettingsRow>
        </SettingsSection>
      </fieldset>
    </div>

    <template #footer>
      <UiButton variant="secondary" :label="t('common.cancel')" @click="emit('close')" />
      <UiButton v-if="canManage" variant="primary" :loading="saving" :disabled="loading || !settingsLoaded || saving || !validation.valid" :label="saving ? t('common.saving') : t('common.save')" data-test="ops-settings-save" @click="saveAllSettings" />
    </template>
  </BaseDialog>
</template>

<style scoped>
.ops-set__loading {
  padding: 40px 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
  text-align: center;
}
/* The desk's sections are papers on a page; in the dialog they are its blocks, divided by a hairline. */
.ops-set :deep(.set-sec) {
  --set-k-w: 200px;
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
.ops-set :deep(.set-sec + .set-sec),
.ops-set__fs + :deep(.set-sec),
.ops-set :deep(.set-sec) + .ops-set__fs,
.ops-set__fs + .ops-set__fs {
  margin-top: 4px;
  border-top: 1px solid var(--line);
}
.ops-set__fs {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.ops-set__fs :deep(.set-sec + .set-sec) {
  border-top: 1px solid var(--line);
}
.ops-set__add {
  display: flex;
  max-width: 520px;
  gap: 8px;
}
.ops-set__add > .input {
  flex: 1;
  min-width: 0;
}
.ops-set__pair {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.ops-set__cron {
  width: 180px;
}
.ops-set__select {
  max-width: 320px;
}
</style>

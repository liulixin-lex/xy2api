<template>
  <UiDrawer
    :swap-key="tab"
    :open="open"
    :title="code?.code ?? ''"
    :width="480"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #sub>
      <span v-if="code" class="ld-muted"><span class="cd-kind cd-kind--text" :data-cat="redeemTypeHue(code.type)">{{ t('admin.redeem.types.' + code.type) }}</span><span class="ld-sep">·</span><span class="ld-num">#{{ code.id }}</span></span>
    </template>
    <template v-if="code" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 3" data-test="redeem-drawer-head">
        <div>
          <dt>{{ t('admin.redeem.columns.value') }}</dt>
          <dd class="num">{{ valueText }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.redeem.columns.status') }}</dt>
          <dd>
            <span class="ld-state" :class="{ 'is-quiet': code.status === 'unused' || code.status === 'used' }"><StatusDot :tone="tone" />{{ t('admin.redeem.status.' + code.status) }}</span>
          </dd>
        </div>
        <div>
          <dt>{{ t('admin.redeem.columns.expiresAt') }}</dt>
          <dd class="num" :class="{ 'ld-err': code.status === 'expired' }">{{ code.expires_at ? formatListDateTime(code.expires_at) : t('admin.redeem.neverExpires') }}</dd>
        </div>
      </dl>
      <p v-if="code.notes" class="ld-dnote">{{ code.notes }}</p>
    </template>
    <template v-if="canEdit" #tabs>
      <UiSegmented :model-value="tab" size="sm" :options="tabOptions" :aria-label="t('admin.redeem.title')" data-test="redeem-drawer-tabs" @update:model-value="emit('update:tab', $event)" />
    </template>

    <template v-if="code">
      <div v-if="tab === 'overview' || !canEdit" data-test="redeem-drawer-overview">
        <section class="dsec">
          <dl class="ld-kv">
            <dt>{{ t('admin.redeem.columns.type') }}</dt>
            <dd><span class="cd-kind" :data-cat="redeemTypeHue(code.type)">{{ t('admin.redeem.types.' + code.type) }}</span></dd>
            <template v-if="code.type === 'subscription'">
              <dt>{{ t('admin.redeemDesk.group') }}</dt>
              <dd>{{ code.group?.name || '—' }}</dd>
              <dt>{{ t('admin.redeemDesk.validity') }}</dt>
              <dd class="num">{{ code.validity_days || 30 }} {{ t('admin.redeem.days') }}</dd>
            </template>
            <dt>{{ t('admin.redeem.columns.usedBy') }}</dt>
            <dd>{{ code.user?.email || (code.used_by ? t('admin.redeem.userPrefix', { id: code.used_by }) : '—') }}</dd>
            <dt>{{ t('admin.redeem.columns.usedAt') }}</dt>
            <dd class="num">{{ code.used_at ? formatListDateTime(code.used_at) : '—' }}</dd>
            <dt>{{ t('admin.redeemDesk.createdAt') }}</dt>
            <dd class="num">{{ formatListDateTime(code.created_at) }}</dd>
            <template v-if="code.updated_at">
              <dt>{{ t('admin.redeemDesk.updatedAt') }}</dt>
              <dd class="num">{{ formatListDateTime(code.updated_at) }}</dd>
            </template>
          </dl>
        </section>
        <div class="ld-dacts">
          <button type="button" class="btn btn--secondary btn--sm" data-test="redeem-drawer-copy" @click="emit('copy', code.code)">
            <Icon name="copy" size="sm" />{{ t('admin.redeem.copyCode') }}
          </button>
          <button v-if="canDelete && code.status === 'unused'" type="button" class="btn btn--ghost btn--sm cd-btn-danger" data-test="redeem-drawer-delete" @click="emit('delete', code)">
            <Icon name="trash" size="sm" />{{ t('common.delete') }}
          </button>
        </div>
      </div>

      <form v-else :key="`e${code.id}`" ref="formRef" class="ld-form" novalidate data-test="redeem-drawer-edit" @submit.prevent="save">
        <fieldset class="ld-form__g">
          <legend class="ld-form__lg">{{ t('admin.redeemDesk.editTitle') }}</legend>
          <template v-if="!usedCode">
            <div class="ld-form__row">
              <span class="ld-form__k">{{ t('admin.redeem.columns.status') }}</span>
              <Select v-model="form.status" class="ld-form__in" :options="statusOptions" :aria-label="t('admin.redeem.columns.status')" data-test="redeem-edit-status" />
            </div>
            <div class="ld-form__row">
              <span class="ld-form__k">{{ t('admin.redeemDesk.expiresMode') }}</span>
              <UiSegmented :model-value="form.expiresMode" size="sm" :options="expiryOptions" :aria-label="t('admin.redeemDesk.expiresMode')" data-test="redeem-edit-expiry-mode" @update:model-value="form.expiresMode = $event as 'never' | 'at'" />
            </div>
          </template>
          <label v-if="!usedCode && form.expiresMode === 'at'" class="ld-form__row" data-field="expires">
            <span class="ld-form__k">{{ t('admin.redeem.columns.expiresAt') }}</span>
            <input v-model="form.expiresAt" type="datetime-local" class="input ld-form__in" :aria-invalid="issues.is('expires') ? 'true' : undefined" data-test="redeem-edit-expires" />
            <FormIssueText :issues="issues" field="expires" />
          </label>
          <label class="ld-form__row">
            <span class="ld-form__k">{{ t('admin.redeemDesk.notes') }}</span>
            <textarea v-model="form.notes" class="input ld-form__in ld-form__ta" rows="3" :placeholder="t('admin.redeem.batchNotesPlaceholder')" data-test="redeem-edit-notes"></textarea>
          </label>
          <div v-if="!usedCode && code.type === 'subscription'" class="ld-form__row">
            <span class="ld-form__k">{{ t('admin.redeemDesk.group') }}</span>
            <Select v-model="form.groupId" class="ld-form__in" :options="groupOptions" :placeholder="t('admin.redeem.selectGroupPlaceholder')" :aria-label="t('admin.redeemDesk.group')" data-test="redeem-edit-group" />
          </div>
        </fieldset>
        <div class="ld-form__acts">
          <span class="ld-form__msg" :class="msgTone ? `is-${msgTone}` : ''" aria-live="polite" data-test="redeem-edit-msg">{{ message }}</span>
          <button type="button" class="btn btn--ghost btn--sm" :disabled="saving || !dirty" @click="reset">{{ t('admin.commerceDesk.revert') }}</button>
          <button type="submit" class="btn btn--primary btn--sm" :disabled="saving || !dirty" data-test="redeem-edit-save">{{ t('common.save') }}</button>
        </div>
      </form>
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * A redeem code's drawer (batch 3 page guide §1): opened from a row, which stays marked; previous / next (K / J) walk
 * the page's rows. The head reads the value, the status and the expiry, then the notes. The overview lists the code's
 * facts (the group and the days of a subscription code, who used it and when, created, updated) with copy and delete;
 * the edit tab changes the status, the expiry, the notes and a subscription code's group through the batch update of
 * this one code, sending only what changed. A used code keeps only its notes editable: the server refuses a status,
 * expiry or group change on it. What a save sent becomes the saved state; an edit made while it ran stays unsaved.
 */
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import type { BatchUpdateRedeemCodeFields, RedeemCode } from '@/types'
import type { SegmentedOption } from '@/components/ui/types'
import Select from '@/components/common/Select.vue'
import StatusDot, { type StatusDotTone } from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import FormIssueText from '@/components/desk/list/FormIssueText.vue'
import { useFormIssues } from '@/composables/useFormIssues'
import { stampTime } from '@/components/layout/shellBar'
import { formatListDateTime, parseDateTimeLocalInput } from '@/utils/format'
import { extractApiErrorMessage } from '@/utils/apiError'
import type { RedeemDrawerTab, RedeemGroupOption } from './redeemDrawer'
import { redeemTypeHue } from '@/components/admin/commerceDesk/cdKinds'
import '@/components/admin/commerceDesk/commerceDesk.css'

const props = defineProps<{
  open: boolean
  tab: RedeemDrawerTab
  code: RedeemCode | null
  /** The page's row ids in their order (previous / next) */
  ids: number[]
  groups: RedeemGroupOption[]
  canEdit: boolean
  canDelete: boolean
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  'update:tab': [tab: RedeemDrawerTab]
  navigate: [id: number]
  saved: []
  copy: [code: string]
  delete: [code: RedeemCode]
}>()
const { t } = useI18n()

const tabOptions = computed(() => (['overview', 'edit'] as const).map((value) => ({ value, label: t(`admin.commerceDesk.tabs.${value}`) })))
const index = computed(() => (props.code ? props.ids.indexOf(props.code.id) : -1))
const go = (step: number) => {
  const next = props.ids[index.value + step]
  if (next !== undefined) emit('navigate', next)
}

const tone = computed<StatusDotTone>(() => {
  const status = props.code?.status
  return status === 'unused' ? 'ok' : status === 'used' ? 'observe' : status === 'expired' ? 'back' : 'off'
})
const valueText = computed(() => {
  const code = props.code
  if (!code) return ''
  if (code.type === 'balance') return `$${code.value.toFixed(2)}`
  if (code.type === 'subscription') return `${code.validity_days || 30} ${t('admin.redeem.days')}`
  if (code.type === 'invitation') return '—'
  return String(code.value)
})

/** A used code: the server takes only its notes (a status, expiry or group change fails the whole update). */
const usedCode = computed(() => props.code?.status === 'used')
const statusOptions = computed(() => {
  const options = [
    { value: 'unused', label: t('admin.redeem.status.unused') },
    { value: 'disabled', label: t('admin.redeem.status.disabled') }
  ]
  // An expired code shows its own status; choosing another changes it as the batch update does.
  const own = props.code?.status
  if (own && own !== 'unused' && own !== 'disabled') options.unshift({ value: own, label: t('admin.redeem.status.' + own) })
  return options
})
const expiryOptions = computed<SegmentedOption<'never' | 'at'>[]>(() => [
  { value: 'never', label: t('admin.redeem.neverExpires') },
  { value: 'at', label: t('admin.redeemDesk.customAt') }
])
const groupOptions = computed(() => [{ value: null, label: t('admin.redeem.clearGroup') }, ...props.groups])

const pad = (value: number) => String(value).padStart(2, '0')
const toLocalInput = (iso: string) => {
  const date = new Date(iso)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
const initial = () => ({
  status: props.code?.status ?? 'unused',
  expiresMode: (props.code?.expires_at ? 'at' : 'never') as 'never' | 'at',
  expiresAt: props.code?.expires_at ? toLocalInput(props.code.expires_at) : toLocalInput(new Date(Date.now() + 86400000).toISOString()),
  notes: props.code?.notes ?? '',
  groupId: (props.code?.group_id ?? null) as number | null
})
const form = reactive(initial())
const base = ref(initial())
const saving = ref(false)
const message = ref('')
const msgTone = ref<'' | 'ok' | 'err'>('')
const formRef = ref<HTMLFormElement | null>(null)
// A field told wrong on its row; were the row not on screen, on the actions' line.
const issues = useFormIssues({ root: () => formRef.value, fallback: (text) => ((msgTone.value = 'err'), (message.value = text)) })

const dirty = computed(() => (Object.keys(base.value) as (keyof ReturnType<typeof initial>)[]).some((key) => form[key] !== base.value[key]))
const reset = () => {
  Object.assign(form, base.value)
  issues.clear()
  message.value = ''
  msgTone.value = ''
}
watch(
  () => props.code?.id,
  () => {
    base.value = initial()
    reset()
  }
)

const save = async () => {
  const code = props.code
  if (!code || !dirty.value) return
  // What this save sends: the form as it is now. The saved state becomes this, not the form when the answer comes.
  const sent = { ...form }
  const fields: BatchUpdateRedeemCodeFields = {}
  if (!usedCode.value) {
    if (sent.status !== base.value.status) fields.status = sent.status as 'unused' | 'disabled'
    if (sent.expiresMode !== base.value.expiresMode || (sent.expiresMode === 'at' && sent.expiresAt !== base.value.expiresAt)) {
      if (sent.expiresMode === 'never') fields.expires_at = null
      else {
        const at = parseDateTimeLocalInput(sent.expiresAt)
        if (at === null) return issues.fail('expires', t('admin.redeem.expiryDateRequired'))
        fields.expires_at = new Date(at * 1000).toISOString()
      }
    }
    if (sent.groupId !== base.value.groupId) fields.group_id = sent.groupId == null ? null : Number(sent.groupId)
  }
  if (sent.notes !== base.value.notes) fields.notes = sent.notes
  saving.value = true
  message.value = ''
  try {
    await adminAPI.redeem.batchUpdate([code.id], fields)
    base.value = usedCode.value ? { ...base.value, notes: sent.notes } : sent
    message.value = t('admin.commerceDesk.saved', { time: stampTime(new Date()) })
    msgTone.value = 'ok'
    emit('saved')
  } catch (error) {
    message.value = extractApiErrorMessage(error, t('admin.redeem.failedToBatchUpdate'))
    msgTone.value = 'err'
  } finally {
    saving.value = false
  }
}
</script>

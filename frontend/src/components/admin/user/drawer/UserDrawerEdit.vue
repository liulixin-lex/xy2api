<template>
  <form ref="formRef" class="ld-form" novalidate data-test="user-drawer-edit" @submit.prevent="save">
    <fieldset class="ld-form__g">
      <legend class="ld-form__lg">{{ t('admin.usersDesk.drawer.basics') }}</legend>
      <label class="ld-form__row">
        <span class="ld-form__k">{{ t('admin.users.username') }}</span>
        <input v-model="form.username" class="input ld-form__in" name="username" :disabled="!canEdit" data-test="edit-username" />
      </label>
      <label class="ld-form__row">
        <span class="ld-form__k">{{ t('admin.users.notes') }}</span>
        <textarea v-model="form.notes" class="input ld-form__in ld-form__ta" rows="3" name="notes" :disabled="!canEdit" data-test="edit-notes"></textarea>
      </label>
      <div v-if="canToggle" class="ld-form__row">
        <span class="ld-form__k">{{ t('admin.users.columns.status') }}</span>
        <UiSwitch v-model="form.active" size="sm" :label="form.active ? t('common.active') : t('admin.users.disabled')" :aria-label="t('admin.users.columns.status')" data-test="edit-status" />
      </div>
    </fieldset>
    <fieldset class="ld-form__g">
      <legend class="ld-form__lg">{{ t('admin.usersDesk.drawer.limits') }}</legend>
      <label class="ld-form__row" data-field="concurrency">
        <span class="ld-form__k">{{ t('admin.users.columns.concurrency') }}</span>
        <input v-model.number="form.concurrency" class="input ld-form__num num" :aria-invalid="issues.is('concurrency') ? 'true' : undefined" type="number" min="0" step="1" name="concurrency" :disabled="!canEdit" data-test="edit-concurrency" />
        <FormIssueText :issues="issues" field="concurrency" />
      </label>
      <label class="ld-form__row" data-field="rpm">
        <span class="ld-form__k">{{ t('admin.usersDesk.drawer.rpm') }}</span>
        <input v-model.number="form.rpm" class="input ld-form__num num" :aria-invalid="issues.is('rpm') ? 'true' : undefined" type="number" min="0" step="1" name="rpm_limit" :placeholder="t('admin.usersDesk.drawer.unlimited')" :disabled="!canEdit" data-test="edit-rpm" />
        <FormIssueText :issues="issues" field="rpm" />
      </label>
    </fieldset>
    <div class="ld-form__acts">
      <span class="ld-form__msg" :class="msgTone ? `is-${msgTone}` : ''" aria-live="polite">{{ message }}</span>
      <button v-if="canEdit" type="button" class="btn btn--ghost btn--sm" data-test="edit-full" @click="emit('full-edit')">{{ t('admin.usersDesk.drawer.fullEdit') }}</button>
      <button type="button" class="btn btn--ghost btn--sm" :disabled="saving || !dirty" @click="reset">{{ t('admin.usersDesk.drawer.revert') }}</button>
      <button type="submit" class="btn btn--primary btn--sm" :disabled="saving || !dirty || !(canEdit || canToggle)" data-test="edit-save">{{ t('common.save') }}</button>
    </div>
    <TotpStepUpDialog :controller="stepUp" />
  </form>
</template>

<script setup lang="ts">
/**
 * The user drawer's quick edit: the user name, the notes and (for those who may) the status; the concurrency and the
 * RPM limit. Only the fields that changed are sent (PUT /admin/users/{id}), through the same TOTP step-up as the full
 * editor; the full editor ("完整编辑") keeps the address, the password, the role, the operator permissions and the
 * custom attributes. A bad number is told on its own row.
 */
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import TotpStepUpDialog from '@/components/auth/TotpStepUpDialog.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import FormIssueText from '@/components/admin/listDesk/FormIssueText.vue'
import { useFormIssues } from '@/composables/useFormIssues'
import { isStepUpBlocked, isStepUpCancelled, stepUpBlockReason, useStepUp } from '@/composables/useStepUp'
import { stampTime } from '@/components/layout/shellBar'
import type { AdminUser } from '@/types'
import { extractApiErrorMessage } from '@/utils/apiError'

const props = defineProps<{ user: AdminUser; canEdit: boolean; canToggle: boolean }>()
const emit = defineEmits<{ saved: [patch: Partial<AdminUser> & { id: number }]; 'full-edit': [] }>()
const { t } = useI18n()
const stepUp = useStepUp()

const initial = () => ({
  username: props.user.username ?? '',
  notes: props.user.notes ?? '',
  active: props.user.status === 'active',
  concurrency: props.user.concurrency ?? 0,
  // No limit (0) reads as the empty field with its "no limit" hint.
  rpm: (props.user.rpm_limit || null) as number | null
})
const form = reactive(initial())
const base = ref(initial())
const saving = ref(false)
const message = ref('')
const msgTone = ref<'' | 'ok' | 'err'>('')
const formRef = ref<HTMLFormElement | null>(null)
// A bad number is told on its row; were the row not on screen, on the actions' line.
const issues = useFormIssues({ root: () => formRef.value, fallback: (text) => ((msgTone.value = 'err'), (message.value = text)) })

const dirty = computed(() => (Object.keys(base.value) as (keyof ReturnType<typeof initial>)[]).some((key) => form[key] !== base.value[key]))
const reset = () => {
  Object.assign(form, base.value)
  issues.clear()
  message.value = ''
}
// Another user (previous / next) is a new component (keyed); the same user's live row changing under an unchanged form
// refreshes what it started from.
watch(() => props.user, () => {
  if (dirty.value) return
  base.value = initial()
  Object.assign(form, base.value)
})

const save = async () => {
  issues.clear()
  // What this save sends: the form as it is now. The saved state becomes this, not the form when the answer comes.
  const sent = { ...form }
  const wholeAtLeastZero = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0
  if (!wholeAtLeastZero(sent.concurrency)) return issues.fail('concurrency', t('admin.users.concurrencyNonNegative'))
  if (!wholeAtLeastZero(sent.rpm === null || (sent.rpm as unknown) === '' ? 0 : sent.rpm)) return issues.fail('rpm', t('admin.usersDesk.drawer.rpmInvalid'))
  const payload: Record<string, unknown> = {}
  if (props.canEdit) {
    if (sent.username !== base.value.username) payload.username = sent.username
    if (sent.notes !== base.value.notes) payload.notes = sent.notes
    if (sent.concurrency !== base.value.concurrency) payload.concurrency = sent.concurrency
    if ((Number(sent.rpm) || 0) !== (base.value.rpm ?? 0)) payload.rpm_limit = Number(sent.rpm) || 0
  }
  if (props.canToggle && sent.active !== base.value.active) payload.status = sent.active ? 'active' : 'disabled'
  if (!Object.keys(payload).length) return
  saving.value = true
  message.value = ''
  try {
    const updated = await stepUp.run(() => adminAPI.users.update(props.user.id, payload))
    // The update's answer has no list-only fields (current concurrency, subscriptions): only what was edited goes back.
    const patch: Partial<AdminUser> & { id: number } = { id: props.user.id }
    for (const key of Object.keys(payload) as (keyof AdminUser)[]) (patch as Record<string, unknown>)[key] = (updated as AdminUser)?.[key] ?? payload[key]
    base.value = sent
    msgTone.value = 'ok'
    message.value = t('admin.usersDesk.drawer.saved', { time: stampTime(new Date()) })
    emit('saved', patch)
  } catch (error) {
    if (isStepUpCancelled(error)) return
    msgTone.value = 'err'
    message.value = isStepUpBlocked(error)
      ? stepUpBlockReason(error) === 'STEP_UP_ADMIN_API_KEY_FORBIDDEN' ? t('stepUp.adminApiKeyForbidden') : t('stepUp.notEnabled')
      : extractApiErrorMessage(error, t('admin.users.failedToUpdate'))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <form ref="formRef" class="ld-form" novalidate data-test="proxy-drawer-edit" @submit.prevent="save">
    <fieldset class="ld-form__g">
      <label class="ld-form__row" data-field="name">
        <span class="ld-form__k">{{ t('admin.proxies.name') }}</span>
        <input v-model="form.name" class="input ld-form__in" :aria-invalid="issues.is('name') ? 'true' : undefined" name="name" required data-test="proxy-edit-name" />
        <FormIssueText :issues="issues" field="name" />
      </label>
      <div class="ld-form__row">
        <span class="ld-form__k">{{ t('admin.proxies.status') }}</span>
        <UiSegmented v-model="form.status" size="sm" :options="statusOptions" :aria-label="t('admin.proxies.status')" data-test="proxy-edit-status" />
      </div>
      <label class="ld-form__row">
        <span class="ld-form__k">{{ t('admin.proxies.expiresAt') }}</span>
        <input v-model="form.expires_at" class="input ld-form__in ld-form__date" type="date" max="9999-12-31" name="expires_at" data-test="proxy-edit-expiry" />
      </label>
    </fieldset>
    <div class="ld-form__acts">
      <span class="ld-form__msg" :class="msgTone ? `is-${msgTone}` : ''" aria-live="polite">{{ message }}</span>
      <button type="button" class="btn btn--ghost btn--sm" data-test="proxy-edit-full" @click="emit('full-edit')">{{ t('admin.proxiesDesk.drawer.fullEdit') }}</button>
      <button type="button" class="btn btn--ghost btn--sm" :disabled="saving || !changed" @click="reset">{{ t('admin.proxiesDesk.drawer.revert') }}</button>
      <button type="submit" class="btn btn--primary btn--sm" :disabled="saving || !changed || !canManage" data-test="proxy-edit-save">{{ t('common.save') }}</button>
    </div>
  </form>
</template>

<script setup lang="ts">
/**
 * A proxy's quick edit in its drawer: the name, the status and the expiry date. Only the fields changed are sent, so
 * an operator's save never carries a status or an expiry it did not change (an in-use proxy refuses a status change);
 * the network fields stay in the full editor.
 */
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import FormIssueText from '@/components/admin/listDesk/FormIssueText.vue'
import { useFormIssues } from '@/composables/useFormIssues'
import { adminAPI } from '@/api/admin'
import { operatorAccountErrorMessage } from '@/components/account/operatorAccountRules'
import { extractApiErrorMessage } from '@/utils/apiError'
import { stampTime } from '@/components/layout/shellBar'
import type { Proxy, UpdateProxyRequest } from '@/types'

const props = defineProps<{ proxy: Proxy; canManage: boolean }>()
const emit = defineEmits<{ saved: [proxy: Proxy]; 'full-edit': [] }>()
const { t } = useI18n()

const loaded = () => ({
  name: props.proxy.name,
  status: (props.proxy.status === 'active' ? 'active' : 'inactive') as 'active' | 'inactive',
  expires_at: props.proxy.expires_at ? props.proxy.expires_at.slice(0, 10) : ''
})
const initial = ref(loaded())
const form = reactive(loaded())
const statusOptions = computed(() => [
  { value: 'active' as const, label: t('admin.accounts.status.active') },
  { value: 'inactive' as const, label: t('admin.accounts.status.inactive') }
])
const changed = computed(() => form.name !== initial.value.name || form.status !== initial.value.status || form.expires_at !== initial.value.expires_at)
const saving = ref(false)
const message = ref('')
const msgTone = ref<'ok' | 'err' | ''>('')
const formRef = ref<HTMLFormElement | null>(null)
// A field told wrong on its row; were the row not on screen, on the actions' line.
const issues = useFormIssues({ root: () => formRef.value, fallback: (text) => ((msgTone.value = 'err'), (message.value = text)) })

const reset = () => {
  Object.assign(form, initial.value)
  issues.clear()
  message.value = ''
  msgTone.value = ''
}

const save = async () => {
  if (!form.name.trim()) return issues.fail('name', t('admin.proxies.nameRequired'))
  if (!changed.value) return
  const payload: UpdateProxyRequest = {}
  if (form.name !== initial.value.name) payload.name = form.name.trim()
  if (form.status !== initial.value.status) payload.status = form.status
  if (form.expires_at !== initial.value.expires_at) payload.expires_at = form.expires_at ? Math.floor(new Date(form.expires_at).getTime() / 1000) : null
  saving.value = true
  message.value = ''
  try {
    const updated = await adminAPI.proxies.update(props.proxy.id, payload)
    const next = { ...props.proxy, ...updated }
    initial.value = { name: next.name, status: next.status === 'active' ? 'active' : 'inactive', expires_at: next.expires_at ? next.expires_at.slice(0, 10) : '' }
    Object.assign(form, initial.value)
    msgTone.value = 'ok'
    message.value = t('admin.proxiesDesk.drawer.saved', { time: stampTime(new Date()) })
    emit('saved', next)
  } catch (error) {
    msgTone.value = 'err'
    message.value = operatorAccountErrorMessage(error, t) || extractApiErrorMessage(error, t('admin.proxies.failedToUpdate'))
  } finally {
    saving.value = false
  }
}
</script>

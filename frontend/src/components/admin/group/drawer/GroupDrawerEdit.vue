<template>
  <form ref="formRef" class="ld-form" novalidate data-test="group-drawer-edit" @submit.prevent="save">
    <fieldset class="ld-form__g">
      <legend class="ld-form__lg">{{ t('admin.groupsDesk.drawer.basics') }}</legend>
      <label class="ld-form__row" data-field="name">
        <span class="ld-form__k">{{ t('admin.groups.form.name') }}</span>
        <input v-model="form.name" class="input ld-form__in" :aria-invalid="issues.is('name') ? 'true' : undefined" name="name" required data-test="edit-name" />
        <FormIssueText :issues="issues" field="name" />
      </label>
      <label class="ld-form__row ld-form__row--top">
        <span class="ld-form__k">{{ t('admin.groups.form.description') }}</span>
        <textarea v-model="form.description" class="input ld-form__in ld-form__ta" rows="3" name="description" data-test="edit-description"></textarea>
      </label>
      <div class="ld-form__row">
        <span class="ld-form__k">{{ t('admin.groups.columns.status') }}</span>
        <UiSwitch v-model="form.active" size="sm" :label="t(`admin.accounts.status.${form.active ? 'active' : 'inactive'}`)" :aria-label="t('admin.groups.columns.status')" data-test="edit-status" />
      </div>
    </fieldset>
    <div class="ld-form__acts">
      <span class="ld-form__msg" :class="msgTone ? `is-${msgTone}` : ''" aria-live="polite">{{ message }}</span>
      <button type="button" class="btn btn--ghost btn--sm" data-test="edit-full" @click="emit('full-edit')">{{ t('admin.groupsDesk.drawer.fullEdit') }}</button>
      <button type="button" class="btn btn--ghost btn--sm" :disabled="saving || !dirty" @click="reset">{{ t('admin.groupsDesk.drawer.revert') }}</button>
      <button type="submit" class="btn btn--primary btn--sm" :disabled="saving || !dirty || !canManage" data-test="edit-save">{{ t('common.save') }}</button>
    </div>
  </form>
</template>

<script setup lang="ts">
/**
 * The group drawer's quick edit: the name, the description and the status. Only what changed is sent (PUT
 * /admin/groups/{id}; the backend keeps every field left out). Pricing, limits, routing and the platform's own settings
 * stay in the full editor ("完整编辑"), whose checks (profit control, the rate's guard) they need. An empty name is told
 * on its row.
 */
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import FormIssueText from '@/components/admin/listDesk/FormIssueText.vue'
import { useFormIssues } from '@/composables/useFormIssues'
import { stampTime } from '@/components/layout/shellBar'
import type { AdminGroup } from '@/types'
import { extractApiErrorMessage } from '@/utils/apiError'

const props = defineProps<{ group: AdminGroup; canManage: boolean }>()
const emit = defineEmits<{ saved: [patch: Partial<AdminGroup> & { id: number }]; 'full-edit': [] }>()
const { t } = useI18n()

const initial = () => ({ name: props.group.name, description: props.group.description ?? '', active: props.group.status === 'active' })
const form = reactive(initial())
const base = ref(initial())
const saving = ref(false)
const message = ref('')
const msgTone = ref<'' | 'ok' | 'err'>('')
const formRef = ref<HTMLFormElement | null>(null)
// A field told wrong on its row; were the row not on screen, on the actions' line.
const issues = useFormIssues({ root: () => formRef.value, fallback: (text) => ((msgTone.value = 'err'), (message.value = text)) })

const dirty = computed(() => form.name !== base.value.name || form.description !== base.value.description || form.active !== base.value.active)
const reset = () => {
  Object.assign(form, base.value)
  issues.clear()
  message.value = ''
}
watch(() => props.group, () => {
  if (dirty.value) return
  base.value = initial()
  Object.assign(form, base.value)
})

const save = async () => {
  // What this save sends: the form as it is now. The saved state becomes this, not the form when the answer comes.
  const sent = { ...form }
  if (!sent.name.trim()) return issues.fail('name', t('admin.groupsDesk.drawer.nameRequired'))
  const payload: { name?: string; description?: string; status?: 'active' | 'inactive' } = {}
  if (sent.name !== base.value.name) payload.name = sent.name.trim()
  if (sent.description !== base.value.description) payload.description = sent.description
  if (sent.active !== base.value.active) payload.status = sent.active ? 'active' : 'inactive'
  if (!Object.keys(payload).length) return
  saving.value = true
  message.value = ''
  try {
    const updated = await adminAPI.groups.update(props.group.id, payload)
    const patch: Partial<AdminGroup> & { id: number } = { id: props.group.id }
    if (payload.name !== undefined) patch.name = updated?.name ?? payload.name
    if (payload.description !== undefined) patch.description = updated?.description ?? payload.description
    if (payload.status !== undefined) patch.status = updated?.status ?? payload.status
    base.value = { ...sent, name: sent.name.trim() }
    // The name shows as sent (trimmed) unless it was typed again meanwhile.
    if (form.name === sent.name) form.name = base.value.name
    msgTone.value = 'ok'
    message.value = t('admin.groupsDesk.drawer.saved', { time: stampTime(new Date()) })
    emit('saved', patch)
  } catch (error) {
    msgTone.value = 'err'
    message.value = extractApiErrorMessage(error, t('admin.groups.failedToUpdate'))
  } finally {
    saving.value = false
  }
}
</script>

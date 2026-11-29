<template>
  <UiPopover :open="open" :anchor="anchor" placement="bottom-start" padded :aria-label="t('admin.ops.timeRange.custom')" @update:open="(v: boolean) => emit('update:open', v)">
    <form ref="formRef" class="audit-range" novalidate data-test="audit-range" @submit.prevent="apply">
      <label class="audit-range__f" data-field="start">
        <span class="audit-range__k">{{ t('admin.ops.customTimeRange.startTime') }}</span>
        <input v-model="from" type="datetime-local" class="input input--num" :aria-invalid="issues.is('start') || undefined" data-test="audit-range-start" />
        <FormIssueText :issues="issues" field="start" />
      </label>
      <label class="audit-range__f" data-field="end">
        <span class="audit-range__k">{{ t('admin.ops.customTimeRange.endTime') }}</span>
        <input v-model="to" type="datetime-local" class="input input--num" :aria-invalid="issues.is('end') || undefined" data-test="audit-range-end" />
        <FormIssueText :issues="issues" field="end" />
      </label>
      <div class="audit-range__acts">
        <UiButton variant="ghost" :label="t('common.cancel')" @click="emit('update:open', false)" />
        <UiButton variant="primary" type="submit" :label="t('admin.auditDesk.custom.apply')" data-test="audit-range-apply" />
      </div>
    </form>
  </UiPopover>
</template>

<script setup lang="ts">
/**
 * The audit log's custom window: a start and an end in local time (datetime-local, minutes), the start before the end.
 * Unlike the ops window it has no 30-day bound: the audit filter never had one. Applying hands the local values back.
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiButton from '@/components/ui/UiButton.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import FormIssueText from '@/components/admin/listDesk/FormIssueText.vue'
import { useFormIssues } from '@/composables/useFormIssues'
import { useAppStore } from '@/stores/app'
import { toLocalInput } from './auditRange'

const props = defineProps<{
  open: boolean
  anchor: HTMLElement | null
  /** The window in force (datetime-local values), or empty */
  start: string
  end: string
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  apply: [start: string, end: string]
}>()
const { t } = useI18n()

const from = ref('')
const to = ref('')
// A missing or reversed window is told under the field to fix (useFormIssues); were it not on screen, in a toast.
const formRef = ref<HTMLFormElement | null>(null)
const appStore = useAppStore()
const issues = useFormIssues({ root: () => formRef.value, fallback: (text) => appStore.showError(text) })

// Opening fills the window in force, or the last hour.
watch(
  () => props.open,
  (open) => {
    if (!open) return
    const now = new Date()
    from.value = props.start || toLocalInput(new Date(now.getTime() - 3600e3))
    to.value = props.end || toLocalInput(now)
    issues.clear()
  },
  { immediate: true }
)

function apply() {
  const a = from.value ? new Date(from.value).getTime() : NaN
  const b = to.value ? new Date(to.value).getTime() : NaN
  if (Number.isNaN(a)) return issues.fail('start', t('admin.auditDesk.custom.fill'))
  if (Number.isNaN(b)) return issues.fail('end', t('admin.auditDesk.custom.fill'))
  if (b <= a) return issues.fail('end', t('admin.auditDesk.custom.order'))
  emit('update:open', false)
  emit('apply', from.value, to.value)
}
</script>

<style scoped>
.audit-range {
  display: grid;
  width: 280px;
  gap: 12px;
}
.audit-range__f {
  display: grid;
  gap: 6px;
}
.audit-range__k {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.audit-range__acts {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>

<template>
  <UiPopover :open="open" :anchor="anchor" placement="bottom-start" padded :aria-label="t('admin.ops.timeRange.custom')" @update:open="(v: boolean) => emit('update:open', v)">
    <form class="audit-range" novalidate data-test="audit-range" @submit.prevent="apply">
      <label class="audit-range__f">
        <span class="audit-range__k">{{ t('admin.ops.customTimeRange.startTime') }}</span>
        <input v-model="from" type="datetime-local" class="input input--num" :aria-invalid="!!error || undefined" data-test="audit-range-start" />
      </label>
      <label class="audit-range__f">
        <span class="audit-range__k">{{ t('admin.ops.customTimeRange.endTime') }}</span>
        <input v-model="to" type="datetime-local" class="input input--num" :aria-invalid="!!error || undefined" data-test="audit-range-end" />
      </label>
      <p v-if="error" class="audit-range__err" role="alert">{{ error }}</p>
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
const error = ref('')

// Opening fills the window in force, or the last hour.
watch(
  () => props.open,
  (open) => {
    if (!open) return
    const now = new Date()
    from.value = props.start || toLocalInput(new Date(now.getTime() - 3600e3))
    to.value = props.end || toLocalInput(now)
    error.value = ''
  },
  { immediate: true }
)

function apply() {
  const a = from.value ? new Date(from.value).getTime() : NaN
  const b = to.value ? new Date(to.value).getTime() : NaN
  error.value = Number.isNaN(a) || Number.isNaN(b) ? t('admin.auditDesk.custom.fill') : b <= a ? t('admin.auditDesk.custom.order') : ''
  if (error.value) return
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
.audit-range__err {
  margin: 0;
  color: var(--err-ink);
  font-size: var(--fs-small);
}
.audit-range__acts {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>

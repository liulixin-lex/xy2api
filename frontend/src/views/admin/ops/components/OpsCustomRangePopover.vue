<template>
  <UiPopover
    :open="open"
    :anchor="anchor"
    placement="bottom-start"
    padded
    :aria-label="t('admin.ops.timeRange.custom')"
    @update:open="(v: boolean) => emit('update:open', v)"
  >
    <form class="ops-custom" novalidate data-od-id="ops-custom-range" @submit.prevent="apply">
      <label class="field">
        <span class="t-label">{{ t('admin.ops.customTimeRange.startTime') }}</span>
        <input v-model="from" type="datetime-local" class="input input--num" :min="min" :max="max" required :aria-invalid="!!error || undefined" />
      </label>
      <label class="field">
        <span class="t-label">{{ t('admin.ops.customTimeRange.endTime') }}</span>
        <input v-model="to" type="datetime-local" class="input input--num" :min="min" :max="max" required :aria-invalid="!!error || undefined" />
      </label>
      <p v-if="error" class="ops-custom__err" role="alert">{{ error }}</p>
      <div class="ops-custom__acts">
        <UiButton variant="ghost" :label="t('common.cancel')" @click="emit('update:open', false)" />
        <UiButton variant="primary" type="submit" :label="t('admin.ops.board.apply')" />
      </div>
    </form>
  </UiPopover>
</template>

<script setup lang="ts">
/*
 * A custom window (prototype pages/ops.js openCustom): start and end in local time, at most 30 days long and within
 * the last 30 days, ending no later than now. Applying hands RFC3339 start and end to the page.
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiPopover from '@/components/ui/UiPopover.vue'
import UiButton from '@/components/ui/UiButton.vue'

const props = defineProps<{
  open: boolean
  anchor: HTMLElement | null
  start: string | null
  end: string | null
}>()

const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'apply', start: string, end: string): void
}>()

const { t } = useI18n()
const DAY = 86400e3
const from = ref('')
const to = ref('')
const min = ref('')
const max = ref('')
const error = ref('')

const pad = (n: number) => String(n).padStart(2, '0')
function local(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    const now = Date.now()
    max.value = local(now)
    min.value = local(now - 30 * DAY)
    from.value = props.start ? local(Date.parse(props.start)) : local(now - 3600e3)
    to.value = props.end ? local(Date.parse(props.end)) : local(now)
    error.value = ''
  },
  { immediate: true }
)

function apply() {
  const now = Date.now()
  const a = from.value ? new Date(from.value).getTime() : NaN
  const b = to.value ? new Date(to.value).getTime() : NaN
  error.value =
    !from.value || !to.value
      ? t('admin.ops.board.custom.fill')
      : b <= a
        ? t('admin.ops.board.custom.order')
        : b > now + 60e3
          ? t('admin.ops.board.custom.future')
          : b - a > 30 * DAY
            ? t('admin.ops.board.custom.tooLong')
            : a < now - 30 * DAY - 60e3
              ? t('admin.ops.board.custom.tooOld')
              : ''
  if (error.value) return
  emit('update:open', false)
  emit('apply', new Date(a).toISOString(), new Date(b).toISOString())
}
</script>

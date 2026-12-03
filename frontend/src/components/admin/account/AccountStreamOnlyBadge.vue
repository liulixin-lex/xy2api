<template>
  <!-- Round 17 (#5): two short lines in the faint ink, kept to the status column — what was learned, then the time left
       and the clear button. The cell does not wrap (white-space: nowrap on every td); this does, so nothing spills into
       the scheduling and groups columns: a line too long for the column wraps, the button goes under it whole. -->
  <div v-if="entries.length" class="stream-only" data-test="stream-only-badge" :title="`${label} · ${left}\n${title}`">
    <span class="stream-only__l" data-test="stream-only-label">{{ label }}</span>
    <span class="stream-only__l" data-test="stream-only-left">{{ left }}<button
      v-if="canManage"
      type="button"
      class="stream-only__clear"
      :disabled="clearing"
      :aria-label="t('admin.resilience.capability.clearTitle')"
      :title="t('admin.resilience.capability.clearTitle')"
      data-test="stream-only-clear"
      @click="clear"
    >{{ t('admin.resilience.capability.clear') }}</button></span>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { clearCapabilityLearning } from '@/api/admin/accountCapability'
import { activeStreamOnly, streamOnlyProtocols, streamOnlyRemaining, type AccountWithCapability } from '@/utils/accountCapability'
import { useAppStore } from '@/stores/app'
import { useAdminPermission } from '@/composables/useAdminPermission'

const props = defineProps<{ account: AccountWithCapability }>()
const emit = defineEmits<{ (e: 'cleared', account: AccountWithCapability): void }>()

const { t } = useI18n()
const appStore = useAppStore()
// The same check as the quality panel's clear buttons: a read-only operator sees the state, not the button.
const { canManage } = useAdminPermission('accounts')
const clearing = ref(false)

// Expiry does not touch the account row, so the list's auto refresh keeps the
// row; a minute tick, only while something is learned, counts down and hides it.
const now = ref(Date.now())
const entries = computed(() => activeStreamOnly(props.account.capability_learned, now.value))
let timer: ReturnType<typeof setInterval> | undefined

watch(() => entries.value.length > 0, (shown) => {
  if (shown && !timer) {
    timer = setInterval(() => { now.value = Date.now() }, 60_000)
  } else if (!shown && timer) {
    clearInterval(timer)
    timer = undefined
  }
}, { immediate: true })
onBeforeUnmount(() => { if (timer) clearInterval(timer) })

const remaining = computed(() => {
  const { unit, n } = streamOnlyRemaining(entries.value, now.value)
  return t(`admin.resilience.capability.${unit}`, { n })
})
/** What was learned ("仅流式 · 自动学习"), then the time left ("剩余 3 小时"): two lines (round 17). */
const label = computed(() => t('admin.resilience.capability.badge'))
const left = computed(() => t('admin.resilience.capability.left', { time: remaining.value }))

const title = computed(() => t('admin.resilience.capability.title', { protocols: streamOnlyProtocols(entries.value) }))

async function clear() {
  if (clearing.value) return
  clearing.value = true
  try {
    await clearCapabilityLearning(props.account.id)
    emit('cleared', { ...props.account, capability_learned: [] })
    appStore.showSuccess(t('admin.resilience.capability.cleared'))
  } catch (error) {
    appStore.showError((error as { message?: string })?.message || t('admin.resilience.capability.clearFailed'))
  } finally {
    clearing.value = false
  }
}
</script>

<style scoped>
/* Round 17 (#5): plain text in the faint ink (prototype: one accent, status colours only for status; round 15 dropped
   the capsule's hairline, round 17 the capsule): the capability limit is a fact, not an alarm. It wraps within its
   column, never past it. */
.stream-only {
  display: flex;
  min-width: 0;
  max-width: 100%;
  flex-direction: column;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  line-height: 16px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.stream-only__clear {
  display: inline-block;
  margin-left: 6px;
  padding: 0;
  border: 0;
  border-radius: var(--r-ctl, 4px);
  background: none;
  color: var(--ink-2);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
  text-decoration: underline dotted 1px;
  text-underline-offset: 3px;
}
@media (hover: hover) {
  .stream-only__clear:not(:disabled):hover {
    color: var(--ink-1);
    text-decoration-style: solid;
  }
}
.stream-only__clear:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.stream-only__clear:disabled {
  cursor: progress;
  opacity: 0.6;
}
</style>

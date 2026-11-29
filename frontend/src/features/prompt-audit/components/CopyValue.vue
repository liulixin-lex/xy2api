<template>
  <span class="pa-copy">
    <span class="pa-copy__v" :class="valueClass">{{ value }}</span>
    <button
      v-if="value"
      v-tip="done ? t('admin.promptDesk.copied') : t('common.copy')"
      type="button"
      class="pa-copy__btn"
      :class="{ 'is-done': done }"
      :aria-label="`${t('common.copy')} ${label}`"
      data-test="copy-value"
      @click.stop="copy"
    >
      <Icon :name="done ? 'check' : 'copy'" size="xs" />
    </button>
    <span v-if="done" class="sr-only" role="status">{{ t('admin.promptDesk.copied') }}</span>
  </span>
</template>

<script setup lang="ts">
/**
 * A value with its copy button (the event list's identity cell, the drawer): the button turns into a check for a
 * moment where it was pressed, instead of a toast across the page. A browser that refuses the clipboard says so in
 * the app's toast.
 */
import { onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { COPY_FEEDBACK_MS } from '@/utils/copyFeedback'
import Icon from '@/components/icons/Icon.vue'
import { useAppStore } from '@/stores/app'
import { vTip } from '@/utils/tip'

const props = defineProps<{
  value: string
  /** What the value is (the button's name: "Copy Email") */
  label: string
  valueClass?: string
}>()
const { t } = useI18n()
const appStore = useAppStore()
const done = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function copy() {
  try {
    await navigator.clipboard.writeText(props.value)
  } catch {
    appStore.showError(t('common.copyFailed'))
    return
  }
  done.value = true
  clearTimeout(timer)
  timer = setTimeout(() => (done.value = false), COPY_FEEDBACK_MS)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<style scoped>
.pa-copy {
  display: inline;
}
.pa-copy__v {
  overflow-wrap: anywhere;
}
.pa-copy__btn {
  position: relative;
  display: inline-grid;
  width: 18px;
  height: 18px;
  margin-left: 4px;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--ink-4);
  vertical-align: -4px;
  cursor: pointer;
  transition: color var(--motion-fast) var(--ease-out), background-color var(--motion-fast) var(--ease-out);
}
/* A 30px reach (40px on touch) without moving the line around it. */
.pa-copy__btn::after {
  content: '';
  position: absolute;
  inset: -6px;
}
.pa-copy__btn svg {
  width: 12px;
  height: 12px;
}
.pa-copy__btn:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.pa-copy__btn:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.pa-copy__btn.is-done {
  color: var(--ok-ink);
}
@media (pointer: coarse) {
  .pa-copy__btn::after {
    inset: -11px;
  }
}
</style>

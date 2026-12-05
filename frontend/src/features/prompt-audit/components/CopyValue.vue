<template>
  <span class="pa-copy" :class="{ 'pa-copy--end': end }">
    <!-- The value breaks only at its natural points (round 18, G4: BreakText — an e-mail before its "@", an id after its
         dots, hyphens and underscores), never inside a word when its cell is narrow. -->
    <span v-if="kind === 'opaque'" class="pa-copy__v pa-copy__v--opaque" :class="valueClass">{{ value }}</span>
    <BreakText v-else class="pa-copy__v" :class="valueClass" :text="value" :kind="kind" />
    <button
      v-if="value"
      v-tip="done ? t('admin.promptDesk.copied') : t('common.copy')"
      type="button"
      class="pa-copy__btn row-tool dt-gap-reader"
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
import BreakText from '@/components/common/BreakText.vue'
import type { BreakKind } from '@/utils/breakText'
import { useAppStore } from '@/stores/app'
import { vTip } from '@/utils/tip'
import '@/components/admin/rowTools.css'

const props = withDefaults(defineProps<{
  value: string
  /** What the value is (the button's name: "Copy Email") */
  label: string
  valueClass?: string
  /**
   * Where the value may break (BreakText): an e-mail, or an id / a name after its separators; 'opaque' for a value with
   * no parts (a hash), which may break anywhere.
   */
  kind?: BreakKind | 'opaque'
  /** In a list's cell: the button at the cell's end, the same place on every row, not after each value's last word. */
  end?: boolean
}>(), { valueClass: undefined, kind: 'slug', end: false })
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
.pa-copy__v--opaque {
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
  color: var(--hint);
  vertical-align: -4px;
  cursor: pointer;
}
/* The column sizes from the whole value plus its button. The button anchors at the same edge on every row. */
.pa-copy--end {
  display: block;
  padding-right: 22px;
}
:global(td:has(.pa-copy--end)) { position: relative; }
.pa-copy--end > .pa-copy__btn {
  position: absolute;
  top: 50%;
  right: calc(var(--dt-pad-x, 8px) + var(--dt-gap-half, 0px));
  margin: 0;
  transform: translateY(-50%);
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
  background: var(--hint-on-fill);
  color: var(--hint-on);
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

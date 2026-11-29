<template>
  <button
    v-tip="text"
    type="button"
    class="set-hint"
    :aria-label="t('admin.settingsDesk.hint')"
    data-settings-hint
    @click="showTipNow($event.currentTarget)"
  >
    <Icon name="infoCircle" size="xs" class="set-hint__i" />
  </button>
</template>

<script setup lang="ts">
/*
 * ⓘ: the long description of a setting or section, folded into the app's tip (hover, keyboard focus, tap). The text
 * keeps its line breaks; it is read as the button's description while shown (v-tip adds aria-describedby).
 */
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import { showTipNow, vTip } from '@/utils/tip'

defineProps<{ text: string }>()

const { t } = useI18n()
</script>

<style scoped>
.set-hint {
  all: unset;
  box-sizing: border-box;
  position: relative;
  display: inline-grid;
  flex: none;
  width: 16px;
  height: 16px;
  place-items: center;
  border-radius: var(--r-round);
  color: var(--ink-3);
  cursor: help;
  vertical-align: -2px;
  transition: color var(--motion-fast);
}
/* The hit area reaches 32px (44px under a coarse pointer) without moving the text around it */
.set-hint::after {
  content: '';
  position: absolute;
  inset: -8px;
}
@media (pointer: coarse) {
  .set-hint::after {
    inset: -14px;
  }
}
.set-hint:hover,
.set-hint:focus-visible {
  color: var(--ink-1);
}
.set-hint:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.set-hint__i {
  width: 14px;
  height: 14px;
}
</style>

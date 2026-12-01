<template>
  <button
    v-tip="text"
    type="button"
    class="ui-hint"
    :aria-label="t('admin.settingsDesk.hint')"
    data-ui-hint
    @click="showTipNow($event.currentTarget)"
  >
    <Icon name="infoCircle" size="xs" class="ui-hint__i" />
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
.ui-hint {
  all: unset;
  box-sizing: border-box;
  position: relative;
  display: inline-grid;
  flex: none;
  width: 16px;
  height: 16px;
  place-items: center;
  border-radius: var(--r-round);
  color: var(--hint);
  cursor: help;
  vertical-align: -2px;
}
/* The hit area reaches 32px (44px under a coarse pointer) without moving the text around it */
.ui-hint::after {
  content: '';
  position: absolute;
  inset: -8px;
}
@media (pointer: coarse) {
  .ui-hint::after {
    inset: -14px;
  }
}
/* Round 13: faint at rest, the interaction blue on its wash under the pointer or focus (styles/inkTiers.css --hint*) */
.ui-hint:hover,
.ui-hint:focus-visible {
  color: var(--hint-on);
  background: var(--hint-on-fill);
}
.ui-hint:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.ui-hint__i {
  width: 14px;
  height: 14px;
}
</style>

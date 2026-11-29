<template>
  <button
    v-tip="text"
    type="button"
    class="afd-info"
    :aria-label="t('common.info')"
    data-testid="afd-info"
    @click.prevent.stop="showTipNow($event.currentTarget)"
  >
    <Icon name="infoCircle" size="sm" aria-hidden="true" />
  </button>
</template>

<script setup lang="ts">
/*
 * Round 10: the ⓘ beside a form label that holds a description too long to sit under its control (several
 * paragraphs, a list). The text shows as the app's tip (utils/tip.ts): on hover, on keyboard focus, and at once on a
 * click or a tap (a tap pins it until the next press elsewhere). Paragraphs are separated by blank lines.
 */
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import { showTipNow, vTip } from '@/utils/tip'

defineProps<{ text: string }>()

const { t } = useI18n()
</script>

<style scoped>
.afd-info {
  position: relative;
  display: inline-flex;
  width: 16px;
  height: 16px;
  margin-left: 4px;
  flex: none;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: var(--r-round);
  background: transparent;
  color: var(--ink-3);
  cursor: help;
  vertical-align: -3px;
}
/* Its colour switches at once on hover and focus (only transform and opacity animate, round 10 review #9). The hit area reaches the 32px a finger needs without moving the icon. */
.afd-info::after {
  content: '';
  position: absolute;
  inset: -8px;
}
.afd-info:hover,
.afd-info:focus-visible {
  color: var(--brand-ink, var(--ink-1));
}
.afd-info:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
</style>

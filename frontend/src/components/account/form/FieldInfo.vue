<template>
  <button
    v-tip="text"
    type="button"
    class="afd-info"
    :aria-label="t('common.info')"
    data-testid="afd-info"
    @click.prevent.stop="press($event.currentTarget)"
  >
    <Icon name="infoCircle" size="sm" aria-hidden="true" />
  </button>
</template>

<script setup lang="ts">
/*
 * Round 10: the ⓘ beside a form label that holds a description too long to sit under its control (several
 * paragraphs, a list). The text shows as the app's tip (utils/tip.ts): on hover and on keyboard focus as any tip. A
 * press (click, tap, Enter, Space) on a long one holds it open (review 10 #3: a tap's four seconds were too short to
 * read the consent points, and a short landscape screen cut their last line): it stays until the ⓘ is pressed again, a
 * press or a focus elsewhere, or Escape, scrolls inside when it is taller than the screen, and leaves focus on the ⓘ.
 * A short one shows at once and goes as a tapped tip does. Paragraphs are separated by blank lines.
 */
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import { isLongTip, showTipNow, toggleHeldTip, vTip } from '@/utils/tip'

const props = defineProps<{ text: string }>()

const { t } = useI18n()

function press(el: EventTarget | null) {
  if (isLongTip(props.text)) toggleHeldTip(el)
  else showTipNow(el)
}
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
  color: var(--hint);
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
  color: var(--hint-on);
  background: var(--hint-on-fill);
}
.afd-info:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
</style>

<template>
  <div class="ui-bulkbar" :class="{ 'tbar ui-bulkbar--floating': floating }">
    <span class="cbar__bulk-count">{{ t('nav.selectedN', { n: count }) }}</span>
    <span v-if="$slots.default" class="cbar__divider" aria-hidden="true"></span>
    <slot />
    <span class="cbar__spacer"></span>
    <button type="button" class="icon-btn" :aria-label="t('nav.clearSelection')" :title="`${t('nav.clearSelection')} · Esc`" @click="emit('clear')">
      <Icon name="x" size="sm" />
    </button>
  </div>
</template>

<script setup lang="ts">
/*
 * The bulk bar's content (theme/shell.css .cbar__bulk): "selected N · actions · ✕". Inside the floating bar (through
 * PageBar's #bulk slot) it replaces the bar's content in place; with `floating` it is a glass capsule of its own.
 */
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'

withDefaults(defineProps<{ count: number; floating?: boolean }>(), { floating: false })
const emit = defineEmits<{ (e: 'clear'): void }>()
const { t } = useI18n()
</script>

<template>
  <!-- The tool row's columns button and its popover (round 18, G1: a field a list rarely needs is an optional column,
       hidden by default and shown here). A check box per column, so ticking one changes nothing else in the list's
       size (G7); "restore defaults" once something differs. -->
  <button
    ref="buttonRef"
    type="button"
    class="ld-tool-icon"
    :aria-label="t('common.table.columnsTitle')"
    aria-haspopup="dialog"
    :aria-expanded="open ? 'true' : 'false'"
    v-tip="t('common.table.columnsTitle')"
    :data-test="testId"
    @click="open = !open"
  >
    <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="1.5" aria-hidden="true">
      <path stroke-linecap="round" stroke-linejoin="round" d="M9 4.5v15m6-15v15m-10.875 0h15.75c.621 0 1.125-.504 1.125-1.125V5.625c0-.621-.504-1.125-1.125-1.125H4.125C3.504 4.5 3 5.004 3 5.625v12.75c0 .621.504 1.125 1.125 1.125z" />
    </svg>
  </button>
  <UiPopover :open="open" :anchor="buttonRef" placement="bottom-end" :aria-label="t('common.table.columnsTitle')" :min-width="200" @update:open="open = $event">
    <div class="menu lcs" :data-test="`${testId}-panel`">
      <label v-for="col in columns" :key="col.key" class="menu__item lcs__item" :data-test="`${testId}-${col.key}`">
        <input type="checkbox" class="ld-check" :checked="isVisible(col.key)" @change="emit('toggle', col.key)" />
        <span>{{ col.label }}</span>
      </label>
      <template v-if="!atDefault">
        <div class="menu__sep" role="separator"></div>
        <button type="button" class="menu__item" :data-test="`${testId}-reset`" @click="emit('reset')">{{ t('common.table.resetColumns') }}</button>
      </template>
    </div>
  </UiPopover>
</template>

<script setup lang="ts">
/**
 * A list page's column settings from 768px (round 18): the columns that can be shown or hidden, each with a check box,
 * and "restore defaults" while the set differs from the page's defaults. The page keeps the set (useColumnVisibility);
 * this only shows it and says what was asked.
 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UiPopover from '@/components/ui/UiPopover.vue'
import { vTip } from '@/utils/tip'

withDefaults(
  defineProps<{
    columns: ReadonlyArray<{ key: string; label: string }>
    isVisible: (key: string) => boolean
    atDefault: boolean
    testId?: string
  }>(),
  { testId: 'list-columns' }
)
const emit = defineEmits<{ toggle: [key: string]; reset: [] }>()
const { t } = useI18n()
const open = ref(false)
const buttonRef = ref<HTMLElement | null>(null)
</script>

<style scoped>
.lcs__item {
  gap: 8px;
  cursor: pointer;
}
</style>

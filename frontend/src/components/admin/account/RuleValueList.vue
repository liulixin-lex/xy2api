<template>
  <span v-if="!values.length" class="text-xs text-fg-secondary">—</span>
  <template v-else-if="folded">
    <button ref="anchor" type="button" class="ld-link text-xs" aria-haspopup="dialog" :aria-expanded="open" @click="open = !open">
      {{ t('common.table.count', { n: values.length }) }}
    </button>
    <UiPopover v-model:open="open" :anchor="anchor" :aria-label="label" padded>
      <ul class="max-h-64 max-w-80 space-y-1 overflow-auto text-sm" tabindex="0">
        <li v-for="(value, i) in values" :key="i">{{ value }}</li>
      </ul>
    </UiPopover>
  </template>
  <div v-else class="inline-grid w-max justify-items-start gap-1" :class="values.length > 2 ? 'grid-cols-[auto_auto]' : 'grid-cols-1'">
    <span v-for="(value, i) in values" :key="i" class="badge whitespace-nowrap text-xs" :class="badgeClass">{{ value }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import UiPopover from '@/components/ui/UiPopover.vue'

const props = defineProps<{ values: (string | number)[]; label: string; badgeClass: string }>()
const { t } = useI18n()
const anchor = ref<HTMLButtonElement | null>(null)
const open = ref(false)
// Give compact badges up to two rows. Long sets and long individual keywords share a scrollable disclosure.
const folded = computed(() => props.values.length > 4 || props.values.some(value => String(value).length > 40))
</script>

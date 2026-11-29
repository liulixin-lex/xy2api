<template>
  <span class="chip" :class="{ 'chip--accent': tone === 'accent', 'chip--warn': tone === 'warn' }">
    <span v-if="label" class="chip__k">{{ label }}</span>
    <span class="chip__v">{{ value }}</span>
    <button v-if="removable" type="button" class="chip__x" :aria-label="removeLabel" @click.stop="emit('remove')">
      <Icon name="x" size="xs" class="chip__xi" />
    </button>
  </span>
</template>

<script setup lang="ts">
/*
 * A filter chip (theme/kit.css .chip): "label value ✕". The value is written in full; when the bar runs out of room
 * the bar folds chips, never their text.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'

const props = withDefaults(
  defineProps<{ label?: string; value: string; tone?: 'neutral' | 'accent' | 'warn'; removable?: boolean }>(),
  { label: '', tone: 'neutral', removable: true }
)
const emit = defineEmits<{ (e: 'remove'): void }>()
const { t } = useI18n()
const removeLabel = computed(() => [t('common.remove'), props.label, props.value].filter(Boolean).join(' '))
</script>

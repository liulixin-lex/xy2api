<template>
  <UiSwitch :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', v)" />
</template>

<script setup lang="ts">
/*
 * The app's switch, now the redesign's (components/ui/UiSwitch.vue); same interface as before.
 */
import UiSwitch from '@/components/ui/UiSwitch.vue'

defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
}>()
</script>

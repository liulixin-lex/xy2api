<template>
  <button
    ref="el"
    type="button"
    role="switch"
    class="tgl"
    :class="{ 'tgl--neutral': tone === 'neutral', 'tgl--sm': size === 'sm' }"
    :aria-checked="modelValue ? 'true' : 'false'"
    :aria-label="ariaLabel"
    :disabled="disabled"
    @click="toggle"
  >
    <span class="tgl__track"><span class="tgl__knob"></span></span>
    <span v-if="label" class="tgl__label">{{ label }}</span>
  </button>
</template>

<script setup lang="ts">
/*
 * The redesign's switch (theme/kit.css .tgl, fx-liquid.css): a soft track and a drop; while it travels the knob is a
 * lens over the track. tone="neutral" is for columns where on is the normal state (ink, not the accent).
 */
import { nextTick, ref, watch } from 'vue'
import { moveSwitchKnob } from '@/utils/liquidGlass'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    label?: string
    ariaLabel?: string
    tone?: 'accent' | 'neutral'
    size?: 'md' | 'sm'
    disabled?: boolean
  }>(),
  { label: undefined, ariaLabel: undefined, tone: 'accent', size: 'md', disabled: false }
)

const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void }>()

const el = ref<HTMLButtonElement | null>(null)

function toggle() {
  if (props.disabled) return
  emit('update:modelValue', !props.modelValue)
}

// The knob's droplet runs whenever the state changes, from a click or from outside.
watch(
  () => props.modelValue,
  (on) => {
    void nextTick(() => {
      if (el.value) moveSwitchKnob(el.value, on)
    })
  }
)
</script>

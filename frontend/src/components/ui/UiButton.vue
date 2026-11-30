<template>
  <button
    ref="button"
    :type="type"
    @pointerdown="down"
    @pointerup="release"
    @pointerleave="release"
    @pointercancel="release"
    @blur="release"
    @keydown.space="down"
    @keyup.space="release"
    class="btn"
    :class="[`btn--${variant}`, { 'btn--icon': iconOnly, 'btn--sm': size === 'sm' }]"
    :disabled="disabled || loading"
    :aria-busy="loading ? 'true' : undefined"
    :aria-label="iconOnly ? label : undefined"
    :title="iconOnly ? label : undefined"
  >
    <Icon v-if="loading" name="refresh" size="sm" class="animate-spin" />
    <Icon v-else-if="icon" :name="icon" size="sm" />
    <span v-if="!iconOnly" class="btn__label"><slot>{{ label }}</slot></span>
  </button>
</template>

<script setup lang="ts">
/*
 * The redesign's button (style.css .btn, fx-liquid.css): primary is an ink drop, secondary clear glass without a
 * border, ghost text on hover glass, danger the error ink. With `icon-only` the label becomes its accessible name
 * and tip.
 */
import { ref, onBeforeUnmount } from 'vue'
import { createSpring } from '@/utils/interactionSpring'
import { isMotionReduced } from '@/composables/useAppearance'
import Icon from '@/components/icons/Icon.vue'
import type { IconName } from './types'

withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
    size?: 'md' | 'sm'
    label?: string
    icon?: IconName
    iconOnly?: boolean
    loading?: boolean
    disabled?: boolean
    type?: 'button' | 'submit' | 'reset'
  }>(),
  { variant: 'secondary', size: 'md', label: undefined, icon: undefined, iconOnly: false, loading: false, disabled: false, type: 'button' }
)

const button = ref<HTMLButtonElement | null>(null)
const press = createSpring()
let held = false
function scale(from: number, value: number) {
  const el = button.value
  if (!el) return
  if (isMotionReduced() || typeof el.animate !== 'function') {
    press.cancel()
    el.style.transform = ''
    return
  }
  el.style.transform = value === 1 ? '' : 'scale(0.98)'
  press.move(el, [from], [value], 'fast', ([v]) => 'scale(' + v + ')')
}
function down(event: PointerEvent | KeyboardEvent) {
  if (held || button.value?.disabled || ('button' in event && event.button !== 0)) return
  held = true
  scale(1, 0.98)
}
function release() {
  if (!held) return
  held = false
  scale(0.98, 1)
}
onBeforeUnmount(press.cancel)
</script>

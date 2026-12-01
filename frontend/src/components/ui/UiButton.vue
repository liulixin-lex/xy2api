<template>
  <button
    :type="type"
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
 * and tip. A press sinks it to .98 and lets it spring back (utils/interactionSpring.ts, one listener for all buttons).
 */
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
</script>

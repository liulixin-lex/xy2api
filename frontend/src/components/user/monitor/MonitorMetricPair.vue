<template>
  <span class="mc-figs">
    <span class="mc-fig">
      <span class="mc-fig__k">{{ primaryLabel }}</span>
      <span class="mc-fig__v" :class="primaryTone">{{ primaryValue }}<span v-if="primaryUnit" class="mc-fig__u">{{ primaryUnit }}</span></span>
    </span>
    <span class="mc-fig">
      <span class="mc-fig__k">{{ secondaryLabel }}</span>
      <span class="mc-fig__v" :class="secondaryTone">{{ secondaryValue }}<span v-if="secondaryUnit" class="mc-fig__u">{{ secondaryUnit }}</span></span>
    </span>
    <slot />
  </span>
</template>

<script setup lang="ts">
/**
 * A monitor's figures on one hairline row: response time, endpoint ping, then whatever the card adds (availability).
 * Each figure may carry its band's ink (fast / middling / slow); a figure without a reading has no unit.
 */
defineProps<{
  primaryLabel: string
  primaryValue: string
  primaryUnit: string
  primaryTone?: string
  secondaryLabel: string
  secondaryValue: string
  secondaryUnit: string
  secondaryTone?: string
}>()
</script>

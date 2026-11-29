<template>
  <span class="mc-figs">
    <span class="mc-fig">
      <span class="mc-fig__k">{{ primaryLabel }}</span>
      <span class="mc-fig__v">{{ primaryValue }}<span class="mc-fig__u">{{ primaryUnit }}</span></span>
    </span>
    <span class="mc-fig">
      <span class="mc-fig__k">{{ secondaryLabel }}</span>
      <span class="mc-fig__v">{{ secondaryValue }}<span class="mc-fig__u">{{ secondaryUnit }}</span></span>
    </span>
    <slot />
  </span>
</template>

<script setup lang="ts">
/** A monitor's figures on one hairline row: response time, endpoint ping, then whatever the card adds (availability). */
defineProps<{
  primaryLabel: string
  primaryValue: string
  primaryUnit: string
  secondaryLabel: string
  secondaryValue: string
  secondaryUnit: string
}>()
</script>

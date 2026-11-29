<template>
  <div class="pd-count" :class="{ 'is-low': low }" data-testid="pay-countdown">
    <div class="pd-count__row">
      <span class="pd-k">{{ label }}</span>
      <span class="pd-count__t" role="timer" :aria-label="`${label} ${text}`">{{ text }}</span>
    </div>
    <HBar :value="seconds" :max="total || 1" :tone="low ? 'warn' : 'neutral'" :animate="false" />
  </div>
</template>

<script setup lang="ts">
/*
 * The time left on an order: mm:ss in tabular figures and a 2px bar of what is left of it (the bar starts full when
 * the page first counted). The last minute is written in the warning ink.
 */
import { computed, ref, watch } from 'vue'
import HBar from '@/components/viz/HBar.vue'

const props = defineProps<{ seconds: number; label: string }>()

const total = ref(Math.max(props.seconds, 0))
watch(
  () => props.seconds,
  (s) => {
    if (s > total.value) total.value = s
  }
)

const text = computed(() => {
  const s = Math.max(0, Math.floor(props.seconds))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
})
const low = computed(() => props.seconds > 0 && props.seconds <= 60)
</script>

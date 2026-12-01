<template>
  <span :class="ink ? 'cat-ink' : 'cat-tag'" :data-cat="cat"><slot /></span>
</template>

<script setup lang="ts">
/**
 * A label in its category colour, taken from the one map (utils/categoryTone.ts): give it the kind and the raw value,
 * and the same value is the same colour on every page. The tag is the pale wash with the same hue's ink, the height
 * and type of the status pills beside it; `ink` writes the word in the hue's ink only, for a kind inside a line of
 * text ("#9000 · 余额充值", "OpenAI · OAuth"). An unknown value is the neutral tag. Styles: styles/status.css. In a
 * hot table (a row per account or per request) write the span with categoryCat() instead: no component per row.
 */
import { computed } from 'vue'
import { categoryCat, type CategoryKind, type CategoryValue } from '@/utils/categoryTone'

const props = defineProps<{ kind: CategoryKind; value: CategoryValue; ink?: boolean }>()

const cat = computed(() => categoryCat(props.kind, props.value))
</script>

<template>
  <section class="paper pd-sheet" :data-tone="tone || undefined">
    <header v-if="tone || title || $slots.head" class="pd-sheet__head">
      <PayMark v-if="tone" :tone="tone" />
      <h2 v-if="title" class="pd-sheet__title">{{ title }}</h2>
      <p v-if="lead" class="pd-sheet__lead">{{ lead }}</p>
      <slot name="head" />
    </header>
    <div v-if="$slots.default" class="pd-sheet__body"><slot /></div>
    <footer v-if="$slots.foot" class="pd-sheet__foot" :class="{ 'pd-sheet__foot--stack': stack }"><slot name="foot" /></footer>
  </section>
</template>

<script setup lang="ts">
/*
 * The single-task paper (batch 4 table, payment pages): the state's mark, the title and one line under it, then the
 * body (facts, a code, a countdown) and the actions at the foot. Place it in .pd-task > .pd-task__col.
 */
import PayMark, { type PayMarkTone } from './PayMark.vue'
import './payDesk.css'

withDefaults(
  defineProps<{
    tone?: PayMarkTone | null
    title?: string
    lead?: string
    /** Actions one under the other (a phone-first page, or three of them) */
    stack?: boolean
  }>(),
  { tone: null, title: '', lead: '', stack: false }
)
</script>

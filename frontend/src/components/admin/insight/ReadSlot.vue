<template>
  <span class="rslot"><span v-for="g in ghosts" :key="g" class="rslot__g" :data-g="g" aria-hidden="true"></span><slot name="ghost" /><span class="rslot__v"><slot>{{ text }}</slot></span></span>
</template>

<script setup lang="ts">
/*
 * A fixed slot of the trend's reading row (readFit.ts): as wide as the widest of `ghosts` (the shapes of everything it
 * can show over the view), whatever it shows now. The ghosts are empty elements drawing their shape from an attribute,
 * so they hold the width without adding text to the row (its text, a screen reader and a copy read the value only).
 * The `ghost` slot adds a ghost in a face of its own (class rslot__g, data-g): the reading row's "No data" in its UI font.
 */
withDefaults(defineProps<{ ghosts: readonly string[]; text?: string }>(), { text: '' })
</script>

<style>
/* The visible text's box fills the slot too (text from the start): no box in the row changes width with the reading. */
.rslot { display: inline-grid; justify-items: stretch; text-align: start; white-space: nowrap; }
.rslot > * { grid-area: 1 / 1; }
.rslot__g { visibility: hidden; pointer-events: none; user-select: none; }
.rslot__g::before { content: attr(data-g); }
</style>

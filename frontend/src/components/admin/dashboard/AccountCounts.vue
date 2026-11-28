<script setup lang="ts">
/*
 * Side-by-side counts (the prototype's segCount): error, rate-limited and overloaded accounts out of all. The kinds
 * overlap, so each has its own 2px track against the total; they are never stacked into one 100% bar. A kind with a
 * count takes its status colour; zero stays neutral.
 */
import { full } from '@/components/admin/insight/insightFormat'

export interface CountItem {
  id: string
  label: string
  value: number | null | undefined
  of: number | null | undefined
  tone: 'err' | 'warn' | 'neutral'
}

defineProps<{ items: CountItem[] }>()

const width = (it: CountItem) =>
  it.of && it.of > 0 && it.value != null ? `${Math.min(100, Math.max(0, (it.value / it.of) * 100)).toFixed(2)}%` : '0%'
</script>

<template>
  <div class="xy-segcount">
    <div v-for="it in items" :key="it.id" class="xy-segcount__item" :data-tone="it.value ? it.tone : 'neutral'" :data-id="it.id">
      <span class="xy-segcount__label"><i class="xy-dot-s"></i>{{ it.label }}</span>
      <span class="xy-segcount__val num">{{ full(it.value, 'requests') }}</span>
      <span class="xy-segcount__track"><i :style="{ width: width(it) }"></i></span>
    </div>
  </div>
</template>

<style>
.xy-segcount { display: grid; grid-template-columns: repeat(var(--segcount-cols, 3), minmax(0, 1fr)); gap: 10px 16px; }
.xy-segcount__item { box-sizing: border-box; display: grid; grid-template-columns: 1fr auto; row-gap: 6px; align-items: baseline; min-width: 0; }
.xy-segcount__label { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fs-small); color: var(--ink-2); white-space: nowrap; }
.xy-segcount__val { font-size: var(--fs-ui); color: var(--ink-1); text-align: right; font-weight: var(--fw-medium); }
.xy-segcount__track { grid-column: 1 / -1; height: 2px; background: var(--grid); position: relative; }
.xy-segcount__track i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--ink-3); }
.xy-dot-s { width: 6px; height: 6px; border-radius: 50%; background: var(--ink-4); flex: none; }
[data-tone="err"] > .xy-segcount__label .xy-dot-s, [data-tone="err"] > .xy-segcount__track i { background: var(--err); }
[data-tone="warn"] > .xy-segcount__label .xy-dot-s, [data-tone="warn"] > .xy-segcount__track i { background: var(--warn); }
</style>

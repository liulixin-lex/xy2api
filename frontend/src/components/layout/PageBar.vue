<template>
  <Teleport v-if="$slots.scope && targets.scope.value" :to="targets.scope.value"><slot name="scope" /></Teleport>
  <Teleport v-if="$slots.filters && targets.filters.value" :to="targets.filters.value"><slot name="filters" /></Teleport>
  <Teleport v-if="$slots.actions && targets.actions.value" :to="targets.actions.value"><slot name="actions" /></Teleport>
  <Teleport v-if="$slots.bulk && targets.bulk.value" :to="targets.bulk.value"><slot name="bulk" /></Teleport>
</template>

<script setup lang="ts">
/*
 * A page's part of the floating bar. Place it anywhere in the page (it renders nothing in place):
 * <PageBar :stamp="updatedAt" v-model:auto-refresh="auto" :refreshing="loading" @refresh="load">
 * <template #scope><UiSegmented v-model="range" :options="ranges" size="sm" /></template>
 * <template #filters><UiChip label="状态" value="限流" @remove="…" /></template>
 * <template #actions><UiButton variant="primary" icon="plus" label="添加账号" /></template>
 * <template #bulk><UiBulkBar :count="n" @clear="…">…</UiBulkBar></template>
 * </PageBar>
 * The title is the route's unless `title` is given. With v-model:auto-refresh the bar shows the auto-refresh switch
 * and the refresh button (its ring counts down `refresh-interval`). `bulk` swaps the bar's content for the #bulk
 * slot in place. Popovers opened from the bar must mount on body (UiPopover, UiMenu and Select do).
 */
import { inject, onBeforeUnmount, onUpdated, useSlots, watch, watchEffect } from 'vue'
import { createShellBar, SHELL_BAR_KEY, type ShellBack, type ShellStamp } from './shellBar'

const props = withDefaults(
  defineProps<{
    /** Overrides the route's title */
    title?: string
    /** "Updated at": hh:mm, or { time, label, tone: 'warn', tip } */
    stamp?: string | ShellStamp | null
    /** v-model: whether auto-refresh is on; leave undefined for a page that does not refresh */
    autoRefresh?: boolean
    /** Auto-refresh period in ms */
    refreshInterval?: number
    /** A refresh is in flight (a 1px line runs along the bar's bottom edge) */
    refreshing?: boolean
    /** Show the countdown ring around the refresh button */
    ring?: boolean
    /** Show the #bulk slot in place of the bar's content */
    bulk?: boolean
    /** A detail page's way back to its list: an arrow before the title */
    back?: ShellBack | null
  }>(),
  { back: null, title: undefined, stamp: null, autoRefresh: undefined, refreshInterval: 30000, refreshing: false, ring: true, bulk: false }
)

const emit = defineEmits<{
  (e: 'update:autoRefresh', value: boolean): void
  (e: 'refresh'): void
  /** Esc or the bulk bar's ✕ while `bulk` is on */
  (e: 'clear-bulk'): void
}>()

const slots = useSlots()
const { state, targets } = inject(SHELL_BAR_KEY, () => createShellBar(), true)

watchEffect(() => {
  state.title = props.title ?? null
  state.back = props.back
  state.stamp = props.stamp == null ? null : typeof props.stamp === 'string' ? { time: props.stamp } : props.stamp
  state.refresh =
    props.autoRefresh === undefined
      ? null
      : {
          auto: props.autoRefresh,
          interval: props.refreshInterval,
          loading: props.refreshing,
          ring: props.ring,
          onToggle: (v: boolean) => emit('update:autoRefresh', v),
          onRefresh: () => emit('refresh')
        }
  state.bulk = props.bulk && !!slots.bulk
  state.onBulkClear = () => emit('clear-bulk')
  state.slots.scope = !!slots.scope
  state.slots.filters = !!slots.filters
  state.slots.actions = !!slots.actions
})

// Slots are not reactive: a slot the page fills later (a <template v-if> around #filters, its first chip) changes no
// prop, so the effect above would not see it. The page re-renders this component when its slots change: read them again.
onUpdated(() => {
  state.bulk = props.bulk && !!slots.bulk
  state.slots.scope = !!slots.scope
  state.slots.filters = !!slots.filters
  state.slots.actions = !!slots.actions
})

// Each new stamp is a refresh: the header restarts the countdown ring and re-fits the bar.
watch(
  () => (typeof props.stamp === 'string' ? props.stamp : props.stamp?.time),
  () => state.revision++
)

onBeforeUnmount(() => {
  state.title = null
  state.back = null
  state.stamp = null
  state.refresh = null
  state.bulk = false
  state.onBulkClear = null
  state.slots.scope = state.slots.filters = state.slots.actions = false
})
</script>

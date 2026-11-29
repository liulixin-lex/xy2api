<script setup lang="ts">
/**
 * RankBars — ranked rows with a 2px bar each (status codes, error distribution). Mirrors the prototype's
 * `rankBars(host, { items, color, onPick, active, focus, compact })`.
 * - `compact`: two lines per row — "name · note · value", then the bar.
 * - `focus`: single highlight — the other bars recede, the focused value becomes a read-out pill.
 * - `active`: the row whose drawer is open (accent wash + 2px bar).
 * Names wrap rather than truncate. Rows are buttons only when a `pick` listener exists.
 */
import { computed, getCurrentInstance } from 'vue'
import './viz.css'
import HBar from './HBar.vue'

type Id = string | number

export interface RankItem {
  id: Id
  label: string
  value: number | null
  /** Written value; defaults to the number with thousands separators. */
  display?: string
  /** Small note next to the value. */
  sub?: string
  color?: string
}

const props = withDefaults(
  defineProps<{
    items: readonly RankItem[]
    color?: string
    active?: Id | null
    focus?: Id | null
    compact?: boolean
    ariaLabel?: string
  }>(),
  { color: 'var(--ink-3)', active: null, focus: null, compact: false }
)
const emit = defineEmits<{ pick: [id: Id, el: HTMLElement] }>()
const instance = getCurrentInstance()
const pickable = computed(() => !!instance?.vnode.props?.onPick)

const max = computed(() => Math.max(1e-9, ...props.items.map((x) => x.value ?? 0)))
const single = computed(() => props.focus != null)
const rows = computed(() =>
  props.items.map((it) => ({
    ...it,
    shown: it.display ?? (it.value == null ? '—' : Math.round(it.value).toLocaleString('en-US')),
    focus: single.value && String(props.focus) === String(it.id),
    active: props.active != null && String(props.active) === String(it.id),
    c: it.color ?? props.color
  }))
)
function pick(id: Id, e: Event) {
  emit('pick', id, e.currentTarget as HTMLElement)
}
</script>

<template>
  <div
    class="xy-rank"
    :class="{ 'xy-rank--compact': compact }"
    :data-single="single ? '' : undefined"
    :role="ariaLabel ? 'list' : undefined"
    :aria-label="ariaLabel"
  >
    <component
      :is="pickable ? 'button' : 'div'"
      v-for="r in rows"
      :key="r.id"
      :type="pickable ? 'button' : undefined"
      class="xy-rank__row"
      :class="{ 'is-active': r.active, 'is-focus': r.focus, 'is-static': !pickable }"
      :data-id="r.id"
      :role="ariaLabel && !pickable ? 'listitem' : undefined"
      :style="{ '--c': r.c }"
      @click="pickable && pick(r.id, $event)"
    >
      <span class="xy-rank__label">{{ r.label }}</span>
      <span v-if="r.sub" class="xy-rank__sub">{{ r.sub }}</span>
      <span class="xy-rank__val">{{ r.shown }}</span>
      <span class="xy-rank__track">
        <HBar
          :value="r.value != null && r.value > 0 ? Math.max(2, (r.value / max) * 100) : 0"
          :color="r.c"
          :dim="single && !r.focus"
          animate
        />
      </span>
    </component>
  </div>
</template>

<style>
.xy-rank {
  display: flex;
  flex-direction: column;
}
.xy-rank__row {
  all: unset;
  box-sizing: border-box;
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: auto auto;
  column-gap: 12px;
  row-gap: 5px;
  padding: 9px var(--cell-pad-x, 20px) 10px;
  min-height: var(--hit, 44px);
  cursor: pointer;
}
.xy-rank__row.is-static {
  cursor: default;
}
.xy-rank__row:not(.is-static):hover {
  background: var(--surface-hover);
}
.xy-rank__row.is-active {
  background: var(--accent-soft);
}
.xy-rank__row.is-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--accent);
}
.xy-rank__row:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
/* Names wrap; never cut. */
.xy-rank__label {
  grid-column: 1;
  grid-row: 1;
  min-width: 0;
  font-size: var(--fs-small, 12px);
  color: var(--ink-1);
  overflow-wrap: anywhere;
}
.xy-rank__val {
  grid-column: 2;
  grid-row: 1;
  font-family: var(--font-mono);
  font-feature-settings: 'tnum' 1, 'lnum' 1;
  font-size: var(--fs-small, 12px);
  color: var(--ink-1);
  text-align: right;
}
.xy-rank__sub {
  grid-column: 2;
  font-family: var(--font-mono);
  font-feature-settings: 'tnum' 1, 'lnum' 1;
  font-size: var(--fs-micro, 11px);
  color: var(--ink-3);
  text-align: right;
}
.xy-rank__track {
  grid-column: 1 / -1;
  align-self: center;
}
.xy-rank--compact .xy-rank__row {
  grid-template-columns: minmax(0, 1fr) auto minmax(44px, auto);
  row-gap: 7px;
  padding: 10px var(--cell-pad-x, 20px);
}
.xy-rank--compact .xy-rank__sub {
  grid-column: 2;
  grid-row: 1;
  align-self: baseline;
}
.xy-rank--compact .xy-rank__val {
  grid-column: 3;
  grid-row: 1;
  font-weight: var(--fw-medium, 500);
}
.xy-rank--compact .xy-rank__track {
  grid-row: 2;
}
.xy-rank[data-single] .xy-rank__row.is-focus .xy-rank__val {
  justify-self: end;
  padding: 0 6px;
  margin-right: -6px;
  border-radius: var(--readout-radius, 1.5px);
  background: var(--c, var(--ink-1));
  color: var(--ink-inverse);
}
</style>

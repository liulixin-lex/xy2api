<template>
  <div
    ref="rootRef"
    v-tip="tip"
    class="table-identity"
    :class="{ 'table-identity--tap': revealable }"
    :tabindex="revealable ? 0 : undefined"
    :aria-describedby="revealable ? descId : undefined"
    data-test="table-identity"
    @click="reveal"
    @keydown.enter.prevent="reveal"
    @keydown.space.prevent="reveal"
  >
    <span ref="primaryRef" class="table-identity__primary"><slot name="primary"><template v-for="(part, i) in primaryParts" :key="i"><wbr v-if="i" />{{ part }}</template></slot></span>
    <span
      v-if="secondary || $slots.secondary"
      ref="secondaryRef"
      class="table-identity__secondary"
      :class="{ 'is-folded': folded }"
    ><slot name="secondary">{{ secondary }}</slot></span>
    <span v-if="revealable" :id="descId" class="sr-only">{{ tipText }}</span>
  </div>
</template>

<script setup lang="ts">
/**
 * The frozen identity column's cell (mobile list plan): the main name on the first line, the secondary information on
 * the second. Nothing is cut with "…" (T1): the name is always whole and wraps onto more lines where the column is
 * narrower than it; the secondary line shows whole or folds away whole, and then the cell's tip shows both (on hover,
 * keyboard focus, or at once on a tap or click). `full` replaces the tip's text (for more than the two lines).
 * Whenever something is folded (or the page gave its own text) the cell takes keyboard focus, Enter or Space shows the
 * tip at once, and the whole text is its description for screen readers. The text is what the lines render, so a
 * caller that fills them with slots (an alias pill, a page's own markup) is covered as well as one with string props.
 */
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { showTipNow, vTip } from '@/utils/tip'

const props = defineProps<{ primary?: string; secondary?: string; full?: string }>()

const rootRef = ref<HTMLElement | null>(null)
const primaryRef = ref<HTMLElement | null>(null)
const secondaryRef = ref<HTMLElement | null>(null)
const folded = ref(false)
const descId = `table-identity-${useId()}`
/** The lines' own words, slots included (read when measured). */
const renderedText = ref<{ primary: string; secondary: string }>({ primary: '', secondary: '' })
/**
 * Whether the secondary line is wider than the cell. Rounded widths miss an overflow under a pixel (116.484px of text
 * in a 116.391px box reads 116 / 116), so the text's own width is measured too where the browser can, with only a
 * rounding error's allowance. A folded line stays laid out (out of the flow, invisible) at the cell's width, so it
 * measures the same either way.
 */
const lineCut = (el: HTMLElement) => {
  if (el.scrollWidth > el.clientWidth) return true
  if (typeof document.createRange !== 'function') return false
  const range = document.createRange()
  range.selectNodeContents(el)
  const text = typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect().width : 0
  return text > el.getBoundingClientRect().width + 0.01
}
const words = (el: HTMLElement | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
const measure = () => {
  folded.value = !!secondaryRef.value && lineCut(secondaryRef.value)
  renderedText.value = { primary: words(primaryRef.value), secondary: words(secondaryRef.value) }
  return folded.value
}
/** The name in whole segments: an address breaks before its "@" first, inside a word only when a segment is wider. */
const primaryParts = computed(() => (props.primary ?? '').split(/(?=@)/))
const tipText = computed(
  () =>
    props.full ||
    [props.primary || renderedText.value.primary, props.secondary || renderedText.value.secondary].filter(Boolean).join('\n')
)
/** Something to reveal: a folded secondary line, or the page's own text. */
const revealable = computed(() => folded.value || !!props.full)
/** The tip only when the secondary line is folded (or the page gave its own text): measured when it would show. */
const tip = () => (measure() || props.full ? tipText.value : '')
const reveal = (event: Event) => {
  if (!props.full && !measure()) return
  showTipNow(event.currentTarget)
}

let observer: ResizeObserver | null = null
onMounted(() => {
  measure()
  if (typeof ResizeObserver === 'function' && rootRef.value) {
    observer = new ResizeObserver(() => measure())
    observer.observe(rootRef.value)
  }
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<style scoped>
.table-identity {
  position: relative;
  display: flex;
  min-width: 0;
  max-width: 100%;
  flex-direction: column;
}
.table-identity--tap {
  cursor: pointer;
}
.table-identity--tap:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
  border-radius: var(--r-ctl);
}
/* The name: whole, onto a second line where the column is narrower (breaking inside a word only when one word is
   wider than the column). */
.table-identity__primary {
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
  color: var(--color-text-primary);
  font-size: var(--font-size-name);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-name);
}
/* The secondary line: one line, whole or not at all. Folded it keeps its layout at the cell's width (measured by the
   script) but takes no room and is not seen. */
.table-identity__secondary {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  color: var(--color-text-muted);
  font-size: var(--font-size-small);
  line-height: var(--line-height-small);
}
.table-identity__secondary.is-folded {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  visibility: hidden;
  pointer-events: none;
}
</style>

<template>
  <div ref="rootRef" class="acct-chips" data-test="bar-chips">
    <UiChip
      v-for="(chip, index) in chips"
      v-show="index < shown"
      :key="chip.key"
      :label="chip.label"
      :value="chip.value"
      :tone="chip.tone ?? 'accent'"
      :data-key="chip.key"
      @remove="emit('remove', chip.key)"
    />
    <button
      v-if="shown < chips.length"
      ref="moreRef"
      type="button"
      class="chip chip--more-btn"
      :aria-expanded="open ? 'true' : 'false'"
      aria-haspopup="dialog"
      :aria-label="t('admin.accountsDesk.bar.chipsMore', { n: chips.length - shown })"
      data-test="bar-chips-more"
      @click="open = !open"
    >
      <span class="num">+{{ chips.length - shown }}</span>
    </button>
    <UiPopover :open="open" :anchor="moreRef" placement="bottom-start" padded :aria-label="t('admin.accountsDesk.bar.chipsMore', { n: chips.length - shown })" @update:open="open = $event">
      <div class="acct-chips__rest">
        <UiChip
          v-for="chip in chips.slice(shown)"
          :key="chip.key"
          :label="chip.label"
          :value="chip.value"
          :tone="chip.tone ?? 'accent'"
          @remove="emit('remove', chip.key)"
        />
      </div>
    </UiPopover>
  </div>
</template>

<script setup lang="ts">
/**
 * The page's chosen filters as chips in the floating bar (prototype: a filter on the page becomes a chip with ✕). The
 * bar's filter slot never scrolls or cuts: the chips that do not fit fold from the right into "+N", whose popover
 * lists them, each still removable. Measured on the rendered widths whenever the slot or the chips change size, in
 * the next animation frame: the measure then reads the layout the frame does anyway, not a forced one in the middle of
 * the table's re-render when a filter changes (60fps).
 */
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiChip from '@/components/ui/UiChip.vue'
import UiPopover from '@/components/ui/UiPopover.vue'

export interface BarChip {
  key: string
  label: string
  value: string
  tone?: 'accent' | 'warn'
}

/** Web fonts change the chips' widths once they arrive. Read once per page load: reading document.fonts.ready flushes
 *  the page's style, too costly on every mount. */
const fontsReady: Promise<unknown> | null = typeof document !== 'undefined' && document.fonts ? document.fonts.ready : null

const props = defineProps<{ chips: BarChip[] }>()
const emit = defineEmits<{ remove: [key: string] }>()
const { t } = useI18n()

const rootRef = ref<HTMLElement | null>(null)
const moreRef = ref<HTMLElement | null>(null)
const shown = ref(props.chips.length)
const open = ref(false)
/** Room kept for the "+N" chip while measuring. */
const MORE_W = 40
const GAP = 6

async function fit() {
  const root = rootRef.value
  const slot = root?.parentElement
  if (!root || !slot) return
  shown.value = props.chips.length
  await nextTick()
  const room = slot.clientWidth
  const items = Array.from(root.querySelectorAll<HTMLElement>(':scope > .chip[data-key]'))
  let used = 0
  let fits = items.length
  for (let i = 0; i < items.length; i++) {
    used += items[i].offsetWidth + (i ? GAP : 0)
    const rest = i < items.length - 1 ? MORE_W + GAP : 0
    if (used + rest > room + 0.5) {
      fits = i
      break
    }
  }
  shown.value = fits
  if (fits >= props.chips.length) open.value = false
}

let frame = 0
const fitSoon = () => {
  if (!frame) frame = requestAnimationFrame(() => {
    frame = 0
    void fit()
  })
}

let observer: ResizeObserver | null = null
onMounted(() => {
  const slot = rootRef.value?.parentElement
  if (slot && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(fitSoon)
    observer.observe(slot)
  }
  fitSoon()
  void fontsReady?.then(fitSoon)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  if (frame) cancelAnimationFrame(frame)
})
watch(() => props.chips.map((chip) => `${chip.key}:${chip.value}`).join('|'), fitSoon)
</script>

<style scoped>
.acct-chips {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}
.chip--more-btn {
  cursor: pointer;
  color: var(--ink-2);
}
.chip--more-btn:hover {
  background: var(--surface-hover);
  color: var(--ink-1);
}
.chip--more-btn:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}
.acct-chips__rest {
  display: flex;
  max-width: 360px;
  flex-wrap: wrap;
  gap: 6px;
}
</style>

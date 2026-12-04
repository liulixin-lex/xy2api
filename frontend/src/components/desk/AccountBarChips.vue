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
    <!-- v-show, and a count set once per fit: a fit that ends where it started changes nothing the bar watches -->
    <button
      v-show="folded > 0"
      ref="moreRef"
      type="button"
      class="chip chip--more-btn"
      :aria-expanded="open ? 'true' : 'false'"
      aria-haspopup="dialog"
      :aria-label="t('admin.accountsDesk.bar.chipsMore', { n: folded })"
      data-test="bar-chips-more"
      @click="open = !open"
    >
      <span class="num">+{{ folded }}</span>
    </button>
    <UiPopover :open="open" :anchor="moreRef" placement="bottom-start" padded :aria-label="t('admin.accountsDesk.bar.chipsMore', { n: folded })" @update:open="open = $event">
      <div class="acct-chips__rest">
        <UiChip
          v-for="chip in chips.slice(chips.length - folded)"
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
 *
 * In the floating bar the bar gives way first: the stamp's label, the switch's label, the buttons' labels, the stamp.
 * The chips fold only once it has nothing left to fold (fit-tools, round 19: the last step before the range folds; a
 * phone shell's open bar); the bar runs this fit at each level
 * it tries (shellBar fitChips). Folding on their own first, the chips hid one platform behind "+1" while another of the
 * same width stayed whole beside the title, depending on which of the two measured first (round 15).
 */
import { inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiChip from '@/components/ui/UiChip.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import { SHELL_BAR_KEY } from '@/components/layout/shellBar'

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
/** How many chips sit in "+N": set once at the end of a fit. */
const folded = ref(0)
const open = ref(false)
const bar = inject(SHELL_BAR_KEY, null)
/** Room kept for the "+N" chip while measuring. */
const MORE_W = 40
const GAP = 6

async function fit() {
  const root = rootRef.value
  const slot = root?.parentElement
  if (!root || !slot) return
  // While "+N"'s popover is open the chips hold still: the bar may try its levels around them (a resize), and unfolding
  // them for a trial closed the popover under the user's focus even when the bar settled where it was. A chip removed
  // from the popover leaves it; the popover closes with the last one. Closing it fits again (watch below).
  if (open.value) {
    shown.value = Math.min(shown.value, props.chips.length)
    folded.value = props.chips.length - shown.value
    if (!folded.value) open.value = false
    return
  }
  shown.value = props.chips.length
  await nextTick()
  const cbar = root.closest('.cbar')
  // .m-open: a phone shell's expanded bar (up to 820px, where list pages already show their chips from 768px) holds
  // everything on its own rows and has no level left to give: the chips fold into its full-width row.
  // (Round 19: the bar's second row, fit-wrap, is gone; the chips fold at fit-tools, once "updated at" has gone (fit-6)
  // and the tools have left for the account menu.)
  if (cbar && !cbar.matches('.fit-tools, .m-open')) {
    folded.value = 0
    afterFit()
    return
  }
  const room = slot.clientWidth
  const items = Array.from(root.querySelectorAll<HTMLElement>(':scope > .chip[data-key]'))
  let used = 0
  let fits = items.length
  for (let i = 0; i < items.length; i++) {
    used += items[i].offsetWidth + (i ? GAP : 0)
    const rest = i < items.length - 1 ? MORE_W + GAP : 0
    // A pixel of slack: offsetWidth and clientWidth are rounded apart at 125/150% zoom.
    if (used + rest > room + 1) {
      fits = i
      break
    }
  }
  shown.value = fits
  folded.value = props.chips.length - fits
  if (fits >= props.chips.length) open.value = false
  afterFit()
}

/* ---- Focus after the popover closes (round 15 review): Escape hands the focus back to "+N", and the refit that follows
   can hide "+N" (the chips fit again, after a widening resize). The focus would fall to the page; it goes to the last
   chip's ✕ instead, the control that took "+N"'s place. Checked in the frame after a fit, when the bar has settled. ---- */
let refocusSince = 0
let repairFrame = 0
function afterFit() {
  if (refocusSince && !repairFrame) repairFrame = requestAnimationFrame(repairFocus)
}
function repairFocus() {
  repairFrame = 0
  if (!refocusSince) return
  if (performance.now() - refocusSince > 1000) {
    refocusSince = 0
    return
  }
  const more = moreRef.value
  const active = document.activeElement
  // The user has moved on to something else
  if (active && active !== document.body && active !== more) {
    refocusSince = 0
    return
  }
  // "+N" is still there: it keeps (or gets back) the focus, and a later refit may still hide it
  if (folded.value > 0) {
    if (more && active !== more) more.focus()
    return
  }
  const visible = Array.from(rootRef.value?.querySelectorAll<HTMLElement>(':scope > .chip[data-key]') ?? []).filter((chip) => chip.style.display !== 'none')
  visible[visible.length - 1]?.querySelector<HTMLElement>('.chip__x')?.focus()
  refocusSince = 0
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
  if (bar && rootRef.value?.closest('.cbar')) bar.state.fitChips = fit
})
onBeforeUnmount(() => {
  if (bar?.state.fitChips === fit) bar.state.fitChips = null
  observer?.disconnect()
  if (frame) cancelAnimationFrame(frame)
  if (repairFrame) cancelAnimationFrame(repairFrame)
})
watch(() => props.chips.map((chip) => `${chip.key}:${chip.value}`).join('|'), fitSoon)
watch(open, (isOpen) => {
  if (isOpen) return
  // Runs before the popover leaves the page: was the focus on "+N" or inside its popover?
  const active = document.activeElement
  if (active && (active === moreRef.value || active.closest('.acct-chips__rest'))) refocusSince = performance.now()
  fitSoon()
})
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
  max-width: min(360px, calc(100vw - 32px));
  flex-wrap: wrap;
  gap: 6px;
}
/* In the popover a chip wraps its value inside the popover's width, so its ✕ stays in reach (round 15 review: a long
   search ran the ✕ 800px past the popover). The bar keeps its chips on one line and folds them instead. */
.acct-chips__rest > .chip {
  max-width: 100%;
  height: auto;
  min-height: 28px;
  white-space: normal;
}
.acct-chips__rest > .chip :deep(.chip__v) {
  flex: 0 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}
.acct-chips__rest > .chip :deep(.chip__x) {
  flex: none;
}
</style>

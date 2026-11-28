<template>
  <Teleport to="body">
    <div
      v-if="rendered"
      ref="panel"
      class="pop"
      :class="[{ 'is-open': shown, 'is-above': above, 'pop--pad': padded }, panelClass]"
      :role="role"
      :aria-label="ariaLabel"
      tabindex="-1"
      :style="{ left: `${pos.left}px`, top: `${pos.top}px`, zIndex: zIndex, minWidth: minWidth ? `${minWidth}px` : undefined }"
    >
      <slot />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/*
 * A popover (theme/kit.css .pop, fx-liquid.css): the same water glass as the bars, growing out of its trigger on a
 * critically damped spring. Mounted on body and kept inside the viewport; it flips above when there is no room
 * below. A press outside (but not in a layer opened from it) or Esc closes it; Esc gives focus back to the trigger.
 */
import { nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { isMotionReduced } from '@/composables/useAppearance'
import { watchLens } from '@/utils/liquidGlass'

const props = withDefaults(
  defineProps<{
    open: boolean
    anchor: HTMLElement | null
    placement?: 'bottom-start' | 'bottom-end'
    role?: 'dialog' | 'menu' | 'listbox'
    ariaLabel?: string
    padded?: boolean
    minWidth?: number
    panelClass?: string
  }>(),
  { placement: 'bottom-start', role: 'dialog', ariaLabel: undefined, padded: false, minWidth: undefined, panelClass: undefined }
)

const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

/** Space kept to the viewport's edges and between the trigger and the panel */
const EDGE = 8
const GAP = 6
const EXIT_MS = 180

const panel = ref<HTMLElement | null>(null)
const rendered = ref(false)
const shown = ref(false)
const above = ref(false)
const pos = reactive({ left: 0, top: 0 })
let exitTimer: ReturnType<typeof setTimeout> | undefined
let unlens: (() => void) | null = null

const close = () => emit('update:open', false)

const { zIndex, insideAbove } = useOverlayLayer(() => props.open, {
  root: panel,
  modal: false,
  onEscape: () => {
    close()
    props.anchor?.focus({ preventScroll: true })
  },
  onCovered: close
})

function position() {
  const a = props.anchor
  const p = panel.value
  if (!a || !p) return
  const r = a.getBoundingClientRect()
  const w = p.offsetWidth
  const h = p.offsetHeight
  const vw = window.innerWidth
  const vh = window.innerHeight
  let left = props.placement === 'bottom-end' ? r.right - w : r.left
  left = Math.min(Math.max(left, EDGE), vw - w - EDGE)
  let top = r.bottom + GAP
  above.value = top + h > vh - EDGE && r.top - h - GAP > EDGE
  if (above.value) top = r.top - h - GAP
  pos.left = Math.round(left)
  pos.top = Math.round(top)
}

function onPointerDown(e: PointerEvent) {
  const t = e.target as Element | null
  if (!t || panel.value?.contains(t) || props.anchor?.contains(t) || insideAbove(t)) return
  close()
}

function listen(on: boolean) {
  if (on) {
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, { capture: true, passive: true })
    document.addEventListener('pointerdown', onPointerDown, true)
  } else {
    window.removeEventListener('resize', position)
    window.removeEventListener('scroll', position, { capture: true })
    document.removeEventListener('pointerdown', onPointerDown, true)
  }
}

watch(
  () => props.open,
  async (open) => {
    clearTimeout(exitTimer)
    if (open) {
      rendered.value = true
      await nextTick()
      position()
      if (panel.value) unlens = watchLens(panel.value, 'pop')
      listen(true)
      if (isMotionReduced()) shown.value = true
      else requestAnimationFrame(() => requestAnimationFrame(() => (shown.value = props.open)))
      return
    }
    listen(false)
    shown.value = false
    const finish = () => {
      unlens?.()
      unlens = null
      rendered.value = false
    }
    if (isMotionReduced()) finish()
    else exitTimer = setTimeout(finish, EXIT_MS)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  listen(false)
  clearTimeout(exitTimer)
  unlens?.()
})

defineExpose({ position, panel })
</script>

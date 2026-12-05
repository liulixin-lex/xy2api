<template>
  <Teleport to="body">
    <!-- A phone: the popover is a bottom sheet over a mist, a modal layer (the page behind is inert and does not
         scroll); a tap on the mist only closes it (it takes the click that would otherwise land on the page below) -->
    <div
      v-if="rendered && phone"
      class="m-pop-scrim"
      :class="{ 'is-on': shown }"
      :style="{ zIndex }"
      :data-metric="shellMetric || undefined"
      aria-hidden="true"
      @click="close"
      @wheel.prevent
      @touchmove.prevent
    ></div>
    <div
      v-if="rendered"
      ref="panel"
      class="pop"
      :class="[{ 'is-open': shown, 'is-above': above, 'pop--pad': padded }, panelClass]"
      :data-metric="shellMetric || undefined"
      :role="role"
      :aria-label="ariaLabel"
      tabindex="-1"
      :style="{ zIndex, minWidth: minWidth ? `${minWidth}px` : undefined }"
      @keydown="onKeydown"
    >
      <UiSheetGrab v-if="phone" :sheet="panel" :enabled="open" @close="close" />
      <slot />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/*
 * A popover (theme/kit.css .pop): a solid sheet that comes out of its trigger's edge, 4px and from .98, on the standard
 * spring, and leaves on the fast one (theme/fx-liquid.css, utils/interactionSpring.ts). Mounted on body and kept inside the viewport; it opens on the side with room
 * (or more room), capped to it, follows its trigger, and closes when the trigger scrolls out of view (position()). A press outside (but not in a layer opened from it) or Esc closes it; Esc gives focus back to the trigger.
 *
 * The keyboard (the panel lives at the end of body, away from its trigger in the tab order): opened from the keyboard,
 * focus moves into it — a menu's first item (or its checked one), else the first control. In a menu the arrow keys,
 * Home and End move between the items. Tab out of the panel closes it and goes on from the trigger, as if the panel
 * sat right after it; Shift+Tab out of it lands on the trigger.
 *
 * A phone (≤820px): the popover is a bottom sheet and a modal layer (utils/overlayStack). Focus moves into it however
 * it was opened (the panel, or as above from the keyboard), the page behind is inert and its scrolling locked (only
 * the panel scrolls), Tab and Shift+Tab stay inside, and once it closes focus is back on its trigger. Menus keep their
 * arrow keys, and a layer opened from it still closes first.
 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRootClass, ROOT_LAYER_OPEN } from '@/utils/rootClass'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { followAnchor, overlayPosition } from '@/utils/tip'
import { trapTab } from '@/utils/overlayStack'
import { isMotionReduced } from '@/composables/useAppearance'
import UiSheetGrab from './UiSheetGrab.vue'
import { useCurrentShellMetric } from '@/composables/useShellMetric'
import { usePhoneShell } from '@/components/layout/phoneShell'

const props = withDefaults(
  defineProps<{
    open: boolean
    anchor: HTMLElement | null
    placement?: 'bottom-start' | 'bottom-end'
    role?: 'dialog' | 'menu' | 'listbox'
    ariaLabel?: string
    padded?: boolean
    /** Top edge reserved for a fixed page header on desktop. */
    topInset?: number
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
/** A phone (≤820px): the popover rises from the bottom edge (theme/phone.css) */
const phone = usePhoneShell()
/** The page's metric: the glass takes its light (mounted on body, away from the page's own) */
const shellMetric = useCurrentShellMetric()
const rendered = ref(false)
// A popover in <body> is a layer above the page, until its exit has played (theme/phone.css).
useRootClass(ROOT_LAYER_OPEN, () => rendered.value)
const shown = ref(false)
const above = ref(false)

let exitTimer: ReturnType<typeof setTimeout> | undefined

const close = () => emit('update:open', false)

const { zIndex, insideAbove } = useOverlayLayer(() => props.open, {
  root: panel,
  modal: () => phone.value,
  // (the bar a filter's sheet rose from stays open under it, inert, and is there again when it closes)
  covers: false,
  initialFocus: () => keyboardTarget() ?? panel.value,
  onEscape: () => {
    close()
    // (a phone's page is inert until the layer is gone: the stack gives focus back to the trigger then)
    if (!phone.value) props.anchor?.focus({ preventScroll: true })
  },
  onCovered: close,
  // (a phone: focus comes back to the trigger, however it was tapped)
  opener: () => (phone.value ? props.anchor : null),
  returnFocus: () => (phone.value ? props.anchor : null)
})

// Round 19: keep the uncapped height while a flex list inside the panel is compressed.
// A panel that shrinks below its cap supplies a new natural height through ResizeObserver.
function followPanel(a: HTMLElement, p: HTMLElement) {
  const move = overlayPosition(p, true)
  let naturalHeight = 0
  const measure = (r: DOMRect) => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    if ((r.width || r.height) && (r.bottom <= (props.topInset ?? 0) || r.top >= vh || r.right <= 0 || r.left >= vw)) return close
    const w = p.offsetWidth
    const h = p.offsetHeight
    const cap = parseFloat(p.style.maxHeight)
    if (!Number.isFinite(cap) || h < cap) naturalHeight = h
    else naturalHeight = Math.max(naturalHeight, h, p.scrollHeight + h - p.clientHeight)
    const x = props.placement === 'bottom-end' ? r.right - w : r.left
    const below = vh - EDGE - r.bottom - GAP
    const aboveRoom = r.top - GAP - (props.topInset ?? EDGE)
    const up = naturalHeight > below && aboveRoom > below
    const room = Math.max(0, Math.floor(up ? aboveRoom : below))
    const limit = naturalHeight > room ? `${room}px` : ''
    const y = up ? r.top - GAP - Math.min(naturalHeight, room) : r.bottom + GAP
    return () => {
      if (p.style.maxHeight !== limit) {
        p.style.maxHeight = limit
        p.style.overflowY = limit ? 'auto' : ''
      }
      above.value = up
      move(Math.round(Math.min(Math.max(x, EDGE), vw - w - EDGE)), Math.round(y))
    }
  }
  return followAnchor(a, measure, close, [p, document.body])
}

let follower: ReturnType<typeof followAnchor> | undefined
function position() {
  follower?.schedule()
}

watch([panel, () => props.open, () => props.anchor, phone], ([p, open, anchor, sheet], previous, onCleanup) => {
  if (!open || !p) return
  if (!anchor && previous?.[2]) {
    close()
    return
  }
  if (sheet) {
    // The desktop panel can reopen as a sheet before its exit timer removes it.
    p.style.translate = ''
    p.style.maxHeight = ''
    p.style.overflowY = ''
  }
  if (anchor && !sheet) {
    follower = followPanel(anchor, p)
    follower.place()
  }
  document.addEventListener('pointerdown', onPointerDown, true)
  onCleanup(() => {
    document.removeEventListener('pointerdown', onPointerDown, true)
    follower?.stop()
    follower = undefined
  })
}, { flush: 'post' })

const visible = (el: HTMLElement) => el.getClientRects().length > 0
const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]'
/** The menu's items, or the panel's keyboard stops, in order, that can be seen. */
function menuItems(): HTMLElement[] {
  const p = panel.value
  if (!p) return []
  return Array.from(p.querySelectorAll<HTMLElement>('[role^="menuitem"], .menu__item')).filter(
    (el) => visible(el) && !el.matches(':disabled, [aria-disabled="true"]')
  )
}
function stops(): HTMLElement[] {
  const p = panel.value
  if (!p) return []
  return Array.from(p.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.tabIndex >= 0 && visible(el))
}

/** Opened from the keyboard (the trigger shows its focus ring): where focus goes in the panel. */
function keyboardTarget(): HTMLElement | null {
  const p = panel.value
  const a = props.anchor
  if (!p || !a || !a.matches(':focus-visible')) return null
  const items = props.role === 'menu' ? menuItems() : []
  return items.length ? (items.find((el) => el.classList.contains('is-checked')) ?? items[0]) : (stops()[0] ?? p)
}
function focusInside() {
  if (panel.value?.contains(document.activeElement)) return
  keyboardTarget()?.focus({ preventScroll: true })
}

function onKeydown(e: KeyboardEvent) {
  if (e.defaultPrevented) return
  if (e.key === 'Tab' && phone.value) {
    trapTab(e, panel.value)
    return
  }
  if (e.key === 'Tab') {
    const all = stops()
    const i = all.indexOf(document.activeElement as HTMLElement)
    const leaving = props.role === 'menu' || (e.shiftKey ? i <= 0 : i === all.length - 1)
    if (!leaving) return
    close()
    props.anchor?.focus({ preventScroll: true })
    // Shift+Tab stops on the trigger; Tab goes on from it to what follows (the browser's own move, after this)
    if (e.shiftKey) e.preventDefault()
    return
  }
  if (props.role !== 'menu' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const items = menuItems()
  if (!items.length) return
  e.preventDefault()
  const i = items.indexOf(document.activeElement as HTMLElement)
  const n =
    e.key === 'Home' ? 0
    : e.key === 'End' ? items.length - 1
    : e.key === 'ArrowDown' ? (i + 1) % items.length
    : (i - 1 + items.length) % items.length
  items[n].focus()
}

function onPointerDown(e: PointerEvent) {
  const t = e.target as Element | null
  // A card a row inside the panel teleports to the body (data-popover-keep: a model's pinned price card) is part of it.
  if (!t || panel.value?.contains(t) || props.anchor?.contains(t) || insideAbove(t) || t.closest('[data-popover-keep]')) return
  close()
}

watch(
  () => props.open,
  async (open) => {
    clearTimeout(exitTimer)
    if (open) {
      rendered.value = true
      await nextTick()
      if (!props.open || !panel.value) return
      focusInside()
      shown.value = props.open
      return
    }
    shown.value = false
    const finish = () => {
      rendered.value = false
    }
    if (isMotionReduced()) finish()
    else exitTimer = setTimeout(finish, EXIT_MS)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  clearTimeout(exitTimer)
})

defineExpose({ position, panel })
</script>

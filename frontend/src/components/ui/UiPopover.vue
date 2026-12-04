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
      :style="{ left: `${pos.left}px`, top: `${pos.top}px`, zIndex: zIndex, minWidth: minWidth ? `${minWidth}px` : undefined }"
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
import { nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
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
const shown = ref(false)
const above = ref(false)
const pos = reactive({ left: 0, top: 0 })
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

/*
 * Round 18 fix pass (R-render #4, R-logic #6, G6): the panel opens on the side of its trigger with room for it — below,
 * else above, else whichever side has more room — and is capped to that room (max-height; a panel laid out as a
 * column lets its list give up the height, so its search box and footer stay in view; any other scrolls). It follows
 * its trigger when the trigger moves (a scroll, a resize, the page's responsive reflow: the anchor and the page are
 * observed) and closes once the trigger has scrolled out of view. The cap is set on the element here, not bound in the
 * template, so the panel's natural height can be read with it off.
 */
function position() {
  const a = props.anchor
  const p = panel.value
  if (!a || !p) return
  const r = a.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  // (an anchor with no box — hidden, or not laid out — is not "out of view")
  const laidOut = r.width > 0 || r.height > 0
  if (props.open && !phone.value && laidOut && (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw)) {
    close()
    return
  }
  p.style.maxHeight = ''
  p.style.overflowY = ''
  const w = p.offsetWidth
  const h = p.offsetHeight
  let left = props.placement === 'bottom-end' ? r.right - w : r.left
  left = Math.min(Math.max(left, EDGE), vw - w - EDGE)
  const below = vh - EDGE - (r.bottom + GAP)
  const aboveRoom = r.top - GAP - EDGE
  const up = h > below && aboveRoom > below
  const room = Math.max(0, Math.floor(up ? aboveRoom : below))
  let height = h
  if (!phone.value && h > room) {
    height = room
    p.style.maxHeight = `${room}px`
    p.style.overflowY = 'auto'
  }
  above.value = up
  pos.left = Math.round(left)
  pos.top = Math.round(up ? r.top - GAP - height : r.bottom + GAP)
}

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

/* Scroll and resize can fire several times a frame (round 11, M): the panel is placed once per frame, in its rAF. */
let placeFrame = 0
function positionSoon() {
  if (placeFrame) return
  placeFrame = requestAnimationFrame(() => {
    placeFrame = 0
    position()
  })
}

/* The trigger's own size and the page's (a responsive reflow after a resize moves the trigger without a scroll). */
let layoutObserver: ResizeObserver | null = null
function listen(on: boolean) {
  if (on) {
    window.addEventListener('resize', positionSoon)
    window.addEventListener('scroll', positionSoon, { capture: true, passive: true })
    document.addEventListener('pointerdown', onPointerDown, true)
    if (typeof ResizeObserver !== 'undefined') {
      layoutObserver = new ResizeObserver(positionSoon)
      if (props.anchor) layoutObserver.observe(props.anchor)
      layoutObserver.observe(document.body)
    }
  } else {
    window.removeEventListener('resize', positionSoon)
    window.removeEventListener('scroll', positionSoon, { capture: true })
    document.removeEventListener('pointerdown', onPointerDown, true)
    layoutObserver?.disconnect()
    layoutObserver = null
    if (placeFrame) cancelAnimationFrame(placeFrame)
    placeFrame = 0
  }
}

watch(
  () => props.open,
  async (open) => {
    clearTimeout(exitTimer)
    if (open) {
      rendered.value = true
      await nextTick()
      // position() has laid the closed panel out, so the class can change now and the transition still runs from it:
      // no two frames of nothing before the menu starts to show.
      position()
      listen(true)
      // The panel's own size too (re-check #4: a list whose results arrive after it opened grew past the viewport):
      // placed again, and capped to the room, once a frame.
      if (layoutObserver && panel.value) layoutObserver.observe(panel.value)
      focusInside()
      shown.value = props.open
      return
    }
    listen(false)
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
  listen(false)
  clearTimeout(exitTimer)
})

defineExpose({ position, panel })
</script>

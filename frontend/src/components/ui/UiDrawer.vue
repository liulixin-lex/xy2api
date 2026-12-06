<template>
  <Teleport to="body">
    <div v-if="rendered" class="drawer-host" :class="{ 'is-open': shown, 'is-closing': !shown }" :style="{ zIndex }" :data-metric="shellMetric || undefined">
      <div class="drawer-scrim" @click="close" @wheel.prevent @touchmove.prevent></div>
      <!-- The panel's shadow, under it on the desktop: the panel is an opaque layer of its own and keeps ClearType on
           Windows (theme/crisp-text.css §3). It rides the panel's spring. -->
      <div ref="shade" class="drawer-shade" aria-hidden="true" :style="{ '--drawer-w': `${width}px` }"></div>
      <aside
        ref="panel"
        class="drawer"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
        :style="{ '--drawer-w': `${width}px` }"
        @keydown="onKeydown"
      >
        <!-- A phone: the drawer is a bottom sheet; its grab closes it, or pull it down (from the grab or the head) -->
        <UiSheetGrab v-if="phone" :sheet="panel" :handles="[head]" :enabled="open" @close="close" />
        <header ref="head" class="drawer__head">
          <div class="drawer__titles">
            <h2 :id="titleId" class="drawer__title"><slot name="title">{{ title }}</slot></h2>
            <div v-if="sub || $slots.sub" class="drawer__sub"><slot name="sub">{{ sub }}</slot></div>
          </div>
          <div class="drawer__nav">
            <template v-if="navigable">
              <button ref="prevBtn" type="button" class="icon-btn" :disabled="!hasPrev" :aria-label="t('nav.prevItem')" :title="`${t('nav.prevItem')} · K`" @click="emit('prev')">
                <Icon name="chevronUp" size="sm" />
              </button>
              <span v-if="positionText" class="drawer__pos num" aria-live="polite">{{ positionText }}</span>
              <button ref="nextBtn" type="button" class="icon-btn" :disabled="!hasNext" :aria-label="t('nav.nextItem')" :title="`${t('nav.nextItem')} · J`" @click="emit('next')">
                <Icon name="chevronDown" size="sm" />
              </button>
              <span class="drawer__sep"></span>
            </template>
            <button type="button" class="icon-btn" :aria-label="t('common.close')" :title="`${t('common.close')} · Esc`" @click="close">
              <Icon name="x" size="sm" />
            </button>
          </div>
        </header>
        <div v-if="$slots.header" class="drawer__extra"><slot name="header" /></div>
        <div v-if="$slots.tabs" class="drawer__tabs"><slot name="tabs" /></div>
        <div ref="body" class="drawer__body"><slot /></div>
      </aside>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/*
 * The detail drawer (theme/kit.css .drawer, fx-liquid.css): one panel on the right for every detail, over a thin
 * smoke scrim (no blur). The panel comes in 16px from the right on the soft spring and leaves on the fast one while it
 * and the scrim fade (a phone's sheet rises its whole height instead); opened or closed again mid-way it carries on from
 * where it is (utils/interactionSpring.ts). With reduced motion it is there, or gone, at once.
 * Previous / next (also K / J) walk the list it was opened from; Esc closes it and focus goes back to the opener.
 */
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useRootClass, ROOT_LAYER_OPEN } from '@/utils/rootClass'
import { useI18n } from 'vue-i18n'
import { createSpring, motionAllowed, riseIn } from '@/utils/interactionSpring'
import Icon from '@/components/icons/Icon.vue'
import UiSheetGrab from './UiSheetGrab.vue'
import { useCurrentShellMetric } from '@/composables/useShellMetric'
import { usePhoneShell } from '@/components/layout/phoneShell'
import { useOverlayLayer } from '@/composables/useOverlayLayer'

const props = withDefaults(
  defineProps<{
    open: boolean
    title?: string
    sub?: string
    /** The panel's width in px; below that the viewport less the gutters */
    width?: number
    /** Shows previous / next */
    navigable?: boolean
    hasPrev?: boolean
    hasNext?: boolean
    /** "3 / 20" */
    positionText?: string
    /**
     * The drawer's view (its tab): when it changes while open, the body comes in as a page's tab does (v-swap-in, F1:
     * the tabs swapped the body in one frame). Nothing on opening or with reduced motion.
     */
    swapKey?: unknown
  }>(),
  { title: '', sub: undefined, width: 560, navigable: false, hasPrev: false, hasNext: false, positionText: undefined, swapKey: undefined }
)

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'prev'): void
  (e: 'next'): void
}>()

const { t } = useI18n()
const titleId = `ui-drawer-${useId()}`
const EXIT_MS = 190

const panel = ref<HTMLElement | null>(null)
const shade = ref<HTMLElement | null>(null)
const head = ref<HTMLElement | null>(null)
const body = ref<HTMLElement | null>(null)
const prevBtn = ref<HTMLButtonElement | null>(null)
const nextBtn = ref<HTMLButtonElement | null>(null)
// Round 21: stepping to either end of the list disables the button just pressed. A focused button that turns disabled
// drops focus to the body, out of the panel, where K / J (onKeydown) and the Tab trap no longer reach (round 19's
// drawer-top). Before the button is disabled, focus goes to the panel, as on opening (it shows no ring).
watch([() => props.hasPrev, () => props.hasNext], ([prev, next]) => {
  const active = document.activeElement
  const disabling = (!prev && active === prevBtn.value) || (!next && active === nextBtn.value)
  if (active && disabling) panel.value?.focus({ preventScroll: true })
})
// A new view (tab) of an open drawer comes in once its content is patched (post flush): see `swapKey`.
watch(
  () => props.swapKey,
  (key, old) => {
    if (!props.open || key === old || !body.value) return
    riseIn(body.value)
  },
  { flush: 'post' }
)
/** A phone (≤820px): the drawer rises from the bottom edge (theme/phone.css) */
const phone = usePhoneShell()
/** The page's metric: the scrim and the drawer's light take it (mounted on body, away from the page's own) */
const shellMetric = useCurrentShellMetric()
const rendered = ref(false)
// A drawer host in <body> is a layer above the page, until its exit has played (theme/phone.css).
useRootClass(ROOT_LAYER_OPEN, () => rendered.value)
const shown = ref(false)
let exitTimer: ReturnType<typeof setTimeout> | undefined

const close = () => emit('update:open', false)

const { zIndex, trapTab } = useOverlayLayer(() => props.open, {
  root: computed(() => panel.value?.parentElement ?? null),
  panel,
  onEscape: close
})

function typing(el: EventTarget | null) {
  const e = el as HTMLElement | null
  return !!e && (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT' || e.isContentEditable)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Tab') {
    trapTab(e)
    return
  }
  if (!props.navigable || typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
  if ((e.key === 'j' || e.key === 'J') && props.hasNext) {
    e.preventDefault()
    emit('next')
  } else if ((e.key === 'k' || e.key === 'K') && props.hasPrev) {
    e.preventDefault()
    emit('prev')
  }
}

/** How far the desktop panel travels in from the right; a phone's sheet rises its whole height (plus the gap). */
const DESKTOP_TRAVEL = 16
const travel = createSpring()
// The shadow under the panel (desktop) takes the same spring and the same fade, so the two move as one.
const shadeTravel = createSpring()
function stopTravel() {
  travel.cancel()
  shadeTravel.cancel()
}
watch(
  () => props.open,
  async (open, _old, onCleanup) => {
    let stale = false
    onCleanup(() => {
      stale = true
    })
    clearTimeout(exitTimer)
    if (open) rendered.value = true
    await nextTick()
    if (stale || !panel.value) return
    const el = panel.value
    if (!motionAllowed()) {
      stopTravel()
      shown.value = open
      rendered.value = open
      return
    }
    // A sheet flicked shut by the finger is already on its way out (useSheetDrag): let it go and only drop the scrim.
    if (!open && el.classList.contains('is-dragging')) {
      stopTravel()
      shown.value = false
      exitTimer = setTimeout(() => (rendered.value = false), EXIT_MS)
      return
    }
    if (typeof el.animate !== 'function') {
      if (open) requestAnimationFrame(() => requestAnimationFrame(() => { if (!stale) shown.value = true }))
      else {
        shown.value = false
        exitTimer = setTimeout(() => (rendered.value = false), EXIT_MS)
      }
      return
    }
    // The panel's transform is the spring's (in from the side on the soft spring, out on the fast one, a new open or
    // close mid-way going on from where it is); the stylesheet only fades it, so its own transform must not transition.
    const axis = phone.value ? 'Y' : 'X'
    const away = phone.value ? el.offsetHeight + 24 : DESKTOP_TRAVEL
    el.style.transition = `opacity ${open ? '180ms ease-out' : '140ms ease-in'}`
    if (shade.value) shade.value.style.transition = el.style.transition
    // The closed style has been laid out (the element was just mounted): the fade starts from it.
    if (open) void el.offsetWidth
    shown.value = open
    if (shade.value) shadeTravel.move(shade.value, [open ? away : 0], [open ? 0 : away], open ? 'soft' : 'fast', ([v]) => `translate${axis}(${v}px)`)
    travel.move(el, [open ? away : 0], [open ? 0 : away], open ? 'soft' : 'fast', ([v]) => `translate${axis}(${v}px)`, () => {
      if (!props.open) rendered.value = false
    })
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  stopTravel()
  clearTimeout(exitTimer)
})

/** Scrolls the body back to the top (after previous / next). */
function resetScroll() {
  if (body.value) body.value.scrollTop = 0
}

defineExpose({ resetScroll })
</script>

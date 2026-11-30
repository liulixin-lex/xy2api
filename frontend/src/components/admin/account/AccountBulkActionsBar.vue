<template>
  <UiBulkBar :count="selectedIds.length" class="acct-bulk" data-test="bulk-bar" @clear="$emit('clear')">
    <span v-if="allResultsSelected" class="acct-bulk__note" data-test="bulk-all-note">{{ t('admin.accountsDesk.bulk.selectedAll', { n: selectedIds.length }) }}</span>
    <button
      v-else-if="totalResults > selectedIds.length"
      type="button"
      class="acct-bulk__link"
      :disabled="selectingAll"
      @click="$emit('select-all-results')"
    >{{ selectingAll ? t('admin.accounts.bulkActions.selectingAll') : t('admin.accounts.bulkActions.selectAllResults', { count: totalResults }) }}</button>
    <span class="cbar__divider" aria-hidden="true"></span>
    <div ref="actsRef" class="acct-bulk__acts" :class="{ 'is-folded': folded }" data-test="bulk-actions">
      <template v-if="!folded">
      <button
        v-for="action in SCHED_ACTIONS"
        :key="action"
        type="button"
        class="btn btn--ghost btn--sm"
        :data-test="`bulk-sched-${action}`"
        :disabled="schedBusy || (action === 'reset' && recoverBusy)"
        :aria-busy="schedBusy || (action === 'reset' && recoverBusy)"
        @click="$emit('sched-action', action, $event.currentTarget)"
      >{{ t(`admin.schedQuality.action.${action}`) }}</button>
      <span class="acct-bulk__sep" aria-hidden="true" />
      <button type="button" class="btn btn--ghost btn--sm" :disabled="schedulingBusy" :aria-busy="schedulingBusy" @click="$emit('toggle-schedulable', true)">
        <Icon name="play" size="sm" />{{ t('admin.accounts.bulkActions.enableScheduling') }}
      </button>
      <button type="button" class="btn btn--ghost btn--sm" :disabled="schedulingBusy" :aria-busy="schedulingBusy" @click="$emit('toggle-schedulable', false)">
        <Icon name="ban" size="sm" />{{ t('admin.accounts.bulkActions.disableScheduling') }}
      </button>
      <span class="acct-bulk__sep" aria-hidden="true" />
      </template>
      <button type="button" class="btn btn--secondary btn--sm" @click="$emit('edit-selected')"><Icon name="edit" size="sm" />{{ t('admin.accounts.bulkActions.edit') }}</button>
      <button
        ref="moreRef"
        type="button"
        class="btn btn--ghost btn--sm"
        aria-haspopup="menu"
        :aria-expanded="moreRect !== null"
        data-test="bulk-more"
        @click="toggleMore"
      >{{ t('common.more') }}<Icon name="chevronDown" size="xs" /></button>
    </div>

    <Teleport to="body">
      <div v-if="moreRect" ref="menuRootRef">
        <div class="fixed inset-0" :style="{ zIndex: layer.zIndex.value }" @click="moreRect = null" />
        <div
          ref="menuRef"
          role="menu"
          class="pop is-open acct-bulk__menu"
          :class="{ 'is-above': menuBox.above }"
          :style="{ position: 'fixed', top: `${menuBox.top}px`, right: `${Math.max(8, viewportWidth - moreRect.right)}px`, left: 'auto', zIndex: (layer.zIndex.value ?? 9998) + 1, '--acct-bulk-menu-h': menuBox.maxHeight === null ? undefined : `${menuBox.maxHeight}px` }"
          data-test="bulk-more-menu"
        >
          <div class="menu" data-test="bulk-more-list">
            <!-- Folded (round 10): the bar is too narrow for the quality and scheduling buttons; they come first here. -->
            <template v-if="folded">
              <button
                v-for="action in SCHED_ACTIONS"
                :key="action"
                type="button"
                role="menuitem"
                class="menu__item"
                :data-test="`bulk-sched-${action}`"
                :disabled="schedBusy || (action === 'reset' && recoverBusy)"
                :aria-busy="schedBusy || (action === 'reset' && recoverBusy)"
                @click="pickSched(action)"
              >{{ t(`admin.schedQuality.action.${action}`) }}</button>
              <div class="menu__sep" role="separator"></div>
              <button type="button" role="menuitem" class="menu__item" :disabled="schedulingBusy" :aria-busy="schedulingBusy" @click="pickScheduling(true)"><Icon name="play" size="sm" class="menu__icon" />{{ t('admin.accounts.bulkActions.enableScheduling') }}</button>
              <button type="button" role="menuitem" class="menu__item" :disabled="schedulingBusy" :aria-busy="schedulingBusy" @click="pickScheduling(false)"><Icon name="ban" size="sm" class="menu__icon" />{{ t('admin.accounts.bulkActions.disableScheduling') }}</button>
              <div class="menu__sep" role="separator"></div>
            </template>
            <button type="button" role="menuitem" class="menu__item" @click="pick('select-page')"><Icon name="check" size="sm" class="menu__icon" />{{ t('admin.accounts.bulkActions.selectCurrentPage') }}</button>
            <div class="menu__sep" role="separator"></div>
            <button type="button" role="menuitem" class="menu__item" @click="pick('reset-status')"><Icon name="refresh" size="sm" class="menu__icon" />{{ t('admin.accounts.bulkActions.resetStatus') }}</button>
            <button type="button" role="menuitem" class="menu__item" @click="pick('refresh-token')"><Icon name="key" size="sm" class="menu__icon" />{{ t('admin.accounts.bulkActions.refreshToken') }}</button>
            <button type="button" role="menuitem" class="menu__item" @click="pick('probe-upstream-billing')"><Icon name="sync" size="sm" class="menu__icon" />{{ t('admin.accounts.bulkActions.probeUpstreamBilling') }}</button>
            <button type="button" role="menuitem" class="menu__item" :disabled="iqBusy" :aria-busy="iqBusy" data-testid="bulk-iq-check" @click="pick('run-iq-check')"><Icon name="beaker" size="sm" class="menu__icon" />{{ t('admin.accounts.bulkActions.iqCheck') }}</button>
            <div class="menu__sep" role="separator"></div>
            <button type="button" role="menuitem" class="menu__item is-danger" @click="pick('delete')"><Icon name="trash" size="sm" class="menu__icon" />{{ t('admin.accounts.bulkActions.delete') }}</button>
          </div>
        </div>
      </div>
    </Teleport>
  </UiBulkBar>
</template>

<script setup lang="ts">
/**
 * The accounts page's bulk bar (prototype: the floating bar's content cross-fades into "selected N · actions · ✕";
 * design spec R2 6.1 #7 for the actions): selecting every result, the quality actions, scheduling on and off, edit,
 * and the rest under "More" (this page, reset status, refresh token, probe the upstream rate, IQ check, delete).
 * Rendered in the bar's bulk slot (PageBar #bulk); the ✕ and Esc clear the selection.
 */
import { nextTick, ref, shallowRef, watch } from 'vue'
import { useEventListener, useResizeObserver, useWindowSize } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { Icon } from '@/components/icons'
import UiBulkBar from '@/components/ui/UiBulkBar.vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { isPhoneShell } from '@/components/layout/phoneShell'

defineProps<{
  selectedIds: number[]
  totalResults: number
  selectingAll: boolean
  allResultsSelected: boolean
  schedulingBusy?: boolean
  iqBusy?: boolean
  /** A quality batch is still running. */
  schedBusy?: boolean
  /** A batch recovery is running, or one of the selected accounts is being recovered. */
  recoverBusy?: boolean
}>()

type MoreAction = 'select-page' | 'reset-status' | 'refresh-token' | 'probe-upstream-billing' | 'run-iq-check' | 'delete'
const emit = defineEmits([
  'delete',
  'edit-selected',
  'clear',
  'select-page',
  'select-all-results',
  'toggle-schedulable',
  'reset-status',
  'refresh-token',
  'probe-upstream-billing',
  'run-iq-check',
  'sched-action'
])

// 恢复 and 豁免: the small tests and the "demote" override went with backend 0.6.5.
const SCHED_ACTIONS = ['reset', 'exempt'] as const

const { t } = useI18n()
const { width: viewportWidth } = useWindowSize()
const moreRef = ref<HTMLElement | null>(null)
const menuRootRef = ref<HTMLElement | null>(null)
const menuRef = ref<HTMLElement | null>(null)
const moreRect = shallowRef<DOMRect | null>(null)

/**
 * Where the menu opens (Astra round-10 review #1): folded, it holds eleven items, taller than a phone's landscape screen
 * showing the desktop site (980×480). It opens under "More" while it fits there, as before; otherwise on the side with
 * more room in the visible viewport (the visual viewport: pinch zoom and an on-screen keyboard leave less of it), as
 * tall as that room, and its list scrolls inside. The phone shell (820px and below) keeps its bottom sheet
 * (theme/phone.css), which places and scrolls the menu itself: the room stays unset there.
 */
const MENU_GAP = 6
const MENU_EDGE = 8
const menuBox = shallowRef<{ top: number; above: boolean; maxHeight: number | null }>({ top: 0, above: false, maxHeight: null })
function placeMenu() {
  const trigger = moreRef.value
  if (!trigger || !moreRect.value) return
  const rect = trigger.getBoundingClientRect()
  const vv = window.visualViewport
  const viewTop = vv?.offsetTop ?? 0
  const viewBottom = viewTop + (vv?.height ?? window.innerHeight)
  const below = Math.max(0, Math.floor(viewBottom - rect.bottom - MENU_GAP - MENU_EDGE))
  const above = Math.max(0, Math.floor(rect.top - viewTop - MENU_GAP - MENU_EDGE))
  const menu = menuRef.value
  // The menu's whole height: its list's full height and the panel's own padding and border around it.
  const list = menu?.querySelector<HTMLElement>('.menu')
  const natural = menu && list ? list.scrollHeight + (menu.offsetHeight - list.clientHeight) : 0
  if (isPhoneShell() || natural <= below) {
    menuBox.value = { top: rect.bottom + MENU_GAP, above: false, maxHeight: null }
    return
  }
  const up = above > below
  const room = up ? above : below
  const height = Math.min(natural, room)
  // The list's own room: the panel's padding and border stay outside it.
  const chrome = menu && list ? menu.offsetHeight - list.clientHeight : 0
  menuBox.value = { top: up ? rect.top - MENU_GAP - height : rect.bottom + MENU_GAP, above: up, maxHeight: Math.max(0, room - chrome) }
}

function toggleMore() {
  if (moreRect.value) {
    moreRect.value = null
    return
  }
  const rect = moreRef.value?.getBoundingClientRect() ?? null
  menuBox.value = { top: (rect?.bottom ?? 0) + MENU_GAP, above: false, maxHeight: null }
  moreRect.value = rect
}
// Measured once the menu is rendered (before it is painted), and again when the window or the visible viewport changes.
watch(menuRef, (menu) => { if (menu) placeMenu() }, { flush: 'post' })
const replace = () => {
  if (!moreRect.value) return
  moreRect.value = moreRef.value?.getBoundingClientRect() ?? moreRect.value
  placeMenu()
}
useEventListener(window, 'resize', replace, { passive: true })
useEventListener(() => (typeof window === 'undefined' ? null : window.visualViewport), 'resize', replace, { passive: true })

function pick(action: MoreAction) {
  moreRect.value = null
  emit(action)
}

/**
 * Round 10: on a narrow bar (a phone showing the desktop site at 980px, 1024px beside the navigation) the actions do
 * not fit and the bar cut them off. They fold instead: the quality and scheduling buttons go first under "More", edit
 * and "More" stay. The row folds when its buttons are wider than the room it is given (the bar shrinks it), and
 * unfolds once its own width and the bar's free space (the spacer before ✕) hold the width they took. Both the row
 * and the bar are watched: a wider window leaves a folded row as it was and widens only the bar.
 */
const actsRef = ref<HTMLElement | null>(null)
const folded = ref(false)
let unfoldedWidth = 0
/** The bar's width when the row folded: a wider bar is worth a try (the buttons' width may differ by then, touch). */
let foldedBarWidth = 0
const fit = () => {
  const acts = actsRef.value
  if (!acts) return
  const bar = acts.parentElement
  if (!folded.value) {
    if (acts.scrollWidth > acts.clientWidth + 1) {
      unfoldedWidth = acts.scrollWidth
      foldedBarWidth = bar?.clientWidth ?? 0
      folded.value = true
    }
    return
  }
  const spacer = bar?.querySelector<HTMLElement>(':scope > .cbar__spacer')
  // Unfolded and measured in the same frame (a resize observation, then Vue's update before paint): a try that does
  // not fit folds again before it is drawn.
  if (acts.clientWidth + (spacer?.clientWidth ?? 0) >= unfoldedWidth || (bar?.clientWidth ?? 0) > foldedBarWidth + 8) {
    folded.value = false
    // Unfolded again, measure once more: a label may have changed meanwhile.
    void nextTick(fit)
  }
}
useResizeObserver(actsRef, fit)
useResizeObserver(() => actsRef.value?.parentElement ?? null, fit)
/** A quality action from the folded menu: its dialog opens beside "More". */
function pickSched(action: (typeof SCHED_ACTIONS)[number]) {
  const anchor = moreRef.value
  moreRect.value = null
  emit('sched-action', action, anchor)
}
function pickScheduling(on: boolean) {
  moreRect.value = null
  emit('toggle-schedulable', on)
}

// Escape closes the menu before the page below (design spec 0.2).
const layer = useOverlayLayer(() => moreRect.value !== null, { root: menuRootRef, modal: false, floor: 9998, onEscape: () => { moreRect.value = null } })
</script>

<style scoped>
.acct-bulk__acts {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 2px;
}
.acct-bulk__acts .btn {
  white-space: nowrap;
}
/* 3px a side (round 10): at 1440 beside the navigation the six buttons then fit the bar without folding. */
.acct-bulk__sep {
  width: 1px;
  height: 18px;
  margin: 0 3px;
  background: var(--line);
}
.acct-bulk__note {
  color: var(--ink-2);
  font-size: var(--fs-small);
  white-space: nowrap;
}
.acct-bulk__link {
  padding: 4px 2px;
  border: 0;
  background: none;
  color: var(--accent-ink);
  font-size: var(--fs-small);
  white-space: nowrap;
  cursor: pointer;
}
.acct-bulk__link:hover:not(:disabled) {
  text-decoration: underline;
}
.acct-bulk__link:disabled {
  color: var(--ink-3);
  cursor: progress;
}
.acct-bulk__link:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.acct-bulk__menu {
  min-width: 188px;
  padding: 4px;
}
/* Taller than the room on its side (placeMenu): the list scrolls inside the panel, which keeps its edge and glass. */
.acct-bulk__menu > .menu {
  max-height: var(--acct-bulk-menu-h, none);
  overflow-y: auto;
  overscroll-behavior: contain;
}
</style>

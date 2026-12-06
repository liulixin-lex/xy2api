<template>
  <Teleport to="body">
    <!-- appear：按需挂载（首次打开才渲染）的弹窗也播放进场动画 -->
    <Transition
      name="modal"
      appear
      @before-leave="layerHooks.onBeforeLeave"
      @after-leave="layerHooks.onAfterLeave"
      @leave-cancelled="layerHooks.onLeaveCancelled"
    >
      <div
        v-if="show"
        ref="rootRef"
        :class="['modal-overlay', { 'modal-overlay--sheet': asSheet }]"
        :style="{ zIndex: stackZ }"
        :aria-labelledby="dialogId"
        role="dialog"
        aria-modal="true"
        data-base-dialog
        @keydown.tab="trapTab($event, dialogRef)"
        @click.self="handleClose"
      >
        <!-- The panel's frame: on the desktop its shadow is drawn by .modal-shade under the panel, so the panel can be an
             opaque layer of its own and keep ClearType on Windows (theme/crisp-text.css §3); on a phone the frame is
             display: contents and the panel is the overlay's child as before. -->
        <div :class="['modal-frame', asSheet ? null : widthClasses]">
          <div class="modal-shade" aria-hidden="true"></div>
          <!-- Modal panel -->
          <div ref="dialogRef" :class="['modal-content', asSheet ? 'modal-content--sheet' : widthClasses, { 'modal-content--full': fullSheet }]" tabindex="-1" @click.stop>
            <!-- A phone: the dialog is a bottom sheet; its grab closes it, or pull it down (from the grab or the head) -->
            <UiSheetGrab v-if="phone && closable" :sheet="dialogRef" :handles="[headerRef]" :enabled="show" @close="emit('close')" />
            <!-- Header -->
            <div ref="headerRef" class="modal-header">
              <h3 :id="dialogId" class="modal-title flex min-w-0 items-center gap-1.5">
                <slot name="title">{{ title }}</slot>
              </h3>
              <div v-if="$slots['header-actions']" class="ml-auto mr-2 flex items-center gap-2">
                <slot name="header-actions"></slot>
              </div>
              <button
                v-if="showCloseButton"
                @click="emit('close')"
                class="dialog-close -mr-2 rounded-xl p-2 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 dark:text-dark-400 dark:hover:bg-dark-700 dark:hover:text-dark-200"
                :aria-label="closeLabel"
              >
                <Icon name="x" size="md" />
              </button>
            </div>

            <!-- Body -->
            <div ref="modalBodyRef" class="modal-body">
              <slot></slot>
            </div>

            <!-- Footer -->
            <div v-if="$slots.footer" class="modal-footer">
              <slot name="footer"></slot>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script lang="ts">
let dialogIdCounter = 0
</script>

<script setup lang="ts">
import { computed, watch, onMounted, onUnmounted, ref, nextTick, useId, getCurrentInstance } from 'vue'
import { useLayerRootClass, ROOT_LAYER_OPEN } from '@/utils/rootClass'
import Icon from '@/components/icons/Icon.vue'
import UiSheetGrab from '@/components/ui/UiSheetGrab.vue'
import { usePhoneShell } from '@/components/layout/phoneShell'
import { closeOverlay, holdFocus, isTopOverlay, openOverlay, syncOverlays, trapTab } from '@/utils/overlayStack'

// 生成唯一ID以避免多个对话框时ID冲突
const dialogId = `modal-title-${useId()}-${++dialogIdCounter}`
const dialogToken = Symbol('dialog')

// 焦点与叠放按 utils/overlayStack：打开时聚焦面板本身，Tab / Shift+Tab 留在层内，下层与页面 inert，
// 关闭时焦点交给仍可见的打开者。
const rootRef = ref<HTMLElement | null>(null)
const dialogRef = ref<HTMLElement | null>(null)
const modalBodyRef = ref<HTMLElement | null>(null)
const headerRef = ref<HTMLElement | null>(null)

type DialogWidth = 'narrow' | 'normal' | 'wide' | 'extra-wide' | 'full'

interface Props {
  show: boolean
  title: string
  width?: DialogWidth
  closeOnEscape?: boolean
  closeOnClickOutside?: boolean
  showCloseButton?: boolean
  /** Lowest z-index for this dialog; a dialog is always drawn above the layers opened before it. */
  zIndex?: number
  /** Changing it while open brings the dialog back to the top, with the focused element as its new opener. */
  raiseKey?: number
  /**
   * `sheet`: a panel along the bottom edge, the screen's full width (a phone's filters or column settings, BottomSheet);
   * the same focus trap, Escape and return of focus as the centred dialog.
   */
  placement?: 'center' | 'sheet'
  /**
   * A phone: keep the sheet at its content's height, for a confirmation (ConfirmDialog passes it). Every other dialog
   * is a form there and takes the full-height sheet, whatever its desktop width.
   */
  contentHeight?: boolean
}

interface Emits {
  (e: 'close'): void
}

const props = withDefaults(defineProps<Props>(), {
  width: 'normal',
  closeOnEscape: true,
  closeOnClickOutside: false,
  showCloseButton: true,
  zIndex: undefined,
  raiseKey: 0,
  placement: 'center',
  contentHeight: false
})

const emit = defineEmits<Emits>()

/** A phone (≤820px): every dialog rises from the bottom edge as a sheet (theme/phone.css) */
const phone = usePhoneShell()
/** A dialog in <body> is a layer above the page (theme/phone.css: the tab bar steps aside until it has faded out) */
const layerHooks = useLayerRootClass(ROOT_LAYER_OPEN, () => props.show)
const asSheet = computed(() => props.placement === 'sheet' || phone.value)
/** On a phone every dialog is a full-height sheet, its actions at the screen's foot (page guide §4); a sheet placed as
 *  one (filters, column settings) and a confirmation (said by `contentHeight`, never read off the width) keep their
 *  content's height. */
const fullSheet = computed(() => phone.value && props.placement === 'center' && !props.contentHeight)
/** The grab and a pull close it only where the dialog can be closed (its close button or Esc) */
const closable = computed(() => props.showCloseButton || props.closeOnEscape)

// The close button's name in the page language, from the app's i18n when it is installed (unit tests often mount
// without it).
const appT = getCurrentInstance()?.appContext.config.globalProperties.$t as ((key: string) => string) | undefined
const closeLabel = computed(() => appT?.('common.close') ?? 'Close')

// 层级由打开顺序决定（utils/overlayStack），后打开的在上
const stackZ = ref<number>()

const widthClasses = computed(() => {
  // Width guidance: narrow=confirm/short prompts, normal=standard forms,
  // wide=multi-section forms or rich content, extra-wide=analytics/tables,
  // full=full-screen or very dense layouts.
  const widths: Record<DialogWidth, string> = {
    narrow: 'max-w-md',
    normal: 'max-w-lg',
    wide: 'w-full sm:max-w-2xl md:max-w-3xl lg:max-w-4xl',
    'extra-wide': 'w-full sm:max-w-3xl md:max-w-4xl lg:max-w-5xl xl:max-w-6xl',
    full: 'w-full sm:max-w-4xl md:max-w-5xl lg:max-w-6xl xl:max-w-7xl'
  }
  return widths[props.width]
})

const handleClose = () => {
  if (props.closeOnClickOutside) {
    emit('close')
  }
}

const handleEscape = (event: KeyboardEvent) => {
  if (!event.defaultPrevented && props.show && props.closeOnEscape && event.key === 'Escape' && isTopOverlay(dialogToken)) {
    event.preventDefault()
    emit('close')
  }
}

async function open() {
  stackZ.value = openOverlay(dialogToken, { floor: props.zIndex, root: () => rootRef.value, panel: () => dialogRef.value })
  await nextTick()
  if (!props.show) return
  syncOverlays()
  if (modalBodyRef.value) modalBodyRef.value.scrollTop = 0
  dialogRef.value?.focus()
}

watch(
  () => props.show,
  (isOpen) => {
    if (isOpen) void open()
    else closeOverlay(dialogToken)
  },
  { immediate: true }
)

watch(() => props.raiseKey, () => {
  if (props.show) void open()
})

onMounted(() => {
  document.addEventListener('keydown', handleEscape)
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleEscape)
  closeOverlay(dialogToken)
})

defineExpose({ holdFocus: () => holdFocus(dialogToken) })
</script>

<style scoped>
/* Touch (pointer: coarse, mobile list plan): the close button is 40px to hit; a mouse keeps 36px. */
@media (pointer: coarse) {
  .dialog-close {
    display: inline-grid;
    min-width: 40px;
    min-height: 40px;
    place-items: center;
  }
}
</style>


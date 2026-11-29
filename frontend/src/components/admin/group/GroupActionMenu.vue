<template>
  <Teleport to="body">
    <div v-if="show && group && anchorRect" ref="rootRef">
      <div class="fixed inset-0" :style="{ zIndex: layer.zIndex.value }" @click="emit('close')"></div>
      <div
        ref="menuRef"
        role="menu"
        :aria-label="group.name"
        class="pop is-open gmenu menu overflow-y-auto overscroll-contain"
        :style="[menuStyle, { zIndex: (layer.zIndex.value ?? 9998) + 1 }]"
        data-test="group-action-menu"
        @click.stop
        @keydown="onKeydown"
      >
        <button v-if="actions.board" type="button" role="menuitem" :class="ITEM" data-test="menu-board" @click="pick('board')">
          <Icon name="chart" size="sm" class="menu__icon" />{{ t('admin.schedQuality.action.board') }}
        </button>
        <button v-if="actions.edit" type="button" role="menuitem" :class="ITEM" data-test="menu-edit" @click="pick('edit')">
          <Icon name="edit" size="sm" class="menu__icon" />{{ t('common.edit') }}
        </button>
        <button
          v-if="actions.duplicate"
          type="button"
          role="menuitem"
          :class="ITEM"
          :disabled="duplicating"
          data-test="menu-duplicate"
          @click="pick('duplicate')"
        >
          <Icon name="copy" size="sm" class="menu__icon" />{{ duplicating ? t('admin.groups.duplicating') : t('admin.groups.duplicate') }}
        </button>
        <button v-if="actions.composite" type="button" role="menuitem" :class="ITEM" data-test="menu-composite-routes" @click="pick('composite')">
          <Icon name="swap" size="sm" class="menu__icon" />{{ t('admin.groups.compositeRoutes.action') }}
        </button>
        <button v-if="actions.rate" type="button" role="menuitem" :class="ITEM" data-test="menu-rate-multipliers" @click="pick('rate')">
          <Icon name="dollar" size="sm" class="menu__icon" />{{ t('admin.groups.rateMultipliers') }}
        </button>
        <button v-if="actions.rpm" type="button" role="menuitem" :class="ITEM" data-test="menu-rpm-overrides" @click="pick('rpm')">
          <Icon name="bolt" size="sm" class="menu__icon" />{{ t('admin.groups.rpmOverrides') }}
        </button>
        <template v-if="actions.delete">
          <div class="menu__sep" role="separator"></div>
          <button type="button" role="menuitem" :class="[ITEM, 'is-danger']" data-test="menu-delete" @click="pick('delete')">
            <Icon name="trash" size="sm" class="menu__icon" />{{ t('common.delete') }}
          </button>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * A group row's actions below 1024px, where the row shows only "⋯" (mobile list plan): the buttons of the wide row in
 * the same order, each with its own permission and disabled state, the menu kept on screen. Its items come from
 * groupRowActions, so the row knows whether "⋯" has anything to offer.
 */
import { computed, ref, watch } from 'vue'
import { useResizeObserver, useWindowSize } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import type { GroupRowAction, GroupRowActions } from './groupRowActions'

const props = defineProps<{
  show: boolean
  group: { id: number; name: string } | null
  anchorRect: DOMRect | null
  actions: GroupRowActions
  duplicating?: boolean
}>()
const emit = defineEmits<{ close: []; action: [action: GroupRowAction] }>()
const { t } = useI18n()

// The pop's material and rows (theme/kit.css .pop, .menu): the same as the other row menus of the redesign.
const ITEM = 'menu__item gmenu-item'

function pick(action: GroupRowAction) {
  emit('action', action)
  emit('close')
}

const menuRef = ref<HTMLElement | null>(null)
const rootRef = ref<HTMLElement | null>(null)
const { width: viewportWidth, height: viewportHeight } = useWindowSize()
const PAD = 8
/** The page header's bottom: the menu never covers it, and scrolls inside when taller than the room under it. */
const HEADER = 65
const position = ref({ top: HEADER, left: PAD })
const menuStyle = computed(() => ({
  top: `${position.value.top}px`,
  left: `${position.value.left}px`,
  maxWidth: `${Math.max(0, viewportWidth.value - PAD * 2)}px`,
  maxHeight: `${Math.max(0, viewportHeight.value - HEADER - PAD)}px`,
}))
const place = () => {
  if (!menuRef.value || !props.anchorRect) return
  const { width, height } = menuRef.value.getBoundingClientRect()
  const anchor = props.anchorRect
  const gap = 4
  const maxTop = viewportHeight.value - height - PAD
  const top = anchor.bottom + gap <= maxTop ? anchor.bottom + gap : anchor.top - height - gap
  // Fields, not a new object: an unchanged place must not render the menu again (and measure it again).
  position.value.top = Math.max(HEADER, Math.min(top, maxTop))
  position.value.left = Math.max(PAD, Math.min(anchor.right - width, viewportWidth.value - width - PAD))
}
watch([menuRef, () => props.anchorRect, viewportWidth, viewportHeight], place, { flush: 'post' })
useResizeObserver(menuRef, place)

/**
 * Keys (Astra review 4): the menu takes focus on its first item when it opens; ↑ ↓ Home End move between the items;
 * Tab and Escape close it, and the page gives focus back to the row's "⋯".
 */
const items = () => [...(menuRef.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [])]
watch(menuRef, (el) => { if (el) items()[0]?.focus() }, { flush: 'post' })
function onKeydown(event: KeyboardEvent) {
  const list = items()
  if (!list.length) return
  const at = list.indexOf(document.activeElement as HTMLButtonElement)
  const to = (index: number) => { event.preventDefault(); list[(index + list.length) % list.length].focus() }
  if (event.key === 'ArrowDown') to(at + 1)
  else if (event.key === 'ArrowUp') to(at < 0 ? -1 : at - 1)
  else if (event.key === 'Home') to(0)
  else if (event.key === 'End') to(-1)
  else if (event.key === 'Tab') {
    event.preventDefault()
    emit('close')
  }
}

const layer = useOverlayLayer(() => props.show && !!props.group && !!props.anchorRect, {
  root: rootRef,
  modal: false,
  floor: 9998,
  onEscape: () => emit('close'),
})
</script>

<style scoped>
.gmenu {
  position: fixed;
  width: 208px;
  min-width: 0;
}
.gmenu-item:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.gmenu-item.is-danger .menu__icon {
  color: currentColor;
}
/* Touch: every item 40px high, 8px apart (the menu's gap, Astra review 2). */
@media (pointer: coarse) {
  .gmenu {
    gap: 8px;
  }
  .gmenu-item {
    min-height: 40px;
  }
}
</style>

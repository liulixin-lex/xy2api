<template>
  <button ref="grab" type="button" class="m-grab" :aria-label="label || t('nav.collapse')" data-test="sheet-grab" @click="onClick"></button>
</template>

<script setup lang="ts">
/*
 * The phone sheet's grab (theme/phone.css .m-grab): a real button at the top of every bottom sheet — the "all" panel,
 * drawers, popovers and menus, dialogs. A tap closes the sheet; press and pull it down and the sheet follows the
 * finger, closing past a quarter of its height or on a flick (useSheetDrag). A button, not a bare bar, so a finger on
 * it is not handed to the nearest control (the drawer's "previous"). Extra handles (the sheet's head) drag it too.
 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSheetDrag } from '@/composables/useSheetDrag'

const props = withDefaults(
  defineProps<{
    /** The sheet that follows the finger */
    sheet: HTMLElement | null | undefined
    /** More places a drag may start (the head) */
    handles?: Array<HTMLElement | null | undefined>
    label?: string
    enabled?: boolean
  }>(),
  { handles: () => [], label: undefined, enabled: true }
)

const emit = defineEmits<{ (e: 'close'): void }>()
const { t } = useI18n()
const grab = ref<HTMLElement | null>(null)

const { consumeClick } = useSheetDrag({
  sheet: () => props.sheet,
  handles: () => [grab.value, ...props.handles],
  enabled: () => props.enabled,
  onClose: () => emit('close')
})

function onClick(e: MouseEvent) {
  if (consumeClick(e)) return
  emit('close')
}
</script>

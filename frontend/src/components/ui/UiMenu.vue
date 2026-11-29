<template>
  <UiPopover
    :open="open"
    :anchor="anchor"
    :placement="placement"
    role="menu"
    :aria-label="ariaLabel"
    panel-class="pop--menu"
    @update:open="(v) => emit('update:open', v)"
  >
    <div ref="list" class="menu" @keydown="onKeydown">
      <template v-for="item in items" :key="item.key">
        <div v-if="item.separator" class="menu__sep" role="separator"></div>
        <button
          type="button"
          class="menu__item"
          :class="{ 'is-danger': item.danger, 'is-checked': item.checked }"
          :role="item.checked === undefined ? 'menuitem' : 'menuitemradio'"
          :aria-checked="item.checked === undefined ? undefined : item.checked ? 'true' : 'false'"
          :disabled="item.disabled"
          :data-key="item.key"
          @click="run(item)"
        >
          <Icon v-if="item.icon" :name="item.icon" size="sm" class="menu__icon" />
          <span>{{ item.label }}</span>
          <span v-if="item.meta" class="menu__meta num">{{ item.meta }}</span>
        </button>
      </template>
      <slot />
    </div>
  </UiPopover>
</template>

<script setup lang="ts">
/*
 * A menu in a popover (theme/kit.css .menu): ↑/↓ move, Enter or a click runs an item and closes the menu. Items with
 * `checked` are a choice (radio): the chosen one is in the accent ink with a dot.
 */
import { nextTick, ref, watch } from 'vue'
import Icon from '@/components/icons/Icon.vue'
import UiPopover from './UiPopover.vue'
import type { MenuItem } from './types'

const props = withDefaults(
  defineProps<{
    open: boolean
    anchor: HTMLElement | null
    items: MenuItem[]
    placement?: 'bottom-start' | 'bottom-end'
    ariaLabel?: string
  }>(),
  { placement: 'bottom-end', ariaLabel: undefined }
)

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'select', item: MenuItem): void
}>()

const list = ref<HTMLElement | null>(null)

const buttons = () => Array.from(list.value?.querySelectorAll<HTMLButtonElement>('.menu__item:not(:disabled)') ?? [])

// The pick first, then the close: a parent that forgets its row (or its anchor's owner) when the menu closes still has it
// while it handles the pick. Both run before Vue's next flush, so the close and whatever the pick opens land together.
function run(item: MenuItem) {
  emit('select', item)
  emit('update:open', false)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()
  const all = buttons()
  if (!all.length) return
  const i = all.indexOf(document.activeElement as HTMLButtonElement)
  const n = e.key === 'ArrowDown' ? (i + 1) % all.length : (i - 1 + all.length) % all.length
  all[n].focus()
}

// Opening from the keyboard puts focus on the first item (or the chosen one); a pointer leaves it on the trigger.
watch(
  () => props.open,
  async (open) => {
    if (!open) return
    await nextTick()
    const trigger = props.anchor
    if (trigger && trigger.matches(':focus-visible')) {
      const all = buttons()
      ;(all.find((b) => b.classList.contains('is-checked')) ?? all[0])?.focus({ preventScroll: true })
    }
  }
)
</script>

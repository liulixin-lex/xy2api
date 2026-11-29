/**
 * Shared stubs for the 3C list pages' specs (proxies, subscriptions, channels, channel monitor). The pages fill the
 * floating bar through PageBar, which teleports into the shell's header; a spec mounts the page without the shell, so
 * the bar's stub renders its slots in place. The tool row's segments and selects become plain selects named by their
 * test id, so a spec can pick a value.
 */
export { PageBarStub } from './accountsViewStubs'

export const SegmentedStub = {
  name: 'UiSegmented',
  props: ['modelValue', 'options'],
  emits: ['update:modelValue'],
  template:
    '<select :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)">' +
    '<option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option></select>'
}

export const SelectStub = {
  name: 'Select',
  props: ['modelValue', 'options', 'placeholder'],
  emits: ['update:modelValue', 'change'],
  template:
    '<select :data-filter="placeholder" :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value); $emit(\'change\', $event.target.value)">' +
    '<option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option></select>'
}

/** The kit menu, in place: its items as menu items, a click selects one. */
export const MenuStub = {
  name: 'UiMenu',
  props: ['open', 'items'],
  emits: ['select', 'update:open'],
  template:
    '<div v-if="open" role="menu"><button v-for="item in items" :key="item.key" type="button" role="menuitem" :data-key="item.key" :disabled="item.disabled" @click="$emit(\'update:open\', false); $emit(\'select\', item)">{{ item.label }}</button></div>'
}

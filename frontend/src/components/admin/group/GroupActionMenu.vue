<template>
  <UiMenu
    :open="show && !!group"
    :anchor="anchor"
    :items="items"
    :aria-label="group?.name"
    @update:open="(open) => !open && emit('close')"
    @select="onSelect"
  />
</template>

<script setup lang="ts">
/**
 * A group row's actions (the "⋯" of every row; mobile list plan): the wide row's actions in the same order, each with
 * its own permission and disabled state. It is the kit's menu (UiMenu): a popover beside "⋯" on the desktop, a modal
 * bottom sheet on a phone (batch 3F), the arrows between its items, Escape and a press outside closing it with focus
 * back on "⋯". Its items come from groupRowActions, so the row knows whether "⋯" has anything to offer. The menu
 * closes before it reports the item: the action carries the group it was opened for.
 */
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiMenu from '@/components/ui/UiMenu.vue'
import type { MenuItem } from '@/components/ui/types'
import type { GroupRowAction, GroupRowActions } from './groupRowActions'

const props = defineProps<{
  show: boolean
  group: { id: number; name: string } | null
  anchor: HTMLElement | null
  actions: GroupRowActions
  duplicating?: boolean
}>()
const emit = defineEmits<{ close: []; action: [action: GroupRowAction, group: { id: number; name: string }] }>()
const { t } = useI18n()

const items = computed<MenuItem[]>(() => {
  const a = props.actions
  const list: MenuItem[] = []
  if (a.board) list.push({ key: 'board', label: t('admin.schedQuality.action.board'), icon: 'chart' })
  if (a.edit) list.push({ key: 'edit', label: t('common.edit'), icon: 'edit' })
  if (a.duplicate) list.push({ key: 'duplicate', label: props.duplicating ? t('admin.groups.duplicating') : t('admin.groups.duplicate'), icon: 'copy', disabled: props.duplicating })
  if (a.composite) list.push({ key: 'composite', label: t('admin.groups.compositeRoutes.action'), icon: 'swap' })
  if (a.rate) list.push({ key: 'rate', label: t('admin.groups.rateMultipliers'), icon: 'dollar' })
  if (a.rpm) list.push({ key: 'rpm', label: t('admin.groups.rpmOverrides'), icon: 'bolt' })
  if (a.delete) list.push({ key: 'delete', label: t('common.delete'), icon: 'trash', danger: true, separator: true })
  return list
})

// The group the menu was opened for, kept past the close the menu reports before the item it ran.
let openedFor: { id: number; name: string } | null = null
watch(() => props.group, (group) => { if (group) openedFor = group }, { immediate: true })
const onSelect = (item: MenuItem) => {
  if (openedFor) emit('action', item.key as GroupRowAction, openedFor)
}
</script>

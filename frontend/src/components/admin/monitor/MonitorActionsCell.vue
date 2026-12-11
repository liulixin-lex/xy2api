<template>
  <!-- The row's frequent actions as 30px icon buttons (40px on touch, 8px apart), each named for a screen reader and in
       its tip: check now and edit; duplicate and delete are less frequent and wait in the "⋯" menu (round 11 D1: four
       icons on every row became two and the menu, as on the other lists). -->
  <div class="ld-ops">
    <button
      type="button"
      class="ld-op"
      :disabled="running || simulationRunning"
      v-tip="t('admin.channelMonitor.runNow')"
      data-testid="monitor-run"
      @click.stop="$emit('run', row)"
    >
      <Icon name="refresh" size="sm" :class="running ? 'animate-spin' : ''" />
      <span class="sr-only">{{ t('admin.channelMonitor.runNow') }}</span>
    </button>
    <button
      v-if="showSimulationActions"
      type="button"
      class="ld-op"
      :disabled="simulationRunning"
      v-tip="t('admin.channelMonitor.simulationNormal')"
      data-testid="monitor-sim-normal"
      @click.stop="$emit('generate-normal', row)"
    >
      <Icon :name="normalGenerating ? 'refresh' : 'plus'" size="sm" :class="normalGenerating ? 'animate-spin' : ''" />
      <span class="sr-only">{{ normalGenerating ? t('admin.channelMonitor.simulationGenerating') : t('admin.channelMonitor.simulationNormal') }}</span>
    </button>
    <button
      v-if="showSimulationActions"
      type="button"
      class="ld-op"
      :disabled="simulationRunning"
      v-tip="t('admin.channelMonitor.simulationDegraded')"
      data-testid="monitor-sim-degraded"
      @click.stop="$emit('generate-degraded', row)"
    >
      <Icon :name="degradedGenerating ? 'refresh' : 'exclamationTriangle'" size="sm" :class="degradedGenerating ? 'animate-spin' : ''" />
      <span class="sr-only">{{ degradedGenerating ? t('admin.channelMonitor.simulationGenerating') : t('admin.channelMonitor.simulationDegraded') }}</span>
    </button>
    <button
      v-if="showSimulationActions"
      type="button"
      class="ld-op"
      :disabled="simulationRunning"
      v-tip="t('admin.channelMonitor.simulationError')"
      data-testid="monitor-sim-error"
      @click.stop="$emit('generate-error', row)"
    >
      <Icon :name="errorGenerating ? 'refresh' : 'xCircle'" size="sm" :class="errorGenerating ? 'animate-spin' : ''" />
      <span class="sr-only">{{ errorGenerating ? t('admin.channelMonitor.simulationGenerating') : t('admin.channelMonitor.simulationError') }}</span>
    </button>
    <button type="button" class="ld-op" v-tip="t('common.edit')" data-testid="monitor-edit" @click.stop="$emit('edit', row)">
      <Icon name="edit" size="sm" />
      <span class="sr-only">{{ t('common.edit') }}</span>
    </button>
    <button
      ref="moreButton"
      type="button"
      class="ld-op"
      :class="{ 'is-open': menuOpen }"
      :aria-label="`${t('common.more')} ${row.name}`"
      aria-haspopup="menu"
      :aria-expanded="menuOpen ? 'true' : 'false'"
      v-tip="t('common.more')"
      data-testid="monitor-more"
      @click.stop="menuOpen = !menuOpen"
    >
      <Icon name="more" size="sm" />
    </button>
    <UiMenu
      :open="menuOpen"
      :anchor="moreButton"
      placement="bottom-end"
      :items="menuItems"
      :aria-label="`${t('common.more')} ${row.name}`"
      @update:open="(open: boolean) => (menuOpen = open)"
      @select="onSelect"
    >
      <p v-if="row.api_key_decrypt_failed" class="mac-note" data-testid="monitor-duplicate-note">{{ t('admin.channelMonitor.duplicateKeyUnavailable') }}</p>
    </UiMenu>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ChannelMonitor } from '@/api/admin/channelMonitor'
import Icon from '@/components/icons/Icon.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import type { MenuItem } from '@/components/ui/types'
import { vTip } from '@/utils/tip'

const props = withDefaults(defineProps<{
  row: ChannelMonitor
  running: boolean
  duplicating: boolean
  showSimulationActions?: boolean
  simulationRunning?: boolean
  normalGenerating?: boolean
  degradedGenerating?: boolean
  errorGenerating?: boolean
}>(), {
  showSimulationActions: false,
  simulationRunning: false,
  normalGenerating: false,
  degradedGenerating: false,
  errorGenerating: false,
})

const emit = defineEmits<{
  (e: 'run', row: ChannelMonitor): void
  (e: 'duplicate', row: ChannelMonitor): void
  (e: 'generate-normal', row: ChannelMonitor): void
  (e: 'generate-degraded', row: ChannelMonitor): void
  (e: 'generate-error', row: ChannelMonitor): void
  (e: 'edit', row: ChannelMonitor): void
  (e: 'delete', row: ChannelMonitor): void
}>()

const { t } = useI18n()
const moreButton = ref<HTMLElement | null>(null)
const menuOpen = ref(false)

/** Duplicate (its word while it runs; off while the stored key does not decrypt, the reason under the items), then
 *  delete. */
const menuItems = computed<MenuItem[]>(() => {
  const keyUnavailable = Boolean(props.row.api_key_decrypt_failed)
  return [
    {
      key: 'duplicate',
      icon: 'copy',
      label: props.duplicating ? t('admin.channelMonitor.duplicating') : t('admin.channelMonitor.duplicate'),
      disabled: props.duplicating || keyUnavailable
    },
    { key: 'delete', icon: 'trash', label: t('common.delete'), danger: true }
  ]
})

function onSelect(item: MenuItem) {
  if (item.key === 'duplicate') emit('duplicate', props.row)
  else if (item.key === 'delete') emit('delete', props.row)
}
</script>

<style scoped>
/* Why duplicate is off: a short muted note under the items, wrapping within the menu's width. */
.mac-note {
  max-width: 240px;
  margin: 4px 0 0;
  padding: 6px 10px 4px;
  border-top: 1px solid var(--line);
  color: var(--ink-3);
  font-size: var(--fs-micro);
  line-height: 1.5;
}
</style>

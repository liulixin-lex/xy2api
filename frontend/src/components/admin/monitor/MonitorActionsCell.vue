<template>
  <!-- The row's four actions as 30px icon buttons (40px on touch, 8px apart), each named for a screen reader and in its
       tip: check now, duplicate, edit, delete. -->
  <div class="ld-ops">
    <button
      type="button"
      class="ld-op"
      :disabled="running"
      v-tip="t('admin.channelMonitor.runNow')"
      data-testid="monitor-run"
      @click.stop="$emit('run', row)"
    >
      <Icon name="refresh" size="sm" :class="running ? 'animate-spin' : ''" />
      <span class="sr-only">{{ t('admin.channelMonitor.runNow') }}</span>
    </button>
    <button
      type="button"
      class="ld-op"
      data-testid="monitor-duplicate"
      :title="duplicateTitle"
      :disabled="duplicating || Boolean(row.api_key_decrypt_failed)"
      @click.stop="$emit('duplicate', row)"
    >
      <Icon name="copy" size="sm" />
      <span class="sr-only">{{ duplicating ? t('admin.channelMonitor.duplicating') : t('admin.channelMonitor.duplicate') }}</span>
    </button>
    <button type="button" class="ld-op" v-tip="t('common.edit')" data-testid="monitor-edit" @click.stop="$emit('edit', row)">
      <Icon name="edit" size="sm" />
      <span class="sr-only">{{ t('common.edit') }}</span>
    </button>
    <button type="button" class="ld-op mac-delete" v-tip="t('common.delete')" data-testid="monitor-delete" @click.stop="$emit('delete', row)">
      <Icon name="trash" size="sm" />
      <span class="sr-only">{{ t('common.delete') }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ChannelMonitor } from '@/api/admin/channelMonitor'
import Icon from '@/components/icons/Icon.vue'
import { vTip } from '@/utils/tip'

const props = defineProps<{
  row: ChannelMonitor
  running: boolean
  duplicating: boolean
}>()

defineEmits<{
  (e: 'run', row: ChannelMonitor): void
  (e: 'duplicate', row: ChannelMonitor): void
  (e: 'edit', row: ChannelMonitor): void
  (e: 'delete', row: ChannelMonitor): void
}>()

const { t } = useI18n()

const duplicateTitle = computed(() => {
  if (props.row.api_key_decrypt_failed) return t('admin.channelMonitor.duplicateKeyUnavailable')
  if (props.duplicating) return t('admin.channelMonitor.duplicating')
  return t('admin.channelMonitor.duplicate')
})
</script>

<style scoped>
@media (hover: hover) {
  .mac-delete:hover:not(:disabled) {
    color: var(--err-ink);
  }
}
</style>

<template>
  <BaseDialog
    :show="show"
    :title="t('admin.channelMonitor.form.selectKeyTitle')"
    width="wide"
    @close="$emit('close')"
  >
    <div class="space-y-3">
      <p class="text-xs text-gray-500 dark:text-gray-400">
        {{ t('admin.channelMonitor.form.selectKeyHint') }}
      </p>

      <div class="relative">
        <input
          v-model="search"
          type="text"
          class="input pl-9"
          :placeholder="t('keys.searchPlaceholder')"
        />
        <svg class="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" />
        </svg>
      </div>

      <div v-if="loading" class="py-6 text-center text-sm text-gray-500">
        {{ t('common.loading') }}
      </div>
      <div v-else-if="filteredKeys.length === 0" class="py-6 text-center text-sm text-gray-500">
        {{ t('admin.channelMonitor.form.noActiveKey') }}
      </div>
      <!-- Round 18 re-check (R-render #9): the shared table sizes each track to its content, gives the spare first as
           gaps of at most 40px and leaves the rest after the last column (no stretched tracks). A key name gets its
           one-line width first and wraps only at its cap, at its spaces, '-', '_', '.' and '/'; the mask and the group's
           capsule (one field: name, platform and rate) stay on one line. A row picks its key. -->
      <DataTable
        v-else
        data-test="key-picker-table"
        class="ld-frame max-h-96"
        :columns="columns"
        :data="filteredKeys"
        :sticky-first-column="false"
        :scroll-label="t('admin.channelMonitor.form.selectKeyTitle')"
        clickable-rows
        row-key="id"
        @row-click="(k: ApiKey) => $emit('pick', k)"
      >
        <template #cell-name="{ row: k }">
          <BreakText :text="k.name" kind="slug" class="font-medium text-gray-900 dark:text-fg-primary" />
        </template>
        <template #cell-key="{ row: k }">
          <span class="whitespace-nowrap font-mono text-xs text-gray-500 dark:text-gray-400">{{ maskApiKey(k.key) }}</span>
        </template>
        <template #cell-group="{ row: k }">
          <GroupBadge
            v-if="k.group"
            :name="k.group.name"
            :platform="k.group.platform"
            :subscription-type="k.group.subscription_type"
            :rate-multiplier="k.group.rate_multiplier"
            :user-rate-multiplier="userGroupRates[k.group.id]"
            always-show-rate
            :second-line="false"
          />
          <span v-else class="text-xs text-gray-400">—</span>
        </template>
      </DataTable>
    </div>
    <template #footer>
      <div class="flex justify-end">
        <button @click="$emit('close')" class="btn btn--secondary">
          {{ t('common.cancel') }}
        </button>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import '@/components/desk/list/listDesk.css'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ApiKey } from '@/types'
import type { Provider } from '@/api/admin/channelMonitor'
import BaseDialog from '@/components/common/BaseDialog.vue'
import DataTable from '@/components/common/DataTable.vue'
import type { Column } from '@/components/common/types'
import GroupBadge from '@/components/common/GroupBadge.vue'
import BreakText from '@/components/common/BreakText.vue'
import { maskApiKey } from '@/utils/maskApiKey'

const props = withDefaults(defineProps<{
  show: boolean
  loading: boolean
  keys: ApiKey[]
  provider: Provider
  userGroupRates?: Record<number, number>
}>(), {
  userGroupRates: () => ({}),
})

defineEmits<{
  (e: 'close'): void
  (e: 'pick', key: ApiKey): void
}>()

const { t } = useI18n()

const search = ref('')

// The name wraps at 160px only when the dialog has no room for its one-line width (the table gives that first).
const columns = computed<Column[]>(() => [
  { key: 'name', label: t('common.name'), wrap: 160 },
  { key: 'key', label: t('keys.apiKey') },
  { key: 'group', label: t('keys.group') }
])

watch(() => props.show, (shown) => {
  if (!shown) search.value = ''
})

const filteredKeys = computed<ApiKey[]>(() => {
  const q = search.value.trim().toLowerCase()
  return props.keys.filter((k) => {
    if (k.group?.platform !== props.provider) return false
    if (!q) return true
    return (
      k.name.toLowerCase().includes(q) ||
      k.key.toLowerCase().includes(q) ||
      (k.group?.name || '').toLowerCase().includes(q)
    )
  })
})
</script>


<template>
  <BaseDialog
    :show="show"
    :title="t('admin.announcements.readStatus')"
    width="extra-wide"
    @close="handleClose"
  >
    <div class="space-y-4">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="flex-1">
          <input
            v-model="search"
            type="text"
            class="input"
            :placeholder="t('admin.announcements.searchUsers')"
            @input="handleSearch"
          />
        </div>
        <UiButton variant="secondary" icon="refresh" icon-only :loading="loading" :label="t('common.refresh')" @click="load" />
      </div>

      <!-- The same table at every width, framed in the dialog; it scrolls sideways inside, the email frozen. -->
      <div class="ann-reads__frame">
        <DataTable
          :sticky-first-column="!phone"
          :scroll-label="t('admin.announcements.readStatus')"
          :columns="columns"
          :data="items"
          row-key="user_id"
          :loading="loading"
          :server-side-sort="true"
          default-sort-key="email"
          default-sort-order="asc"
          @sort="handleSort"
        >
          <!-- Round 18 (G4): the e-mail whole, breaking before its "@" only when it is wider than its 240px cap (the
               frozen identity cell's cap, 40% of the view, collapsed it to ~45px in the dialog: 5–11 lines a row). -->
          <template #cell-email="{ value }">
            <BreakText :text="value" kind="email" data-test="ann-reads-email" />
          </template>

          <template #cell-balance="{ value }">
            <span class="ann-reads__num" data-test="ann-reads-balance">${{ Number(value ?? 0).toFixed(2) }}</span>
          </template>

          <template #cell-eligible="{ value }">
            <span class="ann-reads__state" :class="{ 'is-quiet': !value }"><StatusDot :tone="value ? 'ok' : 'off'" />{{ value ? t('admin.announcements.eligible') : t('common.no') }}</span>
          </template>

          <template #cell-read_at="{ value }">
            <span class="ann-reads__time" :class="{ 'is-unread': !value }">{{ value ? formatListDateTime(value) : t('admin.announcements.unread') }}</span>
          </template>
        </DataTable>
      </div>

      <Pagination
        v-if="pagination.total > 0"
        :page="pagination.page"
        :total="pagination.total"
        :page-size="pagination.page_size"
        @update:page="handlePageChange"
        @update:pageSize="handlePageSizeChange"
      />
    </div>

    <template #footer>
      <UiButton variant="secondary" :label="t('common.close')" @click="handleClose" />
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { adminAPI } from '@/api/admin'
import { formatListDateTime } from '@/utils/format'
import type { AnnouncementUserReadStatus } from '@/types'
import type { Column } from '@/components/common/types'
import { usePhoneViewport } from '@/composables/useTableViewport'
import { getPersistedPageSize } from '@/composables/usePersistedPageSize'

import BaseDialog from '@/components/common/BaseDialog.vue'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import BreakText from '@/components/common/BreakText.vue'

const { t } = useI18n()
const appStore = useAppStore()
const phone = usePhoneViewport()

const props = defineProps<{
  show: boolean
  announcementId: number | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const loading = ref(false)
const search = ref('')

const pagination = reactive({
  page: 1,
  page_size: getPersistedPageSize(),
  total: 0,
  pages: 0
})

const sortState = reactive({
  sort_by: 'email',
  sort_order: 'asc' as 'asc' | 'desc'
})

const items = ref<AnnouncementUserReadStatus[]>([])

const columns = computed<Column[]>(() => [
  { key: 'email', label: t('common.email'), sortable: true, wrap: 240 },
  { key: 'username', label: t('admin.users.columns.username'), sortable: true },
  // Round 18 (G3): money right-aligned, the header's label ending where the figures do.
  { key: 'balance', label: t('common.balance'), sortable: true, align: 'right' },
  { key: 'eligible', label: t('admin.announcements.eligible') },
  { key: 'read_at', label: t('admin.announcements.readAt') }
])

let currentController: AbortController | null = null
let searchDebounceTimer: number | null = null

function resetDialogState() {
  loading.value = false
  search.value = ''
  items.value = []
  pagination.page = 1
  pagination.total = 0
  pagination.pages = 0
  sortState.sort_by = 'email'
  sortState.sort_order = 'asc'
}

function cancelPendingLoad(resetState = false) {
  if (searchDebounceTimer) {
    window.clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  currentController?.abort()
  currentController = null
  if (resetState) {
    resetDialogState()
  }
}

async function load() {
  if (!props.show || !props.announcementId) return

  currentController?.abort()
  const requestController = new AbortController()
  currentController = requestController
  const { signal } = requestController

  try {
    loading.value = true
    const res = await adminAPI.announcements.getReadStatus(
      props.announcementId,
      pagination.page,
      pagination.page_size,
      {
        search: search.value,
        sort_by: sortState.sort_by,
        sort_order: sortState.sort_order
      },
      { signal }
    )

    if (signal.aborted || currentController !== requestController) return

    items.value = res.items
    pagination.total = res.total
    pagination.pages = res.pages
    pagination.page = res.page
    // The page size stays the one asked for (review 11, P3-03), so the per-page select keeps a value it offers.
  } catch (error: any) {
    if (
      signal.aborted ||
      currentController !== requestController ||
      error?.name === 'AbortError' ||
      error?.code === 'ERR_CANCELED'
    ) {
      return
    }
    console.error('Failed to load read status:', error)
    appStore.showError(error.response?.data?.detail || t('admin.announcements.failedToLoadReadStatus'))
  } finally {
    if (currentController === requestController) {
      loading.value = false
      currentController = null
    }
  }
}

function handlePageChange(page: number) {
  pagination.page = page
  load()
}

function handlePageSizeChange(pageSize: number) {
  pagination.page_size = pageSize
  pagination.page = 1
  load()
}

function handleSort(key: string, order: 'asc' | 'desc') {
  sortState.sort_by = key
  sortState.sort_order = order
  pagination.page = 1
  load()
}

function handleSearch() {
  if (searchDebounceTimer) window.clearTimeout(searchDebounceTimer)
  searchDebounceTimer = window.setTimeout(() => {
    pagination.page = 1
    load()
  }, 300)
}

function handleClose() {
  cancelPendingLoad(true)
  emit('close')
}

watch(
  () => props.show,
  (v) => {
    if (!v) {
      cancelPendingLoad(true)
      return
    }
    pagination.page = 1
    load()
  }
)

watch(
  () => props.announcementId,
  () => {
    if (!props.show) return
    pagination.page = 1
    load()
  }
)

onUnmounted(() => {
  cancelPendingLoad()
})
</script>

<style scoped>
.ann-reads__frame {
  border: 1px solid var(--line);
}
.ann-reads__num {
  color: var(--ink-1);
  font-variant-numeric: tabular-nums;
}
.ann-reads__state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-1);
  white-space: nowrap;
}
.ann-reads__state.is-quiet,
.ann-reads__time {
  color: var(--ink-2);
  font-variant-numeric: tabular-nums;
}
.ann-reads__time.is-unread {
  color: var(--ink-3);
}
</style>

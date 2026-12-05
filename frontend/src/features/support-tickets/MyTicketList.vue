<template>
  <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value" data-testid="my-ticket-list">
    <template #table>
      <!-- The paper's first block (batch 3 page guide §1): the status, how many are open of how many allowed, the range. -->
      <div class="mt-tools" data-testid="my-ticket-tools">
        <UiSegmented v-model="status" size="sm" :options="statusOptions" :aria-label="t('supportTickets.columns.status')" data-testid="ticket-filter" />
        <span class="mt-tools__sp"></span>
        <ListColumnSettings :columns="optional" :is-visible="visibility.isVisible" :at-default="visibility.atDefault.value" test-id="ticket-columns" @toggle="visibility.toggle" @reset="visibility.reset" />
        <span v-if="summary" class="mt-open" data-testid="ticket-open-count">
          {{ t('ticketDesk.openOf') }} <span class="num">{{ summary.open_count }} / {{ summary.max_open }}</span>
        </span>
        <span class="mt-tools__range num" data-test="list-range">{{ rangeText }}</span>
      </div>

      <p v-if="loadError" class="mt-error" role="alert">{{ loadError }}</p>
      <div v-else ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col">
        <DataTable
          :head-class="paper.headClass.value"
          ref="tableRef"
          :scroll-label="t('supportTickets.title')"
          :columns="columns"
          :data="tickets"
          :loading="loading"
          row-key="id"
          :sticky-first-column="false"
          clickable-rows
          @row-click="openTicket"
        >
          <template #header-unread><span class="sr-only">{{ t('supportTickets.columns.unread') }}</span></template>
          <template #cell-unread="{ row }">
            <span v-if="row.user_unread" class="tk-unread" role="img" :aria-label="t('supportTickets.unread')" data-testid="ticket-unread"></span>
          </template>
          <template #cell-id="{ value }"><span class="ld-num">#{{ value }}</span></template>
          <template #cell-title="{ row }">
            <router-link :to="`/support-tickets/${row.id}`" class="tk-link" data-testid="ticket-row" @click.stop>{{ row.title }}</router-link>
          </template>
          <template #cell-category="{ row }">{{ row.category || t('supportTickets.noCategory') }}</template>
          <template #cell-status="{ row }">
            <TicketStatusBadge :status="row.status" />
          </template>
          <template #cell-message_count="{ value }">
            <span class="ld-num">{{ value }}</span>
          </template>
          <template #cell-last_message_at="{ value }">{{ formatRelativeTime(value) }}</template>
          <template #cell-last_message_role="{ row }">{{ row.last_message_role === 'user' ? t('supportTickets.detail.you') : t('supportTickets.detail.staff') }}</template>
          <template #empty>
            <div data-testid="ticket-empty"><EmptyState :title="t('supportTickets.empty')" /></div>
          </template>
        </DataTable>
      </div>
      <Pagination v-if="paper.pageScroll.value && total > pageSize" class="ld-pager" :page="page" :total="total" :page-size="pageSize" :show-page-size-selector="false" @update:page="changePage" />
    </template>

    <template v-if="!paper.pageScroll.value && total > pageSize" #pagination>
      <Pagination :page="page" :total="total" :page-size="pageSize" :show-page-size-selector="false" @update:page="changePage" />
    </template>
  </TablePageLayout>

  <CreateTicketDialog :show="createOpen" :summary="summary" @close="createOpen = false" @created="onCreated" />
</template>

<script setup lang="ts">
/**
 * The user's tickets (batch 4 · 4D, the list page like the staff's AdminTicketList): one paper holding the tool row
 * (the status, open of allowed, the range), the table and the pager; from 1024px the page scrolls and the header
 * sticks under the bar. A row opens its ticket. The page (SupportTicketsView) owns the floating bar: it calls load()
 * for refresh and openCreate() for "new ticket", and reads each load's time from `synced`.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import DataTable from '@/components/common/DataTable.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import Pagination from '@/components/common/Pagination.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { useTicketColumns } from './useTicketColumns'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import './ticketDesk.css'
import { useTableViewport } from '@/composables/useTableViewport'
import CreateTicketDialog from './CreateTicketDialog.vue'
import TicketStatusBadge from './TicketStatusBadge.vue'
import { useSupportTicketRequests } from './useSupportTicketRequests'
import { supportTicketErrorMessage } from './supportTickets'
import {
  getMySummary,
  listMyTickets,
  type SupportTicket,
  type SupportTicketDetail,
  type SupportTicketStatusFilter,
  type SupportTicketUserSummary,
} from '@/api/supportTickets'
import { useSupportTicketStore } from '@/stores/supportTickets'
import { formatRelativeTime } from '@/utils/format'

const emit = defineEmits<{ synced: [at: Date]; 'update:loading': [loading: boolean] }>()
const { t } = useI18n()
const router = useRouter()
const { desktop } = useTableViewport()
const ticketStore = useSupportTicketStore()

const pageSize = 20
const status = ref<SupportTicketStatusFilter>('')
const page = ref(1)
const total = ref(0)
const tickets = ref<SupportTicket[]>([])
const summary = ref<SupportTicketUserSummary | null>(null)
const loadError = ref('')
const createOpen = ref(false)
const requests = useSupportTicketRequests(() => `${status.value}:${page.value}`, () => {
  tickets.value = []
  total.value = 0
  summary.value = null
  loadError.value = ''
  createOpen.value = false
})
const { loading } = requests

const { columns, optional, visibility } = useTicketColumns(false)

const statusOptions = computed<Array<{ value: SupportTicketStatusFilter; label: string }>>(() => [
  { value: '', label: t('supportTickets.filters.all') },
  { value: 'open', label: t('supportTickets.filters.open') },
  { value: 'closed', label: t('supportTickets.status.closed') },
])

async function load() {
  const request = requests.begin()
  if (!request) return
  loadError.value = ''
  try {
    const [list, mine] = await Promise.all([
      listMyTickets({ status: status.value, page: page.value, page_size: pageSize }),
      getMySummary(),
    ])
    if (!request.current()) return
    tickets.value = list.items
    total.value = list.total
    summary.value = mine
    ticketStore.setUserUnread(mine.unread_count)
    emit('synced', new Date())
  } catch (err) {
    if (request.current()) loadError.value = supportTicketErrorMessage(err, t, 'supportTickets.loadFailed')
  } finally {
    request.finish()
  }
}

const tableAreaRef = ref<HTMLElement | null>(null)
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => tableRef.value?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(columns.value) })
const backToList = () => paper.scrollToList(() => tableRef.value?.scrollToTop?.())
const rangeText = computed(() => {
  if (!total.value) return '0 / 0'
  const from = (page.value - 1) * pageSize + 1
  const to = Math.min(page.value * pageSize, total.value)
  return t('admin.listDesk.range', { from, to, total: total.value })
})

function changePage(value: number) {
  page.value = value
  backToList()
  load()
}

function openTicket(row: SupportTicket) {
  router.push(`/support-tickets/${row.id}`)
}

function onCreated(detail: SupportTicketDetail) {
  createOpen.value = false
  router.push(`/support-tickets/${detail.ticket.id}`)
}

watch(status, () => {
  page.value = 1
  backToList()
  load()
})
watch(loading, (value) => emit('update:loading', value))
defineExpose({ load, openCreate: () => (createOpen.value = true) })
onMounted(load)
</script>

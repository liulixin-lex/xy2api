<template>
  <TablePageLayout class="ld-layout" :class="paper.layoutClass.value" table-layout :page-scroll="paper.pageScroll.value" data-testid="admin-ticket-list">
    <!-- A phone (mobile list plan): the list pages' phone toolbar, the status and the category in its bottom sheet. -->
    <template v-if="phone" #filters>
      <TableToolbar compact filter-sheet :filter-count="sheetChips.length" @clear-filters="clearSheetFilters">
        <template #search>
          <label class="table-toolbar__search-box">
            <span class="sr-only">{{ t('supportTickets.filters.keywordPlaceholder') }}</span>
            <Icon name="search" size="sm" class="table-toolbar__search-icon" />
            <input :value="keyword" type="text" :placeholder="t('supportTickets.filters.keywordPlaceholder')" class="table-toolbar__input" data-testid="ticket-keyword-phone" @input="onKeyword(($event.target as HTMLInputElement).value)" />
          </label>
        </template>
        <template #sheet>
          <div class="ld-sheet__field">
            <span class="ld-sheet__k">{{ t('supportTickets.columns.status') }}</span>
            <Select v-model="status" :options="statusOptions" :aria-label="t('supportTickets.columns.status')" data-testid="ticket-status-filter" />
          </div>
          <div v-if="categories.length" class="ld-sheet__field">
            <span class="ld-sheet__k">{{ t('supportTickets.filters.allCategories') }}</span>
            <Select v-model="category" :options="categoryOptions" :aria-label="t('supportTickets.filters.allCategories')" data-testid="ticket-category-filter" />
          </div>
        </template>
        <template #actions>
          <ListColumnSettings :columns="optional" :is-visible="visibility.isVisible" :at-default="visibility.atDefault.value" test-id="ticket-columns" @toggle="visibility.toggle" @reset="visibility.reset" />
        </template>
        <template #tags>
          <UiChip v-for="chip in sheetChips" :key="chip.key" :label="chip.label" :value="chip.value" tone="accent" @remove="removeSheetChip(chip.key)" />
        </template>
        <template #info>
          <span>{{ t('common.table.count', { n: total.toLocaleString() }) }}</span>
        </template>
      </TableToolbar>
    </template>

    <template #table>
      <!-- From 768px the paper's first block (batch 3 page guide §1): the keyword, the status, the category, the range. -->
      <ListToolRow v-if="!phone" class="tk-tools" :search="keyword" :placeholder="t('supportTickets.filters.keywordPlaceholder')" :range="pageRange" data-testid="ticket-keyword-row" @update:search="onKeyword">
        <UiSegmented v-model="status" size="sm" :options="statusOptions" :aria-label="t('supportTickets.columns.status')" data-testid="ticket-status-filter" />
        <Select v-if="categories.length" v-model="category" size="sm" class="tk-filter" :options="categoryOptions" :aria-label="t('supportTickets.filters.allCategories')" data-testid="ticket-category-filter" />
        <template #tools>
          <ListColumnSettings :columns="optional" :is-visible="visibility.isVisible" :at-default="visibility.atDefault.value" test-id="ticket-columns" @toggle="visibility.toggle" @reset="visibility.reset" />
        </template>
      </ListToolRow>

      <div ref="tableAreaRef" class="ld-table relative flex min-h-0 flex-1 flex-col">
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
            <span v-if="row.admin_unread" class="tk-unread" role="img" :aria-label="t('supportTickets.newFromUser')" data-testid="ticket-unread"></span>
          </template>
          <template #cell-id="{ value }"><span class="ld-num">#{{ value }}</span></template>
          <template #cell-title="{ row }">
            <router-link :to="`/admin/support-tickets/${row.id}`" class="tk-link" data-testid="ticket-row" @click.stop>{{ row.title }}</router-link>
          </template>
          <template #cell-category="{ row }">{{ row.category || t('supportTickets.noCategory') }}</template>
          <template #cell-user="{ row }">
            <BreakText :class="{ 'tk-deleted': row.user?.deleted }" kind="email" :text="row.user?.email || '—'" />
          </template>
          <template #cell-status="{ row }">
            <span class="ld-state" :class="{ 'is-quiet': row.status === 'closed' || row.status === 'replied' }" data-testid="ticket-status" :data-status="row.status">
              <StatusDot :tone="ticketTone(row.status)" />{{ t(`supportTickets.status.${row.status}`) }}
            </span>
          </template>
          <template #cell-message_count="{ value }">
            <span class="ld-num">{{ value }}</span>
          </template>
          <template #cell-last_message_at="{ value }">{{ formatRelativeTime(value) }}</template>
          <template #cell-last_message_role="{ row }">{{ row.last_message_role === 'user' ? t('supportTickets.detail.user') : t('supportTickets.detail.staff') }}</template>
          <template #empty>
            <p class="tbl-empty" data-test="table-empty">{{ t('supportTickets.adminEmpty') }}</p>
          </template>
        </DataTable>
      </div>
      <Pagination v-if="paper.pageScroll.value && total > 0" class="ld-pager" :page="page" :total="total" :page-size="servedSize" :max-page-size="PAGE_SIZE_MAX" @update:page="changePage" @update:page-size="changePageSize" />
    </template>

    <template v-if="!paper.pageScroll.value && total > 0" #pagination>
      <Pagination :page="page" :total="total" :page-size="servedSize" :max-page-size="PAGE_SIZE_MAX" @update:page="changePage" @update:page-size="changePageSize" />
    </template>
  </TablePageLayout>
</template>

<script setup lang="ts">
/**
 * The staff ticket list (batch 3 page guide §1, the list page): one paper holding the tool row (keyword, status,
 * category, range), the table and the pager; from 1024px the page scrolls and the header sticks under the bar. A row
 * opens its ticket's detail page. The page (SupportTicketsView) owns the floating bar: it calls load() for refresh and
 * reads each load's time from `synced`.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import TablePageLayout from '@/components/layout/TablePageLayout.vue'
import TableToolbar from '@/components/layout/TableToolbar.vue'
import Icon from '@/components/icons/Icon.vue'
import UiChip from '@/components/ui/UiChip.vue'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import Select from '@/components/common/Select.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import ListColumnSettings from '@/components/desk/list/ListColumnSettings.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { useTicketColumns } from './useTicketColumns'
import ListToolRow from '@/components/desk/list/ListToolRow.vue'
import BreakText from '@/components/common/BreakText.vue'
import './ticketDesk.css'
import { columnKeys, usePaperList } from '@/components/desk/list/usePaperList'
import '@/components/desk/list/listDesk.css'
import { useTableViewport } from '@/composables/useTableViewport'
import { ticketTone } from './supportTickets'
import { useSupportTicketRequests } from './useSupportTicketRequests'
import { supportTicketErrorMessage } from './supportTickets'
import { getAdminSummary, listTickets, type SupportTicket, type SupportTicketStatusFilter } from '@/api/supportTickets'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import { useAdminPermission } from '@/composables/useAdminPermission'
import { useAppStore } from '@/stores/app'
import { useSupportTicketStore } from '@/stores/supportTickets'
import { formatRelativeTime } from '@/utils/format'

const emit = defineEmits<{ synced: [at: Date]; 'update:loading': [loading: boolean] }>()
const { t } = useI18n()
const router = useRouter()
const { phone, desktop } = useTableViewport()
const appStore = useAppStore()
const ticketStore = useSupportTicketStore()
const { canView } = useAdminPermission('support_tickets')

const tickets = ref<SupportTicket[]>([])
const total = ref(0)
const page = ref(1)
/** The ticket API serves at most 100 a page: the pager offers no more and the request asks for no more (review 11, G3 #1). */
const PAGE_SIZE_MAX = API_PAGE_CAPS.supportTickets
const pageSize = ref(20)
/**
 * The size the page came back with: the range and the paging count it, not the size asked for. Apart from pageSize, which
 * is part of the request's identity (changing it clears the list).
 */
const servedSize = ref(20)
const status = ref<SupportTicketStatusFilter>('open')
const category = ref('')
const keyword = ref('')
const categories = ref<string[]>([])
let keywordTimer: ReturnType<typeof setTimeout> | undefined
const requests = useSupportTicketRequests(() => JSON.stringify([status.value, category.value, keyword.value, page.value, pageSize.value]), () => {
  tickets.value = []
  total.value = 0
}, () => canView.value)
const { loading } = requests

const { columns, optional, visibility } = useTicketColumns(true)

const statusOptions = computed(() => [
  { value: 'open', label: t('supportTickets.filters.open') },
  { value: 'pending', label: t('supportTickets.status.pending') },
  { value: 'processing', label: t('supportTickets.status.processing') },
  { value: 'replied', label: t('supportTickets.status.replied') },
  { value: 'closed', label: t('supportTickets.status.closed') },
  { value: '', label: t('supportTickets.filters.all') },
])

const categoryOptions = computed(() => [
  { value: '', label: t('supportTickets.filters.allCategories') },
  ...categories.value.map((name) => ({ value: name, label: name })),
])

async function load() {
  const request = requests.begin()
  if (!request) return
  try {
    const [list, summary] = await Promise.all([
      listTickets({
        status: status.value,
        category: category.value || undefined,
        keyword: keyword.value.trim() || undefined,
        page: page.value,
        page_size: Math.min(pageSize.value, PAGE_SIZE_MAX),
      }),
      getAdminSummary(),
    ])
    if (!request.current()) return
    tickets.value = list.items
    total.value = list.total
    servedSize.value = list.page_size > 0 ? list.page_size : Math.min(pageSize.value, PAGE_SIZE_MAX)
    emit('synced', new Date())
    categories.value = summary.categories
    ticketStore.setAdminPending(summary.pending_count)
  } catch (err) {
    if (request.current()) appStore.showError(supportTicketErrorMessage(err, t, 'supportTickets.loadFailed'))
  } finally {
    request.finish()
  }
}

const tableAreaRef = ref<HTMLElement | null>(null)
const tableRef = ref<InstanceType<typeof DataTable> | null>(null)
const paper = usePaperList({ area: tableAreaRef, scrollBox: () => tableRef.value?.tableWrapperEl ?? null, desktop, columns: () => columnKeys(columns.value) })
const backToList = () => paper.scrollToList(() => tableRef.value?.scrollToTop?.())
const pageRange = computed(() => ({
  from: total.value ? (page.value - 1) * servedSize.value + 1 : 0,
  to: Math.min(page.value * servedSize.value, total.value),
  total: total.value
}))

/** A phone's chosen filters under its toolbar: a status other than the default "not closed", a category. */
const sheetChips = computed(() => {
  const chips: { key: 'status' | 'category'; label: string; value: string }[] = []
  if (status.value !== 'open') chips.push({ key: 'status', label: t('supportTickets.columns.status'), value: statusOptions.value.find((o) => o.value === status.value)?.label ?? status.value })
  if (category.value) chips.push({ key: 'category', label: t('supportTickets.columns.category'), value: category.value })
  return chips
})
function removeSheetChip(key: 'status' | 'category') {
  if (key === 'status') status.value = 'open'
  else category.value = ''
}
function clearSheetFilters() {
  status.value = 'open'
  category.value = ''
}

function reload() {
  page.value = 1
  backToList()
  load()
}

function onKeyword(value: string) {
  keyword.value = value
  if (keywordTimer) clearTimeout(keywordTimer)
  keywordTimer = setTimeout(reload, 300)
}

function changePage(value: number) {
  page.value = value
  backToList()
  load()
}

function changePageSize(value: number) {
  pageSize.value = value
  servedSize.value = Math.min(value, PAGE_SIZE_MAX)
  reload()
}

function openTicket(row: SupportTicket) {
  router.push(`/admin/support-tickets/${row.id}`)
}

watch([status, category], reload)
watch(loading, (value) => emit('update:loading', value))
defineExpose({ load })
watch(canView, () => { void load() })
onMounted(load)
onBeforeUnmount(() => {
  if (keywordTimer) clearTimeout(keywordTimer)
})
</script>

<style scoped>
.tk-filter {
  width: 160px;
}
</style>

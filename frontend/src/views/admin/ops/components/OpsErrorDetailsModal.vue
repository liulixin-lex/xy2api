<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Select from '@/components/common/Select.vue'
import Icon from '@/components/icons/Icon.vue'
import '@/components/desk/list/listDesk.css'
import OpsErrorLogTable from './OpsErrorLogTable.vue'
import { opsAPI, type OpsErrorLog } from '@/api/admin/ops'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import { buildOpsErrorTimeParams } from '../utils/opsErrorParams'
import { normalizeTablePageSize } from '@/utils/tablePreferences'

interface Props {
  show: boolean
  timeRange: string
  customStartTime?: string | null
  customEndTime?: string | null
  platform?: string
  groupId?: number | null
  errorType: 'request' | 'upstream'
  resumeState?: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
  (e: 'openErrorDetail', errorId: number): void
}>()

const { t } = useI18n()


const loading = ref(false)
const rows = ref<OpsErrorLog[]>([])
const total = ref(0)
const page = ref(1)
/** The error list APIs serve at most 500 a page: the pager offers no more, and the paging goes by the size served (review 11, G3 #1). */
const PAGE_SIZE_MAX = API_PAGE_CAPS.opsErrorLogs
/** 10 a page, or the nearest size the site offers (the page-size select only lists those) */
const pageSize = ref(normalizeTablePageSize(10))

const q = ref('')
const statusCode = ref<number | 'other' | null>(null)
const phase = ref<string>('')
const errorOwner = ref<string>('')
const viewMode = ref<'errors' | 'excluded' | 'all'>('errors')


const modalTitle = computed(() => {
  return props.errorType === 'upstream' ? t('admin.ops.errorDetails.upstreamErrors') : t('admin.ops.errorDetails.requestErrors')
})

const statusCodeSelectOptions = computed(() => {
  const codes = [400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504, 529]
  return [
    { value: null, label: t('admin.opsDesk.errFilters.allCodes') },
    ...codes.map((c) => ({ value: c, label: String(c) })),
    { value: 'other', label: t('admin.ops.errorDetails.statusCodeOther') || 'Other' }
  ]
})

const ownerSelectOptions = computed(() => {
  return [
    { value: '', label: t('admin.opsDesk.errFilters.allOwners') },
    { value: 'provider', label: t('admin.ops.errorDetails.owner.provider') || 'provider' },
    { value: 'client', label: t('admin.ops.errorDetails.owner.client') || 'client' },
    { value: 'platform', label: t('admin.ops.errorDetails.owner.platform') || 'platform' }
  ]
})


const viewModeSelectOptions = computed(() => {
  return [
    { value: 'errors', label: t('admin.ops.errorDetails.viewErrors') || 'errors' },
    { value: 'excluded', label: t('admin.ops.errorDetails.viewExcluded') || 'excluded' },
    { value: 'all', label: t('common.all') }
  ]
})

const phaseSelectOptions = computed(() => {
  const options = [
    { value: '', label: t('admin.opsDesk.errFilters.allPhases') },
    { value: 'request', label: t('admin.ops.errorDetails.phase.request') || 'request' },
    { value: 'auth', label: t('admin.ops.errorDetails.phase.auth') || 'auth' },
    { value: 'account_auth', label: t('admin.ops.errorDetails.phase.account_auth') || 'account_auth' },
    { value: 'routing', label: t('admin.ops.errorDetails.phase.routing') || 'routing' },
    { value: 'upstream', label: t('admin.ops.errorDetails.phase.upstream') || 'upstream' },
    { value: 'network', label: t('admin.ops.errorDetails.phase.network') || 'network' },
    { value: 'internal', label: t('admin.ops.errorDetails.phase.internal') || 'internal' }
  ]
  return options
})

/** Any filter away from the opening state (upstream errors open on the upstream phase). */
const filtered = computed(() => !!q.value || statusCode.value !== null || phase.value !== (props.errorType === 'upstream' ? 'upstream' : '') || !!errorOwner.value || viewMode.value !== 'errors')

function close() {
  emit('update:show', false)
}

const sortBy = ref('created_at')
const sortOrder = ref<'asc' | 'desc'>('desc')

function onSort(nextSortBy: string, nextSortOrder: 'asc' | 'desc') {
  sortBy.value = nextSortBy
  sortOrder.value = nextSortOrder
  page.value = 1
  void fetchErrorLogs()
}

async function fetchErrorLogs() {
  if (!props.show) return

  loading.value = true
  try {
    const params: Record<string, any> = {
      page: page.value,
      page_size: Math.min(pageSize.value, PAGE_SIZE_MAX),
      view: viewMode.value,
      sort_by: sortBy.value,
      sort_order: sortOrder.value
    }
    Object.assign(params, buildOpsErrorTimeParams(props.timeRange, props.customStartTime, props.customEndTime))

    if (props.timeRange === 'custom') {
      if (props.customStartTime && props.customEndTime) {
        params.start_time = props.customStartTime
        params.end_time = props.customEndTime
        delete params.time_range
      } else {
        // Safety fallback: avoid sending time_range=custom (backend doesn't support it)
        params.time_range = '1h'
      }
    }

    const platform = String(props.platform || '').trim()
    if (platform) params.platform = platform
    if (typeof props.groupId === 'number' && props.groupId > 0) params.group_id = props.groupId

    if (q.value.trim()) params.q = q.value.trim()
    if (statusCode.value === 'other') params.status_codes_other = '1'
    else if (typeof statusCode.value === 'number') params.status_codes = String(statusCode.value)

    const phaseVal = String(phase.value || '').trim()
    if (phaseVal) params.phase = phaseVal

    const ownerVal = String(errorOwner.value || '').trim()
    if (ownerVal) params.error_owner = ownerVal


    const res = props.errorType === 'upstream'
      ? await opsAPI.listUpstreamErrors(params)
      : await opsAPI.listRequestErrors(params)
    rows.value = res.items || []
    total.value = res.total || 0
    if (res.page_size > 0) pageSize.value = res.page_size
  } catch (err) {
    console.error('[OpsErrorDetailsModal] Failed to fetch error logs', err)
    rows.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

// Opening (and Reset) set several filters and load once: the watchers below would load again for each value it
// changes (the upstream list's phase, a page or a search left from before), so they stand aside until this flush ends.
let resetting = false
let searchTimeout: number | null = null
function holdFilterWatchers() {
  resetting = true
  if (searchTimeout) window.clearTimeout(searchTimeout)
  void nextTick(() => {
    resetting = false
  })
}

  function resetFilters() {
    holdFilterWatchers()
    q.value = ''
    statusCode.value = null
    phase.value = props.errorType === 'upstream' ? 'upstream' : ''
    errorOwner.value = ''
    viewMode.value = 'errors'
    page.value = 1
    fetchErrorLogs()
  }


// Immediate: a deep link (?open_error_details=1) opens the list before the dialog mounts, so `show` is already true
// and would never change to load it.
watch(
  () => props.show,
  (open) => {
    if (!open) return
    if (props.resumeState) return
    holdFilterWatchers()
    page.value = 1
    pageSize.value = normalizeTablePageSize(10)
    resetFilters()
  },
  { immediate: true }
)

watch(
  () => [props.timeRange, props.customStartTime, props.customEndTime, props.platform, props.groupId] as const,
  () => {
    if (!props.show) return
    page.value = 1
    fetchErrorLogs()
  }
)

watch(
  () => [page.value, pageSize.value] as const,
  () => {
    if (!props.show || resetting) return
    fetchErrorLogs()
  }
)

watch(
  () => q.value,
  () => {
    if (!props.show || resetting) return
    if (searchTimeout) window.clearTimeout(searchTimeout)
    searchTimeout = window.setTimeout(() => {
      page.value = 1
      fetchErrorLogs()
    }, 350)
  }
)

watch(
  () => [statusCode.value, phase.value, errorOwner.value, viewMode.value] as const,
  () => {
    if (!props.show || resetting) return
    page.value = 1
    fetchErrorLogs()
  }
)
</script>

<template>
  <BaseDialog :show="show" :title="modalTitle" width="full" @close="close">
    <!-- Batch 3: the list page's tool row inside the dialog — the search, the four filters as small selects, the count,
         and "reset" while any filter differs from the opening state; then the error log table. -->
    <div class="oed" data-test="ops-error-details">
      <div class="oed__tools">
        <label class="oed__search">
          <span class="sr-only">{{ t('admin.ops.errorDetails.searchPlaceholder') }}</span>
          <Icon name="search" size="sm" class="oed__search-i" />
          <input v-model="q" type="search" class="oed__search-in" :placeholder="t('admin.ops.errorDetails.searchPlaceholder')" data-test="ops-error-search" />
        </label>
        <Select size="sm" class="oed__sel" :model-value="statusCode" :options="statusCodeSelectOptions" :aria-label="t('admin.opsDesk.errFilters.code')" @update:model-value="statusCode = $event as any" />
        <Select size="sm" class="oed__sel" :model-value="phase" :options="phaseSelectOptions" :aria-label="t('admin.opsDesk.errFilters.phase')" @update:model-value="phase = String($event ?? '')" />
        <Select size="sm" class="oed__sel" :model-value="errorOwner" :options="ownerSelectOptions" :aria-label="t('admin.opsDesk.errFilters.owner')" @update:model-value="errorOwner = String($event ?? '')" />
        <Select size="sm" class="oed__sel" :model-value="viewMode" :options="viewModeSelectOptions" :aria-label="t('admin.opsDesk.errFilters.view')" @update:model-value="viewMode = $event as any" />
        <button v-if="filtered" type="button" class="ld-filter__clear oed__reset" @click="resetFilters">{{ t('common.reset') }}</button>
        <span class="oed__sp"></span>
        <span class="oed__count ld-num">{{ t('admin.ops.errorDetails.total') }} {{ total.toLocaleString() }}</span>
      </div>

      <OpsErrorLogTable
        class="min-h-0 flex-1"
        :scroll-label="modalTitle"
        summary-first
        :rows="rows"
        :total="total"
        :loading="loading"
        :page="page"
        :page-size="pageSize"
        :max-page-size="PAGE_SIZE_MAX"
        @openErrorDetail="emit('openErrorDetail', $event)"
        @sort="onSort"
        @update:page="page = $event"
        @update:pageSize="pageSize = $event"
      />
    </div>
  </BaseDialog>
</template>

<style scoped>
.oed {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  gap: 12px;
}
.oed__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}
.oed__search {
  position: relative;
  display: inline-flex;
  width: 280px;
  max-width: 100%;
  height: 32px;
  align-items: center;
  border-radius: var(--r-ctl);
  background: var(--surface-base);
  box-shadow: inset 0 0 0 1px var(--line-strong);
}
.oed__search:focus-within {
  box-shadow: inset 0 0 0 1px var(--accent), 0 0 0 3px var(--accent-soft);
}
.oed__search-i {
  position: absolute;
  left: 10px;
  width: 15px;
  height: 15px;
  color: var(--ink-3);
  pointer-events: none;
}
.oed__search-in {
  width: 100%;
  height: 100%;
  padding: 0 10px 0 32px;
  border: 0;
  background: transparent;
  color: var(--ink-1);
  font-size: var(--fs-small);
  outline: none;
}
.oed__search-in::placeholder {
  color: var(--ink-3);
}
@media (pointer: coarse) {
  .oed__search {
    height: 40px;
  }
}
.oed__sel {
  width: 148px;
}
.oed__reset {
  margin: 0;
}
.oed__sp {
  flex: 1;
}
.oed__count {
  color: var(--ink-2);
  font-size: var(--fs-small);
  white-space: nowrap;
}
@media (max-width: 767px) {
  .oed__search {
    width: 100%;
  }
  .oed__sel {
    width: calc(50% - 5px);
  }
}
</style>

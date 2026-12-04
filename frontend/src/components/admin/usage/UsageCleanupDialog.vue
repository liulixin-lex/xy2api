<template>
  <BaseDialog :show="show" :title="t('admin.usage.cleanup.title')" width="wide" @close="handleClose">
    <div class="space-y-4">
      <!-- Round 17 review: the days to clean are always chosen here, whole calendar days. Opened from the rolling "last
           24 hours" the page hands no dates (they would reach back to yesterday's midnight, past what it lists), and the
           submission waits until both are picked, in order, valid and not after today (in the zone sent with the task);
           the bounds are written out below and in the confirmation. -->
      <fieldset class="cleanup-range" data-testid="cleanup-range">
        <legend class="text-sm font-semibold text-gray-700 dark:text-gray-200">{{ t('admin.usage.cleanup.range') }}</legend>
        <p class="text-xs text-gray-500 dark:text-gray-400">{{ t('admin.usage.cleanup.rangeHint') }}</p>
        <div class="mt-2 flex flex-wrap items-center gap-3">
          <label class="flex items-center gap-2 whitespace-nowrap text-sm text-gray-600 dark:text-gray-300">
            {{ t('admin.usage.cleanup.from') }}
            <input ref="startInput" v-model="localStartDate" class="input" type="date" required :max="localEndDate || today" data-testid="cleanup-start" @input="onDateInput" />
          </label>
          <label class="flex items-center gap-2 whitespace-nowrap text-sm text-gray-600 dark:text-gray-300">
            {{ t('admin.usage.cleanup.to') }}
            <input ref="endInput" v-model="localEndDate" class="input" type="date" required :min="localStartDate || undefined" :max="today" data-testid="cleanup-end" @input="onDateInput" />
          </label>
        </div>
        <p v-if="rangeInvalid" class="mt-2 text-sm text-rose-600 dark:text-rose-300" data-testid="cleanup-range-invalid">{{ t('admin.usage.cleanup.invalidRange') }}</p>
        <p v-else-if="rangeFuture" class="mt-2 text-sm text-rose-600 dark:text-rose-300" data-testid="cleanup-range-future">{{ t('admin.usage.cleanup.futureRange', { today }) }}</p>
        <p v-else-if="bothDates && !inputsValid" class="mt-2 text-sm text-rose-600 dark:text-rose-300" data-testid="cleanup-range-bad-input">{{ t('admin.usage.cleanup.invalidDate') }}</p>
        <p v-else-if="rangeReady" class="mt-2 text-sm font-medium text-gray-700 dark:text-gray-200" data-testid="cleanup-bounds">{{ t('admin.usage.cleanup.rangeBounds', rangeWords) }}</p>
        <p v-else class="mt-2 text-sm text-gray-500 dark:text-gray-400" data-testid="cleanup-range-missing">{{ t('admin.usage.cleanup.missingRange') }}</p>
      </fieldset>

      <!-- Only the filters the cleanup API applies (cleanup mode); a page filter it cannot apply is named below. -->
      <UsageFilters
        ref="filtersRef"
        v-model="localFilters"
        mode="cleanup"
        :start-date="localStartDate"
        :end-date="localEndDate"
        :exporting="false"
        :show-actions="false"
        @change="noop"
      />

      <div
        v-if="ignoredFilters.length"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
        role="alert"
        data-testid="cleanup-ignored"
      >
        <p class="font-semibold">{{ t('admin.usage.cleanup.ignoredTitle') }}</p>
        <ul class="mt-1 list-disc pl-5">
          <li v-for="item in ignoredFilters" :key="item.key">{{ t('admin.usage.cleanup.filterItem', { label: item.label, value: item.text }) }}</li>
        </ul>
        <p class="mt-1">{{ t('admin.usage.cleanup.ignoredHint') }}</p>
        <label class="mt-2 flex items-center gap-2 font-medium">
          <input v-model="ignoredAcknowledged" type="checkbox" data-testid="cleanup-ignored-ack" />
          {{ t('admin.usage.cleanup.ignoredAck') }}
        </label>
      </div>

      <div class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
        {{ t('admin.usage.cleanup.warning') }}
      </div>

      <div class="rounded-xl border border-gray-200 p-4 dark:border-dark-700">
        <div class="flex items-center justify-between">
          <h4 class="text-sm font-semibold text-gray-700 dark:text-gray-200">
            {{ t('admin.usage.cleanup.recentTasks') }}
          </h4>
          <button type="button" class="btn btn-ghost btn-sm" @click="loadTasks">
            {{ t('common.refresh') }}
          </button>
        </div>

        <div class="mt-3 space-y-2">
          <div v-if="tasksLoading" class="text-sm text-gray-500 dark:text-gray-400">
            {{ t('admin.usage.cleanup.loadingTasks') }}
          </div>
          <div v-else-if="tasks.length === 0" class="text-sm text-gray-500 dark:text-gray-400">
            {{ t('admin.usage.cleanup.noTasks') }}
          </div>
          <!-- Round 18 (G1/G3): a column each — the id, the state, the range, the deleted rows (right-aligned, one edge),
               the time created, the cancel button at the right; a failed task's error on its own line under the row. -->
          <div v-else class="overflow-x-auto">
            <table class="ucd-tasks" data-testid="cleanup-tasks">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>{{ t('common.status') }}</th>
                  <th>{{ t('admin.usage.cleanup.range') }}</th>
                  <th class="is-num">{{ t('admin.usage.cleanup.deletedRows') }}</th>
                  <th>{{ t('admin.usage.cleanup.createdAt') }}</th>
                  <th class="ucd-tasks__fill" aria-hidden="true"></th>
                  <th class="is-end">{{ t('common.actions') }}</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="task in tasks" :key="task.id">
                  <tr :class="{ 'has-err': task.error_message }">
                    <td class="num tx-3">#{{ task.id }}</td>
                    <td>
                      <span :class="statusClass(task.status)" class="rounded-full px-2 py-0.5 text-xs font-semibold">{{ statusLabel(task.status) }}</span>
                    </td>
                    <td class="num">{{ formatRange(task) }}</td>
                    <td class="is-num num" data-testid="cleanup-deleted-rows">{{ task.deleted_rows.toLocaleString() }}</td>
                    <td class="num tx-3">{{ formatDateTime(task.created_at) }}</td>
                    <td class="ucd-tasks__fill" aria-hidden="true"></td>
                    <td class="is-end">
                      <button
                        v-if="canCancel(task)"
                        type="button"
                        class="btn btn-ghost btn-xs text-rose-600 hover:text-rose-700 dark:text-rose-300"
                        @click="openCancelConfirm(task)"
                      >
                        {{ t('admin.usage.cleanup.cancel') }}
                      </button>
                    </td>
                  </tr>
                  <tr v-if="task.error_message" class="ucd-tasks__err">
                    <td colspan="7">{{ task.error_message }}</td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
        </div>

        <Pagination
          v-if="tasksTotal > tasksPageSize"
          class="mt-4"
          :total="tasksTotal"
          :page="tasksPage"
          :page-size="tasksPageSize"
          :show-page-size-selector="false"
          :show-jump="true"
          @update:page="handleTaskPageChange"
          @update:pageSize="handleTaskPageSizeChange"
        />
      </div>
    </div>

    <template #footer>
      <div class="flex justify-end gap-3">
        <button type="button" class="btn btn-secondary" @click="handleClose">
          {{ t('common.cancel') }}
        </button>
        <button type="button" class="btn btn-danger" :disabled="submitting || !canSubmit" data-testid="cleanup-submit" @click="openConfirm">
          {{ submitting ? t('admin.usage.cleanup.submitting') : t('admin.usage.cleanup.submit') }}
        </button>
      </div>
    </template>
  </BaseDialog>

  <ConfirmDialog
    :show="confirmVisible"
    :title="t('admin.usage.cleanup.confirmTitle')"
    :message="confirmMessage"
    :confirm-text="t('admin.usage.cleanup.confirmSubmit')"
    danger
    @confirm="submitCleanup"
    @cancel="confirmVisible = false"
  />

  <ConfirmDialog
    :show="cancelConfirmVisible"
    :title="t('admin.usage.cleanup.cancelConfirmTitle')"
    :message="t('admin.usage.cleanup.cancelConfirmMessage')"
    :confirm-text="t('admin.usage.cleanup.cancelConfirm')"
    danger
    @confirm="cancelTask"
    @cancel="cancelConfirmVisible = false"
  />
</template>

<script setup lang="ts">
import { computed, ref, watch, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import BaseDialog from '@/components/common/BaseDialog.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import Pagination from '@/components/common/Pagination.vue'
import UsageFilters from '@/components/admin/usage/UsageFilters.vue'
import { adminUsageAPI } from '@/api/admin/usage'
import type { AdminUsageQueryParams, UsageCleanupTask, CreateUsageCleanupTaskRequest } from '@/api/admin/usage'
import { localDate } from '@/components/admin/insight/insightTime'
import { cleanupFilterPayload, describeCleanupFilters, ignoredCleanupFilters } from './cleanupFilters'

interface Props {
  show: boolean
  filters: AdminUsageQueryParams
  /** The days to prefill (YYYY-MM-DD), or '' to open without a range (the page's rolling "last 24 hours") */
  startDate: string
  endDate: string
}

const props = defineProps<Props>()
const emit = defineEmits(['close'])

const { t } = useI18n()
const appStore = useAppStore()

const localFilters = ref<AdminUsageQueryParams>({})
const localStartDate = ref('')
const localEndDate = ref('')

const tasks = ref<UsageCleanupTask[]>([])
const tasksLoading = ref(false)
const tasksPage = ref(1)
const tasksPageSize = ref(5)
const tasksTotal = ref(0)
const submitting = ref(false)
const confirmVisible = ref(false)
const cancelConfirmVisible = ref(false)
const canceling = ref(false)
const cancelTarget = ref<UsageCleanupTask | null>(null)
let pollTimer: number | null = null
let taskRequestId = 0

const noop = () => {}

const getUserTimezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return 'UTC'
  }
}

/** Today's date (YYYY-MM-DD) in zone, the timezone the task is sent with. */
const todayIn = (zone: string) => {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
    return `${part('year')}-${part('month')}-${part('day')}`
  } catch {
    return localDate(new Date())
  }
}

/** Re-read when the dialog opens and on every date input or submission, so a dialog left open past midnight moves on. */
const today = ref(todayIn(getUserTimezone()))
const refreshToday = () => { today.value = todayIn(getUserTimezone()) }

const startInput = ref<HTMLInputElement | null>(null)
const endInput = ref<HTMLInputElement | null>(null)
/** Both date inputs pass their own constraints (required, min, max, a whole date), as the browser checks them. */
const inputsValid = ref(true)
const checkInputs = () => {
  inputsValid.value = [startInput.value, endInput.value].every((input) => !input || input.validity.valid)
}
const onDateInput = () => {
  refreshToday()
  checkInputs()
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const bothDates = computed(() => DATE.test(localStartDate.value) && DATE.test(localEndDate.value))
const rangeInvalid = computed(() => bothDates.value && localStartDate.value > localEndDate.value)
/** A last day after today (the first is then at most the last): records not written yet cannot be cleaned. */
const rangeFuture = computed(() => bothDates.value && !rangeInvalid.value && localEndDate.value > today.value)
/** Both days chosen, in order, not after today and valid in their inputs: only then can the task be submitted. */
const rangeReady = computed(() => bothDates.value && !rangeInvalid.value && !rangeFuture.value && inputsValid.value)
/** The exact bounds the task deletes: the first day's 00:00 to the end of the last day, in the browser's zone (sent along). */
const rangeWords = computed(() => ({ start: localStartDate.value, end: localEndDate.value, timezone: getUserTimezone() }))

const filtersRef = ref<InstanceType<typeof UsageFilters> | null>(null)
/** The filters the task applies (exactly what is sent), written out with the names the filter form knows. */
const appliedFilters = computed(() => {
  const tags = filtersRef.value?.tags ?? []
  const nameOf = (key: string) => tags.find((tag) => tag.key === key)?.text
  return describeCleanupFilters(cleanupFilterPayload(localFilters.value), t, {
    user: nameOf('user'), api_key: nameOf('api_key'), account: nameOf('account'), group: nameOf('group')
  })
})
/** Page filters the cleanup API cannot apply: named in the dialog, and the submission waits for their acknowledgement. */
const ignoredFilters = computed(() => ignoredCleanupFilters(localFilters.value, t))
const ignoredAcknowledged = ref(false)
const canSubmit = computed(() => rangeReady.value && (ignoredFilters.value.length === 0 || ignoredAcknowledged.value))

const joinFilters = (items: { label: string; text: string }[]) =>
  items.map((item) => t('admin.usage.cleanup.filterItem', { label: item.label, value: item.text })).join(t('admin.usage.cleanup.filterJoin'))
/** The confirmation: the bounds and exactly the filters applied, or that no other filter narrows the range. */
const confirmMessage = computed(() => {
  if (!rangeReady.value) return t('admin.usage.cleanup.confirmMessage')
  if (!appliedFilters.value.length) return t('admin.usage.cleanup.confirmRangeAll', rangeWords.value)
  return t('admin.usage.cleanup.confirmRangeFiltered', { ...rangeWords.value, filters: joinFilters(appliedFilters.value) })
})

watch([localStartDate, localEndDate, today], checkInputs, { flush: 'post' })

const resetFilters = () => {
  localFilters.value = { ...props.filters }
  localStartDate.value = props.startDate
  localEndDate.value = props.endDate
  localFilters.value.start_date = localStartDate.value
  localFilters.value.end_date = localEndDate.value
  ignoredAcknowledged.value = false
  refreshToday()
  tasksPage.value = 1
  tasksTotal.value = 0
}

const startPolling = () => {
  stopPolling()
  pollTimer = window.setInterval(() => {
    loadTasks()
  }, 10000)
}

const stopPolling = () => {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer)
    pollTimer = null
  }
}

const handleClose = () => {
  taskRequestId++
  stopPolling()
  confirmVisible.value = false
  cancelConfirmVisible.value = false
  canceling.value = false
  cancelTarget.value = null
  submitting.value = false
  emit('close')
}

const statusLabel = (status: string) => {
  const map: Record<string, string> = {
    pending: t('admin.usage.cleanup.status.pending'),
    running: t('admin.usage.cleanup.status.running'),
    succeeded: t('admin.usage.cleanup.status.succeeded'),
    failed: t('admin.usage.cleanup.status.failed'),
    canceled: t('admin.usage.cleanup.status.canceled')
  }
  return map[status] || status
}

const statusClass = (status: string) => {
  const map: Record<string, string> = {
    pending: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200',
    running: 'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200',
    succeeded: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200',
    failed: 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200',
    canceled: 'bg-gray-200 text-gray-600 dark:bg-dark-600 dark:text-gray-300'
  }
  return map[status] || 'bg-gray-100 text-gray-600'
}

const formatDateTime = (value?: string | null) => {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

const formatRange = (task: UsageCleanupTask) => {
  const start = formatDateTime(task.filters.start_time)
  const end = formatDateTime(task.filters.end_time)
  return `${start} ~ ${end}`
}

const loadTasks = async () => {
  if (!props.show) return
  const requestId = ++taskRequestId
  tasksLoading.value = true
  try {
    const res = await adminUsageAPI.listCleanupTasks({
      page: tasksPage.value,
      page_size: tasksPageSize.value
    })
    if (requestId !== taskRequestId) return
    tasks.value = res.items || []
    tasksTotal.value = res.total || 0
    if (res.page) {
      tasksPage.value = res.page
    }
    if (res.page_size) {
      tasksPageSize.value = res.page_size
    }
  } catch (error) {
    if (requestId !== taskRequestId) return
    console.error('Failed to load cleanup tasks:', error)
    appStore.showError(t('admin.usage.cleanup.loadFailed'))
  } finally {
    if (requestId === taskRequestId) tasksLoading.value = false
  }
}

const handleTaskPageChange = (page: number) => {
  tasksPage.value = page
  loadTasks()
}

const handleTaskPageSizeChange = (size: number) => {
  if (!Number.isFinite(size) || size <= 0) return
  tasksPageSize.value = size
  tasksPage.value = 1
  loadTasks()
}

const openConfirm = () => {
  refreshToday()
  checkInputs()
  if (!canSubmit.value) return
  confirmVisible.value = true
}

const canCancel = (task: UsageCleanupTask) => {
  return task.status === 'pending' || task.status === 'running'
}

const openCancelConfirm = (task: UsageCleanupTask) => {
  cancelTarget.value = task
  cancelConfirmVisible.value = true
}

const buildPayload = (): CreateUsageCleanupTaskRequest | null => {
  refreshToday()
  if (!canSubmit.value) {
    appStore.showError(t(rangeReady.value ? 'admin.usage.cleanup.ignoredTitle' : 'admin.usage.cleanup.missingRange'))
    return null
  }
  return {
    start_date: localStartDate.value,
    end_date: localEndDate.value,
    timezone: getUserTimezone(),
    ...cleanupFilterPayload(localFilters.value)
  }
}

const submitCleanup = async () => {
  const payload = buildPayload()
  if (!payload) {
    confirmVisible.value = false
    return
  }
  submitting.value = true
  confirmVisible.value = false
  try {
    await adminUsageAPI.createCleanupTask(payload)
    appStore.showSuccess(t('admin.usage.cleanup.submitSuccess'))
    loadTasks()
  } catch (error) {
    console.error('Failed to create cleanup task:', error)
    appStore.showError(t('admin.usage.cleanup.submitFailed'))
  } finally {
    submitting.value = false
  }
}

const cancelTask = async () => {
  const task = cancelTarget.value
  if (!task) {
    cancelConfirmVisible.value = false
    return
  }
  canceling.value = true
  cancelConfirmVisible.value = false
  try {
    await adminUsageAPI.cancelCleanupTask(task.id)
    appStore.showSuccess(t('admin.usage.cleanup.cancelSuccess'))
    loadTasks()
  } catch (error) {
    console.error('Failed to cancel cleanup task:', error)
    appStore.showError(t('admin.usage.cleanup.cancelFailed'))
  } finally {
    canceling.value = false
    cancelTarget.value = null
  }
}

watch(
  () => props.show,
  (show) => {
    if (show) {
      resetFilters()
      loadTasks()
      startPolling()
    } else {
      taskRequestId++
      stopPolling()
    }
  }
)

onUnmounted(() => {
  taskRequestId++
  stopPolling()
})
</script>

<style scoped>
/* The task list (round 18): one field a column, content-wide columns, the blank before the actions. */
.ucd-tasks { width: 100%; border-collapse: collapse; font-size: var(--fs-small, 13px); color: var(--ink-2); }
.ucd-tasks th { padding: 6px 10px; border-bottom: 1px solid var(--line); text-align: left; font-size: var(--fs-micro, 12px); font-weight: var(--fw-medium); color: var(--ink-3); white-space: nowrap; }
.ucd-tasks td { padding: 8px 10px; border-top: 1px solid var(--line); white-space: nowrap; vertical-align: middle; }
.ucd-tasks :is(th, td):not(.ucd-tasks__fill) { width: 1px; }
.ucd-tasks :is(th, td):first-child { padding-left: 0; }
.ucd-tasks :is(th, td):last-child { padding-right: 0; }
.ucd-tasks tbody tr:first-child td { border-top: 0; }
.ucd-tasks .ucd-tasks__fill { padding: 0; }
.ucd-tasks .is-num, .ucd-tasks .is-end { text-align: right; }
.ucd-tasks .tx-3 { color: var(--ink-3); }
.ucd-tasks tr.has-err td { padding-bottom: 2px; }
.ucd-tasks .ucd-tasks__err td { border-top: 0; padding-top: 0; white-space: normal; color: var(--err-ink); font-size: var(--fs-micro, 12px); }
</style>

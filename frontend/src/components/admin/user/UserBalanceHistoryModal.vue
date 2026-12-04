<template>
  <BaseDialog :show="show" :title="t('admin.users.balanceHistoryTitle')" width="wide" :close-on-click-outside="true" :z-index="40" @close="$emit('close')">
    <div v-if="user" class="space-y-4">
      <!-- User header: two-row layout with full user info -->
      <div class="border-b border-[color:var(--line)] pb-3">
        <!-- Row 1: avatar + email/username/created_at (left) + current balance (right) -->
        <div class="flex items-center gap-3">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <p class="wrap-anywhere font-medium text-gray-900 dark:text-fg-primary">{{ user.email }}</p>
              <span v-if="user.deleted_at" class="flex-shrink-0 inline-flex items-center rounded px-1 py-px text-xs font-medium leading-tight bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-400">
                {{ t('admin.usage.userDeletedBadge') }}
              </span>
              <span
                v-if="user.username"
                class="flex-shrink-0 text-xs text-gray-500 dark:text-dark-400"
              >
                {{ user.username }}
              </span>
            </div>
            <p class="text-xs text-gray-400 dark:text-dark-500">
              {{ t('admin.users.createdAt') }}: {{ formatDateTime(user.created_at) }}
            </p>
          </div>
          <!-- Current balance: prominent display on the right -->
          <div class="flex-shrink-0 text-right">
            <p class="text-xs text-gray-500 dark:text-dark-400">{{ t('admin.users.currentBalance') }}</p>
            <p class="text-xl font-semibold tabular-nums text-gray-900 dark:text-fg-primary">
              ${{ user.balance?.toFixed(2) || '0.00' }}
            </p>
          </div>
        </div>
        <!-- Row 2: notes + total recharged -->
        <div class="mt-2.5 flex items-center justify-between border-t border-gray-200/60 pt-2.5 dark:border-dark-600/60">
          <p class="min-w-0 flex-1 break-words text-xs text-gray-500 dark:text-dark-400">
            <template v-if="user.notes">{{ t('admin.users.notes') }}: {{ user.notes }}</template>
            <template v-else>&nbsp;</template>
          </p>
          <p class="ml-4 flex-shrink-0 text-xs text-gray-500 dark:text-dark-400">
            {{ t('admin.users.totalRecharged') }}: <span class="font-semibold text-emerald-600 dark:text-emerald-400">${{ totalRecharged.toFixed(2) }}</span>
          </p>
        </div>
      </div>

      <!-- Type filter + Action buttons -->
      <div class="flex items-center gap-3">
        <Select
          v-model="typeFilter"
          :options="typeOptions"
          class="w-56"
          @change="loadHistory(1)"
        />
        <!-- Deposit: the clear glass secondary -->
        <button
          v-if="!hideActions"
          @click="emit('deposit')"
          class="btn btn--secondary btn--sm"
        >
          <Icon name="plus" size="sm" />
          {{ t('admin.users.deposit') }}
        </button>
        <!-- Withdraw -->
        <button
          v-if="!hideActions"
          @click="emit('withdraw')"
          class="btn btn--secondary btn--sm"
        >
          <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 12H4" />
          </svg>
          {{ t('admin.users.withdraw') }}
        </button>
      </div>

      <!-- Loading -->
      <div v-if="loading" class="flex justify-center py-8">
        <svg class="h-8 w-8 animate-spin text-primary-500" fill="none" viewBox="0 0 24 24">
          <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
          <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
        </svg>
      </div>

      <!-- Empty state -->
      <div v-else-if="history.length === 0" class="py-8 text-center">
        <p class="text-sm text-gray-500">{{ t('admin.users.noBalanceHistory') }}</p>
      </div>

      <!-- History list. Round 18 (inventory /admin/users · 余额记录, G1, G4): a table, a field a column — the time, the
           type, the change, the redeem code written whole (until round 18 its first 8 characters and "...") with a copy
           button, the notes — instead of two stacks of three lines. -->
      <div v-else class="max-h-[28rem] overflow-auto border-t border-[color:var(--line)]">
        <table class="bh-table" data-test="balance-history-table">
          <thead>
            <tr>
              <th scope="col">{{ t('admin.users.balanceHistoryColumns.time') }}</th>
              <th scope="col">{{ t('admin.users.balanceHistoryColumns.type') }}</th>
              <th scope="col" class="bh-r">{{ t('admin.users.balanceHistoryColumns.change') }}</th>
              <th scope="col">{{ t('admin.users.balanceHistoryColumns.code') }}</th>
              <th scope="col">{{ t('admin.users.balanceHistoryColumns.notes') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in history" :key="item.id">
              <td class="bh-time">{{ formatDateTime(item.used_at || item.created_at) }}</td>
              <td>
                <span class="bh-type">
                  <Icon :name="getIconName(item)" size="sm" class="bh-type__icon" />
                  {{ getItemTitle(item) }}
                </span>
              </td>
              <td class="bh-r">
                <span :class="['bh-value', getValueColor(item)]">{{ formatValue(item) }}</span>
              </td>
              <td>
                <span v-if="isAdminType(item.type)" class="bh-muted">{{ t('redeem.adminAdjustment') }}</span>
                <button
                  v-else-if="item.code"
                  type="button"
                  class="bh-code"
                  v-tip="copiedKey === item.code ? t('common.copied') : t('common.copy')"
                  :aria-label="`${t('common.copy')} ${item.code}`"
                  data-test="balance-history-code"
                  @click="copyToClipboard(item.code)"
                >
                  <span>{{ item.code }}</span>
                  <Icon :name="copiedKey === item.code && copied ? 'check' : 'copy'" size="xs" class="bh-code__icon" />
                </button>
                <span v-else class="bh-muted">—</span>
              </td>
              <td class="bh-notes">
                <span v-if="item.notes" class="bh-notes__t"><BreakText :text="item.notes" kind="plain" /></span>
                <span v-else class="bh-muted">—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Pagination -->
      <div v-if="totalPages > 1" class="flex items-center justify-center gap-2 pt-2">
        <button
          :disabled="currentPage <= 1"
          class="btn btn--secondary px-3 py-1 text-sm"
          @click="loadHistory(currentPage - 1)"
        >
          {{ t('pagination.previous') }}
        </button>
        <span class="text-sm text-gray-500 dark:text-dark-400">
          {{ currentPage }} / {{ totalPages }}
        </span>
        <button
          :disabled="currentPage >= totalPages"
          class="btn btn--secondary px-3 py-1 text-sm"
          @click="loadHistory(currentPage + 1)"
        >
          {{ t('pagination.next') }}
        </button>
      </div>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI, type BalanceHistoryItem } from '@/api/admin'
import { formatDateTime } from '@/utils/format'
import type { AdminUser } from '@/types'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Select from '@/components/common/Select.vue'
import Icon from '@/components/icons/Icon.vue'
import BreakText from '@/components/common/BreakText.vue'
import { useClipboard } from '@/composables/useClipboard'
import { vTip } from '@/utils/tip'

const props = defineProps<{ show: boolean; user: AdminUser | null; hideActions?: boolean }>()
const emit = defineEmits(['close', 'deposit', 'withdraw'])
const { t } = useI18n()
const { copied, copiedKey, copyToClipboard } = useClipboard()

const history = ref<BalanceHistoryItem[]>([])
const loading = ref(false)
const currentPage = ref(1)
const total = ref(0)
const totalRecharged = ref(0)
const pageSize = 15
const typeFilter = ref('')
let requestVersion = 0

onUnmounted(() => { requestVersion++ })

const totalPages = computed(() => Math.ceil(total.value / pageSize) || 1)

// Type filter options
const typeOptions = computed(() => [
  { value: '', label: t('admin.users.allTypes') },
  { value: 'balance', label: t('admin.users.typeBalance') },
  { value: 'affiliate_balance', label: t('admin.users.typeAffiliateBalance') },
  { value: 'admin_balance', label: t('admin.users.typeAdminBalance') },
  { value: 'concurrency', label: t('admin.users.typeConcurrency') },
  { value: 'admin_concurrency', label: t('admin.users.typeAdminConcurrency') },
  { value: 'subscription', label: t('admin.users.typeSubscription') }
])

// Watch modal open
watch(() => props.show, (v) => {
  requestVersion++
  if (v && props.user) {
    typeFilter.value = ''
    loadHistory(1)
  }
})

const loadHistory = async (page: number) => {
  if (!props.user) return
  const version = ++requestVersion
  loading.value = true
  currentPage.value = page
  try {
    const res = await adminAPI.users.getUserBalanceHistory(
      props.user.id,
      page,
      pageSize,
      typeFilter.value || undefined
    )
    if (version !== requestVersion) return
    history.value = res.items || []
    total.value = res.total || 0
    totalRecharged.value = res.total_recharged || 0
  } catch (error) {
    if (version !== requestVersion) return
    console.error('Failed to load balance history:', error)
  } finally {
    if (version === requestVersion) loading.value = false
  }
}

// Helper: check if admin type
const isAdminType = (type: string) => type === 'admin_balance' || type === 'admin_concurrency'

// Helper: check if balance type (includes admin_balance)
const isBalanceType = (type: string) => type === 'balance' || type === 'admin_balance' || type === 'affiliate_balance'

// Helper: check if subscription type
const isSubscriptionType = (type: string) => type === 'subscription'

// Icon name based on type
const getIconName = (item: BalanceHistoryItem) => {
  if (isBalanceType(item.type)) return 'dollar'
  if (isSubscriptionType(item.type)) return 'badge'
  return 'bolt' // concurrency
}



// Value text color
const getValueColor = (item: BalanceHistoryItem) => {
  if (isBalanceType(item.type)) {
    return item.value >= 0
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-red-600 dark:text-red-400'
  }
  if (isSubscriptionType(item.type)) return 'text-purple-600 dark:text-purple-400'
  return item.value >= 0
    ? 'text-blue-600 dark:text-blue-400'
    : 'text-orange-600 dark:text-orange-400'
}

// Item title
const getItemTitle = (item: BalanceHistoryItem) => {
  switch (item.type) {
    case 'balance':
      return t('redeem.balanceAddedRedeem')
    case 'affiliate_balance':
      return t('redeem.balanceAddedAffiliate')
    case 'admin_balance':
      return item.value >= 0 ? t('redeem.balanceAddedAdmin') : t('redeem.balanceDeductedAdmin')
    case 'concurrency':
      return t('redeem.concurrencyAddedRedeem')
    case 'admin_concurrency':
      return item.value >= 0 ? t('redeem.concurrencyAddedAdmin') : t('redeem.concurrencyReducedAdmin')
    case 'subscription':
      return t('redeem.subscriptionAssigned')
    default:
      return t('common.unknown')
  }
}

// Format display value
const formatValue = (item: BalanceHistoryItem) => {
  if (isBalanceType(item.type)) {
    const sign = item.value >= 0 ? '+' : ''
    return `${sign}$${item.value.toFixed(2)}`
  }
  if (isSubscriptionType(item.type)) {
    const days = item.validity_days || Math.round(item.value)
    const groupName = item.group?.name || ''
    return groupName ? `${days}d - ${groupName}` : `${days}d`
  }
  // concurrency types
  const sign = item.value >= 0 ? '+' : ''
  return `${sign}${item.value}`
}
</script>

<style scoped>
/* Round 18: the history as a table — every column as wide as its content, figures right-aligned (G3), the code whole
   in monospace (G4), the notes wrapping at their natural points inside 240px. */
.bh-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fs-small, 13px);
}
.bh-table th {
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  color: var(--ink-3);
  font-weight: var(--fw-medium, 500);
  text-align: left;
  white-space: nowrap;
}
.bh-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  color: var(--ink-1);
  vertical-align: middle;
  white-space: nowrap;
}
.bh-table :is(th, td).bh-r {
  text-align: right;
}
.bh-table td.bh-time {
  color: var(--ink-2);
  font-variant-numeric: tabular-nums;
}
.bh-type {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.bh-type__icon {
  flex: none;
  color: var(--ink-3);
}
.bh-value {
  font-variant-numeric: tabular-nums;
  font-weight: var(--fw-strong, 600);
}
.bh-code {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--ink-2);
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 12px;
  cursor: pointer;
}
.bh-code:hover {
  color: var(--ink-1);
}
.bh-code:focus-visible {
  border-radius: var(--r-ctl, 4px);
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.bh-code__icon {
  flex: none;
  color: var(--ink-3);
}
.bh-table td.bh-notes {
  color: var(--ink-2);
  white-space: normal;
}
.bh-notes__t {
  display: block;
  width: max-content;
  max-width: 240px;
}
.bh-muted {
  color: var(--ink-3);
}
</style>

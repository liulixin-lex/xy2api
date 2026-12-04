<template>
  <AppLayout>
    <PageBar :stamp="barStamp" :refreshing="loadingHistory">
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :label="t('common.refresh')" :disabled="loadingHistory || submitting" data-test="redeem-refresh" @click="fetchHistory(historyPage)" />
      </template>
    </PageBar>

    <!-- The operation paper: the balance and the concurrency the code adds to, the code, the answer in place. -->
    <section class="paper rd-paper">
      <div class="rd-reads">
        <div class="rd-read">
          <span class="pd-k">{{ t('redeem.currentBalance') }}</span>
          <span class="t-hero" data-test="redeem-balance"><span class="u pre">$</span>{{ user?.balance?.toFixed(2) || '0.00' }}</span>
        </div>
        <div class="rd-read">
          <span class="pd-k">{{ t('redeem.concurrency') }}</span>
          <span class="t-num2" data-test="redeem-concurrency">{{ user?.concurrency || 0 }}<span class="u">{{ t('redeem.requests') }}</span></span>
        </div>
      </div>

      <form class="rd-form" @submit.prevent="handleRedeem">
        <label for="code" class="pd-h">
          {{ t('redeem.redeemCodeLabel') }}
          <UiHint :text="rulesText" />
        </label>
        <div class="rd-field">
          <input
            id="code"
            v-model="redeemCode"
            type="text"
            required
            autocomplete="off"
            spellcheck="false"
            :placeholder="t('redeem.redeemCodePlaceholder')"
            :disabled="submitting"
            :aria-invalid="errorMessage ? 'true' : undefined"
            :aria-describedby="errorMessage ? 'redeem-error' : undefined"
            class="input rd-input"
            :class="{ 'input-error': !!errorMessage }"
            data-test="redeem-input"
          />
          <button type="submit" :disabled="!redeemCode || submitting" class="btn btn--primary rd-go" data-test="redeem-submit">
            <Icon v-if="submitting" name="refresh" size="sm" class="animate-spin" />
            {{ submitting ? t('redeem.redeeming') : t('redeem.redeemButton') }}
          </button>
        </div>

        <!-- Failed: the reason under the field, in the error ink. -->
        <p v-if="errorMessage" id="redeem-error" class="rd-err" role="alert" data-test="redeem-error">
          <template v-if="!errorMessage.startsWith(t('redeem.redeemFailed'))"><b>{{ t('redeem.redeemFailed') }}</b><span class="ld-sep">·</span></template>{{ errorMessage }}
        </p>

        <!-- Done: the mark, the message, what was added and the new totals. -->
        <transition name="rd-fade">
          <div v-if="redeemResult" class="rd-done" role="status" data-test="redeem-result">
            <PayMark tone="ok" :size="32" />
            <div class="rd-done__body">
              <p class="rd-done__t">{{ t('redeem.redeemSuccess') }}</p>
              <p v-if="redeemResult.message" class="rd-done__m">{{ redeemResult.message }}</p>
              <dl class="pd-kv pd-kv--tight rd-done__kv">
                <template v-if="redeemResult.type === 'balance'">
                  <dt>{{ t('redeem.added') }}</dt>
                  <dd class="is-plus">${{ redeemResult.value.toFixed(2) }}</dd>
                </template>
                <template v-else-if="redeemResult.type === 'concurrency'">
                  <dt>{{ t('redeem.added') }}</dt>
                  <dd class="is-plus">{{ redeemResult.value }} {{ t('redeem.concurrentRequests') }}</dd>
                </template>
                <!-- A subscription: its group and its validity, each a fact of its own (round 18, G1). -->
                <template v-else-if="redeemResult.type === 'subscription'">
                  <template v-if="redeemResult.group_name">
                    <dt>{{ t('payDesk.redeem.group') }}</dt>
                    <dd class="is-plus" data-test="redeem-result-group">{{ redeemResult.group_name }}</dd>
                  </template>
                  <template v-if="redeemResult.validity_days">
                    <dt>{{ t('payDesk.redeem.validity') }}</dt>
                    <dd class="is-plus" data-test="redeem-result-validity">{{ t('redeem.subscriptionDays', { days: redeemResult.validity_days }) }}</dd>
                  </template>
                </template>
                <template v-if="redeemResult.new_balance !== undefined">
                  <dt>{{ t('redeem.newBalance') }}</dt>
                  <dd>${{ redeemResult.new_balance.toFixed(2) }}</dd>
                </template>
                <template v-if="redeemResult.new_concurrency !== undefined">
                  <dt>{{ t('redeem.newConcurrency') }}</dt>
                  <dd>{{ redeemResult.new_concurrency }} {{ t('redeem.requests') }}</dd>
                </template>
              </dl>
            </div>
          </div>
        </transition>
      </form>
    </section>

    <!-- The record table: what each code or adjustment changed, and when. -->
    <section class="paper rd-hist ld-layout">
      <div class="pd-tools">
        <h2 class="pd-tools__t">{{ t('redeem.recentActivity') }}</h2>
        <span class="pd-tools__sp"></span>
        <!-- No "0 / 0" over an empty list: its one line below says so (round 11 D2) -->
        <span v-if="historyTotal > 0" class="pd-tools__range ld-num" data-test="redeem-range">{{ rangeText }}</span>
      </div>
      <div class="ld-table">
        <DataTable :sticky-first-column="!phone" :scroll-label="t('redeem.recentActivity')" :columns="historyColumns" :data="history" :loading="loadingHistory" row-key="id">
          <!-- What it gave, in its kind's colour (utils/categoryTone.ts: balance, concurrency, subscription) -->
          <template #cell-type="{ row }">
            <CategoryTag kind="redeemType" :value="row.type" data-test="redeem-type">{{ getHistoryItemTitle(row) }}</CategoryTag>
          </template>
          <template #cell-code="{ row }">
            <span v-if="!isAdminAdjustment(row.type)" class="pd-mono rd-code">{{ row.code }}</span>
            <span v-else class="ld-muted">{{ t('redeem.adminAdjustment') }}</span>
          </template>
          <!-- The change alone: an amount, a number of days or a concurrency step (the group is a column of its own). -->
          <template #cell-value="{ row }">
            <span class="ld-num rd-value" :class="{ 'is-minus': row.value < 0 && !isSubscriptionType(row.type) }" data-test="redeem-value">{{ formatHistoryValue(row) }}</span>
          </template>
          <!-- A subscription's group: whole words, never inside its brackets. -->
          <template #cell-group="{ row }">
            <BreakText v-if="isSubscriptionType(row.type) && row.group?.name" :text="row.group.name" kind="name" class="rd-group" data-test="redeem-group" />
            <CellEmpty v-else />
          </template>
          <!-- The notes wrap inside the column's cap (Column.wrap) at their natural points only. -->
          <template #cell-notes="{ row }">
            <BreakText v-if="row.notes" :text="row.notes" kind="name" class="rd-note" data-test="redeem-notes" />
            <CellEmpty v-else />
          </template>
          <!-- When: the time over its day, in the site's list format (as the orders list). -->
          <template #cell-used_at="{ value }">
            <div v-if="value" class="ld-c" data-test="redeem-time">
              <span class="ld-c__p ld-num">{{ timeOf(value) }}</span>
              <span class="ld-c__s ld-num">{{ dayOf(value) }}</span>
            </div>
            <CellEmpty v-else />
          </template>
          <template #empty>
            <p class="tbl-empty">{{ t('redeem.historyWillAppear') }}</p>
          </template>
        </DataTable>
      </div>
      <Pagination
        v-if="historyTotal > 0"
        class="ld-pager"
        :page="historyPage"
        :total="historyTotal"
        :page-size="historyPageSize"
        :max-page-size="HISTORY_PAGE_SIZE_MAX"
        @update:page="fetchHistory($event)"
        @update:page-size="onPageSize"
      />
    </section>
  </AppLayout>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useAppStore } from '@/stores/app'
import { useSubscriptionStore } from '@/stores/subscriptions'
import { redeemAPI, authAPI, type RedeemHistoryItem } from '@/api'
import { API_PAGE_CAPS } from '@/api/pageCaps'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import DataTable from '@/components/common/DataTable.vue'
import Pagination from '@/components/common/Pagination.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import BreakText from '@/components/common/BreakText.vue'
import { usePhoneViewport } from '@/composables/useTableViewport'
import type { Column } from '@/components/common/types'
import CategoryTag from '@/components/common/CategoryTag.vue'
import UiHint from '@/components/ui/UiHint.vue'
import PayMark from '@/components/payment/PayMark.vue'
import '@/components/desk/list/listDesk.css'
import '@/components/payment/payDesk.css'
import { formatListDateTime } from '@/utils/format'

const { t } = useI18n()
const phone = usePhoneViewport()
const authStore = useAuthStore()
const appStore = useAppStore()
const subscriptionStore = useSubscriptionStore()

const user = computed(() => authStore.user)

const redeemCode = ref('')
const submitting = ref(false)
const redeemResult = ref<{
  message: string
  type: string
  value: number
  new_balance?: number
  new_concurrency?: number
  group_name?: string
  validity_days?: number
} | null>(null)
const errorMessage = ref('')

// History data
const history = ref<RedeemHistoryItem[]>([])
const loadingHistory = ref(false)
const historyPage = ref(1)
/** The history API serves at most 100 a page: the pager offers no more, and the paging goes by the size served (review 11, G3 #1). */
const HISTORY_PAGE_SIZE_MAX = API_PAGE_CAPS.redeemHistory
const historyPageSize = ref(20)
const historyTotal = ref(0)
let historyRequest = 0
let loadedHistoryPageSize = 20
const contactInfo = ref('')
/** "Updated at": each history answer. */
const barStamp = ref<string | null>(null)

/** The rules once shown in their own card, now in the code's ⓘ (the support contact after the third). */
const rulesText = computed(() =>
  [
    t('redeem.redeemCodeHint'),
    t('redeem.codeRule1'),
    t('redeem.codeRule2'),
    contactInfo.value ? `${t('redeem.codeRule3')} ${contactInfo.value}` : t('redeem.codeRule3'),
    t('redeem.codeRule4')
  ].join('\n')
)

/*
 * Round 18 (G1, G2, G4): the change carries the value alone (a subscription's group is a column of its own); every
 * column as wide as its content (the notes no longer take the room the others leave); the group and the notes wrap
 * inside their caps at their natural points only.
 */
const historyColumns = computed((): Column[] => [
  { key: 'type', label: t('payDesk.redeem.type') },
  { key: 'code', label: t('redeem.redeemCodeLabel') },
  { key: 'value', label: t('payDesk.redeem.change'), align: 'right' },
  // 160px: a usual group name (「GPT-企业专线（不降智）」, 13 characters, about 155px) on one line.
  { key: 'group', label: t('payDesk.redeem.group'), wrap: 160 },
  // 220px: production notes are labels of up to 24 characters (two lines at most); a cap the bracketed half of a
  // long note nearly fills, so the box is hardly wider than its longest line.
  { key: 'notes', label: t('payDesk.redeem.note'), wrap: 220 },
  { key: 'used_at', label: t('payDesk.redeem.time') }
])

/** A time over its day: two short lines instead of one long one (as the admin lists). */
const timeOf = (value: string) => formatListDateTime(value).split(' ').pop() ?? ''
const dayOf = (value: string) => formatListDateTime(value).split(' ').slice(0, -1).join(' ')

const rangeText = computed(() => {
  const total = historyTotal.value
  const from = (historyPage.value - 1) * historyPageSize.value + 1
  const to = Math.min(historyPage.value * historyPageSize.value, total)
  return t('admin.listDesk.range', { from: from.toLocaleString('en-US'), to: to.toLocaleString('en-US'), total: total.toLocaleString('en-US') })
})

function onPageSize(size: number) {
  historyPageSize.value = size
  fetchHistory(1)
}

// Helper functions for history display
const isBalanceType = (type: string) => {
  return type === 'balance' || type === 'admin_balance'
}

const isSubscriptionType = (type: string) => {
  return type === 'subscription'
}

const isAdminAdjustment = (type: string) => {
  return type === 'admin_balance' || type === 'admin_concurrency'
}

const getHistoryItemTitle = (item: RedeemHistoryItem) => {
  if (item.type === 'balance') {
    return t('redeem.balanceAddedRedeem')
  } else if (item.type === 'admin_balance') {
    return item.value >= 0 ? t('redeem.balanceAddedAdmin') : t('redeem.balanceDeductedAdmin')
  } else if (item.type === 'concurrency') {
    return t('redeem.concurrencyAddedRedeem')
  } else if (item.type === 'admin_concurrency') {
    return item.value >= 0 ? t('redeem.concurrencyAddedAdmin') : t('redeem.concurrencyReducedAdmin')
  } else if (item.type === 'subscription') {
    return t('redeem.subscriptionAssigned')
  }
  return t('common.unknown')
}

const formatHistoryValue = (item: RedeemHistoryItem) => {
  if (isBalanceType(item.type)) {
    const sign = item.value >= 0 ? '+' : ''
    return `${sign}$${item.value.toFixed(2)}`
  } else if (isSubscriptionType(item.type)) {
    // A subscription's change is its days; its group has a column of its own (round 18).
    return t('redeem.subscriptionDays', { days: item.validity_days || Math.round(item.value) })
  } else {
    const sign = item.value >= 0 ? '+' : ''
    return `${sign}${item.value} ${t('redeem.requests')}`
  }
}

const fetchHistory = async (page = 1) => {
  const request = ++historyRequest
  const pageSize = Math.min(historyPageSize.value, HISTORY_PAGE_SIZE_MAX)
  loadingHistory.value = true
  try {
    const result = await redeemAPI.getHistory(page, pageSize)
    if (request !== historyRequest) return
    history.value = result.items
    historyTotal.value = result.total
    historyPage.value = page
    historyPageSize.value = result.page_size > 0 ? result.page_size : pageSize
    loadedHistoryPageSize = historyPageSize.value
    barStamp.value = stampTime(new Date())
  } catch (error) {
    if (request !== historyRequest) return
    historyPageSize.value = loadedHistoryPageSize
    appStore.showError(t('redeem.historyLoadFailed'))
    console.error('Failed to fetch history:', error)
  } finally {
    if (request === historyRequest) loadingHistory.value = false
  }
}

const handleRedeem = async () => {
  if (!redeemCode.value.trim()) {
    appStore.showError(t('redeem.pleaseEnterCode'))
    return
  }

  submitting.value = true
  errorMessage.value = ''
  redeemResult.value = null

  try {
    const result = await redeemAPI.redeem(redeemCode.value.trim())

    redeemResult.value = result

    // Refresh user data to get updated balance/concurrency
    try {
      await authStore.refreshUser()
    } catch (error) {
      console.error('Failed to refresh user after redeem:', error)
      appStore.showWarning(t('redeem.userRefreshFailed'))
    }

    // If subscription type, immediately refresh subscription status
    if (result.type === 'subscription') {
      try {
        await subscriptionStore.fetchActiveSubscriptions(true) // force refresh
      } catch (error) {
        console.error('Failed to refresh subscriptions after redeem:', error)
        appStore.showWarning(t('redeem.subscriptionRefreshFailed'))
      }
    }

    // Clear the input
    redeemCode.value = ''

    // Refresh history
    await fetchHistory()

    // Show success toast
    appStore.showSuccess(t('redeem.codeRedeemSuccess'))
  } catch (error: any) {
    errorMessage.value = error.response?.data?.detail || t('redeem.failedToRedeem')

    appStore.showError(t('redeem.redeemFailed'))
  } finally {
    submitting.value = false
  }
}

onMounted(async () => {
  fetchHistory()
  try {
    const settings = await authAPI.getPublicSettings()
    contactInfo.value = settings.contact_info || ''
  } catch (error) {
    console.error('Failed to load contact info:', error)
  }
})
</script>

<style scoped>
.rd-paper {
  display: grid;
  grid-template-columns: minmax(260px, 0.9fr) minmax(0, 1.4fr);
}
.rd-reads {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 18px;
  padding: 24px;
  background: var(--band-bg, var(--surface-raised));
}
.rd-read {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.rd-read .t-hero,
.rd-read .t-num2 {
  color: var(--ink-1);
  line-height: 1.1;
  white-space: nowrap;
}
.rd-form {
  display: flex;
  min-width: 0;
  flex-direction: column;
  justify-content: center;
  padding: 24px 28px;
}
.rd-field {
  display: flex;
  gap: 8px;
}
.rd-input {
  min-height: 44px;
  flex: 1;
  font-family: var(--font-mono);
  font-size: 15px;
  letter-spacing: 0.02em;
}
.rd-input::placeholder {
  letter-spacing: 0;
}
.rd-go {
  min-width: 104px;
  min-height: 44px;
}
.rd-err {
  margin: 10px 0 0;
  color: var(--err-ink);
  font-size: var(--fs-small);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.rd-done {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}
.rd-done__body {
  min-width: 0;
  flex: 1;
}
.rd-done__t {
  margin: 4px 0 2px;
  color: var(--ok-ink);
  font-size: var(--fs-ui);
  font-weight: var(--fw-medium);
}
.rd-done__m {
  margin: 0 0 6px;
  color: var(--ink-2);
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.rd-done__kv {
  max-width: 360px;
}
.rd-fade-enter-active,
.rd-fade-leave-active {
  transition:
    opacity var(--motion-base, 220ms) var(--ease-out),
    transform var(--motion-base, 220ms) var(--ease-out);
}
.rd-fade-enter-from,
.rd-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
.rd-hist {
  overflow: hidden;
}
.rd-code {
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.rd-value {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.rd-value.is-minus {
  color: var(--ink-2);
}
.rd-note {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
@media (max-width: 767px) {
  .rd-note,
  .rd-group {
    display: block;
    width: max-content;
    min-width: min-content;
    max-width: 220px;
    white-space: normal;
  }
  .rd-paper {
    grid-template-columns: minmax(0, 1fr);
  }
  .rd-reads {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    padding: 18px 16px;
  }
  .rd-form {
    padding: 18px 16px 20px;
  }
}
</style>

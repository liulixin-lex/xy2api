<template>
  <AppLayout>
    <PageBar :stamp="barStamp" :refreshing="loading">
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :label="t('common.refresh')" :disabled="loading" data-test="subs-refresh" @click="loadSubscriptions" />
        <UiButton v-if="!emptyLoaded" variant="primary" class="btn--foldable" icon="plus" :label="t('payment.subscribeNow')" data-test="subs-buy" @click="goSubscribe" />
      </template>
    </PageBar>

    <div v-if="loading && subscriptions.length === 0" class="paper" aria-busy="true"><div class="pd-empty"><PayMark tone="wait" :size="40" /></div></div>

    <!-- Nothing active: one light row, the state and the way to subscribe beside it (round 11, A0 P1-09: not a line
         centred in a tall card with the action far off in the bar; the bar's own button steps aside meanwhile). -->
    <div v-else-if="subscriptions.length === 0" class="paper" data-test="subs-empty-block">
      <div class="sb-empty">
        <p class="sb-empty__t" data-test="subs-empty">{{ t('userSubscriptions.noActiveSubscriptions') }}</p>
        <UiButton variant="primary" icon="plus" :label="t('payment.subscribeNow')" data-test="subs-empty-buy" @click="goSubscribe" />
      </div>
    </div>

    <!-- One paper, one block per subscription: the group, its expiry written out, the limited windows (use against
         limit and a thin bar, when it resets), its state and the renewal. -->
    <section v-else class="paper sb-list" data-test="subs-list">
      <article v-for="subscription in subscriptions" :key="subscription.id" class="sb-row" :data-status="subscription.status" data-test="subs-row">
        <h3 class="sb-name">
          <button type="button" class="ld-link" :aria-label="t('payDesk.subscriptionDetails', { group: groupName(subscription) })" data-test="subs-details" @click="terms = subscription">
            <BreakText :text="groupName(subscription)" kind="name" />
          </button>
        </h3>
        <div class="sb-platform">
          <span class="pd-k">{{ t('payment.planCard.platform') }}</span>
          <span>{{ platformLabel(subscription.group?.platform || '') }}</span>
        </div>
        <div class="sb-rate">
          <span class="pd-k">{{ t('payment.planCard.rate') }}</span>
          <span class="pd-num">{{ subscription.group ? `×${subscription.group.rate_multiplier ?? 1}` : '—' }}</span>
        </div>
        <div class="sb-exp" data-test="subs-expiry">
          <span class="pd-k">{{ t('userSubscriptions.expires') }}</span>
          <template v-if="subscription.expires_at">
            <span class="sb-exp__v pd-num">{{ formatDateTimeToMinute(subscription.expires_at) }}</span>
            <span class="sb-exp__s" :class="expiryTone(subscription.expires_at)">{{ expiryNote(subscription.expires_at) }}</span>
          </template>
          <span v-else class="sb-exp__v">{{ t('userSubscriptions.noExpiration') }}</span>
        </div>

        <div class="sb-wins">
          <div v-for="win in windows(subscription)" :key="win.key" class="sb-win" :data-window="win.key">
            <div class="sb-win__row">
              <span class="pd-k">{{ win.label }}</span>
              <span class="sb-win__v pd-num"><b :class="win.tone ? `sb-ink--${win.tone}` : ''">${{ win.used.toFixed(2) }}</b> / ${{ win.limit.toFixed(2) }}</span>
            </div>
            <HBar :value="win.used" :max="win.limit" :warn-at="70" :err-at="90" :aria-label="`${win.label} ${win.used.toFixed(2)} / ${win.limit.toFixed(2)}`" />
            <span v-if="win.reset" class="sb-win__reset">{{ win.reset }}</span>
          </div>
          <div v-if="windows(subscription).length === 0" class="sb-unl">
            <span class="sb-unl__i" aria-hidden="true">∞</span>
            <span>{{ t('userSubscriptions.unlimited') }}</span>
          </div>
        </div>

        <div class="sb-side">
          <span class="ld-state" :class="{ 'is-quiet': subscription.status === 'active' }">
            <StatusDot :tone="subscription.status === 'active' ? 'ok' : subscription.status === 'expired' ? 'off' : 'error'" />{{ t(`userSubscriptions.status.${subscription.status}`) }}
          </span>
          <button
            v-if="subscription.status === 'active'"
            type="button"
            class="pd-op"
            data-test="subs-renew"
            @click="router.push({ path: '/purchase', query: { tab: 'subscription', group: String(subscription.group_id) } })"
          >
            <Icon name="refresh" size="sm" />{{ t('payment.renewNow') }}
          </button>
        </div>
      </article>
    </section>
    <SubscriptionTermsDialog v-if="terms" :subscription="terms" :utc-offset="appStore.cachedPublicSettings?.server_utc_offset" @close="terms = null" />
  </AppLayout>
</template>

<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useAppStore } from '@/stores/app'
import subscriptionsAPI from '@/api/subscriptions'
import type { UserSubscription } from '@/types'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import HBar from '@/components/viz/HBar.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import PayMark from '@/components/payment/PayMark.vue'
import '@/components/desk/list/listDesk.css'
import '@/components/payment/payDesk.css'
import { formatDateTimeToMinute } from '@/utils/format'
import SubscriptionTermsDialog from '@/components/payment/SubscriptionTermsDialog.vue'
import BreakText from '@/components/common/BreakText.vue'
import { platformLabel } from '@/utils/platformColors'
import {
  getExpirationDateRelation,
  getRemainingDurationParts,
  isOneTimeDailyQuota,
  type RemainingDurationParts
} from '@/utils/subscriptionQuota'

const { t } = useI18n()
const router = useRouter()
const appStore = useAppStore()

const subscriptions = ref<UserSubscription[]>([])
const loading = ref(true)
/** Loaded with nothing active: the empty row carries the way to subscribe, so the bar's button steps aside. */
const emptyLoaded = computed(() => !loading.value && subscriptions.value.length === 0)
const goSubscribe = () => router.push({ path: '/purchase', query: { tab: 'subscription' } })
/** "Updated at": each list answer. */
const barStamp = ref<string | null>(null)

const terms = ref<UserSubscription | null>(null)
const groupName = (sub: UserSubscription) => sub.group?.name || t('payment.groupFallback', { id: sub.group_id })

async function loadSubscriptions() {
  try {
    loading.value = true
    subscriptions.value = await subscriptionsAPI.getMySubscriptions()
    barStamp.value = stampTime(new Date())
  } catch (error) {
    console.error('Failed to load subscriptions:', error)
    appStore.showError(t('userSubscriptions.failedToLoad'))
  } finally {
    loading.value = false
  }
}

interface UsageWindow {
  key: 'daily' | 'weekly' | 'monthly'
  label: string
  used: number
  limit: number
  reset: string
  /** The used figure in the status ink from 70% (warning) and 90% (error) of the limit, as the bar */
  tone: 'warn' | 'err' | null
}

/** The limited windows of a subscription (day, week, month), in that order; none for an unlimited one. */
function windows(subscription: UserSubscription): UsageWindow[] {
  const group = subscription.group
  const list: UsageWindow[] = []
  const add = (key: UsageWindow['key'], limit: number | null | undefined, used: number | undefined, reset: string) => {
    if (!limit) return
    const value = used || 0
    const pct = (value / limit) * 100
    list.push({ key, label: t(`userSubscriptions.${key}`), used: value, limit, reset, tone: pct >= 90 ? 'err' : pct >= 70 ? 'warn' : null })
  }
  add('daily', group?.daily_limit_usd, subscription.daily_usage_usd, subscription.daily_window_start || isOneTimeDailyQuota(subscription) ? formatDailyUsageWindow(subscription) : '')
  add('weekly', group?.weekly_limit_usd, subscription.weekly_usage_usd, subscription.weekly_window_start ? t('userSubscriptions.resetIn', { time: formatResetTime(subscription.weekly_window_start, 168) }) : '')
  add('monthly', group?.monthly_limit_usd, subscription.monthly_usage_usd, subscription.monthly_window_start ? t('userSubscriptions.resetIn', { time: formatResetTime(subscription.monthly_window_start, 720) }) : '')
  return list
}

/** Under the full expiry: today, tomorrow, the days left, or expired. */
function expiryNote(expiresAt: string): string {
  const now = new Date()
  const expires = new Date(expiresAt)
  const relation = getExpirationDateRelation(expires, now)
  if (relation === null) return ''
  if (relation === 'expired') return t('userSubscriptions.status.expired')
  if (relation === 'today') return t('common.today')
  if (relation === 'tomorrow') return t('common.tomorrow')
  return t('userSubscriptions.daysRemaining', { days: Math.ceil((expires.getTime() - now.getTime()) / 86400000) })
}

/** The note in the error ink when 3 days or less are left (or it has expired), the warning ink within 7. */
function expiryTone(expiresAt: string): string {
  const diff = new Date(expiresAt).getTime() - Date.now()
  const days = Math.ceil(diff / 86400000)
  if (diff <= 0 || days <= 3) return 'sb-ink--err'
  if (days <= 7) return 'sb-ink--warn'
  return ''
}

function formatDurationParts(parts: RemainingDurationParts): string {
  if (parts.days > 0) {
    return `${parts.days}d ${parts.hours}h`
  }

  if (parts.hours > 0) {
    return `${parts.hours}h ${parts.minutes}m`
  }

  return `${parts.minutes}m`
}

function formatDailyUsageWindow(subscription: UserSubscription): string {
  if (isOneTimeDailyQuota(subscription) && subscription.expires_at) {
    const parts = getRemainingDurationParts(subscription.expires_at)
    if (!parts) return t('userSubscriptions.windowNotActive')
    return t('userSubscriptions.quotaEndsIn', { time: formatDurationParts(parts) })
  }

  return t('userSubscriptions.resetIn', {
    time: formatResetTime(subscription.daily_window_start, 24)
  })
}

function formatResetTime(windowStart: string | null, windowHours: number): string {
  if (!windowStart) return t('userSubscriptions.windowNotActive')

  const start = new Date(windowStart)
  const end = new Date(start.getTime() + windowHours * 60 * 60 * 1000)
  const parts = getRemainingDurationParts(end)

  return parts ? formatDurationParts(parts) : t('userSubscriptions.windowNotActive')
}

onMounted(() => {
  loadSubscriptions()
})
</script>

<style scoped>
.sb-empty { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 20px; padding: 16px var(--cell-pad-x, 20px); }
.sb-empty__t { margin: 0; color: var(--ink-2); font-size: var(--fs-ui); }
.sb-list {
  container-type: inline-size;
  display: grid;
  grid-template-columns: fit-content(220px) auto auto auto max-content minmax(0, 1fr) auto;
  column-gap: clamp(12px, 1.5vw, 24px);
}
.sb-row {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: start;
  row-gap: 12px;
  padding: 16px 20px;
}
.sb-row + .sb-row {
  border-top: 1px solid var(--line);
}
:where(:root[data-fx~='space']) .sb-row + .sb-row {
  border-image: var(--sp-fade-h) 1;
}
.sb-name {
  margin: 0;
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: var(--fw-strong);
}
.sb-name button { text-align: left; }
.sb-platform, .sb-rate, .sb-exp {
  display: grid;
  gap: 4px;
  font-size: var(--fs-ui);
}
.sb-rate { text-align: right; }
.sb-exp__v {
  color: var(--ink-1);
  font-size: var(--fs-ui);
  font-weight: var(--fw-medium);
}
.sb-exp__s {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.sb-ink--warn {
  color: var(--warn-ink);
}
.sb-ink--err {
  color: var(--err-ink);
}
.sb-wins {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: max-content;
  justify-content: start;
  gap: 12px;
  width: fit-content;
  max-width: 100%;
}
.sb-win {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 7px;
}
.sb-win__row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 2px 10px;
}
.sb-win__v {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.sb-win__v b {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
.sb-win__reset {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.sb-unl {
  display: flex;
  align-items: baseline;
  gap: 8px;
  color: var(--ink-2);
  font-size: var(--fs-ui);
}
.sb-unl__i {
  color: var(--ink-1);
  font-family: var(--tp-unit, Georgia, serif);
  font-size: 24px;
  font-style: italic;
  line-height: 1;
}
.sb-side {
  grid-column: -2;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  font-size: var(--fs-ui);
}
@media (max-width: 1390px) {
  .sb-list { grid-template-columns: minmax(0, 1fr); }
}
@container (max-width: 1100px) {
  .sb-row {
    grid-template-columns: fit-content(220px) max-content max-content max-content 1fr auto;
    column-gap: 20px;
  }
  .sb-wins { grid-column: 1 / -1; grid-row: 2; }
}
@container (max-width: 640px) {
  .sb-row { grid-template-columns: 1fr auto; gap: 10px 16px; padding: 16px; }
  .sb-name { grid-column: 1; }
  .sb-side { grid-column: 2; grid-row: 1 / span 2; }
  .sb-platform, .sb-rate { display: flex; align-items: baseline; gap: 8px; grid-column: 1; }
  .sb-exp, .sb-wins { grid-column: 1 / -1; grid-row: auto; }
  .sb-wins { grid-auto-flow: row; grid-template-columns: repeat(auto-fit, minmax(min(100%, 145px), 1fr)); width: 100%; }
  .sb-wins:has(.sb-unl) { width: fit-content; grid-template-columns: auto; }
}
</style>

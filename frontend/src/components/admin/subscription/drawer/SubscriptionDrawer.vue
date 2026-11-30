<template>
  <UiDrawer
    :swap-key="tab"
    :open="open"
    :title="userName"
    :width="560"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #sub>
      <span v-if="subscription" class="ld-num">{{ userSub }}</span>
    </template>
    <template v-if="subscription" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 3" data-test="subscription-drawer-head">
        <div>
          <dt>{{ t('admin.subscriptions.columns.status') }}</dt>
          <dd><span class="ld-state" :class="{ 'is-quiet': subscription.status === 'active' }"><StatusDot :tone="statusTone" />{{ t(`admin.subscriptions.status.${subscription.status}`) }}</span></dd>
        </div>
        <div>
          <dt>{{ t('admin.subscriptions.columns.group') }}</dt>
          <dd>
            <template v-if="subscription.group">{{ subscription.group.name }}<small>{{ groupLine }}</small></template>
            <template v-else>—</template>
          </dd>
        </div>
        <div>
          <dt>{{ t('admin.subscriptions.columns.expires') }}</dt>
          <dd>
            <template v-if="subscription.expires_at">
              <span class="sd-date">{{ formatListDateTime(subscription.expires_at, { seconds: false }) }}</span>
              <small v-if="remainingText" :class="{ 'ld-warn': soon }">{{ remainingText }}</small>
            </template>
            <span v-else class="ld-muted">{{ t('admin.subscriptions.noExpiration') }}</span>
          </dd>
        </div>
      </dl>
    </template>
    <template #tabs>
      <UiSegmented :model-value="tab" size="sm" :options="tabOptions" :aria-label="t('admin.subscriptions.title')" data-test="subscription-drawer-tabs" @update:model-value="emit('update:tab', $event)" />
    </template>
    <template v-if="subscription">
      <div v-if="tab === 'overview'" data-test="subscription-drawer-overview">
        <section class="dsec">
          <div class="dsec__head"><span class="dsec__title">{{ t('admin.subscriptions.columns.usage') }}</span></div>
          <p v-if="!usage.length" class="ld-dempty">{{ t('admin.subscriptions.unlimited') }}</p>
          <dl v-else class="ld-kv">
            <template v-for="window in usage" :key="window.key">
              <dt>{{ window.label }}</dt>
              <dd>
                <span class="ld-num" :class="window.tone ? `ld-${window.tone}` : ''">{{ money(window.used) }}</span>
                <span class="ld-muted ld-num"> / {{ money(window.limit) }}</span>
                <span class="ld-meter sd-meter" aria-hidden="true"><i :class="window.tone ? `is-${window.tone}` : ''" :style="{ width: `${window.percent}%` }"></i></span>
                <span class="ld-kv__note">{{ window.reset }}</span>
              </dd>
            </template>
          </dl>
        </section>
        <section class="dsec">
          <dl class="ld-kv">
            <dt>{{ t('admin.subscriptionsDesk.drawer.startsAt') }}</dt>
            <dd class="ld-num">{{ formatListDateTime(subscription.starts_at, { seconds: false }) || '—' }}</dd>
            <dt>{{ t('admin.subscriptionsDesk.drawer.createdAt') }}</dt>
            <dd class="ld-num">{{ formatListDateTime(subscription.created_at, { seconds: false }) || '—' }}</dd>
            <template v-if="subscription.revoked_at">
              <dt>{{ t('admin.subscriptionsDesk.drawer.revokedAt') }}</dt>
              <dd class="ld-num">{{ formatListDateTime(subscription.revoked_at, { seconds: false }) }}</dd>
            </template>
          </dl>
        </section>
        <div class="ld-dacts">
          <RouterLink :to="{ path: '/admin/usage', query: { user_id: subscription.user_id } }" class="btn btn--ghost btn--sm" data-test="drawer-usage-link">
            <Icon name="chartBar" size="sm" />{{ t('admin.usage.title') }}
          </RouterLink>
          <button v-if="canAdjust && subscription.status === 'active'" type="button" class="btn btn--secondary btn--sm" data-test="drawer-reset-quota" @click="emit('reset-quota', subscription)">
            <Icon name="refresh" size="sm" />{{ t('admin.subscriptions.resetQuota') }}
          </button>
          <button v-if="canRevoke && subscription.status === 'active'" type="button" class="btn btn--ghost btn--sm ld-bulk__danger" data-test="drawer-revoke" @click="emit('revoke', subscription)">
            <Icon name="ban" size="sm" />{{ t('admin.subscriptions.revoke') }}
          </button>
          <button v-if="canAdjust && subscription.status === 'revoked'" type="button" class="btn btn--secondary btn--sm" data-test="drawer-restore" @click="emit('restore', subscription)">
            <Icon name="refresh" size="sm" />{{ t('admin.subscriptions.restore') }}
          </button>
        </div>
      </div>
      <form v-else class="ld-form" novalidate data-test="subscription-drawer-adjust" @submit.prevent="adjust">
        <fieldset class="ld-form__g">
          <label class="ld-form__row" data-field="days">
            <span class="ld-form__k">{{ t('admin.subscriptions.form.adjustDays') }}</span>
            <input v-model.number="days" class="input ld-form__in sd-days" :aria-invalid="daysIssue ? 'true' : undefined" type="number" step="1" :min="-MAX_ADJUST_DAYS" :max="MAX_ADJUST_DAYS" name="days" data-test="drawer-adjust-days" />
            <FormIssueText field="days" :text="daysIssue" />
          </label>
          <div class="ld-form__row">
            <span class="ld-form__k">{{ t('admin.subscriptionsDesk.drawer.newExpiry') }}</span>
            <span class="ld-num">{{ preview || '—' }}</span>
          </div>
        </fieldset>
        <div class="ld-form__acts">
          <span class="ld-form__msg" :class="msgTone ? `is-${msgTone}` : ''" aria-live="polite">{{ message }}</span>
          <button type="submit" class="btn btn--primary btn--sm" :disabled="saving || !canAdjust || !days" data-test="drawer-adjust-save">{{ t('admin.subscriptions.adjust') }}</button>
        </div>
      </form>
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * A subscription's drawer (batch 3 page guide §1): the row opens it, previous / next (K / J) walk the page's rows. The
 * head reads the status, the group and the expiry; the overview has each usage window (its use, limit and reset), the
 * dates, and the row's actions (usage records, reset quota, revoke or restore); "Adjust" moves the expiry by days in
 * place, with the new date read before it is sent (it may not land in the past).
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import FormIssueText from '@/components/desk/list/FormIssueText.vue'
import StatusDot, { type StatusDotTone } from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import { adminAPI } from '@/api/admin'
import { extractApiErrorMessage } from '@/utils/apiError'
import { formatListDateTime } from '@/utils/format'
import { stampTime } from '@/components/layout/shellBar'
import type { UserSubscription } from '@/types'
import { GROUP_PLATFORM_OPTIONS } from '@/constants/platforms'
import { subscriptionWindows } from '../subscriptionWindows'
import { MAX_ADJUST_DAYS, adjustBlock, adjustedExpiry } from '../subscriptionAdjust'
import { numberIssue } from '@/components/desk/list/numberRules'

export type SubscriptionDrawerTab = 'overview' | 'adjust'

const props = defineProps<{
  open: boolean
  tab: SubscriptionDrawerTab
  subscription: UserSubscription | null
  ids: number[]
  /** The user's name as the list shows it (email or username) */
  userName: string
  /** Grant, adjust, reset and restore (the balance-adjust permission) */
  canAdjust: boolean
  /** Revoke (manage) */
  canRevoke: boolean
}>()
const emit = defineEmits<{
  'update:open': [value: boolean]
  'update:tab': [value: SubscriptionDrawerTab]
  navigate: [id: number]
  'reset-quota': [row: UserSubscription]
  revoke: [row: UserSubscription]
  restore: [row: UserSubscription]
  adjusted: [row: UserSubscription]
}>()
const { t } = useI18n()
const { windows, remaining, expiringSoon, money } = subscriptionWindows(t)

const index = computed(() => (props.subscription ? props.ids.indexOf(props.subscription.id) : -1))
const go = (step: number) => {
  const id = props.ids[index.value + step]
  if (id !== undefined) emit('navigate', id)
}
const tabOptions = computed(() => [
  { value: 'overview' as const, label: t('admin.subscriptionsDesk.drawer.tabs.overview') },
  ...(props.canAdjust && props.subscription && ['active', 'expired'].includes(props.subscription.status)
    ? [{ value: 'adjust' as const, label: t('admin.subscriptions.adjust') }]
    : [])
])
watch(tabOptions, (options) => {
  if (!options.some((option) => option.value === props.tab)) emit('update:tab', 'overview')
})

const statusTone = computed<StatusDotTone>(() => {
  const status = props.subscription?.status
  return status === 'active' ? 'ok' : status === 'expired' ? 'back' : 'off'
})
const userSub = computed(() => {
  const row = props.subscription
  if (!row) return ''
  const other = row.user?.username && row.user.username !== props.userName ? row.user.username : row.user?.email !== props.userName ? row.user?.email : ''
  return [other, `#${row.user_id}`].filter(Boolean).join(' · ')
})
const groupLine = computed(() => {
  const group = props.subscription?.group
  if (!group) return ''
  const platform = GROUP_PLATFORM_OPTIONS.find((option) => option.value === group.platform)?.label ?? group.platform
  return [platform, `×${group.rate_multiplier}`].filter(Boolean).join(' · ')
})
const remainingText = computed(() => (props.subscription?.expires_at ? remaining(props.subscription.expires_at) : null))
const soon = computed(() => !!props.subscription?.expires_at && expiringSoon(props.subscription.expires_at))
const usage = computed(() => (props.subscription ? windows(props.subscription) : []))

// ---- Adjust: days added (or taken off) the expiry ----
const days = ref(30)
const saving = ref(false)
const message = ref('')
const msgTone = ref<'ok' | 'err' | ''>('')
watch(() => props.subscription?.id, () => {
  days.value = 30
  message.value = ''
  msgTone.value = ''
})
// From now when the subscription has expired (as the server reckons it), from its expiry otherwise.
const newExpiry = computed(() => adjustedExpiry(props.subscription?.expires_at, days.value))
const preview = computed(() => (newExpiry.value ? formatListDateTime(newExpiry.value, { seconds: false }) : ''))
// Checked as one types: the server's refusals (shortening an expired one, an expiry not in the future), told under
// the days.
const blockText = computed(() => {
  const block = adjustBlock(props.subscription?.expires_at, days.value)
  return block === 'shortenExpired' ? t('admin.subscriptionsDesk.drawer.cannotShortenExpired') : block === 'wouldExpire' ? t('admin.subscriptions.adjustWouldExpire') : ''
})
/** The input's own rules (whole days within the server's bound), checked when it is sent. */
const ruleText = ref('')
watch(days, () => (ruleText.value = ''))
const daysIssue = computed(() => ruleText.value || blockText.value)
const adjust = async () => {
  const row = props.subscription
  if (!row) return
  ruleText.value = numberIssue(days.value, { min: -MAX_ADJUST_DAYS, max: MAX_ADJUST_DAYS, step: 1 }, t)
  if (ruleText.value || blockText.value || !days.value) return
  saving.value = true
  message.value = ''
  try {
    const updated = await adminAPI.subscriptions.extend(row.id, { days: days.value })
    msgTone.value = 'ok'
    message.value = t('admin.subscriptionsDesk.drawer.saved', { time: stampTime(new Date()) })
    emit('adjusted', { ...row, ...updated })
  } catch (error) {
    msgTone.value = 'err'
    message.value = extractApiErrorMessage(error, t('admin.subscriptions.failedToAdjust'))
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
/* The expiry in the head: its date and time may take two lines in a narrow drawer. */
.sd-date {
  font-variant-numeric: tabular-nums;
}
.sd-meter {
  display: block;
  max-width: 240px;
  margin-top: 6px;
}
.sd-days {
  max-width: 140px;
  text-align: right;
}
</style>

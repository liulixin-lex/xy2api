<template>
  <div data-test="drawer-usage">
    <div class="dsec">
      <div class="dsec__head">
        <span class="dsec__title">{{ t('admin.accountsDesk.drawer.usage.title') }}</span>
      </div>
      <AccountUsageCell
        :account="account"
        :today-stats="account.today_stats ?? null"
        :batched-usage="usage"
        :batched-usage-error="usageError"
        :batched-usage-loading="loading"
        :request-batched-usage="request"
        @account-updated="emit('account-updated', $event)"
        @usage-loaded="(info: AccountUsageInfo) => emit('usage-loaded', info)"
      />
    </div>
    <div class="dsec">
      <div class="dsec__head">
        <span class="dsec__title">{{ t('admin.accountsDesk.drawer.usage.concurrency') }}</span>
        <span class="dsec__read num">{{ t('admin.accountsDesk.drawer.usage.snapshot', { time: stamp }) }}</span>
      </div>
      <div class="ad-win">
        <span class="ad-win__k">{{ t('admin.accountsDesk.drawer.usage.inFlight') }}</span>
        <span class="ad-win__v t-num2 num">{{ account.current_concurrency ?? 0 }}<span class="u">/ {{ account.concurrency || '—' }}</span></span>
        <span class="ad-win__bar"><HBar :value="account.concurrency ? ((account.current_concurrency ?? 0) / account.concurrency) * 100 : null" :warn-at="100" :err-at="1e9" /></span>
        <span class="ad-win__m num">{{ account.current_group_concurrency != null ? t('admin.accountsDesk.drawer.usage.groupShare', { n: account.current_group_concurrency }) : '' }}</span>
      </div>
      <div v-if="account.base_rpm" class="ad-win">
        <span class="ad-win__k">{{ t('admin.accountsDesk.drawer.usage.rpm') }}</span>
        <span class="ad-win__v t-num2 num">{{ account.current_rpm ?? 0 }}<span class="u">/ {{ account.base_rpm }}</span></span>
        <span class="ad-win__bar"><HBar :value="((account.current_rpm ?? 0) / account.base_rpm) * 100" /></span>
        <span class="ad-win__m"></span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The account drawer's usage tab (prototype §抽屉 用量窗口): the account's usage windows as the usage column shows them
 * for its platform (5h / 7d and the platform's own quotas, with their reset times and window figures and the column's
 * query and refresh controls), read from the cache when the drawer opens (GET /usage, passive); a forced query from
 * the cell goes to the upstream. Then the in-flight concurrency and RPM as a snapshot of the row.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import AccountUsageCell from '@/components/account/AccountUsageCell.vue'
import { supportsBatchUsage, type LiveAccount } from '@/components/admin/account/table/useAccountsLiveTable'
import { stampTime } from '@/components/layout/shellBar'
import HBar from '@/components/viz/HBar.vue'
import type { Account, AccountUsageInfo } from '@/types'
import { extractApiErrorMessage } from '@/utils/apiError'

const props = defineProps<{ account: LiveAccount }>()
const emit = defineEmits<{ 'account-updated': [account: Account]; 'usage-loaded': [usage: AccountUsageInfo] }>()
const { t } = useI18n()

const usage = ref<AccountUsageInfo | null>(props.account.usage_info ?? null)
const usageError = ref<string | null>(null)
const loading = ref(false)
const stamp = computed(() => stampTime(new Date()))
let run = 0

/**
 * The usage through the batch endpoint, as the table reads it: a failure comes back as this account's error, not as a
 * failed request. Forced, it skips the cache and may ask the upstream.
 */
async function read(force = false) {
  if (!supportsBatchUsage(props.account)) return
  const own = ++run
  loading.value = true
  usageError.value = null
  try {
    const answer = await adminAPI.accounts.getBatchUsage([props.account.id], force)
    if (own !== run) return
    const key = String(props.account.id)
    const info = answer.usage?.[key] ?? null
    usageError.value = answer.errors?.[key] ?? null
    if (info) {
      usage.value = info
      emit('usage-loaded', info)
    }
  } catch (error) {
    if (own === run) usageError.value = extractApiErrorMessage(error, t('common.error'))
  } finally {
    if (own === run) loading.value = false
  }
}
const request = (_account: Account, options?: { force?: boolean }) => void read(options?.force === true)

watch(
  () => props.account.id,
  () => {
    usage.value = props.account.usage_info ?? null
    void read(false)
  },
  { immediate: true }
)
</script>

<style scoped>
.ad-win {
  display: grid;
  grid-template-columns: 52px 112px minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 14px;
  padding: 10px 0;
}
.ad-win + .ad-win {
  border-top: 1px solid var(--line);
}
.ad-win__k {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.ad-win__v {
  color: var(--ink-1);
  white-space: nowrap;
}
.ad-win__v .u {
  margin-left: 0.2em;
  color: var(--ink-3);
  font-size: 0.55em;
}
.ad-win__bar :deep(.xy-thin) {
  display: block;
}
.ad-win__m {
  color: var(--ink-3);
  font-size: var(--fs-micro);
  white-space: nowrap;
}
</style>

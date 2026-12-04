<template>
  <UiDrawer
    :swap-key="shownTab"
    :open="open"
    :title="account?.name ?? ''"
    :width="640"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #sub>
      <span v-if="account" class="ad-sub">{{ subline }}</span>
    </template>
    <template v-if="account" #header>
      <dl class="dkv ad-head" style="--dkv-cols: 4" data-test="drawer-head">
        <div>
          <dt>{{ t('admin.accountsDesk.drawer.head.status') }}</dt>
          <dd><AccountStatusCell :account="account" @show-temp-unsched="emit('show-temp-unsched', $event)" /></dd>
        </div>
        <div>
          <dt>{{ t('admin.accountsDesk.drawer.head.schedule') }}</dt>
          <dd>
            {{ account.schedulable ? t('admin.accountsDesk.drawer.head.schedulable') : t('admin.accountsDesk.drawer.head.notSchedulable') }}
            <small class="num">{{ t('admin.accountsDesk.drawer.head.priority', { n: account.priority ?? '—' }) }}</small>
          </dd>
        </div>
        <div>
          <dt>{{ t('admin.accountsDesk.drawer.head.concurrency') }}</dt>
          <dd class="num">{{ account.current_concurrency ?? 0 }} / {{ account.concurrency || '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.accountsDesk.drawer.head.upstreamRate') }}</dt>
          <dd class="num">
            {{ upstreamRate || '—' }}
            <small>{{ t('admin.accountsDesk.drawer.head.accountRate') }} {{ formatRate(account.rate_multiplier ?? 1) }}</small>
          </dd>
        </div>
      </dl>
      <p v-if="overLine" class="ad-over" data-test="drawer-over-line"><i aria-hidden="true"></i><span>{{ overLine }}</span></p>
      <div v-if="account.proxy || account.proxy_fallback_origin_id" class="ad-proxy" data-test="drawer-proxy">
        <span>{{ t('admin.accounts.columns.proxy') }}</span>
        <span v-if="account.proxy">{{ account.proxy.name }} <template v-if="account.proxy.country_code">({{ account.proxy.country_code }})</template></span>
        <template v-if="account.proxy_fallback_origin_id">
          <span class="text-amber-700 dark:text-amber-300" :title="t('admin.accounts.fallbackActiveTip', { origin: account.proxy_fallback_origin_name })">{{ t('admin.accounts.fallbackActive') }}</span>
          <button v-if="canRevertProxy" type="button" class="ad-link" data-testid="revert-proxy-fallback" @click="emit('revert-proxy', account)">{{ t('admin.accounts.revertProxy') }}</button>
        </template>
      </div>
      <p v-if="account.notes" class="ad-note">{{ account.notes }}</p>
    </template>
    <template #tabs>
      <UiSegmented :model-value="shownTab" size="sm" :options="tabOptions" :aria-label="t('admin.accounts.title')" data-test="drawer-tabs" @update:model-value="emit('update:tab', $event)" />
    </template>
    <template v-if="account">
      <AccountDrawerOverview v-if="shownTab === 'overview'" :key="`o${account.id}`" :account-id="account.id" @full-stats="emit('full-stats', account)" />
      <AccountDrawerQuality
        v-else-if="shownTab === 'quality'"
        :key="`q${account.id}`"
        :account="account"
        :quality="account.quality"
        :meta="qualityMeta"
        :groups="accountGroups"
        @open-panel="(groupId: number) => emit('open-quality', account!, groupId)"
      />
      <AccountDrawerUsage
        v-else-if="shownTab === 'usage'"
        :key="`u${account.id}`"
        :account="account"
        @account-updated="emit('saved', $event)"
        @usage-loaded="(usage) => emit('usage-loaded', account!.id, usage)"
      />
      <AccountDrawerEdit
        v-else-if="canManage"
        :key="`e${account.id}`"
        :account="account"
        :groups="groups"
        :can-manage="canManage"
        @saved="emit('saved', $event)"
        @full-edit="emit('full-edit', account)"
      />
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * The account drawer (prototype §抽屉): opened from a row, it keeps that row marked; previous / next (K / J) walk the
 * page's rows in their order. The head reads status, scheduling and priority, concurrency and the two rates, then the
 * recent error rate above a group's line (the summary's own judgement) and the notes. Four tabs: overview, quality,
 * usage windows, edit. The row is read live, so the head follows the table's 3 s beat.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { upstreamRateView } from '@/components/account/upstreamBillingRate'
import AccountStatusCell from '@/components/admin/account/table/AccountStatusCell.vue'
import { formatRecentPercent } from '@/components/admin/account/table/accountRecent'
import type { LiveAccount } from '@/components/admin/account/table/useAccountsLiveTable'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { accountTypeLabel } from '@/components/admin/account/table/accountLabels'
import { platformLabel } from '@/utils/platformColors'
import { currentTime } from '@/composables/useLiveClock'
import type { Account, AccountUsageInfo, AdminGroup } from '@/types'
import { formatRate } from '@/utils/formatters'
import AccountDrawerEdit from './AccountDrawerEdit.vue'
import AccountDrawerOverview from './AccountDrawerOverview.vue'
import AccountDrawerQuality from './AccountDrawerQuality.vue'
import AccountDrawerUsage from './AccountDrawerUsage.vue'

export type DrawerTab = 'overview' | 'quality' | 'usage' | 'edit'

const props = defineProps<{
  open: boolean
  tab: DrawerTab
  /** The live row of the account shown */
  account: LiveAccount | null
  /** The page's row ids in their order (previous / next) */
  ids: number[]
  groups: AdminGroup[]
  qualityMeta: { global_enabled: boolean; stale: boolean } | null
  canRevertProxy?: boolean
  canManage: boolean
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  'update:tab': [tab: DrawerTab]
  navigate: [id: number]
  saved: [account: Account]
  'revert-proxy': [account: Account]
  'full-edit': [account: Account]
  'full-stats': [account: Account]
  'open-quality': [account: Account, groupId: number]
  'show-temp-unsched': [account: Account]
  'usage-loaded': [id: number, usage: AccountUsageInfo]
}>()
const { t } = useI18n()

// The edit tab is for those who can manage accounts; a viewer keeps overview, quality and usage.
const tabOptions = computed(() =>
  (props.canManage ? (['overview', 'quality', 'usage', 'edit'] as const) : (['overview', 'quality', 'usage'] as const)).map((value) => ({
    value,
    label: t(`admin.accountsDesk.drawer.tabs.${value}`)
  }))
)
const shownTab = computed<DrawerTab>(() => (props.tab === 'edit' && !props.canManage ? 'overview' : props.tab))

const index = computed(() => (props.account ? props.ids.indexOf(props.account.id) : -1))
const go = (step: number) => {
  const next = props.ids[index.value + step]
  if (next !== undefined) emit('navigate', next)
}

const groupsById = computed(() => new Map(props.groups.map((group) => [group.id, group])))
const accountGroups = computed(() => (props.account?.group_ids ?? []).flatMap((id) => groupsById.value.get(id) ?? []))
const subline = computed(() => {
  const a = props.account!
  const names = accountGroups.value.map((group) => group.name).join('、')
  return [t('admin.accountsDesk.drawer.sub', { platform: `${platformLabel(a.platform)} · ${accountTypeLabel(a.type, t)}`, id: a.id }), names].filter(Boolean).join(' · ')
})
const upstreamRate = computed(() => (props.account ? upstreamRateView(props.account, currentTime()).shownValue ?? '' : ''))

/** The recent error rate above a group's line: the summary's own judgement (error.red), named by its groups at the rear. */
const overLine = computed(() => {
  const q = props.account?.quality
  if (!q || !q.error?.red || q.error.short || q.error.rate == null) return ''
  const ids = [...new Set(q.rear.filter((item) => item.lines.includes('error')).map((item) => item.group_id))]
  const names = ids.map((id) => groupsById.value.get(id)?.name ?? `#${id}`)
  const groups = (names.length ? names : accountGroups.value.map((group) => group.name)).map((name) => t('admin.accountsDesk.drawer.overLineGroup', { name })).join('、')
  return t('admin.accountsDesk.drawer.overLine', { rate: formatRecentPercent(q.error.rate), groups })
})
</script>

<style scoped>
.ad-proxy {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.5rem;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.ad-sub {
  color: var(--ink-3);
}
.ad-head {
  border-top: 0;
  border-left: 0;
}
.ad-head > div:last-child {
  border-right: 0;
}
.ad-head dd {
  color: var(--ink-1);
  font-size: var(--fs-ui);
}
.ad-head small {
  display: block;
  margin-top: 3px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.ad-over {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 10px var(--cell-pad-x);
  border-top: 1px solid var(--line);
  background: var(--err-soft);
  color: var(--err-ink);
  font-size: var(--fs-small);
}
.ad-over::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 2px;
  background: var(--err);
}
.ad-over > i {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: var(--r-round);
  background: var(--err);
}
.ad-note {
  margin: 0;
  padding: 8px var(--cell-pad-x);
  border-top: 1px solid var(--line);
  background: var(--surface-raised);
  color: var(--ink-2);
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
</style>

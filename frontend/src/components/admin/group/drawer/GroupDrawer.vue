<template>
  <UiDrawer
    :swap-key="tab"
    :open="open"
    :title="group?.name ?? ''"
    :width="560"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #title>
      <!-- A real alias's pill before the name; without one the pill would print the name again (round 18). -->
      <GroupAliasPill v-if="group && hasGroupAlias(group)" :group="group" decorative class="gdr-pill" />{{ group?.name ?? '' }}
    </template>
    <template #sub>
      <span v-if="group" class="ld-muted">{{ subline }}</span>
    </template>
    <template v-if="group" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 4" data-test="group-drawer-head">
        <div>
          <dt>{{ t('admin.groups.columns.accounts') }}</dt>
          <dd class="num">
            {{ (group.active_account_count ?? 0).toLocaleString() }} / {{ (group.account_count ?? 0).toLocaleString() }}
            <small v-if="group.rate_limited_account_count">{{ t('admin.groups.accountsLimitedShort', { n: group.rate_limited_account_count.toLocaleString() }) }}</small>
          </dd>
        </div>
        <div>
          <dt>{{ t('admin.groups.columns.rateMultiplier') }}</dt>
          <dd class="num">{{ formatRate(group.rate_multiplier) }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.groups.columns.billingType') }}</dt>
          <dd>{{ group.subscription_type === 'subscription' ? t('admin.groups.subscription.subscription') : t('admin.groups.subscription.standard') }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.groups.columns.status') }}</dt>
          <dd>
            <span class="ld-state" :class="{ 'is-quiet': group.status === 'active' }">
              <StatusDot :tone="group.status === 'active' ? 'ok' : 'off'" />{{ t(`admin.accounts.status.${group.status}`) }}
            </span>
          </dd>
        </div>
      </dl>
      <p v-if="group.description" class="ld-dnote">{{ group.description }}</p>
    </template>
    <template #tabs>
      <UiSegmented :model-value="tab" size="sm" :options="tabOptions" :aria-label="t('admin.groups.title')" data-test="group-drawer-tabs" @update:model-value="emit('update:tab', $event)" />
    </template>
    <template v-if="group">
      <GroupDrawerOverview v-if="tab === 'overview'" :key="`o${group.id}`" :group="group" :actions="actions" :duplicating="duplicating" @action="emit('action', $event)" />
      <GroupDrawerEdit v-else :key="`e${group.id}`" :group="group" :can-manage="canManage" @saved="emit('saved', $event)" @full-edit="emit('action', 'edit')" />
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * The group drawer (batch 3 page guide §1, after the account drawer): opened from a row, it keeps that row marked;
 * previous / next (K / J) walk the page's rows. The head reads the accounts (available / all, rate-limited), the
 * rate, the billing type and the status, then the description. Two tabs: the overview (costs, live capacity, billing
 * and limits, the row's actions) and a quick edit of the name, the description and the status; everything else stays
 * in the full editor dialog.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import GroupAliasPill from '@/components/common/GroupAliasPill.vue'
import { hasGroupAlias } from '@/utils/groupAlias'
import StatusDot from '@/components/common/StatusDot.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import type { GroupRowAction, GroupRowActions } from '@/components/admin/group/groupRowActions'
import type { AdminGroup } from '@/types'
import { formatRate } from '@/utils/formatters'
import { platformLabel } from '@/utils/platformColors'
import { useAuthStore } from '@/stores/auth'
import GroupDrawerEdit from './GroupDrawerEdit.vue'
import GroupDrawerOverview from './GroupDrawerOverview.vue'
import type { GroupDrawerTab } from './groupDrawer'

const props = defineProps<{
  open: boolean
  tab: GroupDrawerTab
  /** The live row of the group shown */
  group: AdminGroup | null
  /** The page's row ids in their order (previous / next) */
  ids: number[]
  /** The row's actions (groupRowActions) */
  actions: GroupRowActions
  canManage: boolean
  duplicating: boolean
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  'update:tab': [tab: GroupDrawerTab]
  navigate: [id: number]
  saved: [patch: Partial<AdminGroup> & { id: number }]
  action: [action: GroupRowAction]
}>()
const { t } = useI18n()
const authStore = useAuthStore()

const tabOptions = computed(() =>
  (props.canManage ? (['overview', 'edit'] as const) : (['overview'] as const)).map((value) => ({ value, label: t(`admin.groupsDesk.drawer.tabs.${value}`) }))
)
const index = computed(() => (props.group ? props.ids.indexOf(props.group.id) : -1))
const go = (step: number) => {
  const next = props.ids[index.value + step]
  if (next !== undefined) emit('navigate', next)
}
const subline = computed(() => {
  const group = props.group!
  const parts = [t(`admin.groups.platforms.${group.platform}`, platformLabel(group.platform))]
  if (!authStore.isSimpleMode && group.subscription_type !== 'subscription') parts.push(group.is_exclusive ? t('admin.groups.exclusive') : t('admin.groups.public'))
  parts.push(`#${group.id}`)
  return parts.join(' · ')
})
</script>

<style scoped>
.gdr-pill {
  margin-right: 8px;
  vertical-align: 3px;
}
</style>

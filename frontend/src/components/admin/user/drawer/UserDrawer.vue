<template>
  <UiDrawer
    :swap-key="tab"
    :open="open"
    :title="user?.email ?? ''"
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
      <span v-if="user" class="ld-muted">{{ subline }}</span>
    </template>
    <template v-if="user" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 4" data-test="user-drawer-head">
        <div>
          <dt>{{ t('admin.usersDesk.drawer.balance') }}</dt>
          <dd class="num">
            ${{ user.balance.toFixed(2) }}
            <small v-if="user.frozen_balance">{{ t('admin.usersDesk.drawer.frozen', { n: `$${user.frozen_balance.toFixed(2)}` }) }}</small>
          </dd>
        </div>
        <div>
          <dt>{{ t('admin.users.columns.status') }}</dt>
          <dd>
            <span class="ld-state" :class="{ 'is-quiet': user.status === 'active' }">
              <StatusDot :tone="user.status === 'active' ? 'ok' : 'off'" />{{ user.status === 'active' ? t('common.active') : t('admin.users.disabled') }}
            </span>
          </dd>
        </div>
        <div>
          <dt>{{ t('admin.users.columns.concurrency') }}</dt>
          <dd class="num">{{ user.current_concurrency ?? 0 }} / {{ user.concurrency || '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.users.columns.role') }}</dt>
          <dd>{{ t(`admin.users.roles.${user.role}`) }}</dd>
        </div>
      </dl>
      <p v-if="user.notes" class="ld-dnote">{{ user.notes }}</p>
    </template>
    <template #tabs>
      <UiSegmented :model-value="tab" size="sm" :options="tabOptions" :aria-label="t('admin.users.title')" data-test="user-drawer-tabs" @update:model-value="emit('update:tab', $event)" />
    </template>
    <template v-if="user">
      <UserDrawerOverview
        v-if="tab === 'overview'"
        :key="`o${user.id}`"
        :user="user"
        :groups="groups"
        :can-adjust-balance="canAdjustBalance"
        :can-edit="canEdit"
        :can-read="canRead"
        @open="(action: UserDrawerAction) => emit('open', action, user!)"
      />
      <template v-else-if="tab === 'keys'">
        <UserDrawerKeys v-if="canRead" :key="`k${user.id}`" :user-id="user.id" @manage="emit('open', 'apiKeys', user!)" />
      </template>
      <UserDrawerEdit v-else :key="`e${user.id}`" :user="user" :can-edit="canEdit" :can-toggle="canToggle" @saved="emit('saved', $event)" @full-edit="emit('full-edit', user!)" />
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * The user drawer (batch 3 page guide §1, after the account drawer): opened from a row, it keeps that row marked;
 * previous / next (K / J) walk the page's rows. The head reads the balance, the status, the concurrency and the role,
 * then the notes. Three tabs: overview (usage, the account's facts, groups and subscriptions, the page's dialogs),
 * the user's API keys, and a quick edit; the full editor stays a dialog ("完整编辑"). The row is read live.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusDot from '@/components/common/StatusDot.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import type { AdminGroup, AdminUser } from '@/types'
import UserDrawerEdit from './UserDrawerEdit.vue'
import UserDrawerKeys from './UserDrawerKeys.vue'
import UserDrawerOverview from './UserDrawerOverview.vue'
import type { UserDrawerAction, UserDrawerTab } from './userDrawer'

const props = defineProps<{
  open: boolean
  tab: UserDrawerTab
  /** The live row of the user shown */
  user: AdminUser | null
  /** The page's row ids in their order (previous / next) */
  ids: number[]
  groups: AdminGroup[]
  canEdit: boolean
  canToggle: boolean
  canAdjustBalance: boolean
  canRead: boolean
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  'update:tab': [tab: UserDrawerTab]
  navigate: [id: number]
  saved: [patch: Partial<AdminUser> & { id: number }]
  'full-edit': [user: AdminUser]
  open: [action: UserDrawerAction, user: AdminUser]
}>()
const { t } = useI18n()

const tabOptions = computed(() => (['overview', 'keys', 'edit'] as const).map((value) => ({ value, label: t(`admin.usersDesk.drawer.tabs.${value}`) })))
const index = computed(() => (props.user ? props.ids.indexOf(props.user.id) : -1))
const go = (step: number) => {
  const next = props.ids[index.value + step]
  if (next !== undefined) emit('navigate', next)
}
const subline = computed(() => {
  const user = props.user!
  return [user.username, `#${user.id}`].filter(Boolean).join(' · ')
})
</script>

<template>
  <div data-test="user-drawer-overview">
    <section class="dsec">
      <div class="dsec__head">
        <span class="dsec__title">{{ t('admin.usersDesk.drawer.usage') }}</span>
      </div>
      <dl class="dkv" style="--dkv-cols: 2">
        <div>
          <dt>{{ t('admin.users.today') }}</dt>
          <dd class="num ud-big" data-test="usage-today">{{ usage ? money(usage.today_actual_cost) : '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.users.total') }}</dt>
          <dd class="num ud-big" data-test="usage-total">{{ usage ? money(usage.total_actual_cost) : '—' }}</dd>
        </div>
      </dl>
      <dl v-if="platforms.length" class="ld-kv ud-plat">
        <template v-for="row in platforms" :key="row.platform">
          <dt>{{ platformLabel(row.platform) }}</dt>
          <dd class="num">{{ money(row.today_actual_cost) }}<span class="ld-sep">/</span>{{ money(row.total_actual_cost) }}</dd>
        </template>
      </dl>
      <p v-else-if="usageError" class="ld-dempty">{{ usageError }}</p>
    </section>

    <section class="dsec">
      <div class="dsec__head">
        <span class="dsec__title">{{ t('admin.usersDesk.drawer.account') }}</span>
      </div>
      <dl class="ld-kv">
        <dt>{{ t('admin.users.username') }}</dt>
        <dd>{{ user.username || '—' }}</dd>
        <dt>{{ t('admin.usersDesk.drawer.rpm') }}</dt>
        <dd class="num">{{ user.rpm_limit ? user.rpm_limit.toLocaleString() : t('admin.usersDesk.drawer.unlimited') }}</dd>
        <dt>{{ t('admin.users.columns.lastActive') }}</dt>
        <dd class="num">{{ user.last_active_at ? formatListDateTime(user.last_active_at) : '—' }}</dd>
        <dt>{{ t('admin.users.columns.lastUsed') }}</dt>
        <dd class="num">{{ user.last_used_at ? formatListDateTime(user.last_used_at) : '—' }}</dd>
        <dt>{{ t('admin.users.columns.created') }}</dt>
        <dd class="num">{{ formatListDateTime(user.created_at) }}</dd>
      </dl>
    </section>

    <section class="dsec">
      <div class="dsec__head">
        <span class="dsec__title">{{ t('admin.usersDesk.drawer.access') }}</span>
      </div>
      <dl class="ld-kv">
        <dt>{{ t('admin.users.exclusiveGroups') }}</dt>
        <dd data-test="drawer-exclusive">{{ exclusiveNames || '—' }}</dd>
        <dt>{{ t('admin.usersDesk.drawer.publicGroups') }}</dt>
        <dd>{{ user.restrict_public_groups ? t('admin.usersDesk.drawer.publicRestricted') : t('admin.usersDesk.drawer.publicAll') }}</dd>
        <dt>{{ t('admin.users.columns.subscriptions') }}</dt>
        <dd>
          <span v-if="!user.subscriptions?.length">{{ t('admin.users.noSubscription') }}</span>
          <span v-for="sub in user.subscriptions ?? []" v-else :key="sub.id" class="ud-sub">
            {{ sub.group?.name || `#${sub.group_id}` }}
            <span class="ld-muted num">{{ sub.expires_at ? subLeft(sub.expires_at) : t('admin.usersDesk.drawer.noExpiry') }}</span>
          </span>
        </dd>
      </dl>
    </section>

    <div class="ld-dacts" data-test="user-drawer-actions">
      <template v-if="canAdjustBalance">
        <button type="button" class="btn btn--secondary btn--sm" data-test="drawer-deposit" @click="emit('open', 'deposit')">{{ t('admin.users.deposit') }}</button>
        <button type="button" class="btn btn--ghost btn--sm" data-test="drawer-withdraw" @click="emit('open', 'withdraw')">{{ t('admin.users.withdraw') }}</button>
      </template>
      <button v-if="canRead" type="button" class="btn btn--ghost btn--sm" data-test="drawer-balance-history" @click="emit('open', 'balanceHistory')">{{ t('admin.users.balanceHistory') }}</button>
      <button v-if="canEdit" type="button" class="btn btn--ghost btn--sm" data-test="drawer-groups" @click="emit('open', 'groups')">{{ t('admin.users.groups') }}</button>
      <button v-if="canEdit" type="button" class="btn btn--ghost btn--sm" data-test="drawer-quota" @click="emit('open', 'quota')">{{ t('admin.users.platformQuota.menuItem') }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The user drawer's overview: the usage (today and 30 days, by platform; one request for this user), the account's
 * facts, the groups and subscriptions it can use, and the page's dialogs for the balance, the groups and the quotas.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import type { BatchUserUsageStats } from '@/api/admin/dashboard'
import type { AdminGroup, AdminUser } from '@/types'
import { extractApiErrorMessage } from '@/utils/apiError'
import { formatListDateTime } from '@/utils/format'
import { platformLabel } from '@/utils/platformColors'
import { daysUntil, type UserDrawerAction } from './userDrawer'

const props = defineProps<{
  user: AdminUser & { usage_stats?: BatchUserUsageStats }
  groups: AdminGroup[]
  canAdjustBalance: boolean
  canEdit: boolean
  canRead: boolean
}>()
const emit = defineEmits<{ open: [action: UserDrawerAction] }>()
const { t } = useI18n()

const money = (value: number) => `$${(value ?? 0).toFixed(2)}`
const fetched = ref<BatchUserUsageStats | null>(null)
const usageError = ref('')
const usage = computed(() => fetched.value ?? props.user.usage_stats ?? null)
const platforms = computed(() => (usage.value?.by_platform ?? []).filter((row) => row.today_actual_cost || row.total_actual_cost))
onMounted(async () => {
  try {
    const { stats } = await adminAPI.dashboard.getBatchUsersUsage([props.user.id])
    fetched.value = stats?.[props.user.id] ?? { user_id: props.user.id, today_actual_cost: 0, total_actual_cost: 0 }
  } catch (error) {
    usageError.value = extractApiErrorMessage(error, t('admin.usersDesk.drawer.usageFailed'))
  }
})

const exclusiveNames = computed(() => {
  const allowed = new Set(props.user.allowed_groups ?? [])
  return props.groups.filter((group) => group.is_exclusive && allowed.has(group.id)).map((group) => group.name).join('、')
})
const subLeft = (iso: string) => {
  const days = daysUntil(iso)
  return days < 0 ? t('admin.users.expired') : t('admin.users.daysRemaining', { days })
}
</script>

<style scoped>
.ud-big {
  font-family: var(--font-num);
  font-size: var(--fs-title);
  letter-spacing: -0.01em;
}
.ud-plat {
  margin-top: 8px;
}
.ud-sub {
  display: block;
}
.ud-sub + .ud-sub {
  margin-top: 2px;
}
.ud-sub .ld-muted {
  margin-left: 6px;
  font-size: var(--fs-micro);
}
</style>

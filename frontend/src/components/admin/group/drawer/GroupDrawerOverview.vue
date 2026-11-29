<template>
  <div data-test="group-drawer-overview">
    <section class="dsec">
      <div class="dsec__head">
        <span class="dsec__title">{{ t('admin.groups.columns.usage') }}</span>
      </div>
      <dl class="dkv" style="--dkv-cols: 3">
        <div>
          <dt>{{ t('admin.groups.usageToday') }}</dt>
          <dd class="num gdo-big" data-test="usage-today">{{ usage ? money(usage.today_cost) : '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.groups.usageYesterday') }}</dt>
          <dd class="num gdo-big">{{ usage ? money(usage.yesterday_cost) : '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.groups.usageTotal') }}</dt>
          <dd class="num gdo-big">{{ usage ? money(usage.total_cost) : '—' }}</dd>
        </div>
      </dl>
    </section>

    <section v-if="!authStore.isSimpleMode" class="dsec">
      <div class="dsec__head">
        <span class="dsec__title">{{ t('admin.groups.columns.capacity') }}</span>
      </div>
      <dl v-if="capacity" class="dkv" style="--dkv-cols: 3" data-test="group-capacity">
        <div>
          <dt>{{ t('admin.groupsDesk.drawer.concurrency') }}</dt>
          <dd class="num">{{ usedOfMax(capacity.concurrency_used, capacity.concurrency_max) }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.groupsDesk.drawer.sessions') }}</dt>
          <dd class="num">{{ usedOfMax(capacity.sessions_used, capacity.sessions_max) }}</dd>
        </div>
        <div>
          <dt>RPM</dt>
          <dd class="num">{{ usedOfMax(capacity.rpm_used, capacity.rpm_max) }}</dd>
        </div>
      </dl>
      <p v-else class="ld-dempty">{{ capacityLoaded ? t('admin.groupsDesk.drawer.noCapacity') : t('common.loading') }}</p>
    </section>

    <section class="dsec">
      <div class="dsec__head">
        <span class="dsec__title">{{ t('admin.groupsDesk.drawer.billing') }}</span>
      </div>
      <dl class="ld-kv">
        <dt>{{ t('admin.groups.columns.rateMultiplier') }}</dt>
        <dd class="num">{{ formatRate(group.rate_multiplier) }}</dd>
        <dt>{{ t('admin.groupsDesk.drawer.rpmLimit') }}</dt>
        <dd class="num">{{ group.rpm_limit ? group.rpm_limit.toLocaleString() : t('admin.groupsDesk.drawer.unlimited') }}</dd>
        <template v-if="group.subscription_type === 'subscription'">
          <dt>{{ t('admin.groupsDesk.drawer.limits') }}</dt>
          <dd class="num" data-test="group-drawer-limits">{{ limitsText }}</dd>
        </template>
        <template v-if="!authStore.isSimpleMode">
          <dt>{{ t('admin.groupCategories.column') }}</dt>
          <dd><GroupCategoryTags :group-id="group.id" /></dd>
        </template>
      </dl>
    </section>

    <div class="ld-dacts" data-test="group-drawer-actions">
      <button v-if="actions.board" type="button" class="btn btn--secondary btn--sm" :data-sq-trigger="`group-board:${group.id}`" data-test="drawer-board" @click="emit('action', 'board')">
        <Icon name="chart" size="sm" />{{ t('admin.schedQuality.action.board') }}
      </button>
      <button v-if="actions.duplicate" type="button" class="btn btn--ghost btn--sm" :disabled="duplicating" data-test="drawer-duplicate" @click="emit('action', 'duplicate')">
        {{ duplicating ? t('admin.groups.duplicating') : t('admin.groups.duplicate') }}
      </button>
      <button v-if="actions.composite" type="button" class="btn btn--ghost btn--sm" data-test="drawer-composite" @click="emit('action', 'composite')">{{ t('admin.groups.compositeRoutes.action') }}</button>
      <button v-if="actions.rate" type="button" class="btn btn--ghost btn--sm" data-test="drawer-rate" @click="emit('action', 'rate')">{{ t('admin.groups.rateMultipliers') }}</button>
      <button v-if="actions.rpm" type="button" class="btn btn--ghost btn--sm" data-test="drawer-rpm" @click="emit('action', 'rpm')">{{ t('admin.groups.rpmOverrides') }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The group drawer's overview: the costs (today, yesterday, total; the usage summary), the live capacity (the
 * capacity summary; active groups only), the billing and the limits, the categories, and the row's actions.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import Icon from '@/components/icons/Icon.vue'
import GroupCategoryTags from '@/components/admin/group/GroupCategoryTags.vue'
import type { GroupRowAction, GroupRowActions } from '@/components/admin/group/groupRowActions'
import { useAuthStore } from '@/stores/auth'
import type { AdminGroup } from '@/types'
import { formatRate } from '@/utils/formatters'
import { usedOfMax, type GroupDrawerCapacity, type GroupDrawerUsage } from './groupDrawer'

const props = defineProps<{ group: AdminGroup & { usage_summary?: GroupDrawerUsage }; actions: GroupRowActions; duplicating: boolean }>()
const emit = defineEmits<{ action: [action: GroupRowAction] }>()
const { t } = useI18n()
const authStore = useAuthStore()

const money = (value: number | null | undefined) => `$${(value ?? 0).toFixed(2)}`
const fetchedUsage = ref<GroupDrawerUsage | null>(null)
const usage = computed(() => fetchedUsage.value ?? props.group.usage_summary ?? null)
const capacity = ref<GroupDrawerCapacity | null>(null)
const capacityLoaded = ref(false)
onMounted(() => {
  void adminAPI.groups.getUsageSummary().then((rows) => {
    const row = rows.find((item) => item.group_id === props.group.id)
    fetchedUsage.value = { today_cost: row?.today_cost ?? 0, yesterday_cost: row?.yesterday_cost ?? 0, total_cost: row?.total_cost ?? 0 }
  }).catch(() => undefined)
  if (authStore.isSimpleMode) return
  void adminAPI.groups.getCapacitySummary().then((rows) => {
    capacity.value = rows.find((item) => item.group_id === props.group.id) ?? null
  }).catch(() => undefined).finally(() => {
    capacityLoaded.value = true
  })
})

const limitsText = computed(() => {
  const g = props.group
  const parts = [
    g.daily_limit_usd ? `${money(g.daily_limit_usd)}/${t('admin.groups.limitDay')}` : '',
    g.weekly_limit_usd ? `${money(g.weekly_limit_usd)}/${t('admin.groups.limitWeek')}` : '',
    g.monthly_limit_usd ? `${money(g.monthly_limit_usd)}/${t('admin.groups.limitMonth')}` : ''
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : t('admin.groups.subscription.noLimit')
})
</script>

<style scoped>
.gdo-big {
  font-family: var(--font-num);
  font-size: var(--fs-title);
  letter-spacing: -0.01em;
}
</style>

<template>
  <UiDrawer
    :open="open"
    :title="t('admin.affiliates.overview.title')"
    :width="480"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < count - 1"
    :position-text="index >= 0 ? `${index + 1} / ${count}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="emit('step', -1)"
    @next="emit('step', 1)"
  >
    <template #header>
      <dl class="ld-kv aff-identity" data-test="affiliate-drawer-identity">
        <dt>{{ t('admin.affDesk.email') }}</dt>
        <dd><BreakText :text="overview?.email || '—'" kind="email" /></dd>
        <dt>{{ t('admin.affDesk.username') }}</dt>
        <dd>{{ overview?.username || '—' }}</dd>
        <dt>{{ t('admin.affDesk.id') }}</dt>
        <dd class="ld-num">{{ userId }}</dd>
      </dl>
      <dl class="dkv ld-dhead" style="--dkv-cols: 3" data-test="affiliate-drawer-head">
        <div>
          <dt>{{ t('admin.affiliates.overview.availableQuota') }}</dt>
          <dd class="num">{{ overview ? `$${formatAmount(overview.available_quota)}` : '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.affiliates.overview.historyQuota') }}</dt>
          <dd class="num">{{ overview ? `$${formatAmount(overview.history_quota)}` : '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.affiliates.overview.rebateRate') }}</dt>
          <dd class="num">{{ overview ? formatPercent(overview.rebate_rate_percent) : '—' }}</dd>
        </div>
      </dl>
    </template>

    <section class="dsec" data-test="affiliate-drawer-overview">
      <p v-if="loading && !overview" class="ld-dempty">{{ t('common.loading') }}</p>
      <p v-else-if="failed" class="ld-dempty ld-err">{{ failed }}</p>
      <dl v-else-if="overview" class="ld-kv">
        <dt>{{ t('admin.affiliates.overview.affCode') }}</dt>
        <dd class="font-mono">{{ overview.aff_code || '—' }}</dd>
        <dt>{{ t('admin.affiliates.overview.invitedCount') }}</dt>
        <dd class="num">{{ overview.invited_count.toLocaleString() }}</dd>
        <dt>{{ t('admin.affiliates.overview.rebatedInviteeCount') }}</dt>
        <dd class="num">{{ overview.rebated_invitee_count.toLocaleString() }}</dd>
      </dl>
    </section>

    <section v-if="facts.length" class="dsec" data-test="affiliate-drawer-record">
      <div class="dsec__head">
        <span class="dsec__title">{{ t(recordTitleKey) }}</span>
      </div>
      <dl class="ld-kv">
        <template v-for="fact in facts" :key="fact.k">
          <dt>{{ fact.k }}</dt>
          <dd :class="{ num: fact.num }">{{ fact.v }}</dd>
        </template>
      </dl>
    </section>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * The affiliate records' drawer (batch 3 page guide §1): a row opens it for the row's user (the inviter of an invite
 * or a rebate, the user of an outflow), an e-mail in a row for that user. It reads the user's affiliate overview (it
 * used to be a dialog): the quota available and earned, the rebate rate, the invite code and the invite counts, then
 * the row's own facts. Previous / next walk the page's rows.
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BreakText from '@/components/common/BreakText.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import { affiliatesAPI, type AffiliateUserOverview } from '@/api/admin/affiliates'
import { extractI18nErrorMessage } from '@/utils/apiError'

export interface AffiliateFact {
  k: string
  v: string
  num?: boolean
}

const props = defineProps<{
  open: boolean
  userId: number | null
  /** The row's position among the page's rows */
  index: number
  count: number
  recordTitleKey: string
  facts: AffiliateFact[]
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  step: [delta: number]
  error: [message: string]
}>()
const { t } = useI18n()

const overview = ref<AffiliateUserOverview | null>(null)
const loading = ref(false)
const failed = ref('')
let seq = 0
watch(
  () => [props.open, props.userId] as const,
  async ([open, id]) => {
    if (!open || !id) return
    if (overview.value?.user_id === id) return
    const mine = ++seq
    loading.value = true
    failed.value = ''
    overview.value = null
    try {
      const result = await affiliatesAPI.getUserOverview(id)
      if (mine === seq) overview.value = result
    } catch (error) {
      if (mine !== seq) return
      failed.value = extractI18nErrorMessage(error, t, 'admin.affiliates.errors', t('common.error'))
      emit('error', failed.value)
    } finally {
      if (mine === seq) loading.value = false
    }
  },
  { immediate: true }
)

function formatAmount(value: number | null | undefined): string {
  return Number(value || 0).toFixed(2)
}
function formatPercent(value: number | null | undefined): string {
  const rounded = Math.round(Number(value || 0) * 100) / 100
  return `${rounded}%`
}
</script>

<style scoped>
.aff-identity { margin-bottom: 12px; padding-inline: var(--cell-pad-x); }
</style>

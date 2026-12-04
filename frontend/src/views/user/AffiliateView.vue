<template>
  <AppLayout>
    <PageBar :stamp="barStamp" :refreshing="refreshing">
      <template #actions>
        <UiButton variant="ghost" icon="refresh" icon-only :label="t('common.refresh')" :disabled="loading || refreshing" data-test="affiliate-refresh" @click="refresh" />
      </template>
    </PageBar>

    <div v-if="loading" class="paper" aria-busy="true"><div class="pd-empty"><PayMark tone="wait" :size="40" /></div></div>

    <template v-else-if="detail">
      <!-- The operation paper: the totals as its KPI band; then the code and the link to share, and the transfer. -->
      <section class="paper af-paper">
        <KpiBand :cells="kpiCells" :values="kpiValues" :columns="phone ? 'repeat(2, minmax(0, 1fr))' : undefined" :aria-label="t('affiliate.title')" data-test="affiliate-kpi">
          <template v-if="detail.aff_frozen_quota > 0" #sub-totalQuota>
            <span class="af-frozen">{{ t('affiliate.stats.frozenQuota') }} {{ usd(detail.aff_frozen_quota) }}</span>
          </template>
          <template #head-rebateRate><UiHint :text="t('affiliate.stats.rebateRateHint')" /></template>
        </KpiBand>

        <div class="af-ops">
          <div class="af-share">
            <div class="af-field">
              <p class="pd-h">{{ t('affiliate.yourCode') }}<UiHint :text="tipsText" /></p>
              <div class="pd-copy">
                <code class="pd-copy__v" data-test="affiliate-code">{{ detail.aff_code }}</code>
                <button type="button" class="btn btn--ghost btn--sm pd-copy__b" :class="{ 'is-done': copiedKey === 'code' }" data-test="affiliate-copy-code" @click="copyCode">
                  <Icon :name="copiedKey === 'code' ? 'check' : 'copy'" size="sm" /><span class="pd-copy__w"><span :class="{ 'is-off': copiedKey === 'code' }">{{ t('affiliate.copyCode') }}</span><span :class="{ 'is-off': copiedKey !== 'code' }">{{ t('common.copied') }}</span></span>
                </button>
              </div>
            </div>
            <div class="af-field">
              <p class="pd-h">{{ t('affiliate.inviteLink') }}</p>
              <div class="pd-copy">
                <code class="pd-copy__v" data-test="affiliate-link">{{ inviteLink }}</code>
                <button type="button" class="btn btn--ghost btn--sm pd-copy__b" :class="{ 'is-done': copiedKey === 'link' }" data-test="affiliate-copy-link" @click="copyInviteLink">
                  <Icon :name="copiedKey === 'link' ? 'check' : 'copy'" size="sm" /><span class="pd-copy__w"><span :class="{ 'is-off': copiedKey === 'link' }">{{ t('affiliate.copyLink') }}</span><span :class="{ 'is-off': copiedKey !== 'link' }">{{ t('common.copied') }}</span></span>
                </button>
              </div>
            </div>
          </div>

          <div class="af-transfer">
            <p class="pd-h">{{ t('affiliate.transfer.title') }}</p>
            <div class="af-transfer__row">
              <span class="t-num2 af-transfer__v"><span class="u">$</span>{{ detail.aff_quota.toFixed(2) }}</span>
              <button type="button" class="btn btn--primary" :disabled="transferring || detail.aff_quota <= 0" data-test="affiliate-transfer" @click="transferQuota">
                <Icon :name="transferring ? 'refresh' : 'arrowRight'" size="sm" :class="{ 'animate-spin': transferring }" />
                {{ transferring ? t('affiliate.transfer.transferring') : t('affiliate.transfer.button') }}
              </button>
            </div>
            <p v-if="detail.aff_quota <= 0" class="pd-k" data-test="affiliate-transfer-empty">{{ t('affiliate.transfer.empty') }}</p>
          </div>
        </div>
      </section>

      <!-- The invitees: who joined, the rebate they brought, when. -->
      <section class="paper af-list ld-layout">
        <div class="pd-tools">
          <h2 class="pd-tools__t">{{ t('affiliate.invitees.title') }}</h2>
          <span class="pd-tools__sp"></span>
          <!-- No "0" over an empty list: its one line below says so (round 11 D2) -->
          <span v-if="detail.invitees.length" class="pd-tools__range ld-num" data-test="affiliate-invitee-count">{{ detail.invitees.length.toLocaleString('en-US') }}</span>
        </div>
        <div class="ld-table">
          <DataTable :scroll-label="t('affiliate.invitees.title')" :columns="inviteeColumns" :data="detail.invitees" :loading="false" row-key="user_id">
            <!-- Round 18 (G1): the (masked) e-mail and the user name in columns of their own. -->
            <template #cell-email="{ row }">
              <span>{{ row.email || '-' }}</span>
            </template>
            <template #cell-username="{ row }">
              <span v-if="row.username">{{ row.username }}</span>
              <CellEmpty v-else />
            </template>
            <template #cell-total_rebate="{ value }">
              <span class="ld-num af-rebate">{{ usd(value) }}</span>
            </template>
            <template #cell-created_at="{ value }">
              <span class="ld-num ld-muted">{{ formatDateTime(value) || '-' }}</span>
            </template>
            <template #empty>
              <p class="tbl-empty">{{ t('affiliate.invitees.empty') }}</p>
            </template>
          </DataTable>
        </div>
      </section>
    </template>
  </AppLayout>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppLayout from '@/components/layout/AppLayout.vue'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import Icon from '@/components/icons/Icon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import KpiBand from '@/components/ui/KpiBand.vue'
import type { KpiCellDef } from '@/components/ui/types'
import DataTable from '@/components/common/DataTable.vue'
import CellEmpty from '@/components/common/CellEmpty.vue'
import type { Column } from '@/components/common/types'
import UiHint from '@/components/ui/UiHint.vue'
import PayMark from '@/components/payment/PayMark.vue'
import '@/components/desk/list/listDesk.css'
import '@/components/payment/payDesk.css'
import userAPI from '@/api/user'
import type { UserAffiliateDetail } from '@/types'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import { useClipboard } from '@/composables/useClipboard'
import { COPY_FEEDBACK_MS } from '@/utils/copyFeedback'
import { usePhoneViewport } from '@/composables/useTableViewport'
import { formatCurrency, formatDateTime } from '@/utils/format'
import { extractApiErrorMessage } from '@/utils/apiError'

const { t } = useI18n()
const appStore = useAppStore()
const authStore = useAuthStore()
const { copyToClipboard } = useClipboard()
/** A phone: the four totals two by two (four across would cut their names). */
const phone = usePhoneViewport()

const loading = ref(true)
const refreshing = ref(false)
const transferring = ref(false)
const detail = ref<UserAffiliateDetail | null>(null)
/** "Updated at": each answer. */
const barStamp = ref<string | null>(null)
/** Which value was just copied: its button says so for a moment, in place. */
const copiedKey = ref<'code' | 'link' | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

const kpiCells = computed((): KpiCellDef[] => [
  { id: 'rebateRate', label: t('affiliate.stats.rebateRate'), role: 'static', format: (v) => ({ pre: '', num: v == null ? '—' : formattedRebateRate.value, post: '%' }) },
  { id: 'invitedUsers', label: t('affiliate.stats.invitedUsers'), role: 'static', numberKind: 'int' },
  { id: 'availableQuota', label: t('affiliate.stats.availableQuota'), role: 'static', numberKind: 'money' },
  { id: 'totalQuota', label: t('affiliate.stats.totalQuota'), role: 'static', numberKind: 'money' }
])
const kpiValues = computed(() => ({
  rebateRate: detail.value?.effective_rebate_rate_percent ?? null,
  invitedUsers: detail.value?.aff_count ?? null,
  availableQuota: detail.value?.aff_quota ?? null,
  totalQuota: detail.value?.aff_history_quota ?? null
}))

/** The steps once shown in their own box, now in the code's ⓘ. */
const tipsText = computed(() => {
  const lines = [t('affiliate.tips.line1'), t('affiliate.tips.line2', { rate: `${formattedRebateRate.value}%` }), t('affiliate.tips.line3')]
  if ((detail.value?.aff_frozen_quota ?? 0) > 0) lines.push(t('affiliate.tips.line4'))
  return lines.map((line, i) => `${i + 1}. ${line}`).join('\n')
})

/** Round 18: one field a column (G1); every column as wide as its content, the spare width the table's (G2). */
const inviteeColumns = computed((): Column[] => [
  { key: 'email', label: t('affiliate.invitees.columns.email') },
  { key: 'username', label: t('affiliate.invitees.columns.username') },
  { key: 'total_rebate', label: t('affiliate.invitees.columns.rebate'), align: 'right' },
  { key: 'created_at', label: t('affiliate.invitees.columns.joinedAt') }
])

/** Dollars as the KPI band writes them ("$12.50"), so the band, the frozen note and the table read alike. */
const usd = (value: number) => '$' + (Number.isFinite(value) ? value : 0).toFixed(2)

function markCopied(key: 'code' | 'link') {
  copiedKey.value = key
  if (copiedTimer) clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copiedKey.value = null), COPY_FEEDBACK_MS)
}
onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer)
})

async function refresh(): Promise<void> {
  refreshing.value = true
  try {
    await loadAffiliateDetail(true)
  } finally {
    refreshing.value = false
  }
}

const inviteLink = computed(() => {
  if (!detail.value) return ''
  if (typeof window === 'undefined') return `/register?aff=${encodeURIComponent(detail.value.aff_code)}`
  return `${window.location.origin}/register?aff=${encodeURIComponent(detail.value.aff_code)}`
})

// Rebate rate is a percentage in the range [0, 100]; backend already clamps it.
// We trim trailing zeros (e.g. 20.00 → "20", 12.50 → "12.5") for a cleaner UI.
const formattedRebateRate = computed(() => {
  const v = detail.value?.effective_rebate_rate_percent ?? 0
  const rounded = Math.round(v * 100) / 100
  return Number.isInteger(rounded) ? String(rounded) : rounded.toString()
})

/** Only the newest read may write the detail; a transfer bumps it so earlier reads land nowhere. */
let detailSeq = 0

async function loadAffiliateDetail(silent = false): Promise<void> {
  const seq = ++detailSeq
  if (!silent) {
    loading.value = true
  }
  try {
    const next = await userAPI.getAffiliateDetail()
    if (seq !== detailSeq) return
    detail.value = next
    barStamp.value = stampTime(new Date())
  } catch (error) {
    if (seq !== detailSeq) return
    appStore.showError(extractApiErrorMessage(error, t('affiliate.loadFailed')))
  } finally {
    if (!silent) {
      loading.value = false
    }
  }
}

async function copyCode(): Promise<void> {
  if (!detail.value?.aff_code) return
  if (await copyToClipboard(detail.value.aff_code)) markCopied('code')
}

async function copyInviteLink(): Promise<void> {
  if (!inviteLink.value) return
  if (await copyToClipboard(inviteLink.value)) markCopied('link')
}

async function transferQuota(): Promise<void> {
  if (!detail.value || detail.value.aff_quota <= 0 || transferring.value) return
  transferring.value = true
  // Reads already in flight saw the quota before this transfer.
  detailSeq++
  try {
    const resp = await userAPI.transferAffiliateQuota()
    appStore.showSuccess(t('affiliate.transfer.success', { amount: formatCurrency(resp.transferred_quota) }))
    await Promise.all([
      loadAffiliateDetail(true),
      authStore.refreshUser().catch(() => undefined),
    ])
  } catch (error) {
    appStore.showError(extractApiErrorMessage(error, t('affiliate.transferFailed')))
  } finally {
    transferring.value = false
  }
}

onMounted(() => {
  void loadAffiliateDetail()
})
</script>

<style scoped>
.af-paper {
  overflow: hidden;
}
.af-frozen {
  color: var(--warn-ink);
}
.af-ops {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(240px, 1fr);
  border-top: 1px solid var(--line);
}
:where(:root[data-fx~='space']) .af-ops {
  border-image: var(--sp-fade-h) 1;
}
.af-share {
  display: grid;
  gap: 16px;
  padding: 20px 24px 22px;
}
.af-field {
  min-width: 0;
}
.af-field .pd-h {
  margin-bottom: 8px;
}
.af-transfer {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 20px 24px 22px;
  border-left: 1px solid var(--line);
}
:where(:root[data-fx~='space']) .af-transfer {
  border-image: var(--sp-fade-v) 1;
}
.af-transfer__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 4px 0 6px;
}
.af-transfer__v {
  color: var(--ink-1);
  white-space: nowrap;
}
.af-list {
  overflow: hidden;
}
.af-rebate {
  color: var(--ink-1);
  font-weight: var(--fw-medium);
}
@media (max-width: 1023px) {
  .af-ops {
    grid-template-columns: minmax(0, 1fr);
  }
  .af-transfer {
    border-top: 1px solid var(--line);
    border-left: 0;
  }
  :where(:root[data-fx~='space']) .af-transfer {
    border-image: var(--sp-fade-h) 1;
  }
}
@media (max-width: 767px) {
  .af-share,
  .af-transfer {
    padding: 16px;
  }
}
</style>

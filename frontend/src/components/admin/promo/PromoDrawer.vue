<template>
  <UiDrawer
    :swap-key="tab"
    :open="open"
    :title="promo?.code ?? ''"
    :width="480"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #sub>
      <span v-if="promo" class="ld-muted ld-num">#{{ promo.id }}</span>
    </template>
    <template v-if="promo" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 3" data-test="promo-drawer-head">
        <div>
          <dt>{{ t('admin.promo.columns.bonusAmount') }}</dt>
          <dd class="num">${{ promo.bonus_amount.toFixed(2) }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.promoDesk.usage') }}</dt>
          <dd class="num">{{ promo.used_count }} / {{ promo.max_uses === 0 ? '∞' : promo.max_uses }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.promo.columns.status') }}</dt>
          <dd>
            <span class="ld-state" :class="{ 'is-quiet': state.tone === 'ok' }"><StatusDot :tone="state.tone" />{{ state.label }}</span>
          </dd>
        </div>
      </dl>
      <p v-if="promo.notes" class="ld-dnote">{{ promo.notes }}</p>
    </template>
    <template #tabs>
      <UiSegmented :model-value="tab" size="sm" :options="tabOptions" :aria-label="t('admin.promo.title')" data-test="promo-drawer-tabs" @update:model-value="emit('update:tab', $event)" />
    </template>

    <template v-if="promo">
      <div v-if="tab === 'overview'" data-test="promo-drawer-overview">
        <section class="dsec">
          <dl class="ld-kv">
            <dt>{{ t('admin.promo.columns.expiresAt') }}</dt>
            <dd class="num">{{ promo.expires_at ? formatListDateTime(promo.expires_at) : t('admin.promo.neverExpires') }}</dd>
            <dt>{{ t('admin.promoDesk.createdAt') }}</dt>
            <dd class="num">{{ formatListDateTime(promo.created_at) }}</dd>
            <dt>{{ t('admin.promoDesk.registerLink') }}</dt>
            <dd class="promo-link">{{ registerLink }}</dd>
          </dl>
        </section>
        <div class="ld-dacts">
          <button type="button" class="btn btn--secondary btn--sm" data-test="promo-drawer-link" @click="emit('copy-link', promo)">
            <Icon :name="linkCopied ? 'check' : 'link'" size="sm" />{{ linkCopied ? t('common.copied') : t('admin.promo.copyRegisterLink') }}
          </button>
          <button v-if="canEdit" type="button" class="btn btn--ghost btn--sm" data-test="promo-drawer-edit" @click="emit('edit', promo)">
            <Icon name="edit" size="sm" />{{ t('admin.promo.editCode') }}
          </button>
          <button v-if="canDelete" type="button" class="btn btn--ghost btn--sm cd-btn-danger" data-test="promo-drawer-delete" @click="emit('delete', promo)">
            <Icon name="trash" size="sm" />{{ t('common.delete') }}
          </button>
        </div>
      </div>

      <section v-else class="dsec" data-test="promo-drawer-usages">
        <div class="dsec__head">
          <span class="dsec__title">{{ t('admin.promo.usageRecords') }}</span>
          <span class="dsec__read num">{{ t('admin.promoDesk.usagesCount', { n: usagesTotal.toLocaleString() }) }}</span>
        </div>
        <p v-if="usagesLoading && !usages.length" class="ld-dempty">{{ t('common.loading') }}</p>
        <p v-else-if="!usages.length" class="ld-dempty">{{ t('admin.promo.noUsages') }}</p>
        <DataTable
          v-else
          :columns="usageColumns"
          :data="usages"
          :loading="usagesLoading"
          :sticky-first-column="false"
          :scroll-label="t('admin.promo.usageRecords')"
          row-key="id"
        >
          <template #cell-user="{ row }">
            <BreakText v-if="row.user?.email" :text="row.user.email" kind="email" data-test="promo-usage" />
            <span v-else data-test="promo-usage">{{ t('admin.promo.userPrefix', { id: row.user_id }) }}</span>
          </template>
          <template #cell-used_at="{ value }">
            <time :datetime="value" class="ld-c ld-num">
              <span class="ld-c__p">{{ formatFullLogTime(value).split(' ')[1] }}</span>
              <span class="ld-c__s">{{ formatFullLogTime(value).split(' ')[0] }}</span>
            </time>
          </template>
          <template #cell-bonus_amount="{ value }"><span class="ld-num">+${{ value.toFixed(2) }}</span></template>
        </DataTable>
        <Pagination
          v-if="usagesTotal > usagesPageSize"
          class="promo-uses__pager"
          :page="usagesPage"
          :total="usagesTotal"
          :page-size="usagesPageSize"
          @update:page="(page: number) => { usagesPage = page; void loadUsages() }"
          @update:page-size="(size: number) => { usagesPageSize = size; usagesPage = 1; void loadUsages() }"
        />
      </section>
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * A promo code's drawer (batch 3 page guide §1): opened from a row, which stays marked; previous / next (K / J) walk
 * the page's rows. The head reads the bonus, the uses and the status, then the notes. The overview lists the expiry,
 * the creation time and the sign-up link, with copy link, edit (the form dialog) and delete; "usage records" lists who
 * used the code and when, page by page (it used to be a dialog of its own).
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import type { PromoCode, PromoCodeUsage } from '@/types'
import BreakText from '@/components/common/BreakText.vue'
import DataTable from '@/components/common/DataTable.vue'
import type { Column } from '@/components/common/types'
import Pagination from '@/components/common/Pagination.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import { formatFullLogTime, formatListDateTime } from '@/utils/format'
import { extractApiErrorMessage } from '@/utils/apiError'
import { promoState, promoRegisterLink, type PromoDrawerTab } from './promoState'

const props = defineProps<{
  open: boolean
  tab: PromoDrawerTab
  promo: PromoCode | null
  ids: number[]
  canEdit: boolean
  canDelete: boolean
  /** The register link was just copied (the button reads "copied" for a moment). */
  linkCopied?: boolean
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  'update:tab': [tab: PromoDrawerTab]
  navigate: [id: number]
  'copy-link': [promo: PromoCode]
  edit: [promo: PromoCode]
  delete: [promo: PromoCode]
  error: [message: string]
}>()
const { t } = useI18n()

const tabOptions = computed(() => [
  { value: 'overview' as const, label: t('admin.commerceDesk.tabs.overview') },
  { value: 'usages' as const, label: t('admin.promo.usageRecords') }
])
const index = computed(() => (props.promo ? props.ids.indexOf(props.promo.id) : -1))
const go = (step: number) => {
  const next = props.ids[index.value + step]
  if (next !== undefined) emit('navigate', next)
}
const state = computed(() => (props.promo ? promoState(props.promo, t) : { tone: 'off' as const, label: '' }))
const registerLink = computed(() => (props.promo ? promoRegisterLink(props.promo.code) : ''))

// ---- Usage records: loaded when the tab shows, again for another code ----
const usageColumns = computed<Column[]>(() => [
  { key: 'user', label: t('admin.redeem.columns.usedBy'), wrap: 200 },
  { key: 'used_at', label: t('admin.redeem.columns.usedAt') },
  { key: 'bonus_amount', label: t('admin.promo.columns.bonusAmount'), align: 'right' }
])
const usages = ref<PromoCodeUsage[]>([])
const usagesTotal = ref(0)
const usagesPage = ref(1)
const usagesPageSize = ref(20)
const usagesLoading = ref(false)
let seq = 0
const loadUsages = async () => {
  const promo = props.promo
  if (!promo) return
  const mine = ++seq
  usagesLoading.value = true
  try {
    const response = await adminAPI.promo.getUsages(promo.id, usagesPage.value, usagesPageSize.value)
    if (mine !== seq) return
    usages.value = response.items
    usagesTotal.value = response.total
  } catch (error) {
    if (mine === seq) emit('error', extractApiErrorMessage(error, t('admin.promo.failedToLoadUsages')))
  } finally {
    if (mine === seq) usagesLoading.value = false
  }
}
watch(
  () => [props.open, props.tab, props.promo?.id] as const,
  ([open, tab, id], previous) => {
    if (id !== previous?.[2]) {
      usages.value = []
      usagesTotal.value = 0
      usagesPage.value = 1
    }
    if (open && tab === 'usages' && id !== undefined) void loadUsages()
  },
  { immediate: true }
)
</script>

<style scoped>
.promo-link {
  font-family: var(--font-mono);
  font-size: var(--fs-micro);
}
.promo-uses__pager {
  margin-top: 8px;
}
</style>

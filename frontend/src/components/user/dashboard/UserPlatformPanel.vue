<template>
  <section class="dash-cell ud-plat" :aria-label="t('dashboard.platformBreakdown')" data-testid="ud-platforms">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('dashboard.platformBreakdown') }}</h2>
      <span class="cell-head__spacer"></span>
      <span class="dash-days num">{{ t('dashboard.platformCount', { count }) }}</span>
    </header>
    <div class="ud-plat__rows">
      <div
        v-for="c in cards"
        :key="c.platform"
        class="ud-plat__row"
        :class="{ 'is-other': c.isOther }"
        data-testid="platform-card"
        :data-platform="c.platform"
      >
        <div class="ud-plat__top">
          <span class="ud-plat__nm" :data-pf="c.isOther ? undefined : c.platform">{{ c.isOther ? t('dashboard.platformOther') : platformLabel(c.platform) }}</span>
          <span class="ud-plat__v num">{{ money4(c.total_actual_cost) }}</span>
        </div>
        <div class="ud-plat__meta num">
          <span>{{ t('userInsight.dash.today') }} <b class="is-paid">{{ money4(c.today_actual_cost) }}</b></span>
          <span v-if="!c.isOther">{{ t('dashboard.requests') }} <b class="is-req">{{ c.total_requests > 0 ? full(c.total_requests, 'requests') : '—' }}</b></span>
          <span v-if="!c.isOther">{{ t('dashboard.tokens') }} <b class="is-tok">{{ c.total_tokens > 0 ? compact(c.total_tokens, 'tokens') : '—' }}</b></span>
        </div>
        <div v-if="!c.isOther && hasAnyLimit(c.quota)" class="ud-quota" data-testid="platform-quota">
          <template v-for="w in QUOTA_WINDOWS" :key="w">
            <div v-if="quotaWindow(c.quota, w)" class="ud-quota__row" :data-window="w">
              <span class="ud-quota__k">{{ t(`dashboard.platformQuota.${w}`) }}</span>
              <template v-if="quotaWindow(c.quota, w)!.limit === 0">
                <HBar :value="1" :max="1" tone="err" />
                <span class="ud-quota__v is-off">{{ t('dashboard.platformQuota.disabled') }}</span>
              </template>
              <template v-else>
                <HBar :value="quotaWindow(c.quota, w)!.usage" :max="quotaWindow(c.quota, w)!.limit" :warn-at="75" :err-at="95" />
                <span class="ud-quota__v num">{{ usd(quotaWindow(c.quota, w)!.usage) }} / {{ usd(quotaWindow(c.quota, w)!.limit) }}</span>
                <span v-if="quotaWindow(c.quota, w)!.resetsAt" class="ud-quota__reset num">
                  {{ t('dashboard.platformQuota.resetsAt', { time: formatShortTime(quotaWindow(c.quota, w)!.resetsAt!) }) }}
                </span>
              </template>
            </div>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
/*
 * The user dashboard's platform cell: each platform's all-time charge, today's, its requests and Token, and under it
 * the limits set on it (day, week, month) as bars that turn amber at 75% and red at 95%; a window at 0 is disabled.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { HBar } from '@/components/viz'
import { compact, full } from '@/components/admin/insight/insightFormat'
import { formatShortTime } from '@/components/admin/account/table/accountTime'
import { QUOTA_WINDOWS, hasAnyLimit, platformLabel, quotaWindow, type PlatformCard } from './platformCards'

const props = defineProps<{
  /** platformCards(stats, quotas): the page shows the cell only when there is at least one */
  cards: PlatformCard[]
}>()
const { t } = useI18n()

const cards = computed(() => props.cards)
const count = computed(() => cards.value.filter((c) => !c.isOther).length)

const usdFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const usd = (n: number) => `$${usdFmt.format(Number.isFinite(n) ? n : 0)}`
/** Per-platform charges keep four decimals, as the records they add up from. */
const money4 = (n: number) => `$${(Number.isFinite(n) ? n : 0).toFixed(4)}`
</script>

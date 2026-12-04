<template>
  <!-- Round 18 (inventory /admin/users 6, G5): one line, right-aligned — how many platforms have a limit; each
       platform's used/limit per window is in the tip (and read out to screen readers), the whole editor one click away
       (the cell is the quota dialog's button). Until round 18 a line per platform, an 80px name and three windows. -->
  <span v-if="props.quotas === undefined" class="pq-cell pq-cell--muted">…</span>
  <span v-else-if="configured.length === 0" class="pq-cell pq-cell--muted">
    {{ t('admin.users.platformQuota.cellNotConfigured') }}
  </span>
  <span v-else class="pq-cell" v-tip="tip" data-test="platform-quota-count">
    <span class="pq-cell__n">{{ t('admin.users.platformQuota.cellPlatforms', configured.length) }}</span>
    <span class="sr-only">{{ tip }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PlatformQuotaItem } from '@/api/admin/users'
import { listPlatformIds } from '@/constants/platformCatalog'
import { vTip } from '@/utils/tip'

const props = defineProps<{ quotas?: PlatformQuotaItem[] }>()
const { t } = useI18n()

// 按平台清单顺序展示；未登记的平台排在最后。
function platformRank(platform: string): number {
  const index = listPlatformIds().indexOf(platform)
  return index === -1 ? Number.MAX_SAFE_INTEGER : index
}

// 仅展示「至少一档限额非空」的平台（配额列，非用量列）
const configured = computed(() => {
  if (!props.quotas) return []
  return props.quotas
    .filter(
      (q) =>
        q.daily_limit_usd != null ||
        q.weekly_limit_usd != null ||
        q.monthly_limit_usd != null
    )
    .slice()
    .sort((a, b) => platformRank(a.platform) - platformRank(b.platform))
})

// 去尾零、最多 2 位小数：100→"100"，90.5→"90.5"，0.42→"0.42"
function fmtUsd(n: number): string {
  if (n == null || Number.isNaN(n)) return '0'
  return String(Math.round(n * 100) / 100)
}
function fmtLimit(n: number | null): string {
  return n == null ? '—' : fmtUsd(n)
}

/** A line a platform: its id, then used/limit for the day, the week and the month. */
const tip = computed(() =>
  configured.value
    .map((row) => [
      row.platform,
      `${t('admin.users.platformQuota.windowDaily')} ${fmtUsd(row.daily_usage_usd)}/${fmtLimit(row.daily_limit_usd)}`,
      `${t('admin.users.platformQuota.windowWeekly')} ${fmtUsd(row.weekly_usage_usd)}/${fmtLimit(row.weekly_limit_usd)}`,
      `${t('admin.users.platformQuota.windowMonthly')} ${fmtUsd(row.monthly_usage_usd)}/${fmtLimit(row.monthly_limit_usd)}`
    ].join(' · '))
    .join('\n')
)
</script>

<style scoped>
.pq-cell {
  color: var(--ink-2);
  font-size: var(--fs-small);
  white-space: nowrap;
}
.pq-cell--muted {
  color: var(--ink-3);
}
.pq-cell__n {
  color: var(--ink-1);
  font-variant-numeric: tabular-nums;
}
</style>

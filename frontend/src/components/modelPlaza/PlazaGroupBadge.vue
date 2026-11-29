<template>
  <!-- 分组徽章:平台图标、分组名、倍率;中性墨,不借平台色和指标色 -->
  <span class="pz-badge" data-plaza-group-badge>
    <PlatformIcon v-if="platform" :platform="platform as GroupPlatform" size="sm" class="pz-badge__icon" />
    <span class="pz-badge__name">{{ name }}</span>
    <span class="pz-badge__rate">
      <template v-if="hasCustomRate">
        <s class="pz-badge__was">{{ formatRate(rateMultiplier) }}</s>
        <span class="pz-badge__own">{{ formatRate(userRateMultiplier) }}</span>
      </template>
      <template v-else>{{ formatRate(rateMultiplier) }}</template>
    </span>
  </span>
</template>

<script setup lang="ts">
/*
 * The plaza's group badge: the group's name with its rate, in the neutral ink of the page. A user's own rate strikes
 * through the group default. The peak window is not repeated here; the group's note line below the badge carries it.
 */
import { computed } from 'vue'
import PlatformIcon from '@/components/common/PlatformIcon.vue'
import type { GroupPlatform } from '@/types'
import { formatRate } from './plazaRate'

const props = defineProps<{
  name: string
  platform?: string
  rateMultiplier: number
  userRateMultiplier?: number | null
}>()

const hasCustomRate = computed(
  () => props.userRateMultiplier != null && props.userRateMultiplier !== props.rateMultiplier
)
</script>

<style scoped>
.pz-badge {
  display: inline-flex; align-items: center; gap: 8px; min-height: 26px; padding: 2px 10px;
  border-radius: var(--chip-radius); font-size: var(--fs-ui); line-height: 1.4; color: var(--ink-1);
  background: color-mix(in oklab, var(--ink-1) 5%, transparent);
  box-shadow: inset 0 0 0 1px var(--line);
}
.pz-badge__icon { flex: none; color: var(--ink-2); }
.pz-badge__name { font-weight: var(--fw-strong); overflow-wrap: anywhere; }
.pz-badge__rate {
  display: inline-flex; align-items: baseline; gap: 4px; padding-left: 8px; white-space: nowrap;
  font-family: var(--font-num); font-variant-numeric: tabular-nums; color: var(--ink-2);
  box-shadow: inset 1px 0 0 var(--line-strong);
}
.pz-badge__was { color: var(--ink-3); }
.pz-badge__own { font-weight: var(--fw-strong); color: var(--ink-1); }
</style>

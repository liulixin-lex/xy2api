<template>
  <span class="pz-badge capsule" data-plaza-group-badge :data-pf="platform || undefined">
    <PlatformIcon v-if="platform" :platform="platform as GroupPlatform" size="sm" class="pz-badge__icon" />
    <span class="pz-badge__name">{{ name }}</span>
    <span class="pz-badge__rate">
      <template v-if="hasCustomRate">
        <s class="pz-badge__was">{{ formatRate(rateMultiplier) }}</s>
        <span class="pz-badge__own" :class="rateBandClass(userRateMultiplier)">{{ formatRate(userRateMultiplier) }}</span>
      </template>
      <span v-else :class="rateBandClass(rateMultiplier)">{{ formatRate(rateMultiplier) }}</span>
    </span>
  </span>
</template>

<script setup lang="ts">
/*
 * The plaza's group badge: a capsule in its platform's colour (data-pf; styles/capsule.css, as the group badge
 * everywhere), the rate in a small window at its right end in its band's ink (utils/rateTier.ts rateBand; round 13:
 * the window, not a hairline, as the group badge). A user's own
 * rate strikes through the group default. The peak window is not repeated here; the group's note line below the badge carries it.
 * It is the card's one statement of the group's rate: when every row of the price table is at it, the table draws no rate
 * column (PlazaModelPricingTable, round 11 F3).
 */
import { computed } from 'vue'
import PlatformIcon from '@/components/common/PlatformIcon.vue'
import type { GroupPlatform } from '@/types'
import { formatRate } from './plazaRate'
import { rateBandClass } from '@/utils/rateTier'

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
/* Colours (wash, ink, hairline) from .capsule and data-pf (styles/capsule.css); here the shape, larger than the tables'
   group badge (the card's title), and its pieces. */
.pz-badge {
  gap: 8px; min-height: 26px; padding: 2px 3px 2px 10px;
  border-radius: var(--chip-radius); font-size: var(--fs-ui); font-weight: var(--fw-regular, 400); line-height: 1.4;
  white-space: normal;
}
.pz-badge__icon { flex: none; color: var(--ink-2); }
.pz-badge[data-pf] .pz-badge__icon { color: var(--cap-ink); }
.pz-badge__name { font-weight: var(--fw-strong); overflow-wrap: anywhere; }
.pz-badge__rate {
  display: inline-flex; align-items: baseline; gap: 4px; padding: 0 7px; border-radius: 4px; white-space: nowrap;
  background: var(--cap-window);
  font-family: var(--font-num); font-variant-numeric: tabular-nums;
}
/* The group's default under a user's own rate: struck and in the regular weight beside the bold own rate, in the rate's
   full ink (round 11 F3: the table no longer repeats it, so here it reads at 4.5:1 rather than faded to 2.6:1). */
.pz-badge__was { font-weight: 400; }
.pz-badge__own { font-weight: var(--fw-strong); }
.pz-badge__rate > .rate-t1 { color: var(--tier-1-ink); }
.pz-badge__rate > .rate-t2 { color: var(--tier-2-ink); }
.pz-badge__rate > .rate-t3 { color: var(--tier-3-ink); }
.pz-badge__rate > .rate-t4 { color: var(--tier-4-ink); }
.pz-badge__rate > .rate-t5 { color: var(--tier-5-ink); }
</style>

<template>
  <span class="pz-badge capsule" data-plaza-group-badge :data-pf="platform || undefined">
    <PlatformIcon v-if="platform" :platform="platform as GroupPlatform" size="sm" class="pz-badge__icon" />
    <!-- Round 18 (G4): a long name breaks only before a bracket, after a '-' or at a space, never inside a word -->
    <BreakText :text="name" kind="name" class="pz-badge__name" />
    <span class="pz-badge__rate">
      <template v-if="hasCustomRate">
        <s class="pz-badge__was">{{ formatRate(rateMultiplier) }}</s>
        <span class="pz-badge__own">{{ formatRate(userRateMultiplier) }}</span>
      </template>
      <span v-else>{{ formatRate(rateMultiplier) }}</span>
    </span>
  </span>
</template>

<script setup lang="ts">
/*
 * The plaza's group badge: a capsule in its platform's colour (data-pf; styles/capsule.css, as the group badge
 * everywhere), the rate in a small window at its right end (round 14, as the group badge and upstream: a shade of the
 * capsule's own hue under figures in the capsule's own ink). A user's own
 * rate strikes through the group default. The peak window is not repeated here; the group's note line below the badge carries it.
 * It is the card's one statement of the group's rate: when every row of the price table is at it, the table draws no rate
 * column (PlazaModelPricingTable, round 11 F3).
 */
import { computed } from 'vue'
import PlatformIcon from '@/components/common/PlatformIcon.vue'
import BreakText from '@/components/common/BreakText.vue'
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
/* Colours (wash, ink, hairline) from .capsule and data-pf (styles/capsule.css); here the shape, larger than the tables'
   group badge (the card's title), and its pieces. */
.pz-badge {
  gap: 8px; min-height: 26px; padding: 2px 3px 2px 10px;
  border-radius: var(--chip-radius); font-size: var(--fs-ui); font-weight: var(--fw-regular, 400); line-height: 1.4;
  white-space: normal;
}
.pz-badge__icon { flex: none; color: var(--ink-2); }
.pz-badge[data-pf] .pz-badge__icon { color: var(--cap-ink); }
.pz-badge__name { font-weight: var(--fw-strong); }
.pz-badge__rate {
  display: inline-flex; align-items: baseline; gap: 4px; padding: 0 7px; border-radius: 4px; white-space: nowrap;
  background: var(--cap-window); box-shadow: var(--cap-window-edge);
  font-family: var(--font-num); font-variant-numeric: tabular-nums; font-weight: var(--fw-strong);
}
/* The group's default under a user's own rate: struck and in the regular weight beside the bold own rate, in the
   capsule's full ink (round 11 F3: the table no longer repeats it, so it is not faded). */
.pz-badge__was { font-weight: 400; }
.pz-badge__own { font-weight: var(--fw-strong); }
</style>

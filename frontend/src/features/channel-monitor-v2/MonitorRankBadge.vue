<template>
  <span class="v2-rankn num" :class="medalClass" :data-rank="showTrophy && rankNum != null ? rankNum : undefined" :title="titleText">
    <span v-if="showTrophy" class="sr-only">{{ ariaLabel }}</span>
    {{ label }}
  </span>
</template>

<script setup lang="ts">
/** A user's rank in the ranking: the figure, the top three in a faint gold, silver and bronze (no medal blocks), the rest quiet. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = defineProps<{
  rank: number | null | undefined
}>()

const rankNum = computed(() => {
  const n = Number(props.rank)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
})

const showTrophy = computed(
  () => rankNum.value != null && rankNum.value >= 1 && rankNum.value <= 3,
)

// The first three read in the site's faint gold, silver and bronze (styles/status.css, data-rank), like every ranking.
const medalClass = computed(() => (showTrophy.value ? ['is-top'] : []))

const label = computed(() => {
  // Rank 0 = present but unranked (no traffic in window / outside top list).
  if (rankNum.value == null || rankNum.value <= 0) return '—'
  return `#${rankNum.value}`
})

const ariaLabel = computed(() => {
  if (rankNum.value == null || rankNum.value <= 0) return t('channelMonitorV2.rank.unranked')
  if (rankNum.value === 1) return t('channelMonitorV2.rank.gold')
  if (rankNum.value === 2) return t('channelMonitorV2.rank.silver')
  if (rankNum.value === 3) return t('channelMonitorV2.rank.bronze')
  return t('channelMonitorV2.rank.place', { n: rankNum.value })
})

const titleText = computed(() => ariaLabel.value)

</script>

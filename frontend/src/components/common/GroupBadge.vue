<template>
  <span class="group-badge capsule" :class="{ 'group-badge--tagged': showLabel || hasPeakRate }" :data-platform="platform || undefined" :data-pf="platform || undefined">
    <PlatformIcon v-if="platform && showPlatformIcon" :platform="platform" size="sm" class="group-badge__icon" />
    <span class="group-badge__name wrap-anywhere">{{ name }}</span>
    <span v-if="showLabel" class="group-badge__label" :class="labelTone" :data-tier="labelTier">
      <template v-if="hasCustomRate">
        <!-- 原倍率删除线 + 专属倍率 -->
        <s class="group-badge__was">{{ rateMultiplier }}x</s>
        <span class="group-badge__own" :class="rateTone">{{ userRateMultiplier }}x</span>
      </template>
      <template v-else>
        {{ labelText }}
      </template>
    </span>
    <span v-if="hasPeakRate" class="group-badge__label group-badge__label--warn" :title="peakRateTitle">
      {{ peakRateText }}
    </span>
  </span>
</template>

<script setup lang="ts">
/** A group: a capsule in its platform's colour (data-pf; styles/capsule.css), the rate in a small window at its right
 *  end, the figures in the rate's band (round 13: the window is the page's own white, so a band's ink sits with any
 *  platform's wash). */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SubscriptionType, GroupPlatform } from '@/types'
import { useAppStore } from '@/stores/app'
import { formatPeakRateWindow, serverTimezoneLabel } from '@/utils/peak-rate'
import { rateBand, rateBandClass } from '@/utils/rateTier'
import PlatformIcon from './PlatformIcon.vue'

interface Props {
  name: string
  platform?: GroupPlatform
  subscriptionType?: SubscriptionType
  rateMultiplier?: number
  userRateMultiplier?: number | null // 用户专属倍率
  peakRateEnabled?: boolean
  peakStart?: string
  peakEnd?: string
  peakRateMultiplier?: number
  showRate?: boolean
  daysRemaining?: number | null // 剩余天数（订阅类型时使用）
  /**
   * 订阅分组默认在右侧 label 展示"订阅"或剩余天数；
   * 开启后订阅分组也改为显示倍率（配合可用渠道这类
   * 只关心费率、不关心有效期的场景）。
   */
  alwaysShowRate?: boolean
  /** 平台图标；所在位置已表明平台时（如账号自己的分组）可关闭 */
  showPlatformIcon?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  subscriptionType: 'standard',
  showRate: true,
  daysRemaining: null,
  userRateMultiplier: null,
  peakRateEnabled: false,
  alwaysShowRate: false,
  showPlatformIcon: true
})

const { t } = useI18n()

const isSubscription = computed(() => props.subscriptionType === 'subscription')

// 是否有专属倍率（且与默认倍率不同）
const hasCustomRate = computed(() => {
  return (
    props.userRateMultiplier !== null &&
    props.userRateMultiplier !== undefined &&
    props.rateMultiplier !== undefined &&
    props.userRateMultiplier !== props.rateMultiplier
  )
})

const appStore = useAppStore()

const hasPeakRate = computed(() => {
  return Boolean(props.showRate && props.peakRateEnabled && props.peakStart && props.peakEnd)
})

const peakRateText = computed(() => {
  return formatPeakRateWindow(
    {
      peak_rate_enabled: props.peakRateEnabled,
      peak_start: props.peakStart,
      peak_end: props.peakEnd,
      peak_rate_multiplier: props.peakRateMultiplier
    },
    serverTimezoneLabel(appStore.cachedPublicSettings?.server_utc_offset)
  )
})

const peakRateTitle = computed(() => {
  return t('common.peakRateTooltip', { window: peakRateText.value })
})

// 是否显示右侧标签
const showLabel = computed(() => {
  if (!props.showRate) return false
  // 订阅类型：显示天数或"订阅"
  if (isSubscription.value) return true
  // 标准类型：显示倍率（包括专属倍率）
  return props.rateMultiplier !== undefined || hasCustomRate.value
})

// Label text
const labelText = computed(() => {
  const rateLabel = props.rateMultiplier !== undefined ? `${props.rateMultiplier}x` : ''
  if (isSubscription.value && !props.alwaysShowRate) {
    // 如果有剩余天数，显示天数
    if (props.daysRemaining !== null && props.daysRemaining !== undefined) {
      if (props.daysRemaining <= 0) {
        return t('admin.users.expired')
      }
      return t('admin.users.daysRemaining', { days: props.daysRemaining })
    }
    // 否则显示"订阅"
    return t('groups.subscription')
  }
  return rateLabel
})

// A rate's band (utils/rateTier.ts rateBand, round 11), cool to warm: under 0.05× blue, under 1× cyan, 1× green, under
// 1.25× amber, from 1.25× coral, so 0.001×, 0.1×, 1× and 1.25× tell apart at a glance.
const showsRate = computed(() => !isSubscription.value || props.alwaysShowRate)
const rateTone = computed(() => rateBandClass(hasCustomRate.value ? props.userRateMultiplier : props.rateMultiplier))

// The rate's small block (round 11, the owner's reference): a wash of its band behind the figures.
const labelTier = computed(() => {
  if (!showsRate.value) return undefined
  return rateBand(hasCustomRate.value ? props.userRateMultiplier : props.rateMultiplier) || undefined
})

// A subscription close to its end (or past it) takes a status ink; a rate takes its tier's.
const labelTone = computed(() => {
  if (showsRate.value) return hasCustomRate.value ? '' : rateTone.value
  if (props.daysRemaining === null || props.daysRemaining === undefined) return ''
  if (props.daysRemaining <= 3) return 'group-badge__label--err'
  if (props.daysRemaining <= 7) return 'group-badge__label--warn'
  return ''
})
</script>

<style scoped>
/* The capsule's colours (wash, ink, hairline) come from .capsule and the platform hook (styles/capsule.css); here only its
   shape, a little rounder and bolder than a tag (--chip-radius), and its pieces. */
.group-badge {
  gap: 6px;
  padding: 1px 8px;
  border-radius: var(--chip-radius);
  font-size: 13px;
  font-weight: var(--fw-strong, 500);
  line-height: 1.4;
  /* a long name wraps where its cell lets it (the usage table's group cell), as it did before it became a .capsule */
  white-space: inherit;
}
.group-badge__icon {
  flex: none;
  color: var(--ink-2);
}
.group-badge[data-pf] .group-badge__icon {
  color: var(--cap-ink);
}
/* The rate (or a subscription's days) in a small window at the capsule's right end (round 11, the owner's reference;
   round 13: the window is the surface's own colour, see-through, so it reads as one with every platform's wash and the
   figures alone carry the rate's band, rate-tN). Figures in the code face. */
.group-badge--tagged {
  padding-right: 3px;
}
.group-badge__label {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--cap-window);
  white-space: nowrap;
  font-family: var(--tp-code, var(--font-mono));
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: var(--fw-strong, 500);
  line-height: 1.35;
}
/* The group's default under a user's own rate: struck and in the regular weight beside the bold own rate, in the
   capsule's full ink, not faded (review 13 #1: the faded figure fell to 2.6:1 on the window; as the plaza badge's since
   round 11 F3). */
.group-badge__was {
  font-weight: var(--fw-regular, 400);
}
.group-badge__own {
  font-weight: var(--fw-strong, 600);
}
.group-badge__label--warn {
  color: var(--warn-ink);
}
.group-badge__label--err {
  color: var(--err-ink);
}
</style>

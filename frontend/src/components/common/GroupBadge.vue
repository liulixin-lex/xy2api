<template>
  <span
    class="group-badge capsule"
    :class="{ 'group-badge--tagged': showLabel || showsPeak }"
    :data-platform="platform || undefined"
    :data-group-plan="tone === 'platform' && platform ? subscriptionType : undefined"
    :data-pf="tone === 'platform' ? platform || undefined : undefined"
    :data-cat="tone === 'usage' ? 6 : undefined"
    :title="subscriptionTip || undefined"
  >
    <!-- The icon, the name and the rate: one piece where a cell needs them kept together (the keys table: display
         contents everywhere else, so the capsule lays them out as before) -->
    <span class="group-badge__main">
      <PlatformIcon v-if="platform && showPlatformIcon" :platform="platform" size="sm" class="group-badge__icon" />
      <!-- Round 18 (G4): the name breaks only before a bracket, after a '-' or at a space, never inside a word or a
           bracket (「GPT-企业专线（不降智）」), and only where the cell lets it wrap at all. -->
      <BreakText :text="name" kind="name" class="group-badge__name" />
      <span v-if="showLabel" class="group-badge__label" :class="labelTone">
        <template v-if="hasCustomRate">
          <!-- 原倍率删除线 + 专属倍率 -->
          <s class="group-badge__was">{{ rateMultiplier }}x</s>
          <span class="group-badge__own">{{ userRateMultiplier }}x</span>
        </template>
        <template v-else>
          {{ labelText }}
        </template>
      </span>
      <!-- A subscription whose pocket shows the rate: the subscription (and its days) as the capsule's tip, and read. -->
      <span v-if="subscriptionTip" class="sr-only">{{ subscriptionTip }}</span>
    </span>
    <span v-if="showsPeak" class="group-badge__label group-badge__label--warn" :title="peakRateTitle">
      {{ peakRateText }}
    </span>
  </span>
</template>

<script setup lang="ts">
/** A group: a capsule in its platform's colour, or usage-table indigo (round 19), the rate in a small window at its right
 *  end. Round 14, as upstream sub2api: the window is a shade of the capsule's own hue and the figures are in the
 *  capsule's own ink (round 13's white window with the rate band's ink read as a patch of another colour). */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SubscriptionType, GroupPlatform } from '@/types'
import { useAppStore } from '@/stores/app'
import { formatPeakRateWindow, serverTimezoneLabel } from '@/utils/peak-rate'
import PlatformIcon from './PlatformIcon.vue'
import BreakText from './BreakText.vue'

interface Props {
  name: string
  platform?: GroupPlatform
  tone?: 'platform' | 'usage'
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
   * Round 18 (G1, the rate pocket): every list uses it — the pocket shows the rate (the personal rate when there is one)
   * for a subscription group too, and the subscription and its days become the capsule's tip (title and read text).
   * Without a rate the pocket falls back to the subscription label.
   */
  alwaysShowRate?: boolean
  /** 平台图标；所在位置已表明平台时（如账号自己的分组）可关闭 */
  showPlatformIcon?: boolean
  /**
   * Round 18 (G1): what the capsule appends after itself — the peak window and its rate, which a narrow cell wraps onto
   * a second line. A list sets it false and shows the peak window in its own column or the detail view; the capsule
   * itself (icon, name, rate pocket) stays one piece.
   */
  secondLine?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  tone: 'platform',
  subscriptionType: 'standard',
  showRate: true,
  daysRemaining: null,
  userRateMultiplier: null,
  peakRateEnabled: false,
  alwaysShowRate: false,
  showPlatformIcon: true,
  secondLine: true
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
/** The peak window is written after the capsule unless the list shows it elsewhere (secondLine: false). */
const showsPeak = computed(() => hasPeakRate.value && props.secondLine)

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
/** What a subscription's pocket says when it does not show the rate: its days left, or that it is a subscription. */
const subscriptionText = computed(() => {
  if (props.daysRemaining !== null && props.daysRemaining !== undefined) {
    return props.daysRemaining <= 0 ? t('admin.users.expired') : t('admin.users.daysRemaining', { days: props.daysRemaining })
  }
  return t('groups.subscription')
})
/** The rate pocket mode can show a rate: a rate or a personal one is known. */
const rateKnown = computed(() => props.rateMultiplier !== undefined || hasCustomRate.value)
const labelText = computed(() => {
  const rateLabel = props.rateMultiplier !== undefined ? `${props.rateMultiplier}x` : ''
  if (isSubscription.value && !(props.alwaysShowRate && rateKnown.value)) return subscriptionText.value
  return rateLabel
})

const showsRate = computed(() => !isSubscription.value || (props.alwaysShowRate && rateKnown.value))
/** A subscription group whose pocket shows its rate keeps the subscription details as its tip (and read text). */
const subscriptionTip = computed(() =>
  props.showRate && isSubscription.value && (showsRate.value || hasCustomRate.value) ? subscriptionText.value : ''
)

// A subscription close to its end (or past it) takes a status ink; a rate keeps the capsule's own ink (round 14).
const labelTone = computed(() => {
  if (showsRate.value) return ''
  if (props.daysRemaining === null || props.daysRemaining === undefined) return ''
  if (props.daysRemaining <= 3) return 'group-badge__label--err'
  if (props.daysRemaining <= 7) return 'group-badge__label--warn'
  return ''
})
</script>

<style scoped>
/* The capsule's colours come from .capsule and its data-pf or data-cat hook (styles/capsule.css); here only its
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
.group-badge__main {
  display: contents;
}
/* Round 18 (G4): the name may shrink to its longest unbreakable piece, never below it (a piece would run over the
   rate pocket), and the pocket never shrinks (.group-badge__label): the capsule stays one piece. */
.group-badge .group-badge__name {
  min-width: min-content;
}
.group-badge__icon {
  flex: none;
  color: var(--ink-2);
}
.group-badge:is([data-pf], [data-cat]) .group-badge__icon {
  color: var(--cap-ink);
}
/* The rate (or a subscription's days) in a small window at the capsule's right end (round 11, the owner's reference;
   round 14, as upstream: a shade of the capsule's own hue under figures in its own ink, a soft inner edge on top, no
   white patch). Figures in the code face. */
.group-badge--tagged {
  padding-right: 3px;
}
.group-badge__label {
  display: inline-flex;
  flex: none;
  align-items: baseline;
  gap: 3px;
  padding: 1px 5px;
  /* Round 17: the rate pocket nests in the capsule (4px since the sharper corners): its radius is the capsule's less the gap */
  border-radius: calc(var(--chip-radius, var(--r-chip)) - 2px);
  background: var(--cap-window);
  box-shadow: var(--cap-window-edge);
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
/* A subscription's last days and a peak window on the capsule's shaded window: a step deeper than the status inks in
   light (the window is darker than the paper; the gold ink fell to 2.8–3.2:1 on it), the status inks in dark. */
.group-badge__label--warn {
  color: var(--color-amber-800);
}
.group-badge__label--err {
  color: var(--color-red-600);
}
/* `.dark .x`, not `:global(.dark) .x`: in scoped CSS the latter compiles to a bare `.dark` rule on <html> (round 15: the
   peak window kept the light amber on the dark capsule, 1.1:1, and the page root took the error red) */
.dark .group-badge__label--warn {
  color: var(--warn-ink);
}
.dark .group-badge__label--err {
  color: var(--err-ink);
}
</style>

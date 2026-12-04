<template>
  <!-- .table-wrapper 是 TablePageLayout 滚动链的挂载点：外层 .table-scroll-container
       负责卡片外观并 overflow-hidden，本层接收 overflow-y-auto 才能在内容超高时滚动。 -->
  <!-- The list page's table (batch 3 page guide §1). Round 18 (G1, one field per column): a row per group — the channel
       (its name; its description an optional column) once per channel, the platform and its models once per platform,
       then per group its capsule (icon, name, rate: one field), whether it is public or exclusive, and its peak window
       (an optional column). Data columns fit their content and the last blank cell takes the surplus. -->
  <div class="table-wrapper">
    <table ref="table" data-testid="desktop-channels" class="ac-table !hidden w-full lg:!table">
      <thead>
        <tr>
          <th class="ac-col-name">{{ columns.name }}</th>
          <th v-if="showDescription" class="ac-col-desc" data-col="description">{{ columns.description }}</th>
          <th class="ac-col-platform">{{ columns.platform }}</th>
          <th class="ac-col-group">{{ columns.groups }}</th>
          <th class="ac-col-vis" data-col="visibility">{{ t('availableChannels.columns.visibility') }}</th>
          <th v-if="showPeak" class="ac-col-peak" data-col="peak">
            {{ t('availableChannels.columns.peak') }}<span v-if="peakZone" class="ac-th-sub">{{ peakZone }}</span>
          </th>
          <th class="ac-col-models">{{ columns.supportedModels }}</th>
          <th aria-hidden="true" class="ac-fill"></th>
        </tr>
      </thead>
      <tbody v-if="loading">
        <tr>
          <td :colspan="columnCount" class="ac-state">
            <Icon name="refresh" size="md" class="inline-block animate-spin" />
          </td>
        </tr>
      </tbody>
      <tbody v-else-if="rows.length === 0">
        <tr>
          <td :colspan="columnCount" class="ac-state">{{ emptyLabel }}</td>
        </tr>
      </tbody>
      <!-- 每个渠道一个 tbody：tbody 之间实线表达"渠道边界"，平台之间细线；同一平台的分组行之间不画线。 -->
      <tbody v-for="(channel, chIdx) in rows" v-else :key="`${channel.name}-${chIdx}`" class="ac-channel">
        <tr
          v-for="r in channelRows(channel)"
          :key="r.key"
          :class="{ 'ac-sub': r.sectionStart && !r.channelStart, 'is-gfirst': r.sectionStart, 'is-glast': r.sectionEnd }"
          data-testid="channel-row"
        >
          <td v-if="r.channelSpan" :rowspan="r.channelSpan" class="ac-name">
            <span class="ac-name__t">{{ channel.name }}</span>
          </td>
          <td v-if="showDescription && r.channelSpan" :rowspan="r.channelSpan" class="ac-desc-cell">
            <p v-if="channel.description" class="ac-desc">{{ channel.description }}</p>
            <span v-else class="ac-none">-</span>
          </td>
          <td v-if="r.sectionSpan" :rowspan="r.sectionSpan">
            <span class="ac-platform capsule" :data-pf="r.section.platform"><PlatformIcon :platform="r.section.platform as GroupPlatform" size="xs" /><span class="ac-platform__n">{{ platformLabel(r.section.platform) }}</span></span>
          </td>
          <td class="ac-gcell">
            <GroupBadge v-if="r.group" :name="r.group.name" :platform="r.group.platform as GroupPlatform" :subscription-type="(r.group.subscription_type || 'standard') as SubscriptionType" :rate-multiplier="r.group.rate_multiplier" :user-rate-multiplier="userGroupRates[r.group.id] ?? null" always-show-rate :second-line="false" />
            <span v-else class="ac-none">-</span>
          </td>
          <td class="ac-vcell">
            <span v-if="r.visibility === 'exclusive'" class="ac-glabel" :title="t('availableChannels.exclusiveTooltip')"><Icon name="shield" size="xs" />{{ t('availableChannels.exclusive') }}</span>
            <span v-else-if="r.visibility === 'public'" class="ac-glabel" :title="t('availableChannels.publicTooltip')"><Icon name="globe" size="xs" />{{ t('availableChannels.public') }}</span>
          </td>
          <td v-if="showPeak" class="ac-pcell">
            <span v-if="r.group && hasPeakRate(r.group)" class="ac-peak" :title="peakRateTitle(r.group)">{{ peakWindow(r.group) }}</span>
          </td>
          <td v-if="r.sectionSpan" :rowspan="r.sectionSpan" class="ac-mcell">
            <SupportedModelList v-if="r.section.supported_models.length" :models="r.section.supported_models"
              :platform="r.section.platform" :pricing-key-prefix="pricingKeyPrefix" :no-pricing-label="noPricingLabel" :budget="modelBudget" @fit="scheduleFit" />
            <span v-else class="ac-none">{{ noModelsLabel }}</span>
          </td>
          <td class="ac-fill" aria-hidden="true"></td>
        </tr>
      </tbody>
    </table>

    <!-- Below 1024: each channel a block, each platform a part of it with its groups and models under labels. -->
    <div data-testid="mobile-channels" class="w-full min-w-0 overflow-x-hidden lg:hidden">
      <div v-if="loading" data-testid="mobile-loading" class="ac-state">
        <Icon name="refresh" size="md" class="inline-block animate-spin" />
      </div>
      <div v-else-if="rows.length === 0" data-testid="mobile-empty" class="ac-state">{{ emptyLabel }}</div>
      <section v-for="(channel, chIdx) in rows" v-else :key="`mobile-${channel.name}-${chIdx}`" class="ac-card">
        <header class="ac-card__head">
          <h3 class="ac-card__t">{{ channel.name }}</h3>
          <p class="ac-card__d">{{ channel.description || '-' }}</p>
        </header>
        <div v-for="section in channel.platforms" :key="`mobile-${channel.name}-${section.platform}`" class="ac-part">
          <span class="ac-platform capsule" :data-pf="section.platform"><PlatformIcon :platform="section.platform as GroupPlatform" size="xs" /><span class="ac-platform__n">{{ platformLabel(section.platform) }}</span></span>
          <dl class="ac-dl">
            <div class="min-w-0">
              <dt>{{ columns.groups }}</dt>
              <dd class="ac-groups">
                <div v-if="exclusiveGroups(section).length > 0" class="ac-gline">
                  <span class="ac-glabel" :title="t('availableChannels.exclusiveTooltip')"><Icon name="shield" size="xs" />{{ t('availableChannels.exclusive') }}</span>
                  <span v-for="g in exclusiveGroups(section)" :key="`mobile-ex-${g.id}`" class="ac-g max-w-full">
                    <GroupBadge class="max-w-full" :name="g.name" :platform="g.platform as GroupPlatform" :subscription-type="(g.subscription_type || 'standard') as SubscriptionType" :rate-multiplier="g.rate_multiplier" :user-rate-multiplier="userGroupRates[g.id] ?? null" always-show-rate />
                    <span v-if="hasPeakRate(g)" class="ac-peak" :title="peakRateTitle(g)"><Icon name="clock" size="xs" />{{ peakRateLabel(g) }}</span>
                  </span>
                </div>
                <div v-if="publicGroups(section).length > 0" class="ac-gline">
                  <span class="ac-glabel" :title="t('availableChannels.publicTooltip')"><Icon name="globe" size="xs" />{{ t('availableChannels.public') }}</span>
                  <span v-for="g in publicGroups(section)" :key="`mobile-pub-${g.id}`" class="ac-g max-w-full">
                    <GroupBadge class="max-w-full" :name="g.name" :platform="g.platform as GroupPlatform" :subscription-type="(g.subscription_type || 'standard') as SubscriptionType" :rate-multiplier="g.rate_multiplier" :user-rate-multiplier="userGroupRates[g.id] ?? null" always-show-rate />
                    <span v-if="hasPeakRate(g)" class="ac-peak" :title="peakRateTitle(g)"><Icon name="clock" size="xs" />{{ peakRateLabel(g) }}</span>
                  </span>
                </div>
                <span v-for="g in unmarkedGroups(section)" :key="`mobile-unmarked-${g.id}`" class="ac-g max-w-full">
                  <GroupBadge class="max-w-full" :name="g.name" :platform="g.platform as GroupPlatform" :subscription-type="(g.subscription_type || 'standard') as SubscriptionType" :rate-multiplier="g.rate_multiplier" :user-rate-multiplier="userGroupRates[g.id] ?? null" always-show-rate />
                  <span v-if="hasPeakRate(g)" class="ac-peak" :title="peakRateTitle(g)"><Icon name="clock" size="xs" />{{ peakRateLabel(g) }}</span>
                </span>
                <span v-if="section.groups.length === 0" class="ac-none">-</span>
              </dd>
            </div>
            <div class="min-w-0">
              <dt>{{ columns.supportedModels }}</dt>
              <dd class="ac-models">
                <SupportedModelChip
                  v-for="m in section.supported_models"
                  :key="`mobile-${section.platform}-${m.name}`"
                  class="max-w-full"
                  :model="m"
                  :pricing-key-prefix="pricingKeyPrefix"
                  :no-pricing-label="noPricingLabel"
                  :show-platform="false"
                  :platform-hint="section.platform"
                />
                <span v-if="section.supported_models.length === 0" class="ac-none">{{ noModelsLabel }}</span>
              </dd>
            </div>
          </dl>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watchPostEffect } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import SupportedModelList from './SupportedModelList.vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import PlatformIcon from '@/components/common/PlatformIcon.vue'
import GroupBadge from '@/components/common/GroupBadge.vue'
import SupportedModelChip from './SupportedModelChip.vue'
import type { UserAvailableChannel, UserAvailableGroup, UserChannelPlatformSection } from '@/api/channels'
import type { GroupPlatform, SubscriptionType } from '@/types'
import '@/components/desk/list/listDesk.css'
import './channelsDesk.css'
import { useAppStore } from '@/stores/app'
import { platformLabel } from '@/utils/platformColors'
import { hasPeakRate as groupHasPeakRate, formatPeakRateWindow, serverTimezoneLabel } from '@/utils/peak-rate'

const props = defineProps<{
  columns: {
    name: string
    description: string
    platform: string
    groups: string
    supportedModels: string
  }
  rows: UserAvailableChannel[]
  loading: boolean
  pricingKeyPrefix: string
  noPricingLabel: string
  noModelsLabel: string
  emptyLabel: string
  /** 用户专属倍率（group_id → multiplier）；无专属时由 GroupBadge 仅显示默认倍率。 */
  userGroupRates: Record<number, number>
  /**
   * Round 18: the optional columns the user has hidden (useChannelColumns: 'description', 'peak'). Without it both are
   * hidden, as by default.
   */
  hiddenColumns?: ReadonlySet<string> | readonly string[]
}>()

// Suppress unused warning — props is accessed via template automatically but
// the explicit reference here keeps the linter from flagging userGroupRates.
void props.userGroupRates

const { t } = useI18n()

function exclusiveGroups(section: UserChannelPlatformSection): UserAvailableGroup[] {
  return section.groups.filter((g) => g.is_exclusive && g.show_exclusive_badge !== false)
}

function unmarkedGroups(section: UserChannelPlatformSection): UserAvailableGroup[] {
  return section.groups.filter((g) => g.is_exclusive && g.show_exclusive_badge === false)
}

function publicGroups(section: UserChannelPlatformSection): UserAvailableGroup[] {
  return section.groups.filter((g) => !g.is_exclusive)
}

const appStore = useAppStore()

/* ---- Round 18: the desktop table's columns and its rows, one per group ---- */
const hidden = computed<ReadonlySet<string>>(() => {
  const value = props.hiddenColumns
  if (!value) return new Set(['description', 'peak'])
  return value instanceof Set ? value : new Set(value as readonly string[])
})
const showDescription = computed(() => !hidden.value.has('description'))
const showPeak = computed(() => !hidden.value.has('peak'))
const table = ref<HTMLTableElement | null>(null)
const modelBudget = ref(240)
const scrollBox = computed(() => table.value?.parentElement)
let layoutFrame = 0
/**
 * Round 18 (G2): the model column is as wide as its chips on at most two lines inside the room the other (one-line)
 * columns leave; the rest of the width becomes the capped gaps (≤ 40px each), then the blank cell at the end.
 * Everything is read from the current layout with the current gap taken out, so writing the gap never changes what the
 * next run reads (no feedback: the budget and the gap settle in one pass, plus one when a list re-fits).
 */
function fitColumns() {
  const el = table.value
  const room = scrollBox.value?.clientWidth
  if (!el?.offsetWidth || !room || !el.tHead) return
  const fields = Array.from(el.tHead.rows[0].cells).slice(0, -1)
  const models = fields[fields.length - 1]
  const current = parseFloat(el.style.getPropertyValue('--ac-gap')) || 0
  // Every field but the first carries the gap on its left padding.
  const others = fields.slice(0, -1).reduce((total, th, i) => total + th.getBoundingClientRect().width - (i ? current : 0), 0)
  const style = getComputedStyle(models)
  const pads = parseFloat(style.paddingLeft) - current + parseFloat(style.paddingRight)
  const budget = Math.max(64, Math.floor(room - others - pads))
  // A list that re-fits to a new budget reports back (SupportedModelList @fit), which runs this again; the gap below is
  // right for the lists as they are now.
  modelBudget.value = budget
  const need = Array.from(el.querySelectorAll<HTMLElement>('.ac-model-list > .ac-models'))
    .reduce((widest, list) => Math.max(widest, list.getBoundingClientRect().width), 0)
  const used = others + Math.max(need, models.getBoundingClientRect().width - current - pads) + pads
  const gap = Math.max(0, Math.min(40, Math.floor((room - used) / Math.max(1, fields.length - 1))))
  if (gap !== current || !el.style.getPropertyValue('--ac-gap')) el.style.setProperty('--ac-gap', gap + 'px')
}
function scheduleFit() {
  cancelAnimationFrame(layoutFrame)
  layoutFrame = requestAnimationFrame(fitColumns)
}
useResizeObserver(scrollBox, scheduleFit)
// The header cells too: a column whose content settles later (a capsule's rate, an icon, a font) changes the spare width
// without resizing the scroll box. Writing the gap resizes them as well, but the next run reads the same values back.
const headObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleFit)
watchPostEffect(() => {
  void props.rows
  void props.columns
  void props.userGroupRates
  void showDescription.value
  void showPeak.value
  headObserver?.disconnect()
  for (const th of table.value?.tHead?.rows[0]?.cells ?? []) headObserver?.observe(th)
  scheduleFit()
})
onMounted(() => { document.fonts?.addEventListener('loadingdone', scheduleFit) })
onBeforeUnmount(() => {
  headObserver?.disconnect()
  cancelAnimationFrame(layoutFrame)
  document.fonts?.removeEventListener('loadingdone', scheduleFit)
})

const columnCount = computed(() => 6 + (showDescription.value ? 1 : 0) + (showPeak.value ? 1 : 0))
/** The server's time zone, written once in the peak column's header instead of on every window. */
const peakZone = computed(() => serverTimezoneLabel(appStore.cachedPublicSettings?.server_utc_offset))

interface ChannelRow {
  key: string
  section: UserChannelPlatformSection
  group: UserAvailableGroup | null
  /** Exclusive and marked so, public, or neither (an exclusive group whose badge the admin hides). */
  visibility: 'exclusive' | 'public' | null
  /** On the channel's first row: how many rows it spans (0 elsewhere). */
  channelSpan: number
  /** On a platform's first row: how many rows it spans (0 elsewhere). */
  sectionSpan: number
  channelStart: boolean
  sectionStart: boolean
  sectionEnd: boolean
}

/** A channel's rows: per platform, its exclusive groups, then the public ones, then the unmarked ones (a platform
 *  without groups still has one row). */
function channelRows(channel: UserAvailableChannel): ChannelRow[] {
  const out: ChannelRow[] = []
  channel.platforms.forEach((section, si) => {
    const groups: Array<{ group: UserAvailableGroup | null; visibility: ChannelRow['visibility'] }> = [
      ...exclusiveGroups(section).map((group) => ({ group, visibility: 'exclusive' as const })),
      ...publicGroups(section).map((group) => ({ group, visibility: 'public' as const })),
      ...unmarkedGroups(section).map((group) => ({ group, visibility: null }))
    ]
    if (!groups.length) groups.push({ group: null, visibility: null })
    groups.forEach((entry, gi) => {
      out.push({
        key: `${section.platform}-${entry.group?.id ?? 'none'}-${gi}`,
        section,
        group: entry.group,
        visibility: entry.visibility,
        channelSpan: 0,
        sectionSpan: gi === 0 ? groups.length : 0,
        channelStart: si === 0 && gi === 0,
        sectionStart: gi === 0,
        sectionEnd: gi === groups.length - 1
      })
    })
  })
  if (out.length) out[0].channelSpan = out.length
  return out
}

function hasPeakRate(group: UserAvailableGroup): boolean {
  return groupHasPeakRate(group)
}

/** The window and its rate without the zone (the column's header has it). */
function peakWindow(group: UserAvailableGroup): string {
  return formatPeakRateWindow(group)
}

function peakRateLabel(group: UserAvailableGroup): string {
  return formatPeakRateWindow(group, serverTimezoneLabel(appStore.cachedPublicSettings?.server_utc_offset))
}

function peakRateTitle(group: UserAvailableGroup): string {
  return t('common.peakRateTooltip', { window: peakRateLabel(group) }) + t('common.peakRateImageNote')
}
</script>

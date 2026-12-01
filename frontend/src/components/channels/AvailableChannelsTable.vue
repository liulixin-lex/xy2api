<template>
  <!-- .table-wrapper 是 TablePageLayout 滚动链的挂载点：外层 .table-scroll-container
       负责卡片外观并 overflow-hidden，本层接收 overflow-y-auto 才能在内容超高时滚动。 -->
  <!-- The list page's table (batch 3 page guide §1): the channel (name, then its description) once per channel,
       one row per platform: the platform, its groups (exclusive first, then public), its models. -->
  <div class="table-wrapper">
    <table data-testid="desktop-channels" class="ac-table !hidden w-full lg:!table">
      <thead>
        <tr>
          <th class="ac-col-name">{{ columns.name }}</th>
          <th class="ac-col-platform">{{ columns.platform }}</th>
          <th class="ac-col-groups">{{ columns.groups }}</th>
          <th>{{ columns.supportedModels }}</th>
        </tr>
      </thead>
      <tbody v-if="loading">
        <tr>
          <td colspan="4" class="ac-state">
            <Icon name="refresh" size="md" class="inline-block animate-spin" />
          </td>
        </tr>
      </tbody>
      <tbody v-else-if="rows.length === 0">
        <tr>
          <td colspan="4" class="ac-state">{{ emptyLabel }}</td>
        </tr>
      </tbody>
      <!-- 每个渠道一个 tbody：首行 td rowspan 渠道；tbody 之间实线表达"渠道边界"，内部细线区分平台。 -->
      <tbody v-for="(channel, chIdx) in rows" v-else :key="`${channel.name}-${chIdx}`" class="ac-channel">
        <tr v-for="(section, secIdx) in channel.platforms" :key="`${channel.name}-${section.platform}`" :class="{ 'ac-sub': secIdx > 0 }">
          <td v-if="secIdx === 0" :rowspan="channel.platforms.length" class="ac-name">
            <div class="ld-c">
              <span class="ld-c__p ld-c__p--strong">{{ channel.name }}</span>
              <span v-if="channel.description" class="ld-c__s ac-desc">{{ channel.description }}</span>
            </div>
          </td>
          <td>
            <span class="ac-platform capsule" :data-pf="section.platform"><PlatformIcon :platform="section.platform as GroupPlatform" size="xs" /><span class="ac-platform__n">{{ platformLabel(section.platform) }}</span></span>
          </td>
          <td>
            <div class="ac-groups">
              <div v-if="exclusiveGroups(section).length > 0" class="ac-gline">
                <span class="ac-glabel" :title="t('availableChannels.exclusiveTooltip')"><Icon name="shield" size="xs" />{{ t('availableChannels.exclusive') }}</span>
                <span v-for="g in exclusiveGroups(section)" :key="`ex-${g.id}`" class="ac-g">
                  <GroupBadge :name="g.name" :platform="g.platform as GroupPlatform" :subscription-type="(g.subscription_type || 'standard') as SubscriptionType" :rate-multiplier="g.rate_multiplier" :user-rate-multiplier="userGroupRates[g.id] ?? null" always-show-rate />
                  <span v-if="hasPeakRate(g)" class="ac-peak" :title="peakRateTitle(g)"><Icon name="clock" size="xs" />{{ peakRateLabel(g) }}</span>
                </span>
              </div>
              <div v-if="publicGroups(section).length > 0" class="ac-gline">
                <span class="ac-glabel" :title="t('availableChannels.publicTooltip')"><Icon name="globe" size="xs" />{{ t('availableChannels.public') }}</span>
                <span v-for="g in publicGroups(section)" :key="`pub-${g.id}`" class="ac-g">
                  <GroupBadge :name="g.name" :platform="g.platform as GroupPlatform" :subscription-type="(g.subscription_type || 'standard') as SubscriptionType" :rate-multiplier="g.rate_multiplier" :user-rate-multiplier="userGroupRates[g.id] ?? null" always-show-rate />
                  <span v-if="hasPeakRate(g)" class="ac-peak" :title="peakRateTitle(g)"><Icon name="clock" size="xs" />{{ peakRateLabel(g) }}</span>
                </span>
              </div>
              <span v-for="g in unmarkedGroups(section)" :key="`unmarked-${g.id}`" class="ac-g">
                <GroupBadge :name="g.name" :platform="g.platform as GroupPlatform" :subscription-type="(g.subscription_type || 'standard') as SubscriptionType" :rate-multiplier="g.rate_multiplier" :user-rate-multiplier="userGroupRates[g.id] ?? null" always-show-rate />
                <span v-if="hasPeakRate(g)" class="ac-peak" :title="peakRateTitle(g)"><Icon name="clock" size="xs" />{{ peakRateLabel(g) }}</span>
              </span>
              <span v-if="section.groups.length === 0" class="ac-none">-</span>
            </div>
          </td>
          <td>
            <div class="ac-models">
              <SupportedModelChip
                v-for="m in section.supported_models"
                :key="`${section.platform}-${m.name}`"
                :model="m"
                :pricing-key-prefix="pricingKeyPrefix"
                :no-pricing-label="noPricingLabel"
                :show-platform="false"
                :platform-hint="section.platform"
              />
              <span v-if="section.supported_models.length === 0" class="ac-none">{{ noModelsLabel }}</span>
            </div>
          </td>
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

function hasPeakRate(group: UserAvailableGroup): boolean {
  return groupHasPeakRate(group)
}

function peakRateLabel(group: UserAvailableGroup): string {
  return formatPeakRateWindow(group, serverTimezoneLabel(appStore.cachedPublicSettings?.server_utc_offset))
}

function peakRateTitle(group: UserAvailableGroup): string {
  return t('common.peakRateTooltip', { window: peakRateLabel(group) }) + t('common.peakRateImageNote')
}
</script>

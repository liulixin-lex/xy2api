<template>
  <section class="paper pz-group">
    <!-- 分组头部:名称/平台/倍率徽章/专属/订阅徽章 + 描述;高峰时段写在下面的提示行 -->
    <header class="pz-group__head">
      <div class="pz-group__badges">
        <PlazaGroupBadge
          :name="group.name"
          :platform="group.platform"
          :rate-multiplier="group.rate_multiplier"
          :user-rate-multiplier="group.user_rate_multiplier ?? null"
        />
        <span v-if="group.is_exclusive && group.show_exclusive_badge !== false" class="pz-tag" :data-cat="categoryTone('groupExclusive', true)">
          <Icon name="shield" size="xs" />
          {{ t('modelPlaza.badges.exclusive') }}
        </span>
        <span v-if="group.subscription_type === 'subscription'" class="pz-tag" :data-cat="categoryTone('groupBilling', 'subscription')">
          {{ t('modelPlaza.badges.subscription') }}
        </span>
      </div>
      <p v-if="group.description" class="pz-group__desc">
        {{ group.description }}
      </p>
      <p v-if="peakNote" class="pz-group__note pz-group__note--warn">
        <Icon name="clock" size="xs" />
        {{ peakNote }}
      </p>
      <p v-if="longContextNote" class="pz-group__note">
        <Icon name="infoCircle" size="xs" />
        {{ longContextNote }}
      </p>
    </header>

    <!-- 模型价格表:整行(含 hover 底色/分区底色)顶到卡片边缘,左右留白由表格首列/末列的 padding 提供 -->
    <div>
      <PlazaModelPricingTable
        v-if="group.models.length > 0"
        :models="group.models"
        :platform="group.platform"
        :rate-multiplier="group.rate_multiplier"
        :user-rate-multiplier="group.user_rate_multiplier ?? null"
        :image-rate-independent="group.image_rate_independent"
        :image-rate-multiplier="group.image_rate_multiplier"
        :video-rate-independent="group.video_rate_independent"
        :video-rate-multiplier="group.video_rate_multiplier"
        :peak-window="peakWindow"
        :peak-rate-multiplier="group.peak_rate_multiplier"
      />
      <p v-else class="pz-group__empty">
        {{ t('modelPlaza.detail.noModels') }}
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import { categoryTone } from '@/utils/categoryTone'
import PlazaGroupBadge from './PlazaGroupBadge.vue'
import PlazaModelPricingTable from './PlazaModelPricingTable.vue'
import type { ModelPlazaGroup } from '@/api/modelPlaza'
import { hasPeakRate, formatPeakRateWindow, serverTimezoneLabel } from '@/utils/peak-rate'
import { useAppStore } from '@/stores/app'

const props = defineProps<{
  group: ModelPlazaGroup
}>()

const { t } = useI18n()
const appStore = useAppStore()

/** 高峰窗口描述(含倍率与服务器时区标注);分组未启用高峰为空串。 */
const peakWindow = computed(() => {
  if (!hasPeakRate(props.group)) return ''
  return formatPeakRateWindow(
    props.group,
    serverTimezoneLabel(appStore.cachedPublicSettings?.server_utc_offset)
  )
})

const peakNote = computed(() => {
  if (!peakWindow.value) return ''
  return t('modelPlaza.detail.peakNote', {
    window: peakWindow.value,
    multiplier: props.group.peak_rate_multiplier
  })
})

/**
 * 分组关闭了长上下文阶梯、但组内有模型官方带阶梯时提示:实付列只展示基础档,
 * 官方阶梯仅供参考。字段缺失(旧后端)不提示。
 */
const longContextNote = computed(() => {
  const officialLadderModels = props.group.models.filter(
    (model) => (model.official_pricing?.intervals?.length ?? 0) > 1
  )
  if (officialLadderModels.length === 0) return ''
  if (props.group.long_context_pricing_enabled === false) {
    return t('modelPlaza.detail.longContextDisabledNote')
  }
  const hasBaseTierOnlyModel = officialLadderModels.some(
    (model) => model.long_context_pricing_enabled === false
  )
  return hasBaseTierOnlyModel ? t('modelPlaza.detail.longContextPartialNote') : ''
})
</script>

<style scoped>
/* A group is one sheet of the app's paper: its badges and notes on top, the price table below a fading rule */
.pz-group__head { position: relative; padding: 18px 20px 16px; }
.pz-group__head::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 1px; background: var(--sp-fade-h, var(--line)); }
.pz-group__badges { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.pz-tag {
  display: inline-flex; align-items: center; gap: 4px; min-height: 22px; padding: 0 8px; border-radius: var(--chip-radius);
  font-size: var(--fs-micro); color: var(--ink-2); box-shadow: inset 0 0 0 1px var(--line-strong);
}
/* A kind (exclusive, subscription) in its category colour (utils/categoryTone.ts, the same as on the admin's groups):
   a wash and the words, no ring */
.pz-tag[data-cat] { color: var(--ct-ink); background: var(--ct-soft); box-shadow: none; }
.pz-group__desc { margin: 10px 0 0; font-size: var(--fs-ui); line-height: 1.6; color: var(--ink-2); overflow-wrap: anywhere; }
.pz-group__note { display: flex; align-items: center; gap: 6px; margin: 6px 0 0; font-size: var(--fs-small); color: var(--ink-3); }
.pz-group__note--warn { color: var(--warn-ink); }
.pz-group__empty { margin: 0; padding: 20px; text-align: center; font-size: var(--fs-ui); color: var(--ink-3); }
</style>

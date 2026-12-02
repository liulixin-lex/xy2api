<template>
  <div class="pz-filters">
    <!-- 一级:平台 -->
    <div class="pz-filters__row" role="group" :aria-label="t('modelPlaza.filters.platformLabel')">
      <span class="pz-filters__label">{{ t('modelPlaza.filters.platformLabel') }}</span>
      <div class="pz-filters__chips">
        <button
          v-for="p in ['all', ...platforms]"
          :key="`platform-${p}`"
          type="button"
          class="pz-chip"
          :data-pf="p === 'all' ? undefined : p"
          :aria-pressed="platform === p ? 'true' : 'false'"
          :disabled="p !== 'all' && !platformEnabled(p)"
          @click="$emit('update:platform', p)"
        >
          <PlatformIcon v-if="p !== 'all'" :platform="p as GroupPlatform" size="xs" class="pz-chip__icon" />
          {{ p === 'all' ? t('modelPlaza.filters.all') : p }}
        </button>
      </div>
    </div>

    <!-- 二级:分组(当前组合下无结果的置灰) -->
    <div class="pz-filters__row" role="group" :aria-label="t('modelPlaza.filters.groupLabel')">
      <span class="pz-filters__label">{{ t('modelPlaza.filters.groupLabel') }}</span>
      <div class="pz-filters__chips">
        <button
          type="button"
          class="pz-chip"
          :aria-pressed="groupId === 'all' ? 'true' : 'false'"
          @click="$emit('update:groupId', 'all')"
        >
          {{ t('modelPlaza.filters.all') }}
        </button>
        <button
          v-for="g in groups"
          :key="`group-${g.id}`"
          type="button"
          class="pz-chip"
          :data-pf="g.platform || undefined"
          :aria-pressed="groupId === g.id ? 'true' : 'false'"
          :disabled="!groupEnabled(g)"
          @click="$emit('update:groupId', g.id)"
        >
          {{ g.name }}
        </button>
      </div>
    </div>

    <!-- 三级:倍率(当前组合下不存在的置灰) -->
    <div class="pz-filters__row" role="group" :aria-label="t('modelPlaza.filters.rateLabel')">
      <span class="pz-filters__label">{{ t('modelPlaza.filters.rateLabel') }}</span>
      <div class="pz-filters__chips">
        <button
          type="button"
          class="pz-chip"
          :aria-pressed="rate === 'all' ? 'true' : 'false'"
          @click="$emit('update:rate', 'all')"
        >
          {{ t('modelPlaza.filters.all') }}
        </button>
        <button
          v-for="r in rates"
          :key="`rate-${r}`"
          type="button"
          class="pz-chip pz-chip--num"
          :data-tier="rateBand(r) || undefined"
          :aria-pressed="rate === r ? 'true' : 'false'"
          :disabled="!rateEnabled(r)"
          @click="$emit('update:rate', r)"
        >
          {{ formatRate(r) }}
        </button>
      </div>
    </div>

    <!-- 四级:模型名搜索(纯前端过滤) -->
    <div class="pz-filters__row">
      <label class="pz-filters__label" for="plaza-search">{{ t('modelPlaza.filters.modelLabel') }}</label>
      <div class="pz-search">
        <Icon name="search" size="sm" class="pz-search__icon" />
        <input
          id="plaza-search"
          :value="search"
          type="text"
          :placeholder="t('modelPlaza.filters.searchPlaceholder')"
          class="input pz-search__input"
          @input="$emit('update:search', ($event.target as HTMLInputElement).value)"
        />
        <button
          v-if="search"
          type="button"
          class="pz-search__clear"
          :aria-label="t('common.clear')"
          @click="$emit('update:search', '')"
        >
          <Icon name="x" size="xs" />
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import PlatformIcon from '@/components/common/PlatformIcon.vue'
import type { GroupPlatform } from '@/types'
import { formatRate } from './plazaRate'
import { rateBand } from '@/utils/rateTier'

const props = defineProps<{
  /** 数据中出现的平台(去重排序后)。 */
  platforms: string[]
  /** 全量分组(含平台与生效倍率),三个维度的置灰联动由此推导。 */
  groups: Array<{ id: number; name: string; platform: string; rate: number }>
  /** 全量生效倍率去重升序。 */
  rates: number[]
  platform: string
  groupId: number | 'all'
  rate: number | 'all'
  /** 模型名搜索词(纯前端过滤)。 */
  search: string
}>()

defineEmits<{
  'update:platform': [value: string]
  'update:groupId': [value: number | 'all']
  'update:rate': [value: number | 'all']
  'update:search': [value: string]
}>()

const { t } = useI18n()

/**
 * 三个维度互为约束(faceted):某选项可点 ⟺ 在「其他两维」当前选择下仍有分组命中。
 * 「全部」永远可点,作为解除本维约束的出口;可点项组合恒有结果,无需选择修正。
 */
function platformEnabled(p: string): boolean {
  return props.groups.some(
    (g) =>
      g.platform === p &&
      (props.groupId === 'all' || g.id === props.groupId) &&
      (props.rate === 'all' || g.rate === props.rate)
  )
}

function groupEnabled(g: { platform: string; rate: number }): boolean {
  return (
    (props.platform === 'all' || g.platform === props.platform) &&
    (props.rate === 'all' || g.rate === props.rate)
  )
}

function rateEnabled(r: number): boolean {
  return props.groups.some(
    (g) =>
      g.rate === r &&
      (props.platform === 'all' || g.platform === props.platform) &&
      (props.groupId === 'all' || g.id === props.groupId)
  )
}
</script>

<style scoped>
/* The plaza's filters: a label column and rows of chips in their category's colour (platform, the group's platform,
   the rate's band); "all" is neutral and takes the brand's chosen look; options with no result under the other
   choices are disabled. */
.pz-filters { display: grid; gap: 10px; min-width: 0; }
.pz-filters__row { display: grid; grid-template-columns: 56px minmax(0, 1fr); align-items: start; gap: 12px; min-width: 0; }
.pz-filters__label { padding-top: 6px; font-size: var(--fs-micro); letter-spacing: 0; color: var(--ink-3); }
.pz-filters__chips { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
.pz-chip {
  display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 0 12px; border: 0;
  border-radius: var(--chip-radius); font-size: var(--fs-ui); color: var(--ink-2); cursor: pointer;
  background: color-mix(in oklab, var(--surface-base) 52%, transparent);
  box-shadow: inset 0 0 0 1px var(--line);
  transition: background-color var(--motion-fast), color var(--motion-fast), box-shadow var(--motion-fast);
}
.pz-chip:hover:not(:disabled):not([aria-pressed='true']) { background: color-mix(in oklab, var(--surface-base) 88%, var(--ink-1)); color: var(--ink-1); }
.pz-chip:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
.pz-chip[aria-pressed='true'] { background: var(--seg-thumb-bg, var(--ink-1)); color: var(--seg-thumb-ink, var(--ink-inverse)); box-shadow: inset 0 0 0 1.5px var(--brand-ring, var(--brand)); }
/* Round 11: a platform chip, a group chip (its platform's colour) and a rate chip (its band, utils/rateTier.ts) wear
   their colour through local tokens: a wash, the words and the icon in its ink (3:1 and more on the wash); pressed, the wash deepens and a ring
   of the same tone closes it (the ring, not the hue, says "chosen"). Only "all" takes the brand orange when chosen;
   the focus ring stays the brand's own outline. */
.pz-chip[data-pf] { --chip-tone: var(--pf); --chip-ink: var(--pf-ink); --chip-soft: var(--pf-fill); }
.pz-chip[data-tier] { --chip-tone: var(--tr); --chip-ink: var(--tr-ink); --chip-soft: var(--tr-soft); }
.pz-chip:is([data-pf], [data-tier]) { color: var(--chip-ink); background: var(--chip-soft); box-shadow: none; }
/* Under the pointer the wash steps to the chosen one, the capsules' --cap-sel (styles/capsule.css): in light the tone at
   --sel-mix, a step deeper than the wash; in dark (round 15) the tone mixed into the wash, a step brighter in the same
   hue (the tone over the paper went darker and teal on the clearer dark washes). The ring alone tells a chosen chip
   (round 11 F2, COLOR-TOKENS.md). */
.pz-chip:is([data-pf], [data-tier]):hover:not(:disabled):not([aria-pressed='true']) { color: var(--chip-ink); background: var(--cap-sel); }
.pz-chip:is([data-pf], [data-tier])[aria-pressed='true'] { color: var(--chip-ink); background: var(--cap-sel); box-shadow: inset 0 0 0 1.5px var(--chip-tone); }
.pz-chip[data-pf] .pz-chip__icon { color: var(--chip-ink); }
.pz-chip:disabled { cursor: not-allowed; opacity: .4; }
.pz-chip--num { font-family: var(--font-num); font-variant-numeric: tabular-nums; }
.pz-search { position: relative; width: 100%; max-width: 320px; }
.pz-search__icon { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--ink-3); pointer-events: none; }
.pz-search__input.input { min-height: 34px; padding-left: 34px; padding-right: 34px; }
.pz-search__clear {
  position: absolute; right: 4px; top: 50%; transform: translateY(-50%); width: 28px; height: 28px; border: 0;
  display: inline-grid; place-items: center; border-radius: var(--r-ctl); background: transparent; color: var(--ink-3); cursor: pointer;
}
.pz-search__clear:hover { background: var(--surface-hover); color: var(--ink-1); }
.pz-search__clear:focus-visible { outline: 2px solid var(--focus-ring); }
@media (pointer: coarse) { .pz-chip { min-height: 40px; } .pz-search__input.input { min-height: 40px; } }
@media (max-width: 479px) { .pz-filters__row { grid-template-columns: 1fr; gap: 6px; } .pz-filters__label { padding-top: 0; } .pz-search { max-width: none; } }
</style>

<template>
  <div class="plaza">
    <!-- 页头(独立形态下展示标题;后台形态 AppHeader 已有页面标题),管理员配置的价格说明(Markdown)紧接在标题下,
         作为页头的一段导语,不再单独占一张纸(第十一轮:一行字配一张高卡,把标题、筛选和结果隔成了几块) -->
    <header v-if="!embedded || descriptionHtml" class="plaza__head">
      <div v-if="!embedded" class="plaza__title-row">
        <h1 class="plaza__title">{{ t('modelPlaza.title') }}</h1>
        <!-- 未登录:专属分组与倍率的提示收进 ⓘ -->
        <UiHint v-if="!isAuthenticated" :text="t('modelPlaza.anonymousHint')" />
      </div>
      <div v-if="descriptionHtml" class="plaza__lead pub-prose plaza-description" data-testid="plaza-description" v-html="descriptionHtml"></div>
    </header>

    <!-- 加载/错误/空 -->
    <section v-if="loading" class="paper plaza__state plaza__state--busy" role="status" :aria-label="t('common.loading')">
      <div class="plaza__state-body"><span class="plaza__busy" aria-hidden="true"><i></i></span></div>
    </section>
    <section v-else-if="error" class="paper plaza__state">
      <div class="plaza__state-body"><p class="plaza__msg plaza__msg--err" role="alert">{{ t('modelPlaza.loadFailed') }}</p></div>
    </section>
    <template v-else>
      <!-- 筛选区:平台 → 分组 → 倍率 -->
      <PlazaFilterBar
        :platforms="platforms"
        :groups="groupOptions"
        :rates="rates"
        :platform="selectedPlatform"
        :group-id="selectedGroupId"
        :rate="selectedRate"
        :search="searchQuery"
        @update:platform="selectedPlatform = $event"
        @update:group-id="selectedGroupId = $event"
        @update:rate="selectedRate = $event"
        @update:search="searchQuery = $event"
      />

      <!-- 分组分节的模型清单(默认按生效倍率升序) -->
      <div v-if="filteredGroups.length > 0" class="plaza__groups">
        <PlazaGroupSection v-for="g in filteredGroups" :key="g.id" :group="g" />
      </div>
      <section v-else class="paper plaza__state">
        <div class="plaza__state-body"><p class="plaza__msg">{{ searchActive ? t('modelPlaza.noSearchResult') : t('modelPlaza.empty') }}</p></div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import '@/components/public/prose.css'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { marked } from 'marked'
import { sanitizeHtml } from '@/utils/sanitize'
import UiHint from '@/components/ui/UiHint.vue'
import PlazaFilterBar from './PlazaFilterBar.vue'
import PlazaGroupSection from './PlazaGroupSection.vue'
import type { ModelPlazaGroup, ModelPlazaResponse } from '@/api/modelPlaza'
import { useAuthStore } from '@/stores/auth'

const props = defineProps<{
  response: ModelPlazaResponse | null
  loading: boolean
  error?: boolean
  /** 后台内嵌形态(AppLayout 内):隐藏页头。 */
  embedded?: boolean
}>()

const { t } = useI18n()
const authStore = useAuthStore()
const isAuthenticated = computed(() => authStore.isAuthenticated)

const selectedPlatform = ref<string>('all')
const selectedGroupId = ref<number | 'all'>('all')
const selectedRate = ref<number | 'all'>('all')
const searchQuery = ref('')

const searchActive = computed(() => searchQuery.value.trim() !== '')

const descriptionHtml = computed(() => {
  const md = props.response?.description?.trim()
  if (!md) return ''
  return sanitizeHtml(marked.parse(md) as string)
})

/** 生效倍率 = 用户专属倍率 ?? 分组默认倍率。 */
function effectiveRate(g: ModelPlazaGroup): number {
  return g.user_rate_multiplier ?? g.rate_multiplier
}

const platforms = computed(() =>
  [...new Set((props.response?.groups ?? []).map((g) => g.platform).filter(Boolean))].sort()
)

const groupOptions = computed(() =>
  (props.response?.groups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    platform: g.platform,
    rate: effectiveRate(g)
  }))
)

/** 全量生效倍率;当前组合下不可用的项由 FilterBar 置灰而非隐藏。 */
const rates = computed(() =>
  [...new Set((props.response?.groups ?? []).map(effectiveRate))].sort((a, b) => a - b)
)

/** 数据刷新后选中的倍率可能不复存在,重置为全部。 */
watch(rates, (list) => {
  if (selectedRate.value !== 'all' && !list.includes(selectedRate.value)) {
    selectedRate.value = 'all'
  }
})

const filteredGroups = computed(() => {
  let groups = props.response?.groups ?? []
  if (selectedPlatform.value !== 'all') {
    groups = groups.filter((g) => g.platform === selectedPlatform.value)
  }
  if (selectedGroupId.value !== 'all') {
    groups = groups.filter((g) => g.id === selectedGroupId.value)
  }
  if (selectedRate.value !== 'all') {
    groups = groups.filter((g) => effectiveRate(g) === selectedRate.value)
  }
  // 模型名搜索:分组内只留命中的模型,整组无命中则隐藏该分组。
  const q = searchQuery.value.trim().toLowerCase()
  if (q) {
    groups = groups
      .map((g) => ({ ...g, models: g.models.filter((m) => m.name.toLowerCase().includes(q)) }))
      .filter((g) => g.models.length > 0)
  }
  // 专属倍率会改变生效值,不能只依赖后端按默认倍率的排序。
  return [...groups].sort(
    (a, b) => effectiveRate(a) - effectiveRate(b) || a.name.localeCompare(b.name)
  )
})
</script>

<style scoped>
/* The model plaza: a heading in the air, the filter rows, then one sheet of the app's paper per group */
/* One rhythm down the page (round 11): the heading and its lead, 16px to the filters (a toolbar to its content), 20px
   to the first group and between groups (one sheet per group). */
.plaza { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; min-width: 0; }
.plaza__head { display: grid; gap: 6px; padding-top: 8px; min-width: 0; margin-bottom: -4px; }
.plaza__title-row { display: flex; align-items: center; gap: 10px; }
.plaza__title { margin: 0; font-family: var(--font-display); font-size: 28px; font-weight: var(--fw-strong); line-height: 1.35; letter-spacing: .02em; color: var(--ink-1); }
/* The admin's note under the heading: body text in the secondary ink at a reading measure, its own paragraphs' margins
   kept inside (pub-prose), none above the first or under the last. */
.plaza__lead { max-width: 78ch; font-size: var(--fs-ui); color: var(--ink-2); }
.plaza__lead > :first-child { margin-top: 0; }
.plaza__lead > :last-child { margin-bottom: 0; }
.plaza__groups { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; min-width: 0; }
/* The grid's gap spaces the groups: the shell's 20px between stacked papers (.paper + .paper) would add to it (round 12:
   40px between groups). */
.plaza__groups > .paper + .paper { margin-top: 0; }
.plaza__state-body { position: relative; min-height: 200px; display: grid; place-items: center; padding: 40px 24px; }
/* While the plaza loads its sheet takes the screen's height, so the footer is not first drawn high and then pushed
   down when the groups arrive (round 11: a 836px shift at 1440). */
.plaza__state--busy .plaza__state-body { min-height: max(200px, calc(100dvh - 120px)); }
.plaza__msg { margin: 0; font-size: var(--fs-ui); color: var(--ink-3); text-align: center; }
.plaza__msg--err { color: var(--err-ink); }
.plaza__busy { position: absolute; left: 0; right: 0; top: 0; height: 2px; overflow: hidden; }
.plaza__busy > i {
  position: absolute; inset: 0 auto 0 0; width: 38%;
  background: linear-gradient(90deg, transparent, var(--accent) 45%, var(--accent) 55%, transparent);
  transform: translateX(-100%); animation: plaza-run 1.5s cubic-bezier(.45, 0, .25, 1) infinite;
}
@keyframes plaza-run { to { transform: translateX(270%); } }
:root:is([data-motion="reduce"], [data-static]) .plaza__busy > i { animation: none; transform: translateX(80%); }
</style>

<template>
  <div class="plaza">
    <!-- 页头(独立形态下展示标题;后台形态 AppHeader 已有页面标题) -->
    <header v-if="!embedded" class="plaza__head">
      <h1 class="plaza__title">{{ t('modelPlaza.title') }}</h1>
      <p class="plaza__lede">{{ t('modelPlaza.description') }}</p>
    </header>

    <!-- 全局价格说明(管理员配置,Markdown) -->
    <section v-if="descriptionHtml" class="paper plaza__note">
      <div class="plaza__note-body pub-prose plaza-description" v-html="descriptionHtml"></div>
    </section>

    <!-- 未登录提示 -->
    <p v-if="!isAuthenticated" class="plaza__hint">
      <Icon name="infoCircle" size="xs" />
      {{ t('modelPlaza.anonymousHint') }}
    </p>

    <!-- 加载/错误/空 -->
    <section v-if="loading" class="paper plaza__state" role="status" :aria-label="t('common.loading')">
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
import Icon from '@/components/icons/Icon.vue'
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
.plaza { display: grid; gap: 20px; min-width: 0; }
.plaza__head { padding-top: 8px; }
.plaza__title { margin: 0; font-family: var(--font-display); font-size: 28px; font-weight: var(--fw-strong); line-height: 1.35; letter-spacing: .02em; color: var(--ink-1); }
.plaza__lede { margin: 6px 0 0; font-size: var(--fs-ui); color: var(--ink-3); line-height: 1.6; }
.plaza__note-body { padding: 20px 24px; max-width: none; font-size: var(--fs-ui); }
.plaza__hint { display: flex; align-items: center; gap: 6px; margin: 0; font-size: var(--fs-small); color: var(--ink-3); }
.plaza__groups { display: grid; gap: 20px; min-width: 0; }
.plaza__state-body { position: relative; min-height: 200px; display: grid; place-items: center; padding: 40px 24px; }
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

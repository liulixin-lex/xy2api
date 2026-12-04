<template>
  <div class="ac-model-list">
    <div ref="list" class="ac-models" :style="{ width: layout.width ? layout.width + 'px' : 'max-content' }">
      <SupportedModelChip v-for="model in models.slice(0, layout.count)" :key="model.name"
        :model="model" :platform-hint="platform" :show-platform="false"
        :pricing-key-prefix="pricingKeyPrefix" :no-pricing-label="noPricingLabel" />
      <button v-if="hiddenCount" ref="button" type="button" class="ac-more capsule"
        :aria-expanded="open" aria-haspopup="dialog" :aria-label="t('availableChannels.moreModels', { count: hiddenCount })"
        @click="open = !open">+{{ hiddenCount }}</button>
    </div>
    <div class="ac-measures" aria-hidden="true">
      <div ref="measure" class="ac-measures__line">
        <span v-for="model in models" :key="model.name" class="ac-chip capsule capsule--code">{{ model.name }}</span>
        <span class="ac-more capsule">+{{ models.length }}</span>
      </div>
    </div>
    <UiPopover v-if="hiddenCount" :open="open" :anchor="button" padded :aria-label="t('availableChannels.columns.supportedModels')" @update:open="open = $event">
      <div class="ac-models ac-models--expanded">
        <SupportedModelChip v-for="model in models.slice(layout.count)" :key="model.name"
          :model="model" :platform-hint="platform" :show-platform="false"
          :pricing-key-prefix="pricingKeyPrefix" :no-pricing-label="noPricingLabel" />
      </div>
    </UiPopover>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, watchPostEffect } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import type { UserSupportedModel } from '@/api/channels'
import UiPopover from '@/components/ui/UiPopover.vue'
import SupportedModelChip from './SupportedModelChip.vue'

const props = defineProps<{
  models: UserSupportedModel[]
  platform: string
  pricingKeyPrefix: string
  noPricingLabel: string
  budget: number
}>()

const emit = defineEmits<{
  /** The list's width changed (the table re-spreads its gaps). */
  fit: []
}>()

const { t } = useI18n()
const button = ref<HTMLElement | null>(null)
const measure = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
const open = ref(false)
const layout = ref({ count: props.models.length, width: 0 })
const hiddenCount = computed(() => Math.max(0, props.models.length - layout.value.count))
watch(hiddenCount, count => { if (!count) open.value = false })

function fit() {
  if (!measure.value || !list.value) return
  const widths = Array.from(measure.value.children, el => el.getBoundingClientRect().width)
  const more = widths.pop() || 0
  if (!more) return
  const gap = parseFloat(getComputedStyle(list.value).columnGap) || 0
  // Never narrower than the widest chip or the "+N" (a chip is never cut, the column then scrolls with the table).
  const budget = Math.max(more, ...widths, props.budget)
  const lines: number[][] = [[], []]
  let line = 0
  let used = 0
  let count = 0
  for (const width of widths) {
    if (width > budget) break
    if (used && used + gap + width > budget) {
      if (line === 1) break
      line++
      used = 0
    }
    used += (used ? gap : 0) + width
    lines[line].push(width)
    count++
  }
  if (count < widths.length) {
    const last = lines[1]
    while (last.length && used + gap + more > budget) {
      used -= last.pop()! + gap
      count--
    }
    last.push(more)
  }
  const width = Math.max(...lines.map(row => row.reduce((sum, w, i) => sum + w + (i ? gap : 0), 0)))
  const next = { count, width: Math.ceil(width) }
  if (next.count === layout.value.count && next.width === layout.value.width) return
  layout.value = next
  emit('fit')
}

useResizeObserver(measure, fit)
watchPostEffect(() => {
  void props.models.map(model => model.name)
  fit()
})
</script>

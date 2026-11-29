<template>
  <!-- The channel status page's part of the floating bar (batch 3 page guide §1): the window, the overall state,
       auto refresh (its period in a menu) and refresh. -->
  <PageBar
    :stamp="stamp"
    :auto-refresh="autoRefresh ? autoRefresh.enabled.value : undefined"
    :refresh-interval="(autoRefresh?.intervalSeconds.value ?? intervalSeconds) * 1000"
    :refreshing="loading"
    @update:auto-refresh="(v: boolean) => autoRefresh?.setEnabled(v)"
    @refresh="emit('refresh')"
  >
    <template #scope>
      <UiSegmented
        :model-value="window"
        size="sm"
        :options="windowOptions"
        :aria-label="t('monitorDesk.window')"
        data-testid="monitor-window"
        @update:model-value="(v: MonitorWindow) => emit('update:window', v)"
      />
    </template>
    <template #filters>
      <span class="ld-state mh-overall" :class="{ 'is-quiet': overallStatus === 'operational' }" data-testid="monitor-overall">
        <StatusDot :tone="overallStatus === 'operational' ? 'ok' : 'back'" />{{ overallLabel }}
      </span>
    </template>
    <template v-if="autoRefresh" #actions>
      <button
        ref="periodRef"
        type="button"
        class="btn btn-ghost btn-sm mh-period"
        :aria-expanded="periodOpen ? 'true' : 'false'"
        aria-haspopup="menu"
        :aria-label="t('common.autoRefresh.title')"
        data-testid="monitor-period"
        @click="periodOpen = !periodOpen"
      >
        <span class="num">{{ periodLabel(autoRefresh.intervalSeconds.value) }}</span>
        <Icon name="chevronDown" size="xs" />
      </button>
      <UiMenu
        v-model:open="periodOpen"
        :anchor="periodRef"
        :items="periodItems"
        :aria-label="t('common.autoRefresh.title')"
        @select="(item) => autoRefresh?.setInterval(Number(item.key))"
      />
    </template>
  </PageBar>
</template>

<script setup lang="ts">
/**
 * The channel status page's bar (batch 4 · 4D): the 7 / 15 / 30 day window, the overall state as a dot and a word,
 * the bar's auto-refresh switch and refresh (its ring runs the chosen period), and the period itself in a small menu.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import PageBar from '@/components/layout/PageBar.vue'
import { stampTime } from '@/components/layout/shellBar'
import StatusDot from '@/components/common/StatusDot.vue'
import Icon from '@/components/icons/Icon.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import type { MenuItem } from '@/components/ui/types'
import '@/components/admin/listDesk/listDesk.css'
export type MonitorWindow = '7d' | '15d' | '30d'
export type OverallStatus = 'operational' | 'degraded'

const props = defineProps<{
  overallStatus: OverallStatus
  intervalSeconds: number
  window: MonitorWindow
  loading: boolean
  /** When the list last came back */
  syncedAt?: Date | null
  autoRefresh?: {
    enabled: { value: boolean }
    intervalSeconds: { value: number }
    countdown: { value: number }
    intervals: readonly number[]
    setEnabled: (v: boolean) => void
    setInterval: (v: number) => void
  }
}>()

const emit = defineEmits<{
  (e: 'update:window', value: MonitorWindow): void
  (e: 'refresh'): void
}>()

const { t } = useI18n()

const windowOptions = computed<{ value: MonitorWindow; label: string }[]>(() => [
  { value: '7d', label: t('channelStatus.windowTab.7d') },
  { value: '15d', label: t('channelStatus.windowTab.15d') },
  { value: '30d', label: t('channelStatus.windowTab.30d') },
])

const overallLabel = computed(() => t(`monitorDesk.overall.${props.overallStatus}`))
const stamp = computed(() => (props.syncedAt ? stampTime(props.syncedAt) : null))

const periodRef = ref<HTMLElement | null>(null)
const periodOpen = ref(false)
const periodLabel = (seconds: number) => (seconds % 60 === 0 ? t('monitorDesk.minutes', { n: seconds / 60 }) : t('monitorDesk.seconds', { n: seconds }))
const periodItems = computed<MenuItem[]>(() =>
  (props.autoRefresh?.intervals ?? []).map((s) => ({ key: String(s), label: periodLabel(s), checked: props.autoRefresh?.intervalSeconds.value === s }))
)
</script>

<style scoped>
.mh-overall {
  font-size: var(--fs-small);
}
.mh-period {
  gap: 4px;
  font-size: var(--fs-small);
}
</style>

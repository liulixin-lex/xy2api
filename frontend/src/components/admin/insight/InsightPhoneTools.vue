<script setup lang="ts">
/*
 * Phone (≤820px) only: the page's tools in one line above the paper — range · "updated at" · auto-refresh · refresh ·
 * "⋯". On a phone the shell's floating bar keeps all its tools (search, notices, language, theme, avatar), which leaves
 * the control bar room for the title alone; until the phone shell (bottom tab bar, "all" panel, expanding bar) lands,
 * the page draws these here so nothing is cut off or out of reach.
 */
import { useI18n } from 'vue-i18n'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import Icon from '@/components/icons/Icon.vue'

defineProps<{
  /** hh:mm of the last refresh */
  stamp?: string | null
  /** Whether auto-refresh is on */
  auto: boolean
  /** Auto-refresh period in ms */
  interval: number
  /** A refresh is in flight */
  refreshing?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:auto', v: boolean): void
  (e: 'refresh'): void
}>()

const { t } = useI18n()
</script>

<template>
  <div class="insight-mtools" role="toolbar" :aria-label="t('nav.tools')" data-testid="insight-phone-tools">
    <slot />
    <span class="insight-mtools__gap"></span>
    <span v-if="stamp" class="insight-mtools__stamp num" data-testid="insight-phone-stamp">{{ stamp }}</span>
    <UiSwitch
      v-tip="t('nav.autoRefreshEvery', { n: Math.round(interval / 1000) })"
      :model-value="auto"
      :label="t('nav.autoRefreshShort')"
      :aria-label="t('common.autoRefresh.title')"
      data-testid="insight-phone-auto"
      @update:model-value="emit('update:auto', $event)"
    />
    <button
      type="button"
      class="icon-btn insight-mtools__refresh"
      :class="{ 'is-busy': refreshing }"
      :aria-label="t('common.refresh')"
      data-testid="insight-phone-refresh"
      @click="emit('refresh')"
    >
      <Icon name="refresh" size="sm" />
    </button>
    <slot name="end" />
  </div>
</template>

<style>
.insight-mtools { display: flex; align-items: center; gap: 8px; min-height: 44px; margin: 0 0 8px; padding: 0 4px; }
.insight-mtools__gap { flex: 1 1 0; }
.insight-mtools__stamp { font-size: var(--fs-small); color: var(--ink-3); white-space: nowrap; }
.insight-mtools__refresh { width: 40px; height: 40px; flex: none; }
.insight-mtools__refresh.is-busy svg { animation: insight-spin 900ms linear infinite; }
.insight-mtools .btn--icon, .insight-mtools .btn[data-icon-only] { width: 40px; height: 40px; }
@keyframes insight-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .insight-mtools__refresh.is-busy svg { animation: none; } }
</style>

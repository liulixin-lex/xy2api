<template>
  <div class="appearance" data-test="appearance-panel">
    <div class="appearance__row">
      <span class="appearance__label">{{ t('nav.theme') }}</span>
      <UiSegmented
        :model-value="theme"
        :options="themeOptions"
        size="sm"
        :aria-label="t('nav.theme')"
        data-test="appearance-theme"
        @update:model-value="setTheme"
      />
    </div>
    <div class="appearance__row">
      <UiSwitch
        :model-value="motionGlass === 'on'"
        :label="t('nav.alwaysMotionGlass')"
        data-test="appearance-always-on"
        @update:model-value="(on) => setMotionGlass(on ? 'on' : 'system')"
      />
    </div>
    <div class="appearance__row">
      <UiSwitch
        :model-value="motionGlass === 'reduce'"
        :label="t('nav.reduceMotion')"
        data-test="appearance-reduce-motion"
        @update:model-value="(on) => setMotionGlass(on ? 'reduce' : 'system')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/*
 * Appearance: the theme (light, dark, the system's) and how much motion and glass. "Always on" keeps motion and
 * glass whatever the system asks for; "reduce motion" stills the animations. Both are remembered on this device.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import type { SegmentedOption } from '@/components/ui/types'
import { useAppearance, type ThemePreference } from '@/composables/useAppearance'

const { t } = useI18n()
const { theme, motionGlass, setTheme, setMotionGlass } = useAppearance()

const themeOptions = computed<SegmentedOption<ThemePreference>[]>(() => [
  { value: 'light', label: t('nav.themeLight') },
  { value: 'dark', label: t('nav.themeDark') },
  { value: 'system', label: t('nav.themeSystem') }
])
</script>

<style scoped>
.appearance {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 248px;
}
.appearance__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 36px;
}
.appearance__label {
  font-size: var(--fs-small);
  color: var(--ink-2);
}
</style>

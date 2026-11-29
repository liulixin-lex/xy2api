<template>
  <div class="tbar public-tools" role="toolbar" :aria-label="t('nav.tools')">
    <slot />
    <LocaleSwitcher />
    <button
      type="button"
      class="tool tool--icon public-tools__theme"
      :title="isDark ? t('home.switchToLight') : t('home.switchToDark')"
      :aria-label="isDark ? t('home.switchToLight') : t('home.switchToDark')"
      @click="toggleTheme"
    >
      <Icon :name="isDark ? 'sun' : 'moon'" size="sm" />
    </button>
  </div>
</template>

<script setup lang="ts">
/*
 * The floating tool bar of the pages without the app's shell: the same water-glass bar as the app's (theme/shell.css
 * .tbar, fx-liquid.css), holding the language and the light/dark switch, and whatever a page puts before them.
 */
import './public.css'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import LocaleSwitcher from '@/components/common/LocaleSwitcher.vue'
import { useAppearance } from '@/composables/useAppearance'

const { t } = useI18n()
const { isDark, toggleTheme } = useAppearance()
</script>

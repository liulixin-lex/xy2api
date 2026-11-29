<template>
  <component :is="to ? RouterLink : 'span'" :to="to || undefined" class="site-brand" :class="`site-brand--${size}`">
    <span class="site-brand__logo" aria-hidden="true">
      <img v-if="settingsLoaded" :src="siteLogo || '/logo.svg'" alt="" class="site-brand__img" />
    </span>
    <span class="site-brand__name">{{ brandName.lead }}<em v-if="brandName.accent">{{ brandName.accent }}</em></span>
  </component>
</template>

<script setup lang="ts">
/*
 * The site's mark on the pages without the app's shell (sign-in, callbacks, home, model plaza, legal, 404): the logo
 * configured in the site settings and the site's name, taken the way the sidebar takes them. A trailing "AI" in the
 * name is set in the accent italic, as the sidebar's brand.
 */
import './public.css'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { useAppStore } from '@/stores'
import { sanitizeUrl } from '@/utils/url'
import { splitBrandName } from './brandName'

withDefaults(defineProps<{ to?: string | null; size?: 'md' | 'lg' }>(), { to: null, size: 'md' })

const appStore = useAppStore()
const siteLogo = computed(() => sanitizeUrl(appStore.siteLogo || '', { allowRelative: true, allowDataUrl: true }))
const settingsLoaded = computed(() => appStore.publicSettingsLoaded)
const brandName = computed(() => splitBrandName(appStore.siteName || 'XY2API'))
</script>

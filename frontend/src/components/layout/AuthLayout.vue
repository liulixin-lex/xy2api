<template>
  <div class="pub-page au-page" :class="{ 'au-page--wide': wide }">
    <AmbientBackdrop />

    <header class="au-top">
      <PublicTools />
    </header>

    <main class="au-main">
      <div class="au-col">
        <SiteBrand class="au-brand" to="/home" size="lg" />

        <section class="paper au-paper" :aria-busy="busy ? 'true' : undefined">
          <div class="au-paper__body">
            <span v-if="busy" class="au-busy" data-testid="auth-busy" aria-hidden="true"><i></i></span>
            <slot />
          </div>
        </section>

        <div v-if="$slots.footer" class="au-after">
          <slot name="footer" />
        </div>
      </div>
    </main>

    <footer class="au-copy">&copy; {{ currentYear }} {{ siteName }}</footer>
  </div>
</template>

<script setup lang="ts">
/*
 * The sign-in family's page (components/auth/auth.css): the app's far light behind, the tool bar (language, light or
 * dark) at the top right, and one column of about 400px — the site's mark, a sheet of paper holding the page, the
 * secondary links below it. `busy` runs a thin line along the paper's top edge while a request or a callback works;
 * `wide` widens the column for the MCP consent's lists.
 */
import '@/components/public/public.css'
import '@/components/auth/auth.css'
import { computed, onMounted } from 'vue'
import { useAppStore } from '@/stores'
import AmbientBackdrop from './AmbientBackdrop.vue'
import PublicTools from '@/components/public/PublicTools.vue'
import SiteBrand from '@/components/public/SiteBrand.vue'

withDefaults(defineProps<{ busy?: boolean; wide?: boolean }>(), { busy: false, wide: false })

const appStore = useAppStore()
const siteName = computed(() => appStore.siteName || 'XY2API')
const currentYear = new Date().getFullYear()

onMounted(() => {
  appStore.fetchPublicSettings()
})
</script>

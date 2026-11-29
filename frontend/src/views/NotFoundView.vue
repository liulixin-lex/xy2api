<template>
  <div class="pub-page nf">
    <AmbientBackdrop />
    <header class="pub-top">
      <SiteBrand to="/home" size="lg" />
      <PublicTools />
    </header>

    <main class="nf-main">
      <p class="nf-code" aria-hidden="true">4<em>0</em>4</p>
      <h1 class="nf-title">{{ t('errors.pageNotFound') }}</h1>
      <p class="nf-line">{{ t('publicPages.notFound.line') }}</p>
      <div class="nf-actions">
        <button type="button" class="btn btn--secondary nf-btn" @click="goBack">
          <Icon name="arrowLeft" size="sm" />
          {{ t('publicPages.notFound.back') }}
        </button>
        <router-link :to="homeTarget" class="btn btn--primary nf-btn">
          {{ isAuthenticated ? t('publicPages.notFound.console') : t('publicPages.notFound.home') }}
        </router-link>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
/*
 * 404: one screen on the far light — the number large in the display face (its 0 in the accent italic, the site's one
 * signature), one sentence, the way back and the way in.
 */
import '@/components/public/public.css'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import Icon from '@/components/icons/Icon.vue'
import AmbientBackdrop from '@/components/layout/AmbientBackdrop.vue'
import PublicTools from '@/components/public/PublicTools.vue'
import SiteBrand from '@/components/public/SiteBrand.vue'
import { useAuthStore } from '@/stores/auth'

const { t } = useI18n()
const router = useRouter()
const authStore = useAuthStore()

const isAuthenticated = computed(() => authStore.isAuthenticated)
const homeTarget = computed(() => (isAuthenticated.value ? '/dashboard' : '/home'))

function goBack(): void {
  if (window.history.length > 1) router.back()
  else void router.push(homeTarget.value)
}
</script>

<style scoped>
.nf-main {
  flex: 1 0 auto; display: grid; place-content: center; justify-items: center; text-align: center;
  padding: 24px 20px 12vh;
}
/* The accent italic 0 is 8% larger than its line and its face hangs about .21em below the line box: at the largest
   sizes that reaches into the title, so the number keeps the overhang below it (round 10). */
.nf-code {
  margin: 0 0 max(0px, calc(.22em - 24px)); font-family: var(--font-display); font-weight: 520; color: var(--ink-1);
  font-size: clamp(120px, 18vw, 232px); line-height: .9; letter-spacing: -0.05em;
  font-variant-numeric: lining-nums;
}
.nf-code em {
  font-family: var(--font-accent); font-style: italic; font-weight: 400; letter-spacing: -0.02em; font-synthesis: none;
  font-size: 1.08em; padding: 0 .02em;
}
.nf-title { margin: 28px 0 0; font-family: var(--font-display); font-size: 24px; font-weight: var(--fw-strong); line-height: 1.35; letter-spacing: .02em; }
.nf-line { margin: 10px 0 0; max-width: 32em; font-size: 15px; line-height: 1.7; color: var(--ink-2); }
.nf-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; margin-top: 36px; }
.nf-btn.btn { min-height: 44px; padding: 0 22px; font-size: 14px; gap: 8px; }
@media (max-width: 479px) {
  .nf-actions { flex-direction: column-reverse; align-items: stretch; width: 100%; max-width: 320px; }
}
</style>

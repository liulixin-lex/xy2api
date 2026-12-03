<template>
  <!-- Custom Home Content: Full Page Mode -->
  <div v-if="hasHomeContent" class="min-h-screen">
    <!-- iframe mode -->
    <iframe
      v-if="isHomeContentUrl"
      :src="homeContent.trim()"
      class="h-screen w-full border-0"
      allowfullscreen
    ></iframe>
    <!-- HTML mode - SECURITY: homeContent is admin-only setting, XSS risk is acceptable -->
    <div v-else v-html="homeContent"></div>
  </div>

  <!-- The built-in home: the default, or the compact preset (no artwork, no outside links) -->
  <div
    v-else
    class="pub-page home"
    :class="{ 'home--compact': compactHomeEnabled }"
    :data-testid="compactHomeEnabled ? 'compact-home' : 'default-home'"
  >
    <AmbientBackdrop />

    <header class="pub-top">
      <SiteBrand size="lg" />
      <PublicTools>
        <a
          v-if="docUrl"
          :href="docUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="tool home-tool"
          :title="t('home.viewDocs')"
        >
          <Icon name="book" size="sm" />
          <span class="home-tool__text">{{ t('home.docs') }}</span>
        </a>
        <router-link v-if="showModelPlazaEntry" to="/model-plaza" class="tool home-tool" :title="t('nav.modelPlaza')">
          <Icon name="grid" size="sm" />
          <span class="home-tool__text">{{ t('nav.modelPlaza') }}</span>
        </router-link>
        <template #end>
          <router-link :to="isAuthenticated ? dashboardPath : '/login'" class="tool tool--entry" data-testid="home-entry">
            <span v-if="isAuthenticated && userInitial" class="avatar home-entry__avatar" aria-hidden="true">{{ userInitial }}</span>
            {{ isAuthenticated ? t('home.dashboard') : t('home.login') }}
          </router-link>
        </template>
      </PublicTools>
    </header>

    <main class="home-hero">
      <div class="home-hero__text">
        <h1 class="home-hero__name" :class="{ 'is-cjk': nameIsCjk }">{{ brandName.lead }}<em v-if="brandName.accent">{{ brandName.accent }}</em></h1>
        <p v-if="siteSubtitle" class="home-hero__sub">{{ siteSubtitle }}</p>
        <router-link :to="isAuthenticated ? dashboardPath : '/login'" class="btn btn--primary home-hero__go">
          {{ isAuthenticated ? t('home.goToDashboard') : t('home.getStarted') }}
          <Icon name="arrowRight" size="sm" />
        </router-link>
      </div>
      <HomeRibbons v-if="!compactHomeEnabled" class="home-hero__art" />
    </main>

    <footer class="pub-foot">
      <span>&copy; {{ currentYear }} {{ siteName }}</span>
      <nav v-if="!compactHomeEnabled" class="pub-foot__links" :aria-label="t('home.docs')">
        <a v-if="docUrl" :href="docUrl" target="_blank" rel="noopener noreferrer" class="pub-link">{{ t('home.docs') }}</a>
        <a :href="githubUrl" target="_blank" rel="noopener noreferrer" class="pub-link">GitHub</a>
      </nav>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore, useAppStore } from '@/stores'
import { useAdminAccessStore } from '@/stores/adminAccess'
import '@/components/public/public.css'
import AmbientBackdrop from '@/components/layout/AmbientBackdrop.vue'
import PublicTools from '@/components/public/PublicTools.vue'
import SiteBrand from '@/components/public/SiteBrand.vue'
import HomeRibbons from '@/components/public/HomeRibbons.vue'
import { splitBrandName } from '@/components/public/brandName'
import Icon from '@/components/icons/Icon.vue'
import { sanitizeUrl } from '@/utils/url'
import { FeatureFlags, isFeatureFlagEnabled } from '@/utils/featureFlags'

const { t } = useI18n()

const authStore = useAuthStore()
const appStore = useAppStore()

// Site settings - directly from appStore (already initialized from injected config)
const siteName = computed(() => appStore.cachedPublicSettings?.site_name || appStore.siteName || 'XY2API')
const siteSubtitle = computed(() => appStore.cachedPublicSettings?.site_subtitle || 'AI API Gateway Platform')
const brandName = computed(() => splitBrandName(siteName.value))
// A name in Chinese, Japanese or Korean is set at CJK leading (the glyphs fill the em box) and without negative tracking.
const nameIsCjk = computed(() => /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(siteName.value))
const docUrl = computed(() => sanitizeUrl(appStore.cachedPublicSettings?.doc_url || appStore.docUrl || ''))
const homeContent = computed(() => appStore.cachedPublicSettings?.home_content || '')
const hasHomeContent = computed(() => homeContent.value.trim().length > 0)
const compactHomeEnabled = computed(() => appStore.cachedPublicSettings?.compact_home_enabled === true)
const modelPlazaEnabled = computed(() => isFeatureFlagEnabled(FeatureFlags.modelPlaza))

// Check if homeContent is a URL (for iframe display)
const isHomeContentUrl = computed(() => {
  const content = homeContent.value.trim()
  return content.startsWith('http://') || content.startsWith('https://')
})

// GitHub URL
const githubUrl = 'https://github.com/liulixin-lex/xy2api'

// Auth state
const isAuthenticated = computed(() => authStore.isAuthenticated)
const modelPlazaRequiresAuth = computed(
  () => appStore.cachedPublicSettings?.model_plaza_require_auth === true,
)
const showModelPlazaEntry = computed(
  () => modelPlazaEnabled.value && (isAuthenticated.value || !modelPlazaRequiresAuth.value),
)
const adminAccessStore = useAdminAccessStore()
const isAdmin = computed(() => authStore.canAccessAdmin)
if (isAdmin.value && !authStore.isAdmin) void adminAccessStore.ensureLoaded()
const dashboardPath = computed(() => authStore.isAdmin ? '/admin/dashboard' : isAdmin.value ? adminAccessStore.adminHomePath : '/dashboard')
const userInitial = computed(() => {
  const user = authStore.user
  if (!user || !user.email) return ''
  return user.email.charAt(0).toUpperCase()
})

// Current year for footer
const currentYear = computed(() => new Date().getFullYear())



onMounted(() => {

  // Check auth state
  authStore.checkAuth()

  // Ensure public settings are loaded (will use cache if already loaded from injected config)
  if (!appStore.publicSettingsLoaded) {
    appStore.fetchPublicSettings()
  }
})
</script>

<style scoped>
/* The built-in home: the app's far light; the site's name set large in the display face (a trailing AI in the
   accent italic), its subtitle and one ink drop; beside it the ribbon field. One screen, the footer at the bottom. */
.home-tool__text { display: inline; }
.home-entry__avatar { width: 22px; height: 22px; font-size: 12px; border-radius: 6px; }   /* round 17: the shared avatar square, its corner scaled to 22px */

.home-hero {
  flex: 1 0 auto; position: relative; display: grid; align-items: center;
  padding: clamp(32px, 6vh, 72px) var(--pub-pad) clamp(40px, 8vh, 96px);
  min-height: 0;
}
.home-hero__text { position: relative; z-index: 1; max-width: min(720px, 56%); display: grid; justify-items: start; gap: 0; }
.home-hero__name {
  margin: 0; font-family: var(--font-display); font-weight: 560; color: var(--ink-1);
  font-size: clamp(56px, 8.2vw, 132px); line-height: 1.02; letter-spacing: -0.04em;
  overflow-wrap: anywhere; text-wrap: balance;
}
.home-hero__name.is-cjk { line-height: 1.3; letter-spacing: 0; font-size: clamp(48px, 6.4vw, 104px); }
.home-hero__name em {
  font-family: var(--font-accent); font-style: italic; font-weight: 400; letter-spacing: 0; font-synthesis: none;
  font-size: 1.1em; padding-left: .04em;
}
:root[data-theme="dark"] .home-hero__name { font-weight: 520; }
.home-hero__sub {
  margin: clamp(16px, 2.4vh, 28px) 0 0; max-width: 34em; font-size: 18px; line-height: 1.7; color: var(--ink-2);
  letter-spacing: .02em; white-space: pre-wrap; overflow-wrap: anywhere;
}
.home-hero__go.btn { margin-top: clamp(28px, 4.6vh, 48px); min-height: 48px; padding: 0 26px; font-size: 15px; gap: 10px; letter-spacing: 0; }
.home-hero__art { position: absolute; z-index: 0; left: 30%; right: 0; top: 10%; bottom: 12%; width: auto; height: auto; }

/* Compact preset: the name and the way in, centred, nothing else */
.home--compact .home-hero { justify-items: center; text-align: center; }
.home--compact .home-hero__text { justify-items: center; max-width: 760px; }
.home--compact .home-hero__name { font-size: clamp(48px, 6.4vw, 104px); }

@media (max-width: 1023px) {
  .home-hero { align-items: start; padding-top: 48px; }
  .home-hero__text { max-width: 100%; }
  .home-hero__art { position: relative; left: auto; top: auto; bottom: auto; height: clamp(180px, 34vw, 320px); margin-top: 48px; }
}
@media (max-width: 767px) {
  .home-tool__text { display: none; }
  .home-tool { width: 34px; padding: 0; justify-content: center; }
}
@media (max-width: 479px) {
  .home-hero { padding-top: 32px; }
  .home-hero__sub { font-size: 15px; }
  .home-hero__go.btn { width: 100%; justify-content: center; }
}
</style>

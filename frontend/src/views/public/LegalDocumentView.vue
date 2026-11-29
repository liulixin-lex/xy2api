<template>
  <div class="pub-page legal">
    <AmbientBackdrop />
    <header class="pub-top">
      <SiteBrand to="/home" size="lg" />
      <PublicTools>
        <template #end>
          <RouterLink :to="isAuthenticated ? '/dashboard' : '/login'" class="tool tool--entry">
            {{ isAuthenticated ? t('home.dashboard') : t('home.login') }}
          </RouterLink>
        </template>
      </PublicTools>
    </header>

    <main class="legal-main">
      <section class="paper legal-paper" :aria-busy="loading ? 'true' : undefined">
        <div class="legal-paper__body">
          <span v-if="loading" class="au-busy" aria-hidden="true"><i></i></span>

          <div v-if="loading" class="legal-wait" role="status">{{ t('common.loading') }}</div>

          <div v-else-if="loadError" class="legal-state">
            <h1 class="legal-title">{{ t('legal.loadFailed') }}</h1>
            <p class="au-msg au-msg--err au-msg--lg" role="alert">{{ t('legal.retryLater') }}</p>
          </div>

          <div v-else-if="!currentDocument" class="legal-state">
            <h1 class="legal-title">{{ t('legal.notFound') }}</h1>
            <p class="legal-meta">{{ t('legal.notFoundDescription') }}</p>
          </div>

          <article v-else>
            <header class="legal-head">
              <p class="legal-kicker">{{ documentTypeLabel }}</p>
              <h1 class="legal-title">{{ currentDocument.title }}</h1>
              <p v-if="updatedAt" class="legal-meta">{{ t('legal.updatedAt', { date: updatedAt }) }}</p>
            </header>
            <div v-if="hasContent" class="pub-prose legal-document-content" v-html="renderedHtml"></div>
            <p v-else class="legal-meta">{{ t('legal.empty') }}</p>
          </article>
        </div>
      </section>
    </main>

    <footer class="pub-foot">
      <span>&copy; {{ currentYear }} {{ siteName }}</span>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { marked } from 'marked'
import { sanitizeHtml } from '@/utils/sanitize'
import { useI18n } from 'vue-i18n'
import '@/components/public/public.css'
import '@/components/public/prose.css'
import '@/components/auth/auth.css'
import AmbientBackdrop from '@/components/layout/AmbientBackdrop.vue'
import PublicTools from '@/components/public/PublicTools.vue'
import SiteBrand from '@/components/public/SiteBrand.vue'
import { useAuthStore } from '@/stores/auth'
import { getLocale } from '@/i18n'
import { useAppStore } from '@/stores/app'
import type { LoginAgreementDocument } from '@/types'
import zhAdminCompliance from '../../../../docs/legal/admin-compliance.zh.md?raw'
import enAdminCompliance from '../../../../docs/legal/admin-compliance.en.md?raw'

const route = useRoute()
const { t } = useI18n()
const appStore = useAppStore()
const authStore = useAuthStore()
const isAuthenticated = computed(() => authStore.isAuthenticated)
const currentYear = new Date().getFullYear()
const settings = computed(() => appStore.cachedPublicSettings)
const loading = ref(!settings.value)
const loadError = ref(false)

marked.setOptions({
  breaks: true,
  gfm: true,
})

const documentId = computed(() => String(route.params.documentId || ''))
const isAdminComplianceDocument = computed(() => documentId.value === 'admin-compliance')
const documents = computed(() => settings.value?.login_agreement_documents ?? [])
const siteName = computed(() => settings.value?.site_name || 'XY2API')
const updatedAt = computed(() =>
  isAdminComplianceDocument.value ? '' : settings.value?.login_agreement_updated_at || ''
)
const documentTypeLabel = computed(() =>
  isAdminComplianceDocument.value ? t('legal.adminCompliance') : t('legal.loginAgreement')
)

const currentDocument = computed<LoginAgreementDocument | null>(() => {
  if (isAdminComplianceDocument.value) {
    return {
      id: 'admin-compliance',
      title: t('adminCompliance.title'),
      content_md: getLocale() === 'zh' ? zhAdminCompliance : enAdminCompliance
    }
  }
  const id = documentId.value
  if (!id) {
    return null
  }
  return documents.value.find((doc) => doc.id === id) ?? null
})

const hasContent = computed(() => Boolean(currentDocument.value?.content_md?.trim()))

const renderedHtml = computed(() => {
  const content = currentDocument.value?.content_md?.trim() || ''
  if (!content) {
    return ''
  }
  const html = marked.parse(content) as string
  return sanitizeHtml(html)
})


onMounted(async () => {
  loadError.value = false
  const loadedSettings = await appStore.fetchPublicSettings()
  if (!loadedSettings) {
    loadError.value = true
  }
  loading.value = false
})
</script>

<style scoped>
/* A reading page: one sheet of the app's paper on the far light, the measure of the prose (prose.css) inside */
.legal-main { flex: 1 0 auto; display: grid; justify-items: center; padding: 16px var(--pub-pad) 48px; }
.legal-paper { width: 100%; max-width: 820px; }
.legal-paper__body { position: relative; padding: clamp(28px, 5vw, 64px) clamp(20px, 6vw, 80px) clamp(32px, 5vw, 64px); }
.legal-head { margin-bottom: 36px; }
.legal-kicker { margin: 0 0 10px; font-size: 11px; letter-spacing: .08em; color: var(--ink-3); }
.legal-title { margin: 0; font-family: var(--font-display); font-size: 28px; font-weight: var(--fw-strong); line-height: 1.35; letter-spacing: .02em; color: var(--ink-1); overflow-wrap: anywhere; }
.legal-meta { margin: 12px 0 0; font-size: var(--fs-small); color: var(--ink-3); line-height: 1.6; }
.legal-state { display: grid; gap: 12px; }
.legal-state .au-msg { margin: 0; }
.legal-wait { min-height: 240px; display: grid; place-items: center; font-size: var(--fs-small); color: var(--ink-3); }
@media (max-width: 479px) { .legal-title { font-size: 22px; } }
</style>

<template>
  <!-- 后台内嵌形态:?embedded=1 且已登录,套完整后台布局 -->
  <AppLayout v-if="isEmbedded">
    <ModelPlazaContent :response="data" :loading="loading" :error="loadFailed" embedded />
  </AppLayout>

  <!-- 独立形态:自带导航条(logo/站名 + 登录/回后台) -->
  <div v-else class="pub-page plaza-page">
    <AmbientBackdrop />
    <PlazaNavBar />
    <main class="plaza-page__main">
      <ModelPlazaContent :response="data" :loading="loading" :error="loadFailed" />
    </main>
    <footer class="pub-foot">
      <span>&copy; {{ currentYear }} {{ appStore.siteName }}</span>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import '@/components/public/public.css'
import AppLayout from '@/components/layout/AppLayout.vue'
import AmbientBackdrop from '@/components/layout/AmbientBackdrop.vue'
import PlazaNavBar from '@/components/modelPlaza/PlazaNavBar.vue'
import ModelPlazaContent from '@/components/modelPlaza/ModelPlazaContent.vue'
import { getModelPlaza, type ModelPlazaResponse } from '@/api/modelPlaza'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'

const route = useRoute()
const appStore = useAppStore()
const authStore = useAuthStore()

// embedded=1 但未登录(如转发的链接)自动降级为独立形态。
const isEmbedded = computed(() => route.query.embedded === '1' && authStore.isAuthenticated)

const data = ref<ModelPlazaResponse | null>(null)
const loading = ref(true)
const loadFailed = ref(false)
const currentYear = new Date().getFullYear()

onMounted(async () => {
  // 独立形态导航条需要站点名/Logo;有 __APP_CONFIG__ 注入时同步命中缓存。
  void appStore.fetchPublicSettings()
  try {
    data.value = await getModelPlaza()
  } catch {
    loadFailed.value = true
  } finally {
    loading.value = false
  }
})
</script>

<style scoped>
.plaza-page__main { flex: 1 0 auto; width: 100%; max-width: 1360px; margin: 0 auto; padding: 8px var(--pub-pad) 40px; min-width: 0; }
</style>

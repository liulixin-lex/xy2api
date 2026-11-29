<template>
  <header class="pub-top">
    <SiteBrand to="/home" size="lg" />
    <PublicTools>
      <template #end>
        <RouterLink v-if="isAuthenticated" :to="backTarget" class="tool tool--entry">
          {{ t('modelPlaza.nav.backToDashboard') }}
        </RouterLink>
        <RouterLink v-else :to="{ path: '/login', query: { redirect: '/model-plaza' } }" class="tool tool--entry">
          {{ t('modelPlaza.nav.login') }}
        </RouterLink>
      </template>
    </PublicTools>
  </header>
</template>

<script setup lang="ts">
/*
 * The standalone model plaza's top bar: the site's mark (configured logo and name, as the sidebar takes them) and the
 * public tool bar, ending with the way in (sign in, or back to the console).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import PublicTools from '@/components/public/PublicTools.vue'
import SiteBrand from '@/components/public/SiteBrand.vue'
import { useAdminAccessStore } from '@/stores/adminAccess'

const { t } = useI18n()
const authStore = useAuthStore()

const isAuthenticated = computed(() => authStore.isAuthenticated)
const adminAccessStore = useAdminAccessStore()
if (authStore.canAccessAdmin && !authStore.isAdmin) void adminAccessStore.ensureLoaded()
const backTarget = computed(() => adminAccessStore.landingPath)
</script>

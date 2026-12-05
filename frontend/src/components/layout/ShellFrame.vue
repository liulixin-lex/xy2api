<template>
  <div class="app-shell" :data-settling="settled ? undefined : ''">
    <!-- The far layer sits below the app (z-index 0 under the app's 1), as in the prototype: inside the app it would
         cover the page's unpositioned blocks. -->
    <AmbientBackdrop />

    <div class="app">
      <AppSidebar />

      <div class="main-col">
        <!-- When this scrolls out of view the floating bars are stuck: they turn to frosted glass over a fog band. -->
        <div ref="sentinelRef" class="bars-sentinel" aria-hidden="true"></div>
        <AppHeader :stuck="stuck" />

        <main id="main" ref="mainRef" class="app-main" tabindex="-1">
          <slot />
        </main>
      </div>

      <CommandPalette />
    </div>
  </div>
</template>

<script setup lang="ts">
import '@/styles/onboarding.css'
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useMediaQuery } from '@vueuse/core'
import { useAppStore } from '@/stores'
import { useAuthStore } from '@/stores/auth'
import { useOnboardingTour } from '@/composables/useOnboardingTour'
import { useOnboardingStore } from '@/stores/onboarding'
import AppSidebar from './AppSidebar.vue'
import AppHeader from './AppHeader.vue'
import AmbientBackdrop from './AmbientBackdrop.vue'
import CommandPalette from './CommandPalette.vue'
import { usePageEntrance } from '@/composables/usePageEntrance'
import { createShellBar, SHELL_BAR_KEY } from './shellBar'
import { SHELL_FRAME_KEY } from './shellFrame'
import { pageKeyOf, RELAYOUT_EVENT } from './shellLayout'
import { finishSidebarSlide, slideSidebar } from './sidebarSlide'

const appStore = useAppStore()
const authStore = useAuthStore()
const route = useRoute()
const sidebarCollapsed = computed(() => appStore.sidebarCollapsed)
const mainRef = ref<HTMLElement | null>(null)
const sentinelRef = ref<HTMLElement | null>(null)
const stuck = ref(false)
const entrance = usePageEntrance(mainRef)
const isAdmin = computed(() => authStore.canAccessAdmin)

provide(SHELL_BAR_KEY, createShellBar())

// The first frame's geometry (round 11, M; P2's report §6.3). The sidebar's entries, the brand and the bar's tools
// depend on the site's public settings. The production server writes them into the page (window.__APP_CONFIG__), so
// they are there for the first frame; without them (the dev and preview servers, or a page served without them) they
// arrived a request later and moved the sidebar's sections and the bar's tools by 114–152px on every load, and at 980t
// pushed the page 48px down (the title taking a row of its own beside more tools): CLS 0.18–0.33 on the user pages
// (P1, P2). Until the settings are in, the app is laid out but not shown (visibility only: nothing counts as moving
// when it appears, and what changes in the meantime is not a layout shift), at most SETTLE_MS. Only a built page waits:
// the dev server shows the app from its first frame (F1), where a blank second on every reload is the worse trade.
const SETTLE_MS = 1200
const settled = ref(
  import.meta.env.DEV || appStore.publicSettingsLoaded || (typeof window !== 'undefined' && !!window.__APP_CONFIG__)
)
let settleTimer: ReturnType<typeof setTimeout> | undefined
if (!settled.value) {
  const stop = watch(
    () => appStore.publicSettingsLoaded,
    (loaded) => {
      if (!loaded) return
      settled.value = true
      clearTimeout(settleTimer)
      stop()
    }
  )
  settleTimer = setTimeout(() => {
    settled.value = true
    stop()
  }, SETTLE_MS)
}

// The frame stays mounted while the router moves between the pages that sit in it (App.vue, meta.shell): only the page
// in <main> changes. Each such page's <AppLayout> reports itself here once mounted, and its sections come in then. The
// page mounted with the frame comes in with the frame's own entrance.
let mounted = false
provide(SHELL_FRAME_KEY, {
  pageMounted() {
    if (mounted) entrance?.play()
  }
})

const { replayTour } = useOnboardingTour({
  storageKey: isAdmin.value ? 'admin_guide' : 'user_guide',
  autoStart: true
})

const onboardingStore = useOnboardingStore()

// <html data-page>: the redesign's tokens read it (the accounts and ops pages have no metric, so their light is the
// plain sky). The next route's layout writes its own before this one leaves.
watch(
  () => route.path,
  (path) => {
    document.documentElement.dataset.page = pageKeyOf(path)
  },
  { immediate: true }
)

// Folded sidebar: <html class="sidebar-collapsed"> (theme/shell.css), from 1024px only; below that it is a drawer.
// A fold or unfold on the desktop slides (sidebarSlide.ts: transforms only); crossing 1024px, or the first state, is
// applied as it is.
const desktop = useMediaQuery('(min-width: 1024px)')
const setFolded = (folded: boolean) => document.documentElement.classList.toggle('sidebar-collapsed', folded)
watch(
  () => [sidebarCollapsed.value, desktop.value] as const,
  ([collapsed, wide], old) => {
    const folded = collapsed && wide
    if (old && wide && old[1] && collapsed !== old[0]) slideSidebar(folded, () => setFolded(folded))
    else {
      finishSidebarSlide()
      setFolded(folded)
    }
  },
  { immediate: true }
)

// The sidebar's width change moves everything sized from it: tell the listeners (the backdrop's light, KPI bands)
// once its transition is over.
let relayoutTimer: ReturnType<typeof setTimeout> | undefined
watch(sidebarCollapsed, () => {
  clearTimeout(relayoutTimer)
  relayoutTimer = setTimeout(() => window.dispatchEvent(new Event(RELAYOUT_EVENT)), 260)
})

let observer: IntersectionObserver | null = null

onMounted(() => {
  mounted = true
  onboardingStore.setReplayCallback(replayTour)
  // The floating support bubble keeps its left edge right of this sidebar.
  appStore.registerSidebarLayout()
  if (typeof IntersectionObserver !== 'undefined' && sentinelRef.value) {
    observer = new IntersectionObserver((entries) => {
      stuck.value = !entries[entries.length - 1].isIntersecting
    })
    observer.observe(sentinelRef.value)
  }
})

onBeforeUnmount(() => {
  appStore.unregisterSidebarLayout()
  finishSidebarSlide()
  observer?.disconnect()
  clearTimeout(relayoutTimer)
  clearTimeout(settleTimer)
})

defineExpose({ replayTour })
</script>

<style>
/* See `settled` above: the app waits for the public settings, laid out in place but not shown (the ground shows).
   Hiding only the parts that depend on them was not enough: the bar's tools growing pushed the title onto a row of its
   own and the page down with it (980t, 48px). */
.app-shell[data-settling] > .app {
  visibility: hidden;
}
/* Round 20 (p2 §4): AppHeader writes the bars' height (--bars-h, when they are not one row) on <main>, where every
   reader is, not on <html>, so a change restyles the page and not the sidebar and bars too. The shell above the content
   (app.css :root --shell-top, the same sum) is taken again here, so TablePageLayout sees it. */
.app-main {
  --shell-top: calc(var(--gutter) + var(--bars-h, var(--bar-h)) + var(--hero-space));
}
</style>

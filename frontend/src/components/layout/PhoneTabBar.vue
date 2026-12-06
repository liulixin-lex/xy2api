<template>
  <nav
    v-lock-gap
    class="m-tabbar"
    :aria-label="t('nav.primaryPages')"
    :style="{ '--i': current, '--n': items.length + 1 }"
    :data-metric="shellMetric || undefined"
    data-test="phone-tabbar"
  >
    <span class="m-tabbar__drop" aria-hidden="true"></span>
    <router-link v-for="(item, i) in items" :key="item.path" v-slot="{ href, navigate }" :to="item.path" custom>
      <a
        :href="href"
        class="m-tab"
        :class="{ 'is-current': current === i }"
        :aria-current="onPath(item.path) ? 'page' : undefined"
        :data-tab="item.path"
        @click="onTab(item.path, $event, navigate)"
      >
        <Icon v-if="TAB_ICONS[item.path]" :name="TAB_ICONS[item.path]" size="md" class="ic" />
        <IsolatedSvg v-else-if="item.iconSvg" :svg="item.iconSvg" class="ic" />
        <component :is="item.icon" v-else-if="item.icon" class="ic" />
        <span class="m-tab__label">{{ item.label }}</span>
      </a>
    </router-link>
    <button
      type="button"
      class="m-tab"
      :class="{ 'is-current': current === items.length }"
      aria-haspopup="dialog"
      :aria-controls="controls"
      :aria-expanded="allOpen ? 'true' : 'false'"
      data-tab="__all"
      @click="emit('all')"
    >
      <Icon name="menu" size="md" class="ic" />
      <span class="m-tab__label">{{ t('common.all') }}</span>
      <i v-if="dot" class="m-tab__dot" aria-hidden="true"></i>
    </button>
  </nav>
</template>

<script setup lang="ts">
/*
 * The phone's bottom tab bar (theme/phone.css .m-tabbar; prototype mobile.js §1): a glass capsule floating over the
 * content above the home indicator, four pages and "all". The chosen tab is the ink drop of the segmented control.
 * "All" opens the sidebar as a bottom sheet (the same navigation, nothing duplicated); it is the chosen tab while that
 * sheet is open, or while the page is not one of the four. A tab on the page already showing scrolls it to the top and
 * keeps the address as it is (its query: a filtered list stays filtered); with ⌘, Ctrl, Shift or Alt, or the middle
 * button, a tab is a plain link (a new tab or window).
 */
import { computed, type Component } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import IsolatedSvg from '@/components/common/IsolatedSvg.vue'
import { isMotionReduced } from '@/composables/useAppearance'
import { useCurrentShellMetric } from '@/composables/useShellMetric'
import { vLockGap } from '@/utils/scrollLock'
import type { IconName } from '@/components/ui/types'

/** The tab bar's own glyphs for the pages it usually holds: four distinct shapes at 20px (the sidebar draws ops and usage
 *  with the same chart). Any other page keeps its sidebar icon. */
const TAB_ICONS: Record<string, IconName> = {
  '/admin/dashboard': 'grid',
  '/admin/ops': 'trendingUp',
  '/admin/accounts': 'globe',
  '/admin/usage': 'document',
  '/dashboard': 'grid',
  '/keys': 'key',
  '/usage': 'document',
  '/purchase': 'creditCard',
  '/subscriptions': 'creditCard',
  '/redeem': 'gift',
  '/profile': 'user'
}

export interface PhoneTab {
  path: string
  label: string
  icon?: Component
  iconSvg?: string
}

const props = defineProps<{
  items: PhoneTab[]
  /** The "all" sheet is open */
  allOpen: boolean
  /** An unread announcement (a dot on "all", where the bell is) */
  dot?: boolean
  /** The id of the sheet "all" opens */
  controls?: string
}>()

const emit = defineEmits<{ (e: 'all'): void; (e: 'navigate'): void }>()
const { t } = useI18n()
const route = useRoute()
/** The page's metric: the capsule's shadow takes its light (it sits apart from the bars that carry it) */
const shellMetric = useCurrentShellMetric()

const onPath = (path: string) => route.path === path || route.path.startsWith(path + '/')
const current = computed(() => {
  if (props.allOpen) return props.items.length
  const i = props.items.findIndex((it) => onPath(it.path))
  return i < 0 ? props.items.length : i
})

const modified = (e: MouseEvent) => e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (e.button != null && e.button !== 0)

function onTab(path: string, e: MouseEvent, navigate: (e?: MouseEvent) => unknown) {
  if (e.defaultPrevented || modified(e)) return
  emit('navigate')
  if (route.path !== path) {
    void navigate(e)
    return
  }
  e.preventDefault()
  window.scrollTo({ top: 0, behavior: isMotionReduced() ? 'auto' : 'smooth' })
}
</script>

<template>
  <div class="m-navtools" role="toolbar" :aria-label="t('nav.tools')" data-test="phone-nav-tools">
    <button type="button" class="tool m-navtools__search" aria-haspopup="dialog" data-test="phone-search" @click="search">
      <Icon name="search" size="sm" />
      <span class="m-navtools__hint">{{ t('commandPalette.open') }}</span>
    </button>

    <AnnouncementBell v-if="user" />

    <a
      v-if="docUrl"
      :href="docUrl"
      target="_blank"
      rel="noopener noreferrer"
      :aria-label="t('nav.docs')"
      class="tool"
    >
      <Icon name="book" size="sm" />
      <span class="tool__text">{{ t('nav.docs') }}</span>
    </a>

    <router-link
      v-if="user && modelPlazaEnabled"
      :to="{ path: '/model-plaza', query: { embedded: '1' } }"
      :aria-label="t('nav.modelPlaza')"
      class="tool"
      @click="emit('navigate')"
    >
      <Icon name="grid" size="sm" />
      <span class="tool__text">{{ t('nav.modelPlaza') }}</span>
    </router-link>

    <LocaleSwitcher />

    <SubscriptionProgressMini v-if="user && subscriptionFeatureEnabled" class="tool-sub" />

    <button
      v-if="user"
      ref="balanceRef"
      type="button"
      class="tool tool--balance"
      :aria-label="`${t('common.balance')} ${money(available)}`"
      :aria-expanded="balanceOpen ? 'true' : 'false'"
      aria-haspopup="dialog"
      data-test="phone-balance"
      @click="balanceOpen = !balanceOpen"
    >
      <Icon name="creditCard" size="sm" />
      <span class="num">{{ money(available) }}</span>
    </button>
    <UiPopover v-model:open="balanceOpen" :anchor="balanceRef" placement="bottom-end" padded :aria-label="t('common.balance')">
      <dl class="kv-pop">
        <dt>{{ t('common.availableBalance') }}</dt>
        <dd class="num">{{ money(available) }}</dd>
        <dt>{{ t('common.frozenBalance') }}</dt>
        <dd class="num" :class="{ 'kv-pop__warn': frozen > 0 }">{{ money(frozen) }}</dd>
        <dt>{{ t('common.totalBalance') }}</dt>
        <dd class="num kv-pop__strong">{{ money(available + frozen) }}</dd>
      </dl>
    </UiPopover>

    <button
      ref="appearanceRef"
      type="button"
      class="tool m-navtools__icon"
      :aria-label="t('nav.appearance')"
      :title="t('nav.appearance')"
      :aria-expanded="appearanceOpen ? 'true' : 'false'"
      aria-haspopup="dialog"
      data-test="phone-appearance"
      @click="appearanceOpen = !appearanceOpen"
    >
      <Icon :name="isDark ? 'moon' : 'sun'" size="sm" />
    </button>
    <UiPopover v-model:open="appearanceOpen" :anchor="appearanceRef" placement="bottom-end" padded :aria-label="t('nav.appearance')">
      <AppearancePanel />
    </UiPopover>
  </div>
</template>

<script setup lang="ts">
/*
 * The "all" sheet's head on a phone (prototype mobile.css §4 .m-navtools): the bar's tools that do not fit beside the
 * avatar — search (⌘K), announcements, docs, the model plaza, language, subscriptions, balance and appearance — as in
 * the bar (the bell and appearance are glyphs there too, with their names for a screen reader and a tip). Their
 * popovers rise as bottom sheets.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore, useAuthStore } from '@/stores'
import Icon from '@/components/icons/Icon.vue'
import AnnouncementBell from '@/components/common/AnnouncementBell.vue'
import LocaleSwitcher from '@/components/common/LocaleSwitcher.vue'
import SubscriptionProgressMini from '@/components/common/SubscriptionProgressMini.vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import AppearancePanel from './AppearancePanel.vue'
import { useAppearance } from '@/composables/useAppearance'
import { useCommandPalette } from '@/composables/useCommandPalette'
import { FeatureFlags, isFeatureFlagEnabled } from '@/utils/featureFlags'
import { sanitizeUrl } from '@/utils/url'

const emit = defineEmits<{ (e: 'navigate'): void }>()

const { t } = useI18n()
const appStore = useAppStore()
const authStore = useAuthStore()
const { isDark } = useAppearance()
const { openPalette } = useCommandPalette()

const user = computed(() => authStore.user)
const docUrl = computed(() => sanitizeUrl(appStore.docUrl))
const modelPlazaEnabled = computed(() => isFeatureFlagEnabled(FeatureFlags.modelPlaza))
const subscriptionFeatureEnabled = computed(() => isFeatureFlagEnabled(FeatureFlags.subscription))
const available = computed(() => Number(user.value?.balance || 0))
const frozen = computed(() => Number(user.value?.frozen_balance || 0))

const balanceOpen = ref(false)
const appearanceOpen = ref(false)
const balanceRef = ref<HTMLButtonElement | null>(null)
const appearanceRef = ref<HTMLButtonElement | null>(null)

function money(v: number) {
  return Number.isFinite(v) ? `$${v.toFixed(2)}` : '$0.00'
}

/** The palette opens over the sheet; it gives focus back to the search button when it closes. */
function search() {
  openPalette()
}
</script>

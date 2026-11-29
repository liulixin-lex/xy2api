<template>
  <button
    ref="trigger"
    type="button"
    class="tool tool--lang locale-btn"
    :disabled="switching"
    :title="currentLocale?.name"
    :aria-label="t('nav.languageCurrent', { name: currentLocale?.name ?? '' })"
    aria-haspopup="menu"
    :aria-expanded="isOpen ? 'true' : 'false'"
    @click="isOpen = !isOpen"
  >
    <span class="num">{{ currentLocale?.code.toUpperCase() }}</span>
    <Icon name="chevronDown" size="xs" class="tool__caret" />
  </button>
  <UiMenu v-model:open="isOpen" :anchor="trigger" :items="items" placement="bottom-end" :aria-label="t('nav.language')" @select="(item) => selectLocale(item.key)" />
</template>

<script setup lang="ts">
/*
 * Language: the bar's tool button ("ZH ▾") and a menu of the languages, the current one marked. Both are named for a
 * screen reader: the button "Language: 简体中文", the menu "Language".
 */
import { ref, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import UiMenu from '@/components/ui/UiMenu.vue'
import type { MenuItem } from '@/components/ui/types'
import { setLocale, availableLocales } from '@/i18n'

const { locale, t } = useI18n()

const isOpen = ref(false)
const trigger = ref<HTMLButtonElement | null>(null)
const switching = ref(false)

const currentLocale = computed(() => availableLocales.find((l) => l.code === locale.value))
const items = computed<MenuItem[]>(() =>
  availableLocales.map((l) => ({ key: l.code, label: l.name, meta: l.code.toUpperCase(), checked: l.code === locale.value }))
)

async function selectLocale(code: string) {
  if (switching.value || code === locale.value) return
  switching.value = true
  try {
    await setLocale(code)
  } finally {
    switching.value = false
  }
}
</script>

<style scoped>
/* Touch (pointer: coarse, mobile list plan): 40px to hit. */
@media (pointer: coarse) {
  .locale-btn {
    min-width: 40px;
    min-height: 40px;
    justify-content: center;
  }
}
</style>

<template>
  <p ref="box" class="chat-preview">
    <span>{{ fits ? text : t('supportChat.admin.viewMessage') }}</span>
    <span ref="measure" class="chat-preview__measure" aria-hidden="true">{{ text }}</span>
  </p>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'

defineProps<{ text: string }>()
const { t } = useI18n()
const box = ref<HTMLElement | null>(null)
const measure = ref<HTMLElement | null>(null)
const fits = ref(true)
useResizeObserver(measure, () => {
  if (!box.value || !measure.value || !box.value.clientWidth) return
  const lineHeight = parseFloat(getComputedStyle(box.value).lineHeight)
  fits.value = measure.value.offsetHeight <= 2 * lineHeight + 1
})
</script>

<style scoped>
.chat-preview { position: relative; overflow: clip; line-height: 1.5; }
.chat-preview__measure { position: absolute; inset: 0 0 auto; visibility: hidden; pointer-events: none; }
</style>

<template>
  <BaseDialog
    :show="show"
    :title="t('admin.proxies.dataImportTitle')"
    width="normal"
    close-on-click-outside
    @close="handleClose"
  >
    <form id="import-proxy-data-form" class="fd space-y-4" @submit.prevent="handleImport">
      <div>
        <label class="input-label">
          {{ t('admin.proxies.dataImportFile') }}
          <SettingsHint :text="`${t('admin.proxies.dataImportHint')}\n${t('admin.proxies.dataImportWarning')}`" />
        </label>
        <div class="pxi-file">
          <div class="pxi-file__name">
            <span :class="fileName ? 'pxi-file__v' : 'pxi-file__ph'">{{ fileName || t('admin.proxies.dataImportSelectFile') }}</span>
            <span class="pxi-file__k">JSON (.json)</span>
          </div>
          <button type="button" class="btn btn--secondary btn--sm" @click="openFilePicker">
            {{ t('common.chooseFile') }}
          </button>
        </div>
        <input ref="fileInput" type="file" class="hidden" accept="application/json,.json" @change="handleFileChange" />
      </div>

      <div v-if="result" class="pxi-result" role="status">
        <p class="pxi-result__title">{{ t('admin.proxies.dataImportResult') }}</p>
        <p class="pxi-result__sum">{{ t('admin.proxies.dataImportResultSummary', result) }}</p>
        <div v-if="errorItems.length">
          <p class="pxi-result__err">{{ t('admin.proxies.dataImportErrors') }}</p>
          <div class="pxi-result__list">
            <div v-for="(item, idx) in errorItems" :key="idx" class="whitespace-pre-wrap">
              {{ item.kind }} {{ item.name || item.proxy_key || '-' }} — {{ item.message }}
            </div>
          </div>
        </div>
      </div>
    </form>

    <template #footer>
      <div class="flex justify-end gap-3">
        <button class="btn btn--secondary" type="button" :disabled="importing" @click="handleClose">
          {{ t('common.cancel') }}
        </button>
        <button
          class="btn btn--primary"
          type="submit"
          form="import-proxy-data-form"
          :disabled="importing"
        >
          {{ importing ? t('admin.proxies.dataImporting') : t('admin.proxies.dataImportButton') }}
        </button>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '@/components/common/BaseDialog.vue'
import SettingsHint from '@/views/admin/settings/desk/SettingsHint.vue'
import '@/components/admin/listDesk/formDialog.css'
import { adminAPI } from '@/api/admin'
import { useAppStore } from '@/stores/app'
import type { AdminDataImportResult } from '@/types'

interface Props {
  show: boolean
}

interface Emits {
  (e: 'close'): void
  (e: 'imported'): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const { t } = useI18n()
const appStore = useAppStore()

const importing = ref(false)
const hasImportedData = ref(false)
const file = ref<File | null>(null)
const result = ref<AdminDataImportResult | null>(null)

const fileInput = ref<HTMLInputElement | null>(null)
const fileName = computed(() => file.value?.name || '')

const errorItems = computed(() => result.value?.errors || [])

watch(
  () => props.show,
  (open) => {
    if (open) {
      file.value = null
      hasImportedData.value = false
      result.value = null
      if (fileInput.value) {
        fileInput.value.value = ''
      }
    }
  }
)

const openFilePicker = () => {
  fileInput.value?.click()
}

const handleFileChange = (event: Event) => {
  const target = event.target as HTMLInputElement
  file.value = target.files?.[0] || null
}

const handleClose = () => {
  if (importing.value) return
  if (hasImportedData.value) {
    hasImportedData.value = false
    emit('imported')
  }
  emit('close')
}

const readFileAsText = async (sourceFile: File): Promise<string> => {
  if (typeof sourceFile.text === 'function') {
    return sourceFile.text()
  }

  if (typeof sourceFile.arrayBuffer === 'function') {
    const buffer = await sourceFile.arrayBuffer()
    return new TextDecoder().decode(buffer)
  }

  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error || new Error(t('common.fileReadFailed')))
    reader.readAsText(sourceFile)
  })
}

const handleImport = async () => {
  if (!file.value) {
    appStore.showError(t('admin.proxies.dataImportSelectFile'))
    return
  }

  importing.value = true
  try {
    const text = await readFileAsText(file.value)
    const dataPayload = JSON.parse(text)

    const res = await adminAPI.proxies.importData({ data: dataPayload })

    result.value = res

    const msgParams: Record<string, unknown> = {
      proxy_created: res.proxy_created,
      proxy_reused: res.proxy_reused,
      proxy_failed: res.proxy_failed
    }

    if (res.proxy_failed > 0) {
      hasImportedData.value ||= res.proxy_created > 0 || res.proxy_reused > 0
      appStore.showError(t('admin.proxies.dataImportCompletedWithErrors', msgParams))
    } else {
      hasImportedData.value = false
      appStore.showSuccess(t('admin.proxies.dataImportSuccess', msgParams))
      emit('imported')
    }
  } catch (error: any) {
    if (error instanceof SyntaxError) {
      appStore.showError(t('admin.proxies.dataImportParseFailed'))
    } else {
      appStore.showError(error?.message || t('admin.proxies.dataImportFailed'))
    }
  } finally {
    importing.value = false
  }
}
</script>

<style scoped>
/* The chosen file: its name whole (it wraps), the format under it, the picker at the row's end. */
.pxi-file {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 52px;
  padding: 8px 12px;
  border: 1px dashed var(--line-strong);
  border-radius: var(--r-ctl);
}
.pxi-file__name {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.pxi-file__v {
  color: var(--ink-1);
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.pxi-file__ph {
  color: var(--ink-3);
  font-size: var(--fs-small);
}
.pxi-file__k {
  color: var(--ink-3);
  font-size: var(--fs-micro);
}
.pxi-result {
  display: grid;
  gap: 6px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}
.pxi-result p {
  margin: 0;
}
.pxi-result__title {
  color: var(--ink-1);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
}
.pxi-result__sum {
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.pxi-result__err {
  color: var(--err-ink);
  font-size: var(--fs-small);
  font-weight: var(--fw-medium);
}
.pxi-result__list {
  max-height: 192px;
  margin-top: 6px;
  overflow: auto;
  color: var(--ink-2);
  font-family: var(--font-mono);
  font-size: var(--fs-micro);
  line-height: 18px;
}
</style>

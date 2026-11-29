<template>
  <div v-if="mode === 'checkbox' && documents.length > 0" class="au-agree">
    <label class="au-check">
      <input id="login-agreement-consent" type="checkbox" :checked="accepted" @change="handleCheckboxChange" />
      <span>
        {{ t('legal.loginAgreementPrompt.checkboxPrefix') }}
        <template v-for="(doc, index) in documents" :key="doc.id || doc.title">
          <RouterLink :to="documentRoute(doc)" target="_blank" rel="noopener noreferrer" class="au-link">{{ doc.title }}</RouterLink>
          <span v-if="index < documents.length - 1">{{ t('legal.loginAgreementPrompt.documentSeparator') }}</span>
        </template>
      </span>
    </label>
  </div>

  <div v-else-if="!accepted && documents.length > 0" class="au-agree au-agree--notice">
    <p class="au-msg au-msg--warn">
      <span>
        <span class="au-agree__title">{{ t('legal.loginAgreementPrompt.noticeTitle') }}</span>
        {{ t('legal.loginAgreementPrompt.noticeDescription') }}
      </span>
    </p>
    <button type="button" class="btn btn--secondary btn--sm" @click="emit('open')">
      {{ t('legal.loginAgreementPrompt.viewTerms') }}
    </button>
  </div>

  <Teleport to="body">
    <Transition name="agreement-fade">
      <div
        v-if="dialogVisible"
        ref="agreementRef"
        class="fixed inset-0 flex items-center justify-center overflow-y-auto p-4"
        :style="{ zIndex: agreementLayer.zIndex.value, outline: 'none' }"
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-agreement-title"
        @keydown.tab="agreementLayer.trapTab"
      >
        <div class="au-scrim" aria-hidden="true"></div>
        <div class="au-dialog au-dialog--wide">
          <h2 id="login-agreement-title" class="au-title">{{ t('legal.loginAgreementPrompt.dialogTitle') }}</h2>
          <p class="au-lede">
            {{ t('legal.loginAgreementPrompt.dialogDescription', { date: updatedAt || t('legal.loginAgreementPrompt.recently') }) }}
          </p>

          <div class="au-dialog__body">
            <p class="au-agree__label">{{ t('legal.loginAgreementPrompt.relatedDocuments') }}</p>
            <ul class="au-docs">
              <li v-for="(doc, index) in documents" :key="doc.id || doc.title">
                <RouterLink :to="documentRoute(doc)" target="_blank" rel="noopener noreferrer" class="au-docs__item">
                  <Icon :name="documentIcon(index, doc.title)" size="sm" class="au-docs__icon" />
                  <span class="au-docs__title">{{ doc.title }}</span>
                  <Icon name="externalLink" size="sm" class="au-docs__go" />
                </RouterLink>
              </li>
            </ul>
          </div>

          <div class="au-dialog__foot au-actions">
            <button type="button" class="btn btn--secondary" @click="emit('reject')">{{ t('legal.loginAgreementPrompt.reject') }}</button>
            <button type="button" class="btn btn--primary" @click="emit('accept')">{{ t('legal.loginAgreementPrompt.accept') }}</button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import '@/components/auth/auth.css'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import type { LoginAgreementDocument } from '@/types'

const { t } = useI18n()

const props = withDefaults(defineProps<{
  accepted: boolean
  documents: LoginAgreementDocument[]
  mode: 'modal' | 'checkbox' | string
  updatedAt?: string
  visible: boolean
}>(), {
  updatedAt: ''
})

const emit = defineEmits<{
  accept: []
  reject: []
  open: []
}>()

const dialogVisible = computed(() => props.visible && documents.value.length > 0)
const documents = computed(() => props.documents.filter((doc) => doc.title.trim()))
const updatedAt = computed(() => props.updatedAt || '')
const accepted = computed(() => props.accepted)
const mode = computed(() => props.mode === 'checkbox' ? 'checkbox' : 'modal')

function documentRoute(doc: LoginAgreementDocument) {
  return {
    name: 'LegalDocument',
    params: {
      documentId: doc.id || doc.title,
    },
  }
}

function handleCheckboxChange(event: Event): void {
  const checked = (event.target as HTMLInputElement).checked
  if (checked) {
    emit('accept')
  } else {
    emit('reject')
  }
}

function documentIcon(index: number, title: string): 'document' | 'shield' | 'globe' | 'cog' {
  const normalizedTitle = title.toLowerCase()
  if (
    normalizedTitle.includes('policy') ||
    normalizedTitle.includes('privacy') ||
    title.includes('政策') ||
    title.includes('隐私')
  ) {
    return 'shield'
  }
  if (
    normalizedTitle.includes('country') ||
    normalizedTitle.includes('region') ||
    title.includes('国家') ||
    title.includes('地区')
  ) {
    return 'globe'
  }
  if (index === 3) {
    return 'cog'
  }
  return 'document'
}

// Hand-built modals are layers of the overlay stack (design spec 0.2): drawn in opening order, the page inert
// below, focus and Tab inside, Escape closes the top one, focus goes back when it closes.
const agreementRef = ref<HTMLElement | null>(null)
const agreementLayer = useOverlayLayer(() => dialogVisible.value, { root: agreementRef, floor: 140, onEscape: () => emit('reject') })
</script>

<style scoped>
.agreement-fade-enter-active,
.agreement-fade-leave-active {
  transition: opacity 0.18s ease;
}

.agreement-fade-enter-from,
.agreement-fade-leave-to {
  opacity: 0;
}

.agreement-fade-enter-active .au-dialog,
.agreement-fade-leave-active .au-dialog {
  transition: transform 0.18s ease, opacity 0.18s ease;
}

.agreement-fade-enter-from .au-dialog,
.agreement-fade-leave-to .au-dialog {
  opacity: 0;
  transform: translateY(6px);
}
</style>

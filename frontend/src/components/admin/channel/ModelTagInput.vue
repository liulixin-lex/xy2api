<template>
  <div>
    <!-- Tags display -->
    <div class="mti">
      <span
        v-for="(model, idx) in models"
        :key="idx"
        class="mti__tag capsule capsule--code"
        :data-pf="platform || undefined"
      >
        {{ model }}
        <button
          type="button"
          @click="removeModel(idx)"
          class="mti__x"
          :aria-label="`${t('common.remove')} ${model}`"
        >
          <Icon name="x" size="xs" />
        </button>
      </span>
      <input
        v-model="inputValue"
        type="text"
        class="flex-1 min-w-[120px] border-none bg-transparent text-sm outline-none placeholder:text-(--ink-placeholder) dark:text-fg-primary"
        :placeholder="models.length === 0 ? placeholder : ''"
        @keydown.enter="handleEnter"
        @keydown.tab="handleTab"
        @keydown.backspace="handleBackspace"
        @paste="handlePaste"
        @blur="addModel"
      />
    </div>
    <p class="mt-1 text-xs text-gray-400">
      {{ t('admin.channels.form.modelInputHint', 'Press Enter to add, supports paste for batch import.') }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'

const { t } = useI18n()

const props = defineProps<{
  models: string[]
  placeholder?: string
  platform?: string
}>()

const emit = defineEmits<{
  'update:models': [models: string[]]
}>()

const inputValue = ref('')

function addModel() {
  const val = inputValue.value.trim()
  if (!val) return
  if (!props.models.includes(val)) {
    emit('update:models', [...props.models, val])
  }
  inputValue.value = ''
}

function handleEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  addModel()
}

function handleTab(event: KeyboardEvent) {
  if (event.isComposing || !inputValue.value.trim()) return
  event.preventDefault()
  addModel()
}

function removeModel(idx: number) {
  const newModels = [...props.models]
  newModels.splice(idx, 1)
  emit('update:models', newModels)
}

function handleBackspace(event: KeyboardEvent) {
  if (event.isComposing) return
  if (inputValue.value === '' && props.models.length > 0) {
    removeModel(props.models.length - 1)
  }
}

function handlePaste(e: ClipboardEvent) {
  e.preventDefault()
  const text = e.clipboardData?.getData('text') || ''
  const items = text.split(/[,\n;]+/).map(s => s.trim()).filter(Boolean)
  if (items.length === 0) return
  const unique = [...new Set([...props.models, ...items])]
  emit('update:models', unique)
  inputValue.value = ''
}
</script>

<style scoped>
/* The models field: the tags and the typing on one framed line, the control's 2px corners. */
.mti {
  display: flex;
  min-height: 40px;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--r-ctl);
  background: var(--surface-base);
  box-shadow: inset 0 0 0 1px var(--line-strong);
}
.mti:focus-within {
  box-shadow: inset 0 0 0 1px var(--accent), 0 0 0 3px var(--accent-soft);
}
/* A model: a capsule in the section's platform colour (round 13, styles/capsule.css), its name whole */
.mti__tag {
  gap: 2px;
  min-height: 0;
  padding: 1px 4px 1px 8px;
  border-radius: var(--r-ctl);
  font-family: var(--font-mono);
  white-space: normal;
  overflow-wrap: anywhere;
}
.mti__x {
  display: grid;
  width: 18px;
  height: 18px;
  place-items: center;
  border: 0;
  border-radius: var(--r-round);
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.7;
}
.mti__x:hover {
  background: var(--cap-sel);
  opacity: 1;
}
@media (pointer: coarse) {
  .mti__x {
    width: 32px;
    height: 32px;
  }
}
</style>

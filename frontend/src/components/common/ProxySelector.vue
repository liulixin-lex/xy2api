<template>
  <div class="relative" ref="containerRef">
    <button
      ref="triggerRef"
      type="button"
      @click="toggle"
      :disabled="disabled"
      :class="[
        'select-trigger',
        isOpen && 'select-trigger-open',
        disabled && 'select-trigger-disabled'
      ]"
    >
      <span class="select-value">
        {{ selectedLabel }}
      </span>
      <span class="select-icon">
        <Icon
          name="chevronDown"
          size="md"
          :class="['transition-transform duration-200', isOpen && 'rotate-180']"
        />
      </span>
    </button>

    <Transition name="select-dropdown">
      <div v-if="isOpen" ref="dropdownRef" class="select-dropdown">
        <!-- Search and Batch Test Header -->
        <div class="select-header">
          <div class="select-search">
            <Icon name="search" size="sm" class="text-gray-400" />
            <input
              ref="searchInputRef"
              v-model="searchQuery"
              type="text"
              :placeholder="t('admin.proxies.searchProxies')"
              class="select-search-input"
              @click.stop
            />
          </div>
          <button
            v-if="proxies.length > 0 && canTestProxies"
            type="button"
            @click.stop="handleBatchTest"
            :disabled="batchTesting"
            class="batch-test-btn"
            :title="t('admin.proxies.batchTest')"
          >
            <svg v-if="batchTesting" class="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle
                class="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                stroke-width="4"
              ></circle>
              <path
                class="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              ></path>
            </svg>
            <Icon v-else name="play" size="sm" />
          </button>
        </div>

        <!-- Options list -->
        <div class="select-options">
          <!-- No Proxy option -->
          <div
            @click="selectOption(null)"
            :class="['select-option', modelValue === null && 'select-option-selected']"
          >
            <span class="select-option-label">{{ t('admin.accounts.noProxy') }}</span>
            <Icon name="check" size="sm" class="shrink-0 text-primary-500" :class="{ invisible: modelValue !== null }" />
          </div>

          <!-- Proxy options -->
          <div
            v-for="proxy in filteredProxies"
            :key="proxy.id"
            @click="selectOption(proxy.id)"
            :class="['select-option', modelValue === proxy.id && 'select-option-selected']"
          >
            <!-- Round 18 (G1/G7): the name and address, then the account count and the test result each in a track of
                 their own (the result's track is kept while nothing is tested, so a result arriving squeezes nothing). -->
            <div class="min-w-0 flex-1">
              <div class="wrap-anywhere font-medium">{{ proxy.name }}</div>
              <div class="wrap-anywhere text-xs text-gray-500 dark:text-gray-400">
                {{ proxy.protocol }}://{{ proxy.host }}:{{ proxy.port }}
              </div>
            </div>
            <span class="proxy-count" data-test="proxy-account-count">
              <span v-if="proxy.account_count !== undefined" class="inline-flex items-center rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 dark:bg-dark-600 dark:text-gray-400">{{ proxy.account_count }}</span>
            </span>
            <span v-if="canTestProxies || testResults[proxy.id]" class="proxy-test" data-test="proxy-test-result">
              <template v-if="testResults[proxy.id]">
                <span
                  v-if="testResults[proxy.id].success"
                  class="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-xs text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400"
                >
                  <span v-if="testResults[proxy.id].country">{{ testResults[proxy.id].country }}</span>
                  <span v-if="testResults[proxy.id].latency_ms">{{ testResults[proxy.id].latency_ms }}ms</span>
                </span>
                <span
                  v-else
                  class="inline-flex items-center rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-700 dark:bg-red-900/30 dark:text-red-400"
                >
                  {{ t('admin.proxies.testFailed') }}
                </span>
              </template>
            </span>

            <!-- Individual test button -->
            <button
              v-if="canTestProxies"
              type="button"
              @click.stop="handleTestProxy(proxy)"
              :disabled="testingProxyIds.has(proxy.id)"
              class="test-btn"
              :title="t('admin.proxies.testConnection')"
            >
              <svg
                v-if="testingProxyIds.has(proxy.id)"
                class="h-3.5 w-3.5 animate-spin"
                fill="none"
                viewBox="0 0 24 24"
              >
                <circle
                  class="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  stroke-width="4"
                ></circle>
                <path
                  class="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                ></path>
              </svg>
              <Icon v-else name="play" size="xs" />
            </button>

            <Icon
              :class="{ invisible: modelValue !== proxy.id }"
              name="check"
              size="sm"
              class="flex-shrink-0 text-primary-500"
            />
          </div>

          <!-- Empty state -->
          <div v-if="filteredProxies.length === 0 && searchQuery" class="select-empty">
            {{ t('common.noOptionsFound') }}
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, nextTick, watch } from 'vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import Icon from '@/components/icons/Icon.vue'
import type { Proxy } from '@/types'
import { useAdminPermission } from '@/composables/useAdminPermission'

const { t } = useI18n()
// 测试代理需要 IP 管理的管理权限
const { canManage: canTestProxies } = useAdminPermission('proxies')

interface ProxyTestResult {
  success: boolean
  message: string
  latency_ms?: number
  ip_address?: string
  city?: string
  region?: string
  country?: string
}

interface Props {
  modelValue: number | null
  proxies: Proxy[]
  disabled?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  disabled: false
})

const emit = defineEmits<{
  'update:modelValue': [value: number | null]
}>()

const isOpen = ref(false)
const searchQuery = ref('')
const containerRef = ref<HTMLElement | null>(null)
const searchInputRef = ref<HTMLInputElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const dropdownRef = ref<HTMLElement | null>(null)

const closeDropdown = () => {
  isOpen.value = false
  searchQuery.value = ''
}

// The open list is a sub-layer of the dialog it sits in (overlayStack): the first Escape only closes the list and
// returns focus to its button, keeping the form and its unsaved input; the next Escape is the dialog's.
useOverlayLayer(isOpen, {
  root: dropdownRef,
  modal: false,
  onEscape: () => {
    closeDropdown()
    triggerRef.value?.focus()
  },
  onCovered: closeDropdown
})

// Test state
const testResults = reactive<Record<number, ProxyTestResult>>({})
const testingProxyIds = reactive(new Set<number>())
const batchTesting = ref(false)

const selectedProxy = computed(() => {
  if (props.modelValue === null) return null
  return props.proxies.find((p) => p.id === props.modelValue) || null
})

const selectedLabel = computed(() => {
  if (!selectedProxy.value) {
    return t('admin.accounts.noProxy')
  }
  const proxy = selectedProxy.value
  return `${proxy.name} (${proxy.protocol}://${proxy.host}:${proxy.port})`
})

const filteredProxies = computed(() => {
  if (!searchQuery.value) {
    return props.proxies
  }
  const query = searchQuery.value.toLowerCase()
  return props.proxies.filter((proxy) => {
    const name = proxy.name.toLowerCase()
    const host = proxy.host.toLowerCase()
    return name.includes(query) || host.includes(query)
  })
})

const toggle = () => {
  if (props.disabled) return
  isOpen.value = !isOpen.value
  if (isOpen.value) {
    nextTick(() => {
      searchInputRef.value?.focus()
    })
  }
}

watch(() => props.disabled, (disabled) => {
  if (disabled) {
    isOpen.value = false
    searchQuery.value = ''
  }
})

const selectOption = (value: number | null) => {
  emit('update:modelValue', value)
  isOpen.value = false
  searchQuery.value = ''
}

const handleTestProxy = async (proxy: Proxy) => {
  if (testingProxyIds.has(proxy.id)) return

  testingProxyIds.add(proxy.id)
  try {
    const result = await adminAPI.proxies.testProxy(proxy.id)
    testResults[proxy.id] = result
  } catch (error: any) {
    testResults[proxy.id] = {
      success: false,
      message: error.response?.data?.detail || 'Test failed'
    }
  } finally {
    testingProxyIds.delete(proxy.id)
  }
}

const handleBatchTest = async () => {
  if (batchTesting.value || props.proxies.length === 0) return

  batchTesting.value = true

  // Test all proxies in parallel
  const testPromises = props.proxies.map(handleTestProxy)

  await Promise.all(testPromises)
  batchTesting.value = false
}

const handleClickOutside = (event: MouseEvent) => {
  if (containerRef.value && !containerRef.value.contains(event.target as Node)) {
    isOpen.value = false
    searchQuery.value = ''
  }
}

onMounted(() => {
  document.addEventListener('click', handleClickOutside)
})

onUnmounted(() => {
  document.removeEventListener('click', handleClickOutside)
})
</script>

<style scoped>
/*
 * Round 20 phase 2 (p2 §4, decision 8): plain CSS, with the values Tailwind's @apply gave these rules (the same
 * computed styles in every state). Through @reference and @apply, the rings, shadows, borders and durations brought
 * Tailwind's registrations with them (@property --tw-*, and an @layer properties block): this file is a chunk of its own,
 * loaded when the accounts page prefetches its edit dialogs, and a sheet that registers properties restyles every
 * element of the page when it arrives (345–508 ms at 6x on the phone with a page of rows drawn). Written out, a ring or
 * shadow is its whole box-shadow list (the transparent layers Tailwind's composition adds included), and a border its
 * style. Rules keep Tailwind's order: a hover and a dark rule of the same specificity cascade as they did.
 */
.select-trigger {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: calc(var(--spacing, .25rem) * 2);
  padding-inline: calc(var(--spacing, .25rem) * 4);
  padding-block: calc(var(--spacing, .25rem) * 2.5);
  font-size: var(--text-sm, .875rem);
  line-height: var(--text-sm--line-height, 1.25rem);
  background-color: var(--color-white, #fff);
  border-radius: .375rem;
  border-style: solid;
  border-width: 1px;
  border-color: var(--color-gray-200, #e3e7ec);
  color: var(--color-gray-900, #1e232b);
  transition-property: all;
  transition-timing-function: var(--default-transition-timing-function, cubic-bezier(.4, 0, .2, 1));
  transition-duration: .2s;
  cursor: pointer;
}
.select-trigger:is(.dark *) {
  background-color: var(--color-dark-800, #111722);
  border-color: var(--color-dark-600, #2e3642);
  color: var(--color-text-primary);
}
.select-trigger:focus {
  border-color: var(--color-primary-500, oklch(62.3% .197 259.8));
  box-shadow: 0 0 #0000, 0 0 #0000, 0 0 #0000, 0 0 0 2px #3681fb4d, 0 0 #0000;
  outline-style: none;
}
@supports (color: color-mix(in lab, red, red)) {
  .select-trigger:focus {
    box-shadow: 0 0 #0000, 0 0 #0000, 0 0 #0000, 0 0 0 2px color-mix(in oklab, var(--color-primary-500, oklch(62.3% .197 259.8)) 30%, transparent), 0 0 #0000;
  }
}
@media (forced-colors: active) {
  .select-trigger:focus {
    outline-offset: 2px;
    outline: 2px solid #0000;
  }
}
@media (hover: hover) {
  .select-trigger:hover {
    border-color: var(--color-gray-300, #d0d6dc);
  }
  .select-trigger:is(.dark *):hover {
    border-color: var(--color-dark-500, #858b94);
  }
}

.select-trigger-open {
  border-color: var(--color-primary-500, oklch(62.3% .197 259.8));
  box-shadow: 0 0 #0000, 0 0 #0000, 0 0 #0000, 0 0 0 2px #3681fb4d, 0 0 #0000;
}
@supports (color: color-mix(in lab, red, red)) {
  .select-trigger-open {
    box-shadow: 0 0 #0000, 0 0 #0000, 0 0 #0000, 0 0 0 2px color-mix(in oklab, var(--color-primary-500, oklch(62.3% .197 259.8)) 30%, transparent), 0 0 #0000;
  }
}

.select-trigger-disabled {
  cursor: not-allowed;
  background-color: var(--color-gray-100, #f1f4f8);
  opacity: .6;
}
.select-trigger-disabled:is(.dark *) {
  background-color: var(--color-dark-900, #0d131d);
}

.select-value {
  flex: 1;
  overflow-wrap: anywhere;
  text-align: left;
}

.select-icon {
  flex-shrink: 0;
  color: var(--color-gray-400, #989fa7);
}
.select-icon:is(.dark *) {
  color: var(--color-dark-400, #889099);
}

.select-dropdown {
  position: absolute;
  z-index: 100;
  margin-top: calc(var(--spacing, .25rem) * 2);
  width: 100%;
  background-color: var(--color-white, #fff);
  border-style: solid;
  border-width: 1px;
  border-color: var(--color-gray-200, #e3e7ec);
  border-radius: .375rem;
  box-shadow: 0 0 #0000, 0 0 #0000, 0 0 #0000, 0 0 #0000, 0 10px 15px -3px #0000001a, 0 4px 6px -4px #0000001a;
  overflow: hidden;
}
@supports (color: color-mix(in lab, red, red)) {
  .select-dropdown {
    box-shadow: 0 0 #0000, 0 0 #0000, 0 0 #0000, 0 0 #0000,
      0 10px 15px -3px color-mix(in oklab, color-mix(in oklab, var(--color-black, #000) 10%, transparent) 100%, transparent),
      0 4px 6px -4px color-mix(in oklab, color-mix(in oklab, var(--color-black, #000) 10%, transparent) 100%, transparent);
  }
}
.select-dropdown:is(.dark *) {
  background-color: var(--color-dark-800, #111722);
  border-color: var(--color-dark-700, #1a212b);
  box-shadow: 0 0 #0000, 0 0 #0000, 0 0 #0000, 0 0 #0000, 0 10px 15px -3px #0000004d, 0 4px 6px -4px #0000004d;
}
@supports (color: color-mix(in lab, red, red)) {
  .select-dropdown:is(.dark *) {
    box-shadow: 0 0 #0000, 0 0 #0000, 0 0 #0000, 0 0 #0000,
      0 10px 15px -3px color-mix(in oklab, color-mix(in oklab, var(--color-black, #000) 30%, transparent) 100%, transparent),
      0 4px 6px -4px color-mix(in oklab, color-mix(in oklab, var(--color-black, #000) 30%, transparent) 100%, transparent);
  }
}

.select-header {
  display: flex;
  align-items: center;
  gap: calc(var(--spacing, .25rem) * 2);
  padding-inline: calc(var(--spacing, .25rem) * 3);
  padding-block: calc(var(--spacing, .25rem) * 2);
  border-bottom-style: solid;
  border-bottom-width: 1px;
  border-color: var(--color-gray-100, #f1f4f8);
}
.select-header:is(.dark *) {
  border-color: var(--color-dark-700, #1a212b);
}

.select-search {
  display: flex;
  flex: 1;
  align-items: center;
  gap: calc(var(--spacing, .25rem) * 2);
}

.select-search-input {
  flex: 1;
  background-color: #0000;
  font-size: var(--text-sm, .875rem);
  line-height: var(--text-sm--line-height, 1.25rem);
  color: var(--color-gray-900, #1e232b);
}
.select-search-input:is(.dark *) {
  color: var(--color-text-primary);
}
.select-search-input::placeholder {
  color: var(--ink-placeholder);
}
.select-search-input:focus {
  outline-style: none;
}
@media (forced-colors: active) {
  .select-search-input:focus {
    outline-offset: 2px;
    outline: 2px solid #0000;
  }
}

.batch-test-btn {
  flex-shrink: 0;
  border-radius: var(--radius-lg, .5rem);
  padding: calc(var(--spacing, .25rem) * 1.5);
  color: var(--color-gray-500, #697179);
}
@media (hover: hover) {
  .batch-test-btn:hover {
    color: var(--color-emerald-600, oklch(62.7% .176 149.2));
  }
  .batch-test-btn:is(.dark *):hover {
    color: var(--color-emerald-400, oklch(79.2% .196 151.7));
  }
  .batch-test-btn:hover {
    background-color: var(--color-emerald-50, oklch(98.2% .018 155.8));
  }
  .batch-test-btn:is(.dark *):hover {
    background-color: #17532e33;
  }
  @supports (color: color-mix(in lab, red, red)) {
    .batch-test-btn:is(.dark *):hover {
      background-color: color-mix(in oklab, var(--color-emerald-900, oklch(39.3% .087 152.5)) 20%, transparent);
    }
  }
}
.batch-test-btn {
  transition-property: color, background-color, border-color, outline-color, text-decoration-color, fill, stroke, --tw-gradient-from, --tw-gradient-via, --tw-gradient-to;
  transition-timing-function: var(--default-transition-timing-function, cubic-bezier(.4, 0, .2, 1));
  transition-duration: var(--default-transition-duration, .15s);
}
.batch-test-btn:disabled {
  cursor: not-allowed;
  opacity: .5;
}

.select-options {
  max-height: calc(var(--spacing, .25rem) * 60);
  overflow-y: auto;
  padding-block: var(--spacing, .25rem);
}

.select-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(var(--spacing, .25rem) * 2);
  padding-inline: calc(var(--spacing, .25rem) * 4);
  padding-block: calc(var(--spacing, .25rem) * 2.5);
  font-size: var(--text-sm, .875rem);
  line-height: var(--text-sm--line-height, 1.25rem);
  color: var(--color-gray-700, #3f474f);
  cursor: pointer;
  transition-property: color, background-color, border-color, outline-color, text-decoration-color, fill, stroke, --tw-gradient-from, --tw-gradient-via, --tw-gradient-to;
  transition-timing-function: var(--default-transition-timing-function, cubic-bezier(.4, 0, .2, 1));
  transition-duration: .15s;
}
.select-option:is(.dark *) {
  color: var(--color-gray-300, #d0d6dc);
}
@media (hover: hover) {
  .select-option:hover {
    background-color: var(--color-gray-50, #f7fafd);
  }
  .select-option:is(.dark *):hover {
    background-color: var(--color-dark-700, #1a212b);
  }
}

.select-option-selected {
  background-color: var(--color-primary-50, oklch(97% .014 254.6));
  color: var(--color-primary-700, oklch(48.8% .224 264.4));
}
.select-option-selected:is(.dark *) {
  background-color: #1f3b8833;
  color: var(--color-primary-300, oklch(80.9% .099 251.8));
}
@supports (color: color-mix(in lab, red, red)) {
  .select-option-selected:is(.dark *) {
    background-color: color-mix(in oklab, var(--color-primary-900, oklch(37.9% .134 265.5)) 20%, transparent);
  }
}

.select-option-label {
  overflow-wrap: anywhere;
}

.select-empty {
  padding-inline: calc(var(--spacing, .25rem) * 4);
  padding-block: calc(var(--spacing, .25rem) * 8);
  text-align: center;
  font-size: var(--text-sm, .875rem);
  line-height: var(--text-sm--line-height, 1.25rem);
  color: var(--color-gray-500, #697179);
}
.select-empty:is(.dark *) {
  color: var(--color-dark-400, #889099);
}

/* Round 18: the account count's and the test result's tracks, right-aligned, the same on every option. */
.proxy-count {
  flex: none;
  min-width: 32px;
  text-align: right;
}
.proxy-test {
  flex: none;
  width: 84px;
  text-align: right;
}

.proxy-test > span {
  max-width: 100%;
  flex-wrap: wrap;
}

.test-btn {
  flex-shrink: 0;
  border-radius: .25rem;
  padding: var(--spacing, .25rem);
  color: var(--color-gray-400, #989fa7);
}
@media (hover: hover) {
  .test-btn:hover {
    color: var(--color-emerald-600, oklch(62.7% .176 149.2));
  }
  .test-btn:is(.dark *):hover {
    color: var(--color-emerald-400, oklch(79.2% .196 151.7));
  }
  .test-btn:hover {
    background-color: var(--color-emerald-50, oklch(98.2% .018 155.8));
  }
  .test-btn:is(.dark *):hover {
    background-color: #17532e33;
  }
  @supports (color: color-mix(in lab, red, red)) {
    .test-btn:is(.dark *):hover {
      background-color: color-mix(in oklab, var(--color-emerald-900, oklch(39.3% .087 152.5)) 20%, transparent);
    }
  }
}
.test-btn {
  transition-property: color, background-color, border-color, outline-color, text-decoration-color, fill, stroke, --tw-gradient-from, --tw-gradient-via, --tw-gradient-to;
  transition-timing-function: var(--default-transition-timing-function, cubic-bezier(.4, 0, .2, 1));
  transition-duration: var(--default-transition-duration, .15s);
}
.test-btn:disabled {
  cursor: not-allowed;
  opacity: .5;
}

/* Dropdown animation */
.select-dropdown-enter-active,
.select-dropdown-leave-active {
  transition: all 0.2s ease;
}

.select-dropdown-enter-from,
.select-dropdown-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}
</style>

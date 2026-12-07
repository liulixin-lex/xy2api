<template>
  <div ref="rootRef" class="relative">
    <button
      ref="triggerRef"
      type="button"
      class="tools-btn table-toolbar__icon"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-label="t('admin.accounts.moreActions')"
      v-tip="open ? '' : t('admin.accounts.moreActions')"
      data-test="account-tools"
      @click="toggle"
    >
      <Icon name="more" size="sm" class="tools-btn__icon-narrow" />
      <span class="tools-btn__label">{{ t('admin.accounts.moreActions') }}</span>
      <Icon name="chevronDown" size="xs" class="tools-btn__label" />
    </button>
    <Teleport to="body">
      <div
        v-if="open"
        ref="menuRef"
        class="fixed overflow-hidden rounded-popover border border-line-popover bg-surface-popover shadow-dropdown"
        :style="[panelStyle, { zIndex: layer.zIndex.value }]"
        @click.stop
      >
        <div class="menu overflow-y-auto p-1.5" :style="{ maxHeight: `${position.maxHeight}px` }" role="menu">
          <template v-if="canManage">
            <button role="menuitem" type="button" class="account-tools-menu-item menu__item" data-test="tools-bulk-edit-filtered" @click="pick('bulk-edit-filtered')">
              <Icon name="edit" size="sm" class="menu__icon" />
              <span class="tools-item__text">{{ t('admin.accounts.bulkEdit.submit') }}</span>
            </button>
            <div class="menu__sep" role="separator"></div>
          </template>
          <!-- 数据导入、导出与 CRS 同步只对超级管理员开放 -->
          <template v-if="isSuperAdmin">
            <div class="tools-k">{{ t('admin.accounts.dataActions') }}</div>
            <button role="menuitem" type="button" class="account-tools-menu-item menu__item" @click="pick('sync-crs')">
              <Icon name="sync" size="sm" class="menu__icon" />
              <span class="tools-item__text">{{ t('admin.accounts.syncFromCrs') }}</span>
            </button>
            <button role="menuitem" type="button" class="account-tools-menu-item menu__item" @click="pick('import')">
              <Icon name="upload" size="sm" class="menu__icon" />
              <span class="tools-item__text">{{ t('admin.accounts.dataImport') }}</span>
            </button>
            <button role="menuitem" v-if="isAdmin" data-test="openai-login-import" type="button" class="account-tools-menu-item menu__item" @click="pick('openai-login')">
              <Icon name="shield" size="sm" class="menu__icon" />
              <span class="tools-item__text">{{ t('admin.accounts.openaiTotp.loginTitle') }}</span>
            </button>
            <button role="menuitem" type="button" class="account-tools-menu-item menu__item" @click="pick('export')">
              <Icon name="download" size="sm" class="menu__icon" />
              <span class="tools-item__text">{{ selectedCount ? t('admin.accounts.dataExportSelected') : t('admin.accounts.dataExport') }}</span>
              <span v-if="selectedCount" class="menu__meta">
                {{ t('admin.accounts.selectedCount', { count: selectedCount }) }}
              </span>
            </button>
            <div class="menu__sep" role="separator"></div>
          </template>
          <div class="tools-k">{{ t('admin.accounts.toolActions') }}</div>
          <button role="menuitem" type="button" class="account-tools-menu-item menu__item" @click="pick('error-passthrough')">
            <Icon name="shield" size="sm" class="menu__icon" />
            <span class="tools-item__text">{{ t('admin.errorPassthrough.title') }}</span>
          </button>
          <button role="menuitem" type="button" class="account-tools-menu-item menu__item" @click="pick('tls-profiles')">
            <Icon name="lock" size="sm" class="menu__icon" />
            <span class="tools-item__text">{{ t('admin.tlsFingerprintProfiles.title') }}</span>
          </button>
          <button role="menuitem" type="button" class="account-tools-menu-item menu__item" @click="pick('upstream-fingerprints')">
            <Icon name="search" size="sm" class="menu__icon" />
            <span class="tools-item__text">{{ t('admin.accounts.upstreamFingerprint.title') }}</span>
          </button>
          <!-- A phone has its own "Columns" button in the toolbar's info row. -->
          <template v-if="showColumns">
            <div class="menu__sep" role="separator"></div>
            <div class="tools-k">{{ t('admin.accounts.viewColumns') }}</div>
            <AccountColumnSettings
              :columns="columns"
              :is-visible="isVisible"
              :columns-customized="columnsCustomized"
              :order-customized="orderCustomized"
              @toggle="emit('toggle-column', $event)"
              @reorder="emit('reorder-columns', $event)"
              @reset="emit('reset-columns')"
              @reset-order="emit('reset-column-order')"
            />
          </template>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
/** The accounts toolbar's "more actions" menu: bulk edit by filter, data actions, tools and the column settings. */
import { computed, reactive, ref } from 'vue'
import { useEventListener } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/icons/Icon.vue'
import AccountColumnSettings from '@/components/admin/account/AccountColumnSettings.vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { getFloatingPanelPosition } from '@/utils/floatingPanel'
import { vTip } from '@/utils/tip'

export type AccountToolAction = 'bulk-edit-filtered' | 'sync-crs' | 'import' | 'openai-login' | 'export' | 'error-passthrough' | 'tls-profiles' | 'upstream-fingerprints'

withDefaults(defineProps<{
  canManage: boolean
  isSuperAdmin: boolean
  isAdmin?: boolean
  selectedCount: number
  columns: Array<{ key: string; label: string }>
  isVisible: (key: string) => boolean
  columnsCustomized: boolean
  orderCustomized: boolean
  /** The column settings at the menu's end (false on a phone, which has its own "Columns" button). */
  showColumns?: boolean
}>(), { showColumns: true })
const emit = defineEmits<{
  action: [action: AccountToolAction]
  'toggle-column': [key: string]
  'reorder-columns': [keys: string[]]
  'reset-columns': []
  'reset-column-order': []
}>()
const { t } = useI18n()

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLElement | null>(null)
const menuRef = ref<HTMLElement | null>(null)
// A sub-layer of the overlay stack: while open, Escape closes it first, and a dialog opening above closes it.
const layer = useOverlayLayer(() => open.value, { root: menuRef, modal: false, floor: 9999, onEscape: () => { open.value = false } })
const position = reactive({ top: null as number | null, bottom: null as number | null, left: 16, width: 320, maxHeight: 0 })
const panelStyle = computed(() => ({
  top: position.top == null ? 'auto' : `${position.top}px`,
  bottom: position.bottom == null ? 'auto' : `${position.bottom}px`,
  left: `${position.left}px`,
  width: `${position.width}px`
}))
const place = () => {
  const trigger = triggerRef.value
  if (!trigger) return
  Object.assign(position, getFloatingPanelPosition(trigger.getBoundingClientRect(), document.documentElement.clientWidth || window.innerWidth, window.innerHeight))
}
const toggle = () => {
  if (!open.value) place()
  open.value = !open.value
}
const pick = (action: AccountToolAction) => {
  open.value = false
  emit('action', action)
}

useEventListener(document, 'click', (event: MouseEvent) => {
  if (open.value && rootRef.value && !rootRef.value.contains(event.target as Node)) open.value = false
})
useEventListener(window, 'resize', () => { if (open.value) place() })
useEventListener(window, 'scroll', () => { if (open.value) place() }, true)

defineExpose({ close: () => { open.value = false } })
</script>

<style scoped>
@reference "../../../../style.css";

.tools-btn {
  display: inline-flex;
  height: var(--control-height);
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  border: 1px solid var(--color-line-control);
  border-radius: var(--radius-md);
  background: var(--color-bg-control);
  color: var(--color-text-primary);
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
}
@media (hover: hover) {
  .tools-btn:hover {
    background: var(--color-bg-control-hover);
  }
}
.tools-btn:focus-visible {
  outline: 2px solid theme('colors.primary.500');
  outline-offset: 2px;
}
.tools-btn__icon-narrow {
  display: none;
}
/* The menu (kit .menu): plain rows with an ink icon, no coloured blocks; a group's name in small ink above it. */
.tools-k {
  padding: 8px 10px 4px;
  color: var(--ink-3);
  font-size: var(--fs-micro);
  font-weight: var(--fw-medium);
}
.tools-item__text {
  flex: 1;
  text-align: left;
}
/* Below 1280px the button keeps only its icon (a secondary action, 7o-3); below 1024px TableToolbar makes it its 40px
   square (table-toolbar__icon). */
@media (max-width: 1279px) {
  .tools-btn {
    width: var(--control-height);
    padding: 0;
    justify-content: center;
  }
  .tools-btn__label {
    display: none;
  }
  .tools-btn__icon-narrow {
    display: inline-block;
  }
}
/* Touch: a real 40px target at every width (mobile list plan). Only a touch primary pointer: a mouse, a touch screen
   beside it included, keeps the 32px control. */
@media (pointer: coarse) {
  .tools-btn {
    min-width: 40px;
    min-height: 40px;
  }
}
</style>

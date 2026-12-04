<template>
  <UiPopover
    :open="show && !!anchor"
    :anchor="anchor"
    placement="bottom-end"
    role="menu"
    :aria-label="account?.name"
    :min-width="208"
    :top-inset="65"
    panel-class="pop--menu action-menu-content overscroll-contain"
    @update:open="emit('close')"
  >
    <div v-if="account" class="menu">
      <!-- A phone has only "⋯" in the row: editing comes first here (mobile list plan). -->
      <template v-if="withEdit && canManage">
        <button role="menuitem" :class="ITEM" data-test="menu-edit" @click="$emit('edit', account); $emit('close')">
          <Icon name="edit" size="sm" :class="ICON" />
          {{ t('common.edit') }}
        </button>
        <div :class="DIVIDER"></div>
      </template>
      <!-- 恢复状态只在恢复解得了某个状态时出现，排第一；其后检测与查看 → 账号操作 → 删除。文字统一中性色，图标统一灰色 -->
      <template v-if="canManage && recoverable">
        <button role="menuitem"
          :class="[ITEM, 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50']"
          :aria-disabled="recovering || undefined"
          data-test="menu-recover-state"
          @click="onRecover"
        >
          <Icon name="sync" size="sm" :class="ICON" />
          {{ t('admin.accounts.recoverState') }}
        </button>
        <div :class="DIVIDER"></div>
      </template>
      <button role="menuitem" v-if="canManage" :class="ITEM" @click="$emit('test', account); $emit('close')">
        <Icon name="play" size="sm" :class="ICON" />
        {{ t('admin.accounts.testConnection') }}
      </button>
      <button role="menuitem" :class="ITEM" @click="$emit('schedule', account); $emit('close')">
        <Icon name="clock" size="sm" :class="ICON" />
        {{ t('admin.scheduledTests.schedule') }}
      </button>
      <button role="menuitem" v-if="canManage && account.platform === 'openai'" :class="ITEM" @click="$emit('iq-run', account); $emit('close')">
        <Icon name="beaker" size="sm" :class="ICON" />
        {{ t('admin.accounts.iqRun') }}
      </button>
      <button role="menuitem" v-if="account.platform === 'openai'" :class="ITEM" @click="$emit('iq-records', account); $emit('close')">
        <Icon name="document" size="sm" :class="ICON" />
        {{ t('admin.accounts.iqRecords') }}
      </button>
      <button role="menuitem" :class="ITEM" @click="$emit('stats', account); $emit('close')">
        <Icon name="chart" size="sm" :class="ICON" />
        {{ t('admin.accounts.viewStats') }}
      </button>
      <div v-if="hasAccountActions" :class="DIVIDER"></div>
      <!-- The groups editor from any device (spec 4.3): touch screens open the quality panel from a pill. -->
      <button role="menuitem" v-if="canPlace" :class="ITEM" data-test="menu-edit-groups" @click="$emit('edit-groups', account); $emit('close')">
        <Icon name="grid" size="sm" :class="ICON" />
        {{ t('admin.accounts.editGroups') }}
      </button>
      <button role="menuitem" v-if="canDuplicate && canPlace" :class="ITEM" @click="$emit('duplicate', account); $emit('close')">
        <Icon name="copy" size="sm" :class="ICON" />
        {{ t('admin.accounts.duplicateAccount') }}
      </button>
      <!-- 影子账号不持凭据:重授权/刷新 token 对其无效(后端拒绝),故隐藏(外审 G4)。 -->
      <template v-if="canRenewCredentials">
        <button role="menuitem" :class="ITEM" @click="$emit('reauth', account); $emit('close')">
          <Icon name="link" size="sm" :class="ICON" />
          {{ t('admin.accounts.reAuthorize') }}
        </button>
        <button role="menuitem" :class="ITEM" @click="$emit('refresh-token', account); $emit('close')">
          <Icon name="refresh" size="sm" :class="ICON" />
          {{ t('admin.accounts.refreshToken') }}
        </button>
      </template>
      <button role="menuitem" v-if="auth.isAdmin && isOpenAIOAuthParent" data-test="manage-openai-totp" :class="ITEM" @click="$emit('manage-openai-totp', account); $emit('close')">
        <Icon name="key" size="sm" :class="ICON" />
        {{ t('admin.accounts.openaiTotp.manageTitle') }}
      </button>
      <button role="menuitem" v-if="isOpenAIOAuthParent && canPlace" :class="ITEM" @click="$emit('create-spark-shadow', account); $emit('close')">
        <Icon name="sparkles" size="sm" :class="ICON" />
        {{ t('admin.accounts.createSparkShadow') }}
      </button>
      <button role="menuitem" v-if="canManage && supportsPrivacy" :class="ITEM" @click="$emit('set-privacy', account); $emit('close')">
        <Icon name="shield" size="sm" :class="ICON" />
        {{ t('admin.accounts.setPrivacy') }}
      </button>
      <button role="menuitem" v-if="canManage && hasQuotaLimit" :class="ITEM" @click="$emit('reset-quota', account); $emit('close')">
        <Icon name="dollar" size="sm" :class="ICON" />
        {{ t('admin.accounts.resetQuota') }}
      </button>
      <template v-if="canManage">
        <div :class="DIVIDER"></div>
        <button role="menuitem" :class="[ITEM, DANGER]" data-test="menu-delete" @click="$emit('delete', account); $emit('close')">
          <Icon name="trash" size="sm" class="menu__icon text-status-error-text" />
          {{ t('common.delete') }}
        </button>
      </template>
    </div>
  </UiPopover>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import UiPopover from '@/components/ui/UiPopover.vue'
import { useI18n } from 'vue-i18n'
import { Icon } from '@/components/icons'
import type { Account } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useAdminPermission } from '@/composables/useAdminPermission'

const props = defineProps<{
  show: boolean
  account: Account | null
  anchor: HTMLElement | null
  /** A recovery can clear something on this account (contract delta F1). */
  recoverable?: boolean
  /** Its recovery is still running; the item stays first but does nothing. */
  recovering?: boolean
  /** The row shows only "⋯" (a phone): the menu starts with "edit". */
  withEdit?: boolean
}>()
const emit = defineEmits(['edit', 'iq-run', 'iq-records', 'close', 'test', 'stats', 'schedule', 'edit-groups', 'duplicate', 'reauth', 'refresh-token', 'recover-state', 'reset-quota', 'set-privacy', 'create-spark-shadow', 'manage-openai-totp', 'delete'])
const { t } = useI18n()
const auth = useAuthStore()
const { canManage } = useAdminPermission('accounts')
// Account management includes group placement by duplicate and Spark shadow.
const canPlace = canManage
const ITEM = 'menu__item'
const DANGER = 'is-danger'
const ICON = 'menu__icon'
const DIVIDER = 'menu__sep'

const canDuplicate = computed(() => {
  if (!props.account || props.account.parent_account_id != null) return false
  return ['apikey', 'upstream', 'bedrock', 'service_account'].includes(props.account.type)
})
const isAntigravityOAuth = computed(() => props.account?.platform === 'antigravity' && props.account?.type === 'oauth')
const isOpenAIOAuth = computed(() => props.account?.platform === 'openai' && props.account?.type === 'oauth')
// 影子账号(链接型,持 parent_account_id)不持凭据、type 不可变,凭据/隐私类操作对其无效。
const isShadow = computed(() => props.account?.parent_account_id != null)
// A "parent" OpenAI OAuth account is one that is NOT itself a shadow (parent_account_id == null)
const isOpenAIOAuthParent = computed(() => isOpenAIOAuth.value && !isShadow.value)
const supportsPrivacy = computed(() => (isAntigravityOAuth.value || isOpenAIOAuth.value) && !isShadow.value)
const canRenewCredentials = computed(() => canManage.value && (props.account?.type === 'oauth' || props.account?.type === 'setup-token') && !isShadow.value)
const hasQuotaLimit = computed(() => {
  return (props.account?.type === 'apikey' || props.account?.type === 'bedrock') && (
    (props.account?.quota_limit ?? 0) > 0 ||
    (props.account?.quota_daily_limit ?? 0) > 0 ||
    (props.account?.quota_weekly_limit ?? 0) > 0
  )
})
// 第二组（账号操作）有任一项时才画分隔线。
// "Edit groups" shows to every manager; the other account actions add to it.
const hasAccountActions = computed(() => canPlace.value || canRenewCredentials.value || (auth.isAdmin && isOpenAIOAuthParent.value))

function onRecover() {
  if (!props.recovering) emit('recover-state', props.account)
  emit('close')
}
</script>

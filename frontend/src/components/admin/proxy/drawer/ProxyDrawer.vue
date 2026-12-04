<template>
  <UiDrawer
    :swap-key="tab"
    :open="open"
    :title="proxy?.name ?? ''"
    :width="560"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #sub>
      <span v-if="proxy" class="ld-code">{{ proxy.protocol.toUpperCase() }} · {{ proxyAddress(proxy) }}</span>
    </template>
    <template v-if="proxy" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 4" data-test="proxy-drawer-head">
        <div>
          <dt>{{ t('admin.proxies.columns.status') }}</dt>
          <dd><span class="ld-state" :class="{ 'is-quiet': proxy.status === 'active' }"><StatusDot :tone="statusTone" />{{ statusLabel }}</span></dd>
        </div>
        <div>
          <dt>{{ t('admin.proxies.columns.latency') }}</dt>
          <dd class="ld-num">
            <span v-if="proxy.latency_status === 'failed'" class="ld-err">{{ t('admin.proxies.latencyFailed') }}</span>
            <template v-else-if="typeof proxy.latency_ms === 'number'">{{ proxy.latency_ms }} ms</template>
            <template v-else>—</template>
          </dd>
        </div>
        <div>
          <dt>{{ t('admin.proxies.columns.accounts') }}</dt>
          <dd class="ld-num">{{ proxy.account_count ?? 0 }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.proxies.columns.expiry') }}</dt>
          <dd>
            <span v-if="!proxy.expires_at" class="ld-muted">{{ t('admin.proxies.neverExpires') }}</span>
            <template v-else>
              <span class="ld-num">{{ formatDate(proxy.expires_at) }}</span>
              <small :class="expiryTone">{{ expiryText }}</small>
            </template>
          </dd>
        </div>
      </dl>
    </template>
    <template #tabs>
      <UiSegmented :model-value="tab" size="sm" :options="tabOptions" :aria-label="t('admin.proxies.title')" data-test="proxy-drawer-tabs" @update:model-value="emit('update:tab', $event)" />
    </template>
    <template v-if="proxy">
      <div v-if="tab === 'overview'" data-test="proxy-drawer-overview">
        <section class="dsec">
          <div class="dsec__head"><span class="dsec__title">{{ t('admin.proxiesDesk.drawer.connection') }}</span></div>
          <dl class="ld-kv">
            <dt>{{ t('admin.proxies.columns.address') }}</dt>
            <dd>
              <span class="ld-code">{{ proxyAddress(proxy) }}</span>
              <button type="button" class="ld-op ld-op--inline" :aria-label="urlCopied ? t('common.copied') : t('admin.proxies.copyProxyUrl')" v-tip="urlCopied ? t('common.copied') : t('admin.proxies.copyProxyUrl')" @click="emit('copy', proxy)">
                <Icon :name="urlCopied ? 'check' : 'copy'" size="sm" />
              </button>
            </dd>
            <dt>{{ t('admin.proxies.columns.protocol') }}</dt>
            <dd><CategoryTag kind="proxyProtocol" :value="proxy.protocol">{{ proxy.protocol.toUpperCase() }}</CategoryTag></dd>
            <dt>{{ t('admin.proxies.columns.auth') }}</dt>
            <dd>
              <template v-if="proxy.username || proxy.password">
                <span v-if="proxy.username">{{ proxy.username }}</span>
                <span v-if="proxy.username && proxy.password" class="ld-sep">·</span>
                <span v-if="proxy.password" class="ld-code">{{ showPassword ? proxy.password : '••••••' }}</span>
                <button
                  v-if="proxy.password"
                  type="button"
                  class="ld-op ld-op--inline"
                  :aria-label="t(showPassword ? 'admin.proxiesDesk.hidePassword' : 'admin.proxiesDesk.showPassword')"
                  @click="showPassword = !showPassword"
                >
                  <Icon :name="showPassword ? 'eyeOff' : 'eye'" size="sm" />
                </button>
              </template>
              <span v-else class="ld-muted">—</span>
            </dd>
            <dt>{{ t('admin.proxies.fallbackMode') }}</dt>
            <dd>{{ fallbackText }}</dd>
          </dl>
        </section>
        <section class="dsec">
          <div class="dsec__head"><span class="dsec__title">{{ t('admin.proxiesDesk.drawer.exit') }}</span></div>
          <dl class="ld-kv">
            <dt>{{ t('admin.proxies.qualityExitIP') }}</dt>
            <dd><span v-if="proxy.ip_address" class="ld-code">{{ proxy.ip_address }}</span><span v-else class="ld-muted">—</span></dd>
            <dt>{{ t('admin.proxies.columns.location') }}</dt>
            <dd>{{ location || '—' }}</dd>
            <dt>{{ t('admin.proxies.columns.latency') }}</dt>
            <dd>
              <span v-if="proxy.latency_status === 'failed'" class="ld-err">{{ t('admin.proxies.latencyFailed') }}</span>
              <span v-else-if="typeof proxy.latency_ms === 'number'" class="ld-num">{{ proxy.latency_ms }} ms</span>
              <span v-else class="ld-muted">—</span>
              <span v-if="proxy.latency_message" class="ld-kv__note">{{ proxy.latency_message }}</span>
            </dd>
            <dt>{{ t('admin.proxiesDesk.drawer.quality') }}</dt>
            <dd>
              <template v-if="typeof proxy.quality_checked === 'number'">
                <span class="ld-num">{{ t('admin.proxies.qualityInline', { grade: proxy.quality_grade || '-', score: proxy.quality_score ?? '-' }) }}</span>
                <span class="ld-sep">·</span>
                <span :class="qualityTone">{{ qualityLabel }}</span>
                <span v-if="proxy.quality_summary" class="ld-kv__note">{{ proxy.quality_summary }}</span>
              </template>
              <span v-else class="ld-muted">—</span>
            </dd>
          </dl>
        </section>
        <section class="dsec">
          <dl class="ld-kv">
            <dt>{{ t('admin.proxies.columns.createdAt') }}</dt>
            <dd class="ld-num">{{ formatDateTime(proxy.created_at) }}</dd>
            <dt>{{ t('admin.proxiesDesk.drawer.updatedAt') }}</dt>
            <dd class="ld-num">{{ formatDateTime(proxy.updated_at) || '—' }}</dd>
          </dl>
        </section>
        <div v-if="canManage" class="ld-dacts">
          <button type="button" class="btn btn--secondary btn--sm" :disabled="testing" data-test="drawer-test" @click="emit('test', proxy)">
            <Icon name="play" size="sm" :class="{ 'animate-pulse': testing }" />{{ t('admin.proxies.testConnection') }}
          </button>
          <button type="button" class="btn btn--secondary btn--sm" :disabled="checking" data-test="drawer-quality" @click="emit('quality', proxy)">
            <Icon name="shield" size="sm" :class="{ 'animate-pulse': checking }" />{{ t('admin.proxies.qualityCheck') }}
          </button>
          <button type="button" class="btn btn--ghost btn--sm" data-test="drawer-full-edit" @click="emit('full-edit', proxy)">
            <Icon name="edit" size="sm" />{{ t('admin.proxiesDesk.drawer.fullEdit') }}
          </button>
        </div>
      </div>
      <div v-else-if="tab === 'accounts'" class="dsec" data-test="proxy-drawer-accounts">
        <p v-if="accountsLoading" class="ld-dempty">{{ t('common.loading') }}</p>
        <p v-else-if="accountsError" class="ld-dempty ld-err">{{ accountsError }}</p>
        <p v-else-if="!accounts.length" class="ld-dempty">{{ t('admin.proxies.accountsEmpty') }}</p>
        <ul v-else class="ld-list">
          <li v-for="account in accounts" :key="account.id" class="ld-list__row">
            <span class="ld-c">
              <span class="ld-c__p ld-c__p--strong">{{ account.name }}</span>
              <span v-if="account.notes" class="ld-c__s">{{ account.notes }}</span>
            </span>
            <PlatformTypeBadge :platform="account.platform" :type="account.type" />
          </li>
        </ul>
      </div>
      <ProxyDrawerEdit
        v-else
        :key="`e${proxy.id}`"
        :proxy="proxy"
        :can-manage="canManage"
        @saved="emit('saved', $event)"
        @full-edit="emit('full-edit', proxy)"
      />
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * A proxy's drawer (batch 3 page guide §1): the row opens it, previous / next (K / J) walk the page's rows. The head
 * reads the status, the latency, the accounts and the expiry; three tabs: the overview (connection, exit and quality,
 * with test / quality check / full edit), the accounts using it (read when the tab opens) and a quick edit (name,
 * status, expiry).
 */
import { proxyAddress } from '@/components/admin/proxy/proxyAddress'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import StatusDot, { type StatusDotTone } from '@/components/common/StatusDot.vue'
import PlatformTypeBadge from '@/components/common/PlatformTypeBadge.vue'
import Icon from '@/components/icons/Icon.vue'
import { vTip } from '@/utils/tip'
import CategoryTag from '@/components/common/CategoryTag.vue'
import { adminAPI } from '@/api/admin'
import { extractApiErrorMessage } from '@/utils/apiError'
import { formatListDateTime } from '@/utils/format'
import { daysUntil, EXPIRY_DANGER_DAYS, EXPIRY_WARN_DAYS, proxyExpiryLabelKey } from '@/utils/proxyExpiry'
import type { Proxy, ProxyAccountSummary } from '@/types'
import ProxyDrawerEdit from './ProxyDrawerEdit.vue'

export type ProxyDrawerTab = 'overview' | 'accounts' | 'edit'

const props = withDefaults(
  defineProps<{
    open: boolean
    tab: ProxyDrawerTab
    proxy: Proxy | null
    /** The page's rows, for previous / next */
    ids: number[]
    canManage: boolean
    /** The backup proxy's name (fallback to a proxy) */
    backupName?: string
    testing?: boolean
    checking?: boolean
    /** The proxy's URL was just copied (the button reads "copied" for a moment). */
    urlCopied?: boolean
  }>(),
  { backupName: '', testing: false, checking: false, urlCopied: false }
)
const emit = defineEmits<{
  'update:open': [value: boolean]
  'update:tab': [value: ProxyDrawerTab]
  navigate: [id: number]
  test: [proxy: Proxy]
  quality: [proxy: Proxy]
  copy: [proxy: Proxy]
  'full-edit': [proxy: Proxy]
  saved: [proxy: Proxy]
}>()
const { t } = useI18n()

const index = computed(() => (props.proxy ? props.ids.indexOf(props.proxy.id) : -1))
const go = (step: number) => {
  const id = props.ids[index.value + step]
  if (id !== undefined) emit('navigate', id)
}
const tabOptions = computed(() => [
  { value: 'overview' as const, label: t('admin.proxiesDesk.drawer.tabs.overview') },
  { value: 'accounts' as const, label: t('admin.proxiesDesk.drawer.tabs.accounts') },
  ...(props.canManage ? [{ value: 'edit' as const, label: t('admin.proxiesDesk.drawer.tabs.edit') }] : [])
])

const showPassword = ref(false)
watch(() => props.proxy?.id, () => (showPassword.value = false))

const statusTone = computed<StatusDotTone>(() => (props.proxy?.status === 'active' ? 'ok' : props.proxy?.status === 'expired' ? 'error' : 'off'))
const statusLabel = computed(() => (props.proxy?.status === 'expired' ? t('admin.proxies.expired') : t(`admin.accounts.status.${props.proxy?.status ?? 'inactive'}`)))
const formatDate = (value: string) => formatListDateTime(value, { seconds: false })
const formatDateTime = (value?: string | null) => (value ? formatListDateTime(value) : '')
const expiryText = computed(() => {
  if (!props.proxy) return ''
  const { key, params } = proxyExpiryLabelKey(props.proxy.expires_at, props.proxy.status)
  return params ? t(key, params) : t(key)
})
const expiryTone = computed(() => {
  const proxy = props.proxy
  if (!proxy?.expires_at) return 'ld-muted'
  if (proxy.status === 'expired') return 'ld-err'
  const days = daysUntil(proxy.expires_at)
  return days <= EXPIRY_DANGER_DAYS ? 'ld-err' : days <= EXPIRY_WARN_DAYS ? 'ld-warn' : 'ld-muted'
})
const location = computed(() => [props.proxy?.country, props.proxy?.region, props.proxy?.city].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join(' · '))
const fallbackText = computed(() => {
  const mode = props.proxy?.fallback_mode ?? 'none'
  if (mode === 'direct') return t('admin.proxies.fallbackDirect')
  if (mode === 'proxy') return props.backupName ? `${t('admin.proxies.fallbackProxy')} · ${props.backupName}` : t('admin.proxies.fallbackProxy')
  return t('admin.proxies.fallbackNone')
})
const qualityTone = computed(() => {
  const status = props.proxy?.quality_status
  return status === 'healthy' ? 'ld-ok' : status === 'warn' ? 'ld-warn' : 'ld-err'
})
const qualityLabel = computed(() => {
  const status = props.proxy?.quality_status
  if (status === 'healthy') return t('admin.proxies.qualityStatusHealthy')
  if (status === 'warn') return t('admin.proxies.qualityStatusWarn')
  if (status === 'challenge') return t('admin.proxies.qualityStatusChallenge')
  return t('admin.proxies.qualityStatusFail')
})

// The accounts tab: read when it opens, again for another proxy.
const accounts = ref<ProxyAccountSummary[]>([])
const accountsLoading = ref(false)
const accountsError = ref('')
let accountsFor = 0
const loadAccounts = async (id: number) => {
  accountsFor = id
  accountsLoading.value = true
  accountsError.value = ''
  try {
    const rows = await adminAPI.proxies.getProxyAccounts(id)
    if (accountsFor === id) accounts.value = rows
  } catch (error) {
    if (accountsFor === id) accountsError.value = extractApiErrorMessage(error, t('admin.proxies.accountsFailed'))
  } finally {
    if (accountsFor === id) accountsLoading.value = false
  }
}
watch(
  () => [props.open, props.tab, props.proxy?.id] as const,
  ([open, tab, id]) => {
    if (open && tab === 'accounts' && id && id !== accountsFor) void loadAccounts(id)
    if (!open) accountsFor = 0
  },
  { immediate: true }
)
</script>

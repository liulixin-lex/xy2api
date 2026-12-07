<template>
  <BaseDialog :show="true" :title="t('admin.accounts.upstreamFingerprint.title')" width="wide" @close="emit('close')">
    <p v-if="error" role="alert" class="text-sm text-danger">{{ error }}</p>
    <p v-if="loading" role="status" class="text-sm text-fg-secondary">{{ t('admin.accounts.upstreamFingerprint.checking') }}</p>
    <template v-if="inventory">
      <div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg-secondary">
        <span>{{ t('admin.accounts.upstreamFingerprint.authorized', { count: inventory.hosts.length }) }}</span>
        <span v-if="!inventory.enabled">{{ t('admin.accounts.upstreamFingerprint.disabled') }}</span>
      </div>
      <p v-if="inventory.hosts.length === 0" class="text-sm text-fg-secondary">
        {{ t('admin.accounts.upstreamFingerprint.empty') }}
      </p>
      <ul v-else class="divide-y divide-line-default">
        <li v-for="(row, index) in inventory.hosts" :key="row.host ?? index" class="space-y-1 py-3">
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <strong v-if="row.host" class="wrap-anywhere text-sm text-fg-primary">{{ row.host }}</strong>
            <span v-if="!row.probe_status" class="text-sm text-fg-secondary">
              {{ row.snapshot ? t(`admin.accounts.upstreamFingerprint.family.${row.snapshot.family}`) : t('admin.accounts.upstreamFingerprint.notChecked') }}
            </span>
            <span v-if="row.snapshot?.version" class="font-mono text-sm">{{ row.snapshot.version }}</span>
          </div>
          <div class="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-secondary">
            <span v-if="row.account_ids?.length">{{ row.account_ids.map(id => '#' + id).join(', ') }}</span>
            <time v-if="row.snapshot" :datetime="row.snapshot.checked_at">{{ new Date(row.snapshot.checked_at).toLocaleString() }}</time>
            <span v-if="row.probe_status === 'invalid_hostname'">{{ t('admin.accounts.upstreamFingerprint.invalidHostname') }}</span>
            <span v-if="row.snapshot?.probe_status === 'proxy_configured'">{{ t('admin.accounts.upstreamFingerprint.proxyConfigured') }}</span>
            <span v-if="row.snapshot?.history_range">{{ t(`admin.accounts.upstreamFingerprint.range.${row.snapshot.history_range}`) }}</span>
          </div>
          <div v-if="row.snapshot?.features?.length" class="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-fg-secondary">
            <span v-for="feature in row.snapshot.features" :key="feature">{{ feature }}</span>
          </div>
        </li>
      </ul>
    </template>
    <p v-if="queued" class="mt-3 text-sm text-fg-secondary" role="status">{{ t('admin.accounts.upstreamFingerprint.queued') }}</p>
    <template #footer>
      <div class="flex flex-wrap justify-end gap-2">
        <button type="button" class="btn btn-secondary" :disabled="loading" @click="load">{{ t('admin.accounts.upstreamFingerprint.reload') }}</button>
        <button v-if="canRefresh" type="button" class="btn btn-primary" :disabled="!inventory?.enabled || queuing || inventory.hosts.length === 0" @click="queue">
          {{ t('admin.accounts.upstreamFingerprint.queue') }}
        </button>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { getUpstreamFingerprints, refreshUpstreamFingerprints, type UpstreamFingerprintInventory } from '@/api/admin/accounts'
import BaseDialog from '@/components/common/BaseDialog.vue'

defineProps<{ canRefresh: boolean }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const inventory = ref<UpstreamFingerprintInventory>()
const error = ref('')
const loading = ref(false)
const queuing = ref(false)
const queued = ref(false)
const controller = new AbortController()

async function load() {
  error.value = ''
  loading.value = true
  try {
    inventory.value = await getUpstreamFingerprints(controller.signal)
  } catch {
    if (!controller.signal.aborted) error.value = t('admin.accounts.upstreamFingerprint.loadFailed')
  } finally {
    loading.value = false
  }
}

async function queue() {
  error.value = ''
  queued.value = false
  queuing.value = true
  try {
    await refreshUpstreamFingerprints()
    queued.value = true
  } catch {
    error.value = t('admin.accounts.upstreamFingerprint.queueFailed')
  } finally {
    queuing.value = false
  }
}

onMounted(load)
onUnmounted(() => controller.abort())
</script>

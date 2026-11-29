<template>
  <section class="dsec" data-test="user-drawer-keys">
    <div class="dsec__head">
      <span class="dsec__title">{{ t('admin.users.apiKeys') }}</span>
      <span class="dsec__read num">{{ loading ? '' : total.toLocaleString() }}</span>
    </div>
    <p v-if="loading" class="ld-dempty">{{ t('common.loading') }}</p>
    <p v-else-if="error" class="ld-dempty">{{ error }}</p>
    <p v-else-if="!keys.length" class="ld-dempty">{{ t('admin.users.noApiKeys') }}</p>
    <ul v-else class="uk-list">
      <li v-for="key in keys" :key="key.id" class="uk-row">
        <div class="ld-c">
          <span class="ld-c__p ld-c__p--strong">{{ key.name }}</span>
          <span class="ld-c__s">{{ key.group?.name ?? t('admin.users.none') }}<span class="ld-sep">·</span><span class="num">{{ key.last_used_at ? formatListDateTime(key.last_used_at) : t('admin.usersDesk.drawer.neverUsed') }}</span></span>
        </div>
        <div class="ld-c ld-c--end">
          <span class="ld-state" :class="{ 'is-quiet': key.status === 'active' }">
            <StatusDot :tone="key.status === 'active' ? 'ok' : key.status === 'quota_exhausted' ? 'back' : 'off'" />{{ t(`admin.usersDesk.keyStatus.${key.status}`) }}
          </span>
          <span class="ld-c__s num">{{ key.quota ? `$${key.quota_used.toFixed(2)} / $${key.quota.toFixed(2)}` : `$${key.quota_used.toFixed(2)}` }}</span>
        </div>
      </li>
    </ul>
    <p v-if="moreError" class="ld-dempty">{{ moreError }}</p>
    <div class="uk-acts">
      <button v-if="hasMore" type="button" class="btn btn--secondary btn--sm" :disabled="loadingMore" data-test="drawer-keys-more" @click="loadMore">
        {{ loadingMore ? t('common.loading') : t('admin.ops.board.loadMore') }}
      </button>
      <button type="button" class="btn btn--secondary btn--sm" data-test="drawer-manage-keys" @click="emit('manage')">{{ t('admin.usersDesk.drawer.manageKeys') }}</button>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * The user drawer's API keys: each key's name, group, last use, status and quota (GET /admin/users/{id}/api-keys);
 * changing a key's group stays in the keys dialog ("管理密钥"). The count is the server's total; the list reads a
 * page at a time, the next page added below ("加载更多").
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI } from '@/api/admin'
import StatusDot from '@/components/common/StatusDot.vue'
import type { ApiKey } from '@/types'
import { extractApiErrorMessage } from '@/utils/apiError'
import { formatListDateTime } from '@/utils/format'

const props = defineProps<{ userId: number }>()
const emit = defineEmits<{ manage: [] }>()
const { t } = useI18n()

const PAGE_SIZE = 20
const keys = ref<ApiKey[]>([])
const total = ref(0)
const page = ref(0)
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')
const moreError = ref('')
const hasMore = computed(() => !loading.value && !error.value && keys.value.length < total.value)

const readPage = async (next: number) => {
  const res = await adminAPI.users.getUserApiKeys(props.userId, { page: next, page_size: PAGE_SIZE })
  const items = res.items ?? []
  const seen = new Set(keys.value.map((key) => key.id))
  keys.value = next === 1 ? items : [...keys.value, ...items.filter((key) => !seen.has(key.id))]
  total.value = Math.max(res.total ?? 0, keys.value.length)
  page.value = next
}
onMounted(async () => {
  try {
    await readPage(1)
  } catch (err) {
    error.value = extractApiErrorMessage(err, t('admin.users.failedToLoadApiKeys'))
  } finally {
    loading.value = false
  }
})
const loadMore = async () => {
  if (loadingMore.value) return
  loadingMore.value = true
  moreError.value = ''
  try {
    await readPage(page.value + 1)
  } catch (err) {
    moreError.value = extractApiErrorMessage(err, t('admin.users.failedToLoadApiKeys'))
  } finally {
    loadingMore.value = false
  }
}
</script>

<style scoped>
.uk-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.uk-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  min-height: 52px;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs-small);
}
.uk-row:last-child {
  border-bottom: 0;
}
.uk-acts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 12px 0 6px;
}
</style>

<template>
  <UiDrawer
    :open="open"
    :width="560"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #title>
      <span class="ad-code" data-test="audit-drawer-title"><template v-for="(piece, i) in breakPoints(log?.action)" :key="i">{{ piece }}<wbr /></template></span>
    </template>
    <template #sub>
      <span v-if="log" class="ld-num ld-muted">{{ formatDateTime(log.created_at) }}</span>
    </template>
    <template v-if="log" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 4" data-test="audit-drawer-head">
        <div>
          <dt>{{ t('admin.audit.columns.result') }}</dt>
          <dd>
            <span class="ld-state" :class="{ 'is-quiet': log.status_code < 400 }">
              <StatusDot :tone="statusTone(log.status_code)" />{{ resultText(log.status_code) }}
            </span>
            <small class="ld-num">{{ log.status_code }}</small>
          </dd>
        </div>
        <div>
          <dt>{{ t('admin.audit.detail.latency') }}</dt>
          <dd class="ld-num">{{ log.latency_ms }} ms</dd>
        </div>
        <div>
          <dt>{{ t('admin.audit.filters.method') }}</dt>
          <dd class="ad-code cat-ink" :data-cat="httpMethodTone(log.method)">{{ log.method }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.audit.columns.clientIp') }}</dt>
          <dd class="ad-code ad-wrap">{{ log.client_ip || '—' }}</dd>
        </div>
      </dl>
    </template>

    <div v-if="log" class="ad-body" data-test="audit-drawer-body">
      <section class="dsec">
        <header class="dsec__head"><h3 class="dsec__title">{{ t('admin.auditDesk.drawer.request') }}</h3></header>
        <dl class="ld-kv">
          <dt>{{ t('admin.auditDesk.drawer.path') }}</dt>
          <dd class="ad-code ad-wrap"><template v-for="(piece, i) in breakPoints(log.path)" :key="i">{{ piece }}<wbr /></template></dd>
          <dt>{{ t('admin.audit.detail.requestId') }}</dt>
          <dd class="ad-code ad-wrap">{{ log.request_id || '—' }}</dd>
          <dt>{{ t('admin.audit.detail.userAgent') }}</dt>
          <dd class="ad-code ad-wrap">{{ full?.user_agent || log.user_agent || '—' }}</dd>
        </dl>
      </section>
      <section class="dsec">
        <header class="dsec__head"><h3 class="dsec__title">{{ t('admin.auditDesk.drawer.actor') }}</h3></header>
        <dl class="ld-kv">
          <dt>{{ t('admin.audit.filters.actorEmail') }}</dt>
          <dd class="ad-wrap">{{ log.actor_email || '—' }}</dd>
          <dt>{{ t('admin.audit.detail.actorRole') }}</dt>
          <dd>{{ log.actor_role || '—' }}</dd>
          <dt>{{ t('admin.audit.filters.authMethod') }}</dt>
          <dd>{{ authLabel(log.auth_method) || '—' }}</dd>
          <dt>{{ t('admin.audit.detail.credential') }}</dt>
          <dd class="ad-code ad-wrap">{{ (full ?? log).credential_masked || '—' }}</dd>
        </dl>
      </section>
      <section v-if="loading" class="dsec">
        <p class="ld-dempty">{{ t('common.loading') }}</p>
      </section>
      <template v-else-if="full">
        <section v-if="full.request_body" class="dsec">
          <header class="dsec__head"><h3 class="dsec__title">{{ t('admin.audit.detail.requestBody') }}</h3></header>
          <pre class="ad-pre" data-test="audit-drawer-body-json">{{ prettyBody(full.request_body) }}</pre>
        </section>
        <section v-if="full.extra && Object.keys(full.extra).length" class="dsec">
          <header class="dsec__head"><h3 class="dsec__title">{{ t('admin.audit.detail.extra') }}</h3></header>
          <pre class="ad-pre">{{ JSON.stringify(full.extra, null, 2) }}</pre>
        </section>
      </template>
      <p v-else-if="failed" class="ad-fail" role="alert">{{ failed }}</p>
    </div>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * One audit record in the drawer (batch 3 page guide §1, in place of the old detail dialog): opened from a row, it
 * keeps that row marked; previous / next (K / J) walk the page's rows. The head reads the result, the latency, the
 * method and the client address; then the request (path, request id, user agent), the actor (address, role, how it
 * signed in, the masked credential), and, read from the record's own endpoint, the redacted body and the extra data.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { adminAPI, type AuditLog } from '@/api/admin'
import StatusDot from '@/components/common/StatusDot.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import { extractApiErrorMessage } from '@/utils/apiError'
import { formatDateTime } from '@/utils/format'
import { auditAuthLabel, auditResultText, auditStatusTone, breakPoints } from './auditRows'
import { httpMethodTone } from '@/components/admin/tone'
import '@/components/admin/tone.css'

const props = defineProps<{
  open: boolean
  /** The row shown (from the list) */
  log: AuditLog | null
  /** The page's row ids in their order (previous / next) */
  ids: number[]
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  navigate: [id: number]
}>()
const { t } = useI18n()

const index = computed(() => (props.log ? props.ids.indexOf(props.log.id) : -1))
const go = (step: number) => {
  const next = props.ids[index.value + step]
  if (next !== undefined) emit('navigate', next)
}

const statusTone = auditStatusTone
const resultText = (code: number) => auditResultText(code, t)
const authLabel = auditAuthLabel

/** The full record (body, extra), read once per record. */
const full = ref<AuditLog | null>(null)
const loading = ref(false)
const failed = ref('')
const cache = new Map<number, AuditLog>()
let seq = 0
watch(
  () => (props.open ? props.log?.id : undefined),
  async (id) => {
    failed.value = ''
    if (id === undefined) return
    const hit = cache.get(id)
    full.value = hit ?? null
    if (hit) return
    const mine = ++seq
    loading.value = true
    try {
      const record = await adminAPI.audit.get(id)
      cache.set(id, record)
      if (mine === seq) full.value = record
    } catch (err) {
      if (mine === seq) failed.value = extractApiErrorMessage(err, t('admin.audit.loadFailed'))
    } finally {
      if (mine === seq) loading.value = false
    }
  },
  { immediate: true }
)

function prettyBody(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2)
  } catch {
    return body
  }
}
</script>

<style scoped>
.ad-code {
  font-family: var(--tp-code, var(--font-mono));
  font-size: 0.95em;
}
.ad-wrap {
  overflow-wrap: anywhere;
}
.ad-body {
  padding-bottom: 12px;
}
.ad-pre {
  margin: 0;
  padding: 12px 14px;
  background: var(--surface-raised);
  box-shadow: inset 0 0 0 1px var(--line);
  color: var(--ink-2);
  font-family: var(--tp-code, var(--font-mono));
  font-size: var(--fs-micro);
  line-height: 18px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.ad-fail {
  margin: 0;
  padding: 14px var(--cell-pad-x);
  color: var(--err-ink);
  font-size: var(--fs-small);
}
</style>

<template>
  <BaseDialog :show="show" :title="title" width="full" :close-on-click-outside="true" @close="close">
    <div v-if="loading" class="oe-state">{{ t('admin.ops.errorDetail.loading') }}</div>
    <div v-else-if="!detail" class="oe-state">{{ emptyText }}</div>

    <!-- Batch 3: the facts as one key-value grid on hairlines (no grey tiles), the status codes as dots and numbers,
         the root cause and the payloads as sections, the upstream attempts as rows. Every value is written whole. -->
    <div v-else class="oe" data-test="ops-error-detail">
      <dl class="dkv oe-kv">
        <div class="oe-kv--wide">
          <dt>{{ t('admin.ops.errorDetail.requestId') }}</dt>
          <dd class="oe-code">{{ requestId || '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.ops.errorDetail.time') }}</dt>
          <dd class="ld-num">{{ formatDateTime(detail.created_at) }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.ops.errorDetail.status') }}</dt>
          <dd><span class="ld-state"><StatusDot :tone="codeTone(detail.status_code)" /><span class="ld-num">{{ detail.status_code }}</span></span></dd>
        </div>
        <div>
          <dt>{{ t('admin.ops.errorDetail.upstreamStatus') }}</dt>
          <dd>
            <span v-if="detail.upstream_status_code != null" class="ld-state"><StatusDot :tone="codeTone(detail.upstream_status_code)" /><span class="ld-num">{{ detail.upstream_status_code }}</span></span>
            <template v-else>—</template>
          </dd>
        </div>
        <div>
          <dt>{{ isUpstreamError(detail) ? t('admin.ops.errorDetail.account') : t('admin.ops.errorDetail.user') }}</dt>
          <dd class="oe-wrap">
            <template v-if="isUpstreamError(detail)">{{ detail.account_name || (detail.account_id != null ? String(detail.account_id) : '—') }}</template>
            <template v-else>{{ detail.user_email || (detail.user_id != null ? String(detail.user_id) : '—') }}</template>
          </dd>
        </div>
        <div>
          <dt>{{ t('admin.ops.errorDetail.platform') }}</dt>
          <dd>{{ detail.platform || '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.ops.errorDetail.group') }}</dt>
          <dd class="oe-wrap">{{ detail.group_name || (detail.group_id != null ? String(detail.group_id) : '—') }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.ops.errorDetail.requestType') }}</dt>
          <dd>{{ formatRequestTypeLabel(detail.request_type) }}</dd>
        </div>
        <div :class="detail.api_key_prefix ? 'oe-kv--wide' : 'oe-kv--wide3'">
          <dt>{{ t('admin.ops.errorDetail.model') }}</dt>
          <dd class="oe-wrap">
            <template v-if="hasModelMapping(detail)"><span class="oe-code">{{ detail.requested_model }}</span><span class="oe-arrow" aria-hidden="true">→</span><span class="oe-code">{{ detail.upstream_model }}</span></template>
            <template v-else>{{ displayModel(detail) || '—' }}</template>
          </dd>
        </div>
        <div v-if="detail.api_key_prefix">
          <dt>{{ t('admin.ops.errorDetail.apiKeyPrefix') }}</dt>
          <dd class="oe-code">{{ detail.api_key_prefix }}</dd>
        </div>
        <div class="oe-kv--wide">
          <dt>{{ t('admin.ops.errorDetail.inboundEndpoint') }}</dt>
          <dd class="oe-code">{{ detail.inbound_endpoint || '—' }}</dd>
        </div>
        <div class="oe-kv--wide">
          <dt>{{ t('admin.ops.errorDetail.upstreamEndpoint') }}</dt>
          <dd class="oe-code">{{ detail.upstream_endpoint || '—' }}</dd>
        </div>
        <div class="oe-kv--full">
          <dt>{{ t('admin.ops.errorDetail.message') }}</dt>
          <dd class="oe-wrap">{{ rootCauseMessage || '—' }}</dd>
        </div>
      </dl>

      <section v-if="rootCauseMessage" class="oe-sec">
        <h3 class="oe-sec__t"><StatusDot tone="back" />{{ t('admin.ops.errorDetail.rootCause') }}</h3>
        <p class="oe-cause">{{ rootCauseMessage }}</p>
      </section>

      <section class="oe-sec">
        <h3 class="oe-sec__t">{{ t('admin.ops.errorDetail.diagnosticPayloads') }}</h3>
        <p v-if="!diagnosticPayloadSections.length" class="oe-muted">{{ t('common.noData') }}</p>
        <div v-for="section in diagnosticPayloadSections" v-else :key="section.key" class="oe-payload">
          <div class="oe-payload__k">{{ diagnosticPayloadLabel(section.key) }}</div>
          <pre class="oe-pre"><code>{{ prettyJSON(section.value) }}</code></pre>
        </div>
      </section>

      <section v-if="showUpstreamList" class="oe-sec">
        <h3 class="oe-sec__t">
          {{ t('admin.ops.errorDetails.upstreamErrors') }}
          <span v-if="correlatedUpstreamLoading" class="oe-muted">{{ t('common.loading') }}</span>
        </h3>
        <p v-if="!correlatedUpstreamLoading && !correlatedUpstreamErrors.length" class="oe-muted">{{ t('common.noData') }}</p>
        <ol v-else class="oe-events">
          <li v-for="(ev, idx) in correlatedUpstreamErrors" :key="ev.id" class="oe-ev">
            <div class="oe-ev__head">
              <span class="ld-num oe-ev__n">#{{ idx + 1 }}</span>
              <span v-if="ev.type" class="oe-code oe-ev__type">{{ ev.type }}</span>
              <span class="ld-state"><StatusDot :tone="codeTone(ev.status_code ?? 0)" /><span class="ld-num">{{ ev.status_code ?? '—' }}</span></span>
              <span class="oe-ev__rid"><span class="oe-muted">{{ t('admin.ops.errorDetail.upstreamEvent.requestId') }}</span> <span class="oe-code">{{ ev.request_id || ev.client_request_id || '—' }}</span></span>
              <button
                type="button"
                class="btn btn--ghost btn--sm oe-ev__toggle"
                :disabled="!getUpstreamResponsePreview(ev)"
                :aria-expanded="expandedUpstreamDetailIds.has(ev.id) ? 'true' : 'false'"
                @click="toggleUpstreamDetail(ev.id)"
              >
                <Icon :name="expandedUpstreamDetailIds.has(ev.id) ? 'chevronDown' : 'chevronRight'" size="xs" />
                {{ expandedUpstreamDetailIds.has(ev.id) ? t('admin.ops.errorDetail.responsePreview.collapse') : t('admin.ops.errorDetail.responsePreview.expand') }}
              </button>
            </div>
            <p v-if="ev.message" class="oe-ev__msg">{{ ev.message }}</p>
            <pre v-if="expandedUpstreamDetailIds.has(ev.id)" class="oe-pre"><code>{{ prettyJSON(getUpstreamResponsePreview(ev)) }}</code></pre>
          </li>
        </ol>
      </section>
    </div>
    <template v-if="backToList" #footer>
      <UiButton variant="secondary" icon="arrowLeft" :label="t('admin.ops.errorDetail.backToList')" data-testid="error-detail-back-to-list" @click="goBack" />
    </template>
  </BaseDialog>
</template>

<style scoped>
.oe-state {
  padding: 56px 0;
  color: var(--ink-3);
  font-size: var(--fs-small);
  text-align: center;
}
.oe {
  display: grid;
  gap: 4px;
}
.oe-kv {
  --dkv-cols: 4;
}
.oe-kv--wide {
  grid-column: span 2;
}
.oe-kv--wide3 {
  grid-column: span 3;
}
.oe-kv--full {
  grid-column: 1 / -1;
}
@media (max-width: 767px) {
  .oe-kv {
    --dkv-cols: 2;
  }
  .oe-kv--wide3 {
    grid-column: span 2;
  }
}
.oe-code {
  font-family: var(--tp-code, var(--font-mono));
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.oe-wrap {
  overflow-wrap: anywhere;
}
.oe-arrow {
  margin: 0 6px;
  color: var(--ink-3);
}
.oe-sec {
  padding: 16px 0 4px;
}
.oe-sec + .oe-sec,
.oe-kv + .oe-sec {
  border-top: 0;
}
.oe-sec__t {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
  color: var(--ink-1);
  font-size: var(--fs-small);
  font-weight: var(--fw-strong);
}
.oe-cause {
  margin: 0;
  color: var(--ink-1);
  font-size: var(--fs-ui);
  line-height: 1.6;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.oe-muted {
  color: var(--ink-3);
  font-size: var(--fs-small);
  font-weight: 400;
}
.oe-payload + .oe-payload {
  margin-top: 12px;
}
.oe-payload__k {
  margin-bottom: 6px;
  color: var(--ink-2);
  font-size: var(--fs-micro);
}
.oe-pre {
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
.oe-events {
  margin: 0;
  padding: 0;
  list-style: none;
}
.oe-ev {
  padding: 10px 0;
  border-top: 1px solid var(--line);
}
.oe-ev__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  font-size: var(--fs-small);
}
.oe-ev__n {
  color: var(--ink-3);
}
.oe-ev__type {
  color: var(--ink-1);
}
.oe-ev__rid {
  min-width: 0;
}
.oe-ev__toggle {
  margin-left: auto;
}
.oe-ev__msg {
  margin: 6px 0 0;
  color: var(--ink-1);
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
}
.oe-ev .oe-pre {
  margin-top: 8px;
}
</style>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Icon from '@/components/icons/Icon.vue'
import StatusDot from '@/components/common/StatusDot.vue'
import UiButton from '@/components/ui/UiButton.vue'
import '@/components/admin/listDesk/listDesk.css'
import { useAppStore } from '@/stores'
import { opsAPI, type OpsErrorDetail } from '@/api/admin/ops'
import { formatDateTime } from '@/utils/format'
import { resolveUpstreamPayload } from '../utils/errorDetailResponse'

interface Props {
  show: boolean
  errorId: number | null
  errorType?: 'request' | 'upstream'
  backToList?: boolean
}

interface Emits {
  (e: 'update:show', value: boolean): void
  (e: 'back'): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const { t } = useI18n()
const appStore = useAppStore()

const loading = ref(false)
const detail = ref<OpsErrorDetail | null>(null)

const showUpstreamList = computed(() => props.errorType === 'request')

const requestId = computed(() => detail.value?.request_id || detail.value?.client_request_id || '')

type DiagnosticPayloadKey = 'client' | 'upstream_message' | 'upstream_detail' | 'upstream_events'

const rootCauseMessage = computed(() => {
  const current = detail.value
  if (!current) return ''
  for (const candidate of [current.upstream_error_message, current.upstream_error_detail, current.message, current.error_body]) {
    const value = meaningfulPayload(candidate)
    if (value) return value
  }
  return ''
})

const diagnosticPayloadSections = computed(() => {
  const current = detail.value
  if (!current) return []
  const candidates: Array<{ key: DiagnosticPayloadKey; value: string }> = [
    { key: 'client', value: meaningfulPayload(current.error_body) },
    { key: 'upstream_message', value: meaningfulPayload(current.upstream_error_message) },
    { key: 'upstream_detail', value: meaningfulPayload(current.upstream_error_detail) },
    { key: 'upstream_events', value: meaningfulPayload(current.upstream_errors) }
  ]
  return candidates.filter((section, index, all) => {
    return section.value && all.findIndex(candidate => candidate.value === section.value) === index
  })
})

function meaningfulPayload(candidate: unknown): string {
  const value = String(candidate || '').trim()
  if (!value || value === '[]' || value === '{}' || value.toLowerCase() === 'null') return ''
  return value
}

function diagnosticPayloadLabel(key: DiagnosticPayloadKey): string {
  return t(`admin.ops.errorDetail.payloads.${key}`)
}

const title = computed(() => {
  if (!props.errorId) return t('admin.ops.errorDetail.title')
  return t('admin.ops.errorDetail.titleWithId', { id: String(props.errorId) })
})

const emptyText = computed(() => t('admin.ops.errorDetail.noErrorSelected'))

function isUpstreamError(d: OpsErrorDetail | null): boolean {
  if (!d) return false
  const phase = String(d.phase || '').toLowerCase()
  const owner = String(d.error_owner || '').toLowerCase()
  return phase === 'upstream' && owner === 'provider'
}

function formatRequestTypeLabel(type: number | null | undefined): string {
  switch (type) {
    case 1: return t('admin.ops.errorDetail.requestTypeSync')
    case 2: return t('admin.ops.errorDetail.requestTypeStream')
    case 3: return t('admin.ops.errorDetail.requestTypeWs')
    default: return t('admin.ops.errorDetail.requestTypeUnknown')
  }
}

function hasModelMapping(d: OpsErrorDetail | null): boolean {
  if (!d) return false
  const requested = String(d.requested_model || '').trim()
  const upstream = String(d.upstream_model || '').trim()
  return !!requested && !!upstream && requested !== upstream
}

function displayModel(d: OpsErrorDetail | null): string {
  if (!d) return ''
  const upstream = String(d.upstream_model || '').trim()
  if (upstream) return upstream
  const requested = String(d.requested_model || '').trim()
  if (requested) return requested
  return String(d.model || '').trim()
}

const correlatedUpstream = ref<OpsErrorDetail[]>([])
const correlatedUpstreamLoading = ref(false)

const correlatedUpstreamErrors = computed<OpsErrorDetail[]>(() => correlatedUpstream.value)

const expandedUpstreamDetailIds = ref(new Set<number>())

function getUpstreamResponsePreview(ev: OpsErrorDetail): string {
  const upstreamPayload = resolveUpstreamPayload(ev)
  if (upstreamPayload) return upstreamPayload
  return String(ev.error_body || '').trim()
}

function toggleUpstreamDetail(id: number) {
  const next = new Set(expandedUpstreamDetailIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedUpstreamDetailIds.value = next
}

async function fetchCorrelatedUpstreamErrors(requestErrorId: number) {
  correlatedUpstreamLoading.value = true
  try {
    const res = await opsAPI.listRequestErrorUpstreamErrors(
      requestErrorId,
      { page: 1, page_size: 100, view: 'all' },
      { include_detail: true }
    )
    correlatedUpstream.value = res.items || []
  } catch (err) {
    console.error('[OpsErrorDetailModal] Failed to load correlated upstream errors', err)
    correlatedUpstream.value = []
  } finally {
    correlatedUpstreamLoading.value = false
  }
}

function close() {
  emit('update:show', false)
}

function goBack() {
  emit('update:show', false)
  emit('back')
}

function prettyJSON(raw?: string): string {
  if (!raw) return 'N/A'
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

async function fetchDetail(id: number) {
  loading.value = true
  try {
    const kind = props.errorType || (detail.value?.phase === 'upstream' ? 'upstream' : 'request')
    const d = kind === 'upstream' ? await opsAPI.getUpstreamErrorDetail(id) : await opsAPI.getRequestErrorDetail(id)
    detail.value = d
  } catch (err: any) {
    detail.value = null
    appStore.showError(err?.message || t('admin.ops.failedToLoadErrorDetail'))
  } finally {
    loading.value = false
  }
}

watch(
  () => [props.show, props.errorId] as const,
  ([show, id]) => {
    if (!show) {
      detail.value = null
      return
    }
    if (typeof id === 'number' && id > 0) {
      expandedUpstreamDetailIds.value = new Set()
      fetchDetail(id)
      if (props.errorType === 'request') {
        fetchCorrelatedUpstreamErrors(id)
      } else {
        correlatedUpstream.value = []
      }
    }
  },
  { immediate: true }
)

/** A status code as a dot: a server failure red, a client refusal or a rate limit amber, the rest quiet. */
function codeTone(code: number): 'error' | 'back' | 'off' {
  if (code >= 500) return 'error'
  if (code >= 400) return 'back'
  return 'off'
}
</script>

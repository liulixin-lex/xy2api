<template>
  <UiDrawer
    :swap-key="tab"
    :open="open"
    :width="600"
    navigable
    :has-prev="index > 0"
    :has-next="index >= 0 && index < ids.length - 1"
    :position-text="index >= 0 ? `${index + 1} / ${ids.length}` : undefined"
    @update:open="emit('update:open', $event)"
    @prev="go(-1)"
    @next="go(1)"
  >
    <template #title>
      <span data-test="event-drawer-title">{{ event ? identity(event) : t('admin.promptAudit.events.detailTitle') }}</span>
    </template>
    <template #sub>
      <span v-if="event" class="ld-num ld-muted">#{{ event.id }}<span class="ld-sep">·</span>{{ formatFullLogTime(event.created_at) }}</span>
    </template>
    <template v-if="event && !loading" #header>
      <dl class="dkv ld-dhead" style="--dkv-cols: 3" data-test="event-drawer-head">
        <div>
          <dt>{{ t('admin.promptAudit.events.decision') }}</dt>
          <dd>
            <span class="ld-state" :class="{ 'is-quiet': event.decision === 'pass' }"><StatusDot :tone="decisionTone(event.decision)" />{{ decisionLabel(t, event.decision) }}</span>
          </dd>
        </div>
        <div>
          <dt>{{ t('admin.promptAudit.events.disposition') }}</dt>
          <dd>{{ actionLabel(t, event.action) }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.promptAudit.events.risk') }}</dt>
          <dd>{{ riskLabel(t, event.risk_level) }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.promptAudit.events.model') }}</dt>
          <dd class="pa-d__wrap">{{ event.snapshot.model || '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('admin.promptAudit.events.technical.latency') }}</dt>
          <dd class="ld-num">{{ event.latency_ms }} ms</dd>
        </div>
      </dl>
    </template>
    <template v-if="event && !loading" #tabs>
      <UiSegmented v-model="tab" size="sm" :options="tabOptions" :aria-label="t('admin.promptAudit.events.detailTitle')" data-test="event-drawer-tabs" />
    </template>

    <p v-if="loading" class="ld-dempty pa-d__pad" aria-busy="true">{{ t('common.loading') }}</p>
    <div v-else-if="event" class="pa-d" data-test="event-detail-tab-panel">
      <template v-if="tab === 'summary'">
        <section class="dsec">
          <header class="dsec__head">
            <h3 class="dsec__title">{{ t('admin.promptAudit.events.promptFull') }}</h3>
            <UiHint :text="t('admin.promptAudit.events.promptFullHint')" />
          </header>
          <pre class="pa-d__pre" data-test="summary-prompt-full">{{ displayPrompt(event) }}</pre>
          <details v-if="event.snapshot.redacted_preview && event.snapshot.full_prompt && event.snapshot.redacted_preview !== event.snapshot.full_prompt">
            <summary>{{ t('admin.promptAudit.events.preview') }}</summary>
            <pre class="pa-d__pre">{{ event.snapshot.redacted_preview }}</pre>
          </details>
        </section>
        <section class="dsec">
          <header class="dsec__head"><h3 class="dsec__title">{{ t('admin.promptDesk.identity') }}</h3></header>
          <dl class="ld-kv">
            <dt>{{ t('admin.promptAudit.events.user') }}</dt>
            <dd><CopyValue v-if="event.snapshot.username" :value="event.snapshot.username" :label="t('admin.promptAudit.events.user')" /><template v-else>—</template></dd>
            <dt>{{ t('admin.promptAudit.events.email') }}</dt>
            <dd><CopyValue v-if="event.snapshot.user_email" :value="event.snapshot.user_email" kind="email" :label="t('admin.promptAudit.events.email')" /><template v-else>—</template></dd>
            <dt>{{ t('admin.promptAudit.events.apiKey') }}</dt>
            <dd><CopyValue v-if="event.snapshot.api_key_name" :value="event.snapshot.api_key_name" :label="t('admin.promptAudit.events.apiKey')" /><template v-else>—</template></dd>
            <dt>{{ t('admin.promptAudit.events.group') }}</dt>
            <dd>{{ event.snapshot.group_name || '—' }}</dd>
            <dt>{{ t('admin.promptAudit.events.categories') }}</dt>
            <dd>{{ categoriesText(t, event.categories) || '—' }}</dd>
          </dl>
        </section>
      </template>

      <template v-else-if="tab === 'risks'">
        <section class="dsec">
          <header class="dsec__head"><h3 class="dsec__title">{{ t('admin.promptAudit.events.riskSummaries') }}</h3></header>
          <ol v-if="event.issue_summaries.length" class="pa-d__issues">
            <li v-for="issue in event.issue_summaries" :key="`${issue.scanner_id}-${issue.code}`" class="pa-d__issue" data-test="risk-issue">
              <dl class="pa-d__issue-head">
                <div>
                  <dt>{{ t('admin.promptAudit.events.categories') }}</dt>
                  <dd class="ld-state"><StatusDot :tone="issue.severity === 'critical' || issue.severity === 'high' ? 'error' : 'back'" />{{ issueTitle(issue) }}</dd>
                </div>
                <div><dt>{{ t('admin.promptAudit.events.risk') }}</dt><dd class="pa-d__issue-meta">{{ issueSeverity(issue) }}</dd></div>
                <div><dt>{{ t('admin.promptAudit.events.disposition') }}</dt><dd class="pa-d__issue-meta">{{ issueAction(issue) }}</dd></div>
              </dl>
              <p class="pa-d__issue-desc">{{ issueDescription(issue) }}</p>
              <dl class="ld-kv pa-d__issue-kv">
                <dt>{{ t('admin.promptAudit.events.score') }}</dt>
                <dd class="ld-num">{{ issue.score }}</dd>
                <dt>{{ t('admin.promptAudit.events.evidence') }}</dt>
                <dd>{{ issue.evidence ? translateEvidence(issue.evidence) : '—' }}</dd>
              </dl>
            </li>
          </ol>
          <p v-else class="ld-dempty">{{ t('admin.promptAudit.events.noRisks') }}</p>
        </section>
        <section class="dsec" data-test="risk-guard-return">
          <header class="dsec__head">
            <h3 class="dsec__title">{{ t('admin.promptAudit.events.guardReturn') }}</h3>
            <UiHint :text="t('admin.promptAudit.events.guardReturnHint')" />
          </header>
          <pre class="pa-d__pre pa-d__pre--code">{{ formatGuardReturn(event) }}</pre>
        </section>
      </template>

      <section v-else class="dsec" data-test="event-technical">
        <dl class="ld-kv pa-d__tech">
          <dt>{{ t('admin.promptAudit.events.requestId') }}</dt>
          <dd class="pa-d__code"><CopyValue v-if="event.snapshot.request_id" :value="event.snapshot.request_id" :label="t('admin.promptAudit.events.requestId')" /><template v-else>—</template></dd>
          <dt>{{ t('admin.promptAudit.events.promptHash') }}</dt>
          <dd class="pa-d__code"><CopyValue :value="event.snapshot.prompt_hash" kind="opaque" :label="t('admin.promptAudit.events.promptHash')" /></dd>
          <dt>{{ t('admin.promptAudit.events.technical.scanner') }}</dt>
          <dd>{{ event.scanner_backend }}<span class="ld-sep">·</span>{{ event.scanner_version }}</dd>
          <dt>{{ t('admin.promptAudit.events.technical.policy') }}</dt>
          <dd>{{ event.policy_id }}<span class="ld-sep">·</span>v{{ event.policy_version }}</dd>
          <dt>{{ t('admin.promptAudit.events.technical.guardEndpoint') }}</dt>
          <dd class="pa-d__code">{{ event.guard_endpoint_id }}</dd>
          <dt>{{ t('admin.promptAudit.events.technical.config') }}</dt>
          <dd class="ld-num">v{{ event.config_version }}</dd>
          <dt>{{ t('admin.promptAudit.events.technical.chunks') }}</dt>
          <dd class="ld-num">{{ event.chunk_total }}</dd>
          <dt>{{ t('admin.promptAudit.events.technical.latency') }}</dt>
          <dd class="ld-num">{{ event.latency_ms }} ms</dd>
          <dt>{{ t('admin.promptAudit.events.stage') }}</dt>
          <dd>{{ event.snapshot.stage || 'http' }}</dd>
          <dt>{{ t('admin.promptAudit.events.technical.protocol') }}</dt>
          <dd class="pa-d__code">{{ event.snapshot.protocol || '—' }}</dd>
          <dt>{{ t('admin.promptAudit.events.endpoint') }}</dt>
          <dd class="pa-d__code"><BreakText :text="event.snapshot.endpoint || '—'" kind="path" /></dd>
        </dl>
      </section>
    </div>
  </UiDrawer>
</template>

<script setup lang="ts">
/**
 * One prompt audit event in the drawer (batch 3 page guide §1, in place of the old detail dialog): opened from a row,
 * it keeps that row marked; previous / next (K / J) walk the page's events. The head reads the decision and the
 * guard's action, the risk, the model and the latency; the tabs are the summary (the full prompt and who sent it),
 * the risks (each derived issue, then the guard's normalised return) and the technical facts.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusDot from '@/components/common/StatusDot.vue'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import UiHint from '@/components/ui/UiHint.vue'
import BreakText from '@/components/common/BreakText.vue'
import '@/components/desk/list/listDesk.css'
import { formatFullLogTime } from '@/utils/format'
import CopyValue from './CopyValue.vue'
import type { PromptAuditEvent, PromptIssueSummary } from '../types'
import { SCANNER_CATALOG } from '../viewModel'
import { actionLabel, categoriesText, categoryLabel, decisionLabel, decisionTone, riskLabel } from '../eventFilters'

const props = defineProps<{
  open: boolean
  /** The event read from its own endpoint (null while it loads) */
  event: PromptAuditEvent | null
  loading: boolean
  /** The page's event ids in their order (previous / next) */
  ids: number[]
  /** The id the drawer was opened for (the position while its detail loads) */
  currentId: number | null
}>()
const emit = defineEmits<{
  'update:open': [open: boolean]
  navigate: [id: number]
}>()
const { t } = useI18n()

const tabs = ['summary', 'risks', 'technical'] as const
type Tab = (typeof tabs)[number]
const tab = ref<Tab>('summary')
const tabOptions = computed(() => tabs.map((value) => ({ value, label: t(`admin.promptAudit.events.tabs.${value}`) })))
watch(() => props.currentId, () => { tab.value = 'summary' })

const index = computed(() => (props.currentId === null ? -1 : props.ids.indexOf(props.currentId)))
const go = (step: number) => {
  const next = props.ids[index.value + step]
  if (next !== undefined) emit('navigate', next)
}

const identity = (event: PromptAuditEvent) => event.snapshot.username || event.snapshot.user_email || event.snapshot.api_key_name || `#${event.id}`
const displayPrompt = (event: PromptAuditEvent) => event.snapshot.full_prompt || event.snapshot.redacted_preview || '—'

function translateEvidence(value: string): string {
  const byId = SCANNER_CATALOG.find((scanner) => scanner.id === value)
  if (byId) return t(`admin.promptAudit.scanners.${byId.id}`)
  const byLabel = SCANNER_CATALOG.find((scanner) => scanner.label === value)
  if (byLabel) return t(`admin.promptAudit.scanners.${byLabel.id}`)
  return value
}
function formatGuardReturn(event: PromptAuditEvent): string {
  const evidence: Record<string, string> = {}
  for (const [key, value] of Object.entries(event.scanner_evidence || {})) evidence[key] = translateEvidence(value)
  return JSON.stringify({
    decision: decisionLabel(t, event.decision),
    risk_level: riskLabel(t, event.risk_level),
    action: actionLabel(t, event.action),
    categories: event.categories.map((value) => categoryLabel(t, value)),
    matched_scanners: event.matched_scanners.map((value) => categoryLabel(t, value)),
    scanner_scores: event.scanner_scores,
    scanner_evidence: evidence,
    scanner_backend: event.scanner_backend,
    scanner_version: event.scanner_version,
    guard_endpoint_id: event.guard_endpoint_id,
    chunk_total: event.chunk_total,
    latency_ms: event.latency_ms,
  }, null, 2)
}
const issueTitle = (issue: PromptIssueSummary) => categoryLabel(t, issue.category || issue.scanner_id) || issue.title
function issueDescription(issue: PromptIssueSummary): string {
  const key = `admin.promptAudit.scannerDescriptions.${issue.category || issue.scanner_id}`
  const label = t(key)
  return label === key ? issue.description : label
}
const issueSeverity = (issue: PromptIssueSummary) => {
  const label = riskLabel(t, issue.severity)
  return label === issue.severity ? issue.severity_label || issue.severity : label
}
const issueAction = (issue: PromptIssueSummary) => {
  const label = actionLabel(t, issue.action)
  return label === issue.action ? issue.action_label || issue.action : label
}
</script>

<style scoped>
.pa-d {
  display: grid;
}
.pa-d__pad {
  padding-inline: var(--cell-pad-x, 20px);
}
.pa-d__wrap,
.pa-d__code {
  overflow-wrap: anywhere;
}
.pa-d__code {
  font-family: var(--tp-code, var(--font-mono));
  font-size: var(--fs-small);
}
/* The prompt and the guard's return: a recessed block that keeps every line, scrolling within itself past 26rem. */
.pa-d__pre {
  max-height: min(52vh, 26rem);
  margin: 0;
  padding: 12px 14px;
  overflow: auto;
  background: var(--surface-raised);
  box-shadow: inset 0 0 0 1px var(--line);
  color: var(--ink-1);
  font-family: inherit;
  font-size: var(--fs-small);
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.pa-d__pre--code {
  font-family: var(--tp-code, var(--font-mono));
  font-size: var(--fs-micro);
}
.pa-d__issues {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}
.pa-d__issue {
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}
.pa-d__issue:first-child {
  padding-top: 4px;
}
.pa-d__issue:last-child {
  border-bottom: 0;
}
.pa-d__issue-head {
  display: grid;
  grid-template-columns: 2fr 1fr 1fr;
  align-items: center;
  justify-content: space-between;
  gap: 4px 12px;
  color: var(--ink-1);
  font-size: var(--fs-ui);
  font-weight: var(--fw-medium);
}
.pa-d__issue-head dt { color: var(--ink-3); font-size: var(--fs-micro); }
.pa-d__issue-head dd { margin: 0; }
.pa-d__issue-meta {
  color: var(--err-ink);
  font-size: var(--fs-small);
  font-weight: var(--fw-regular, 400);
}
.pa-d__issue-desc {
  margin: 4px 0 6px;
  color: var(--ink-2);
  font-size: var(--fs-small);
}
.pa-d__issue-kv {
  grid-template-columns: 96px minmax(0, 1fr);
}
</style>

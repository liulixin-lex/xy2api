<template>
  <UiDrawer
    :swap-key="tab"
    :open="open"
    :title="t('admin.ops.board.kpi.health')"
    :sub="sub"
    :width="560"
    @update:open="(v: boolean) => emit('update:open', v)"
  >
    <template #header>
      <dl class="dkv" style="--dkv-cols: 3">
        <div><dt>{{ t('admin.ops.board.kpi.health') }}</dt><dd class="num" :data-tone="tone || undefined">{{ score ?? NO }}</dd></div>
        <div><dt>{{ t('admin.ops.board.kpi.sla') }}</dt><dd class="num">{{ fmtPct(rates.sla) }}</dd></div>
        <div><dt>{{ t('admin.ops.board.kpi.errorRate') }}</dt><dd class="num">{{ fmtPct(rates.err) }}</dd></div>
      </dl>
    </template>
    <template #tabs>
      <UiSegmented :model-value="tab" :options="tabs" size="sm" :aria-label="t('admin.ops.board.kpi.health')" @update:model-value="(v) => emit('update:tab', v)" />
    </template>

    <div v-if="tab === 'diagnosis'" class="dsec" data-od-id="ops-health-diagnosis">
      <ul class="ops-diag">
        <li v-for="(item, i) in report" :key="i" class="ops-diag__item" :data-tone="item.type">
          <span class="ops-dot"></span>
          <div>
            <p class="ops-diag__msg">{{ item.message }}</p>
            <!-- Round 18 (G1): the impact and the suggested action each under its own name, not one run of text. -->
            <dl class="ops-diag__kv">
              <div v-if="item.impact" data-f="impact"><dt>{{ t('admin.ops.board.drawer.impact') }}</dt><dd class="ops-diag__impact">{{ item.impact }}</dd></div>
              <div v-if="item.action" data-f="action"><dt>{{ t('admin.ops.board.drawer.action') }}</dt><dd class="ops-diag__act">{{ item.action }}</dd></div>
            </dl>
          </div>
        </li>
      </ul>
    </div>

    <template v-else>
      <p v-if="!jobs.length" class="ops-empty">{{ t('admin.ops.noData') }}</p>
      <div v-for="x in jobs" :key="x.j.job_name" class="dsec" :data-od-id="`ops-job-${x.j.job_name}`">
        <div class="dsec__head">
          <span class="dsec__title ops-mono">{{ x.j.job_name }}</span>
          <span class="dsec__read"><span class="status" :data-tone="JOB_TONE[x.st]"><i class="status__dot"></i><span>{{ t(`admin.ops.board.jobState.${x.st}`) }}</span></span></span>
        </div>
        <dl class="ops-kv">
          <div>
            <dt>{{ t('admin.ops.lastSuccess') }}</dt>
            <dd><span class="num">{{ x.ok ? mdhms(x.ok) : NO }}</span><span v-if="x.ok" class="ops-dim ops-small">{{ t('admin.ops.board.ago', { d: fmtDur(x.ref - x.ok) }) }}</span></dd>
          </div>
          <div>
            <dt>{{ t('admin.ops.lastError') }}</dt>
            <dd><span class="num">{{ x.er ? mdhms(x.er) : NO }}</span></dd>
          </div>
          <div v-if="x.j.last_error">
            <dt>{{ t('admin.ops.board.errorText') }}</dt>
            <dd class="ops-err-text">{{ x.j.last_error }}</dd>
          </div>
          <div>
            <dt>{{ t('admin.ops.board.lastRun') }}</dt>
            <dd><span class="num">{{ x.j.last_run_at ? mdhms(Date.parse(x.j.last_run_at)) : NO }}</span></dd>
          </div>
          <div data-f="duration">
            <dt>{{ t('admin.ops.board.lastDuration') }}</dt>
            <dd><span class="num">{{ x.j.last_duration_ms != null ? fmtDur(x.j.last_duration_ms) : NO }}</span></dd>
          </div>
          <div>
            <dt>{{ t('admin.ops.result') }}</dt>
            <dd class="ops-mono">{{ x.j.last_result || NO }}</dd>
          </div>
        </dl>
      </div>
    </template>
  </UiDrawer>
</template>

<script setup lang="ts">
/*
 * The health drawer: the dial opens it on "diagnosis" (the old header's hover card, now readable without hovering),
 * the background-jobs row opens it on "jobs" (the old jobs dialog: each job's last success, last error and its text,
 * last run and duration, last result). Job state as the health score counts it: failed when the last error is newer
 * than the last success, stale when the last success is over 15 minutes old.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import UiDrawer from '@/components/ui/UiDrawer.vue'
import UiSegmented from '@/components/ui/UiSegmented.vue'
import type { OpsDashboardOverview } from '@/api/admin/ops'
import { NO, fmtDur, fmtPct, healthTone, jobState, windowRates, type JobState } from '../utils/opsBoard'
import { diagnose } from '../utils/opsDiagnosis'

export type HealthTab = 'diagnosis' | 'jobs'

const props = defineProps<{ open: boolean; tab: HealthTab; overview: OpsDashboardOverview | null }>()
const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'update:tab', v: HealthTab): void
}>()

const { t } = useI18n()
const JOB_TONE: Record<JobState, string> = { ok: 'ok', fail: 'err', stale: 'warn', unknown: 'neutral' }

const tabs = computed(() => [
  { value: 'diagnosis' as const, label: t('admin.ops.diagnosis.title') },
  { value: 'jobs' as const, label: t('admin.ops.jobs') }
])

const score = computed(() => {
  const v = props.overview?.health_score
  return typeof v === 'number' && Number.isFinite(v) ? v : null
})
const tone = computed(() => healthTone(score.value))
const rates = computed(() => windowRates(props.overview))
const report = computed(() => diagnose(props.overview, (k, v) => (v ? t(k, v) : t(k))))

const ref0 = computed(() => (props.overview?.end_time ? Date.parse(props.overview.end_time) : Date.now()))
const jobs = computed(() =>
  (props.overview?.job_heartbeats ?? []).filter(Boolean).map((j) => ({
    j,
    st: jobState(j, ref0.value),
    ok: j.last_success_at ? Date.parse(j.last_success_at) : null,
    er: j.last_error_at ? Date.parse(j.last_error_at) : null,
    ref: ref0.value
  }))
)

const sub = computed(() =>
  props.overview?.end_time ? t('admin.ops.board.heartbeatsAt', { t: mdhms(Date.parse(props.overview.end_time)) }) : ''
)

function mdhms(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}
</script>

<template>
  <section class="ops-sys" :aria-label="t('admin.ops.board.sys.title')" data-od-id="ops-system">
    <header class="cell-head">
      <h2 class="cell-head__title">{{ t('admin.ops.board.sys.title') }}</h2>
      <div class="cell-head__read ops-read"><span v-if="scoped">{{ t('admin.ops.board.allSites') }}</span></div>
      <span class="cell-head__spacer"></span>
      <span v-if="sm" class="ops-stamp">{{ t('admin.ops.board.sampledAt') }} <b class="num">{{ hhmm(sm.created_at) }}</b></span>
    </header>
    <div v-if="!sm" class="ops-sys__grid"><p class="ops-empty">{{ t('admin.ops.noSystemMetrics') }}</p></div>
    <div v-else class="ops-sys__grid">
      <div v-for="c in cells" :key="c.key" class="ops-sys__c" :data-tone="c.tone || undefined" :data-od-id="`ops-system-${c.key}`">
        <span class="ops-sys__k"><i v-if="c.tone" class="ops-dot"></i>{{ c.name }}</span>
        <span class="ops-sys__v num" :data-tone="c.valueTone || undefined">{{ c.value }}</span>
        <HBar v-if="c.pct !== false" :value="c.pct" :warn-at="c.warnAt" :err-at="c.errAt" />
        <span v-else class="ops-sys__none"></span>
        <span class="ops-sys__s">{{ c.sub || '\u00a0' }}</span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
/*
 * The system snapshot (prototype pages/ops.js §sys): the latest one-minute sample, six cells — CPU, memory, DB pool,
 * Redis pool, goroutines, concurrency queue — each a value, a 2px bar of where it stands now (never history) and its
 * detail. It is site-wide whatever the filter. Bars turn warn / error at the old cards' lines (CPU 80 / 95, memory
 * 85 / 95, pools 70 / 90); DB and Redis carry their health as a dot; goroutines keep their 8,000 / 15,000 lines.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { HBar } from '@/components/viz'
import type { OpsSystemMetricsSnapshot } from '@/api/admin/ops'
import { NO, fmtGB, fmtInt, fmtPct, hhmm, loadPct } from '../utils/opsBoard'

const props = defineProps<{ metrics: OpsSystemMetricsSnapshot | null | undefined; scoped: boolean }>()
const { t } = useI18n()
const sm = computed(() => props.metrics ?? null)

const GOROUTINE_WARN = 8000
const GOROUTINE_CRIT = 15000

interface Cell {
  key: string
  name: string
  value: string
  pct: number | null | false
  warnAt?: number
  errAt?: number
  sub?: string
  tone?: 'ok' | 'err' | 'warn' | null
  valueTone?: 'warn' | 'err' | null
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

const cells = computed<Cell[]>(() => {
  const m = sm.value
  if (!m) return []
  const dbActive = num(m.db_conn_active)
  const dbIdle = num(m.db_conn_idle)
  const dbOpen = dbActive != null && dbIdle != null ? dbActive + dbIdle : null
  const redisTotal = num(m.redis_conn_total)
  const redisIdle = num(m.redis_conn_idle)
  const redisActive = redisTotal != null && redisIdle != null ? Math.max(redisTotal - redisIdle, 0) : null
  const g = num(m.goroutine_count)
  const queue = num(m.concurrency_queue_depth)
  const dbSub = [
    `${t('admin.ops.active')} ${fmtInt(dbActive)}`,
    `${t('admin.ops.idle')} ${fmtInt(dbIdle)}`,
    m.db_conn_waiting != null ? `${t('admin.ops.waiting')} ${fmtInt(m.db_conn_waiting)}` : ''
  ].filter(Boolean)
  return [
    {
      key: 'cpu',
      name: 'CPU',
      value: fmtPct(num(m.cpu_usage_percent), 1),
      pct: num(m.cpu_usage_percent),
      warnAt: 80,
      errAt: 95,
      sub: t('admin.ops.board.sys.sampleWindow', { n: m.window_minutes || 1 })
    },
    {
      key: 'memory',
      name: t('admin.ops.memory'),
      value: fmtPct(num(m.memory_usage_percent), 1),
      pct: num(m.memory_usage_percent),
      warnAt: 85,
      errAt: 95,
      sub: m.memory_used_mb != null && m.memory_total_mb != null ? `${fmtGB(m.memory_used_mb)} / ${fmtGB(m.memory_total_mb)}` : ''
    },
    {
      key: 'db',
      name: t('admin.ops.board.sys.db'),
      value: `${fmtInt(dbOpen)} / ${fmtInt(num(m.db_max_open_conns))}`,
      pct: loadPct(dbOpen, num(m.db_max_open_conns)),
      warnAt: 70,
      errAt: 90,
      sub: dbSub.join(' · '),
      tone: m.db_ok === false ? 'err' : m.db_ok ? 'ok' : null
    },
    {
      key: 'redis',
      name: t('admin.ops.board.sys.redis'),
      value: `${fmtInt(redisTotal)} / ${fmtInt(num(m.redis_pool_size))}`,
      pct: loadPct(redisTotal, num(m.redis_pool_size)),
      warnAt: 70,
      errAt: 90,
      sub: [redisActive != null ? `${t('admin.ops.active')} ${fmtInt(redisActive)}` : '', redisIdle != null ? `${t('admin.ops.idle')} ${fmtInt(redisIdle)}` : '']
        .filter(Boolean)
        .join(' · '),
      tone: m.redis_ok === false ? 'err' : m.redis_ok ? 'ok' : null
    },
    {
      key: 'goroutines',
      name: t('admin.ops.goroutines'),
      value: g == null ? NO : fmtInt(g),
      pct: false,
      sub: t('admin.ops.board.sys.goroutineLines', { warn: fmtInt(GOROUTINE_WARN), crit: fmtInt(GOROUTINE_CRIT) }),
      valueTone: g == null ? null : g >= GOROUTINE_CRIT ? 'err' : g >= GOROUTINE_WARN ? 'warn' : null
    },
    {
      key: 'queue',
      name: t('admin.ops.board.sys.queue'),
      value: queue == null ? NO : fmtInt(queue),
      pct: false,
      sub: queue && queue > 0 ? t('admin.ops.board.sys.queued') : '',
      valueTone: queue && queue > 0 ? 'warn' : null
    }
  ]
})
</script>

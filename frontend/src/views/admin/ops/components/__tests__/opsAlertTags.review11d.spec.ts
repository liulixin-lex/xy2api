import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import OpsThroughputCell from '../OpsThroughputCell.vue'
import OpsErrorRateCell from '../OpsErrorRateCell.vue'
import type { OpsBucketRow } from '../../utils/opsBoard'

vi.mock('vue-i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key })
}))

const T0 = Date.parse('2026-11-30T10:00:00Z')
const row: OpsBucketRow = {
  t: T0,
  p: { bucket_start: new Date(T0).toISOString(), request_count: 12, token_consumed: 3400, qps: 0.2, tps: 56 } as OpsBucketRow['p'],
  e: { bucket_start: new Date(T0).toISOString(), error_count_total: 1, error_count_sla: 1, business_limited_count: 0, upstream_error_count_excl_429_529: 0, upstream_429_count: 0, upstream_529_count: 0 } as OpsBucketRow['e'],
  D: 12,
  sla: 91.7,
  err: 8.3
}
const markers = [{ ts: T0 + 30_000, tone: 'err' as const, id: 7, kind: 'fired', label: 'fired · P1 error rate' }]
const common = { rows: [row], times: [T0], bucketMs: 60_000, labels: ['10:00'], unit: 'minute' as const, maxTicks: 6, markers, mode: 'none' as const, height: 200 }
const stubs = { AreaChart: true, UiSegmented: true, Icon: true }

// Round 11 D1 (less noise): the throughput and error-rate charts read the same moment, and both heads named the alerts
// of that moment; they are named once, in the throughput head, and stay marks on both time axes.
describe('ops alert tags (round 11 D1)', () => {
  it('names the reading\'s alerts in the throughput head', () => {
    const w = mount(OpsThroughputCell, { props: { ...common, byPlatform: [], topGroups: [], pending: false }, global: { stubs } })
    expect(w.findAll('.ops-read__alert').map((a) => a.text())).toEqual(['fired · P1 error rate'])
  })

  it('does not name them again in the error-rate head, which still passes them to its chart as marks', () => {
    const w = mount(OpsErrorRateCell, { props: { ...common, thresholds: null }, global: { stubs } })
    expect(w.find('.ops-read').text()).toContain('10:00')
    expect(w.findAll('.ops-read__alert')).toHaveLength(0)
    expect(w.findComponent({ name: 'AreaChart' }).props('data').markers).toEqual(markers)
  })
})

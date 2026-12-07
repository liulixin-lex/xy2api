import { latencyInk } from '@/components/admin/monitor/monitorStatus'

/**
 * A channel's three readings (round 11; round 18 moves them out of the component so a status row can lay each one in a
 * column of its own): the availability for the window, the response time and the endpoint ping of the latest check.
 * The colours (round 17, the owner's 「丙」): the availability is never coloured, a plain figure; the response time always
 * reads in its band's ink (green under 10 s, amber to 30 s, red from 30 s, as the strip judges its check); the ping
 * stays plain while fast and is coloured only when slow or failing. The unit (% or ms) is part of the figure and takes
 * its ink. A figure with no reading is the empty mark in the quiet ink (is-none).
 */
export interface MonitorFigure {
  key: 'availability' | 'response' | 'ping'
  testid: 'monitor-availability' | 'monitor-latency' | 'monitor-ping'
  label: string
  value: string
  unit: string
  tone: string
}

export interface MonitorFigureInput {
  /** The availability in percent; null before the first check (or while the window's figures load). */
  availabilityValue: number | null
  latencyMs: number | null | undefined
  pingMs: number | null | undefined
  /** The three words: the availability's, the response time's and the ping's. */
  labels: { availability: string; response: string; ping: string }
  /** The empty mark (monitorCommon.latencyEmpty). */
  empty: string
  /** A latency in ms as the page writes it (useChannelMonitorFormat's formatLatency). */
  formatLatency: (ms: number) => string
}

export function monitorFigures(input: MonitorFigureInput): MonitorFigure[] {
  const { availabilityValue: v, labels, empty } = input
  const availability: MonitorFigure =
    v == null || Number.isNaN(v)
      ? { key: 'availability', testid: 'monitor-availability', label: labels.availability, value: empty, unit: '', tone: 'is-none' }
      : // Round 17 (「丙」): plain, whatever the figure; the strip and the state icon carry the health.
        { key: 'availability', testid: 'monitor-availability', label: labels.availability, value: v.toFixed(2), unit: '%', tone: '' }

  const latency = (ms: number | null | undefined, kind: 'response' | 'ping'): MonitorFigure => {
    const base = kind === 'response'
      ? { key: 'response' as const, testid: 'monitor-latency' as const, label: labels.response }
      : { key: 'ping' as const, testid: 'monitor-ping' as const, label: labels.ping }
    if (ms == null || Number.isNaN(ms)) return { ...base, value: empty, unit: '', tone: 'is-none' }
    return { ...base, value: input.formatLatency(ms), unit: 'ms', tone: latencyInk(ms, kind) }
  }

  return [availability, latency(input.latencyMs, 'response'), latency(input.pingMs, 'ping')]
}

/**
 * The group a status row shows in its 分组 column: the channel's group when it is not the channel's own name (a group
 * named after its one channel says nothing new). The panels drop the column when no row on the page shows one.
 */
export function rowGroup(item: { name: string; group_name?: string | null }): string | null {
  return item.group_name && item.group_name !== item.name ? item.group_name : null
}

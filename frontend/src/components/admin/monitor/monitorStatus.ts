import type { StatusDotTone } from '@/components/common/StatusDot.vue'
import type { MonitorStatus } from '@/api/admin/channelMonitor'

/**
 * A monitor state as a status dot (admin pages): operational is the quiet green dot, degraded the amber one, failed
 * and error the red one; no history yet, the hollow ring.
 */
export function monitorStatusTone(status: MonitorStatus | '' | undefined | null): StatusDotTone {
  if (status === 'operational') return 'ok'
  if (status === 'degraded') return 'back'
  if (status === 'failed' || status === 'error') return 'error'
  return 'off'
}

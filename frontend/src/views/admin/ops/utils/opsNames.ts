/**
 * Display names the ops board writes: platforms from the platform catalog (so a newly registered provider shows its
 * own name), anything unknown as it came.
 */
import { CONCRETE_PLATFORM_OPTIONS } from '@/constants/platforms'

export function platformName(id: string | null | undefined): string {
  if (!id) return ''
  return CONCRETE_PLATFORM_OPTIONS.find((p) => p.value === id)?.label ?? id
}

/** Status codes the board names; others show the code alone. Keys of admin.ops.board.code.* */
export const NAMED_CODES = [400, 401, 403, 404, 408, 413, 429, 499, 500, 502, 503, 504, 529] as const

/** Disconnect stages of an undelivered request (resilience/delivery.go Stage*). Keys of admin.resilience.undelivered.stages.* */
export const STAGES = ['upload', 'select', 'header_wait', 'pre_output', 'streaming'] as const

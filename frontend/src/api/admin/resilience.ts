/**
 * Admin gateway resilience API (design §10, §12).
 * Settings are one JSON document validated by the server; omitted fields keep
 * their current value.
 */

import { apiClient } from '../client'
import type { PaginatedResponse } from '@/types'
import type { AccountCapabilityLearned } from '@/utils/accountCapability'

export interface ResilienceRange { min: number; max: number }

export interface GatewayResilienceSettings {
  enabled: boolean
  failure: {
    transient_cooldown_seconds: number
    retry_after_cap_seconds: number
    balance_keywords_extra: string[]
    /** 0.4.4: only real capacity signals count as capacity (W2.1). */
    decision_v2: boolean
    /** Move a request refused by a relay's own group filter to another upstream site. */
    relay_group_block: { mode: 'off' | 'groups' | 'all'; groups: number[] }
  }
  session: {
    enabled: boolean
    streak_threshold: number
    streak_window_seconds: number
    avoid_seconds: number
    /** Rebind on the first failure after output instead of waiting for the streak; needs session.enabled. */
    post_output_rebind: boolean
  }
  last_resort: { enabled: boolean }
  /** Claude accounts slow to first output on follow-up turns rank last within their priority. */
  anthropic_latency_hold: { enabled: boolean }
  /** Pause for 5 minutes only the accounts of one upstream site that broke a stream within 60 seconds of each other. */
  same_site_hold: { enabled: boolean }
  balance: { enabled: boolean; pause_seconds: number }
  budget: {
    enabled: boolean
    max_attempts: number
    pre_output_budget_seconds: number
    budget_start: 'arrival' | 'body_eof'
    budget_cut_attribution: 'off' | 'observe' | 'enforce'
    first_output_timeout_seconds: { default: number; high: number; xhigh: number; max: number }
    anthropic_first_event_timeout_seconds: number
    gemini_first_event_timeout_seconds: number
    /** Cutoff of a nonstream Gemini text attempt; absent on older servers. */
    gemini_nonstream_timeout_seconds?: number
    model_overrides: Record<string, number>
    same_account_retry_max: number
    gemini_same_account_retries: number
    upstream_retry_after_cap_seconds: number
  }
  keepalive: { enabled: boolean; delay_seconds: number; interval_seconds: number; edges: string[]; skip_official_oauth: boolean }
  /** gemini_text_stall_seconds replaces text_stall_seconds for Gemini; absent on older servers. */
  stall: { enabled: boolean; text_stall_seconds: number; gemini_text_stall_seconds?: number }
  disconnect: {
    enabled: boolean
    cancel_undelivered: boolean
    partial_drain_max_seconds: number
    abuse_guard: { enabled: boolean; threshold_per_hour: number; mode: string }
  }
  errors: {
    enabled: boolean
    no_account_retry_after: ResilienceRange
    config_retry_after_seconds: number
    reservation_retry_after_seconds: number
    negative_cache_seconds: number
    fast_fail: { enabled: boolean; window_seconds: number; threshold: number }
    turn_cap: { enabled: boolean; failures: number; window_seconds: number }
    /** 0.4.4: a synthesized response.failed may carry error.headers.retry-after (W5.3). */
    failed_frame_retry_after: boolean
    /** 0.4.4: Retry-After cap for Codex requests, 0 turns it off (W5.5). */
    codex_retry_after_cap_seconds: number
  }
  fallback_group: { enabled: boolean; return_stable_seconds: number; binding_ttl_seconds: number }
  reservation: { cache_aware_estimate: boolean; output_p99_cap: boolean }
  /** 0.4.4: what may be held back before the first content and how a stream must end (W1.1, W1.2). */
  stream: { prelude_staging: boolean; native_prelude_whitelist: boolean; strict_terminal: boolean }
  /** 0.4.4: learn accounts that only accept streaming requests (W6). */
  capability: { stream_only_learning: boolean; learn_ttl_seconds: number }
  /**
   * Codex collaboration messages in plaintext: native Responses HTTP from the Codex client only,
   * and only on accounts with extra.openai_collaboration_plaintext. `models` are the verified
   * outbound models after mapping (at most 16, 1 to 128 characters each, no duplicates).
   */
  collaboration_plaintext: { enabled: boolean; models: string[]; observe_coverage?: boolean }
  encrypted_state?: EncryptedStateSettings
  /** Older backends omit this section. Only records defaults to true. */
  collab?: CollaborationSettings
  /**
   * Standalone function_call_output items (agent namespace, no call_id) that third-party relays
   * reject. `admin_names` extends the built-in names (at most 64, ^[A-Za-z0-9_]{1,128}$, no
   * built-in names). Accounts override the mode with extra.openai_fco_compat_mode.
   */
  fco_compat: { mode: FCOCompatMode; admin_names: string[] }
}

export interface EncryptedStateSettings {
  group_overrides: Record<string, EncryptedStateGroupOverride>
  rollout_percent: number
  compaction_holdout_percent: number
  current_task_holdout_percent: number
  marker_detection: boolean
  classifier: 'legacy' | 'shadow'
  negative_ttl_seconds: number
  negative_tenant_max_items: number
  negative_global_max_items: number
  compaction_on_reject: 'legacy_omit' | 'inform_then_omit'
  compaction_notice_ttl_seconds: number
  current_task_on_reject: 'legacy_marker' | 'fail'
  gemini_bridge_provenance: boolean
  gemini_bridge_sentinel: 'off' | 'legacy_bridge'
  gemini_native_missing_signature: 'preserve' | 'sentinel'
  grok_compact_failed_status: 'as_upstream' | 'legacy_completed'
  claude_signature_clock: 'request_budget' | 'fixed_10s'
  origin_retry: 'off' | 'shadow'
  issuer_wait_seconds: number
  collab_lossless_send: 'off' | 'on'
  error_budget: {
    mode: 'observe' | 'enforce'
    window_seconds: number
    max_new_visible_per_group: number
    max_group_share_of_baseline: number
    max_child_terminal_per_group: number
  }
  lossy_grants: Array<{
    group_id: number
    category: 'compaction_omit' | 'm3_marker_current_task'
    max_count: number
    expires_at: string
    reviewer: string
    end_condition: string
    version: number
  }>
}

export interface EncryptedStateGroupOverride {
  gemini_bridge_provenance?: boolean
  rollout_percent?: number
  compaction_holdout_percent?: number
  current_task_holdout_percent?: number
  marker_detection?: boolean
  classifier?: 'legacy' | 'shadow'
  negative_ttl_seconds?: number
  negative_tenant_max_items?: number
  compaction_on_reject?: 'legacy_omit' | 'inform_then_omit' | 'fail' | 'omit'
  compaction_notice_ttl_seconds?: number
  current_task_on_reject?: 'legacy_marker' | 'fail' | 'marker'
  gemini_bridge_sentinel?: 'off' | 'legacy_bridge'
  gemini_native_missing_signature?: 'preserve' | 'sentinel'
  grok_compact_failed_status?: 'as_upstream' | 'legacy_completed'
  claude_signature_clock?: 'request_budget' | 'fixed_10s'
  origin_retry?: 'off' | 'shadow' | 'on'
  issuer_wait_seconds?: number
  collab_lossless_send?: 'off' | 'on'
  error_budget?: {
    max_new_visible_per_group?: number
    max_group_share_of_baseline?: number
    max_child_terminal_per_group?: number
  }
}

export type FCOCompatMode = 'off' | 'reactive' | 'proactive'

export interface CollaborationSettings {
  incremental_declarations: boolean
  records: boolean
  tree_affinity: boolean
  ladder: boolean
  lossless_first: boolean
  local_ending: { mode: 'off' | 'groups' | 'all'; groups: number[] }
  record_routing: boolean
  strict_marker_veto: boolean
}

/** Preserve server extensions verbatim; the UI validates only deliberate edits. */
export type GatewayResilienceSettingsDocument = Omit<GatewayResilienceSettings, 'collab'> & { collab?: unknown }

export interface GatewayResilienceSettingsResponse {
  lossy_grant_consumption_enabled?: boolean
  settings: GatewayResilienceSettingsDocument
  defaults: GatewayResilienceSettingsDocument
}

export interface ResilienceMetricRow {
  name: string
  group_id?: number
  account_id?: number
  label?: string
  count: number
}

export interface ResilienceStats {
  window_seconds: number
  scope: string
  counters: ResilienceMetricRow[]
}

export interface UndeliveredRequest {
  id: number
  /** The gateway's own key for the request (null on rows written before it was recorded). */
  gateway_request_id: string | null
  request_id: string
  client_request_id: string
  user_id?: number
  api_key_id?: number
  group_id?: number
  account_id?: number
  platform: string
  model: string
  inbound_endpoint: string
  disconnect_stage: string
  duration_ms: number
  upstream_usage?: Record<string, unknown>
  estimated_upstream_cost: number
  billed: boolean
  created_at: string
}

export interface UndeliveredQuery {
  page?: number
  page_size?: number
  user_id?: number
  api_key_id?: number
  group_id?: number
  since?: string
  until?: string
}

/** One account as gateway resilience sees it (design §4.4). */
export interface ResilienceAccountExplanation {
  account_id: number
  name: string
  platform: string
  priority: number
  tier: 'none' | 'soft' | 'hard'
  reason?: string
  recover_at?: string
  session_failures?: number
  avoided?: boolean
  /** 0.4.4: what was learned about the account, shown whatever the query. */
  capability_learned?: AccountCapabilityLearned[]
}

/** Read-only resilience view of a group and, when given, one session. */
export interface ResilienceExplanation {
  group_id: number
  enabled: boolean
  /** Set when the group rejects the model before any account is chosen. */
  model_restriction?: 'not_allowed' | 'channel_pricing'
  healthy_count: number
  accounts: ResilienceAccountExplanation[]
  last_resort?: { account_id: number; recover_at?: string }
  fallback_group?: { group_id: number; name: string; usable: boolean; fallback_healthy: boolean; would_move: boolean }
  session?: { failures: number; avoided: number[] }
}

export interface ResilienceExplainQuery {
  session_hash?: string
  model?: string
  /** 0.4.4: with stream=false, explain a non-streaming request of this protocol (learned stream-only accounts are skipped). */
  protocol?: 'responses' | 'chat'
  stream?: boolean
}

const base = '/admin'

export async function getSettings(): Promise<GatewayResilienceSettingsResponse> {
  const { data } = await apiClient.get<GatewayResilienceSettingsResponse>(`${base}/settings/gateway-resilience`)
  return data
}

export async function updateSettings(settings: GatewayResilienceSettingsDocument): Promise<GatewayResilienceSettingsResponse> {
  const { data } = await apiClient.put<GatewayResilienceSettingsResponse>(`${base}/settings/gateway-resilience`, settings)
  return data
}

export async function stats(window = '1h'): Promise<ResilienceStats> {
  const { data } = await apiClient.get<ResilienceStats>(`${base}/resilience/stats`, { params: { window } })
  return data
}

export async function listUndelivered(query: UndeliveredQuery = {}): Promise<PaginatedResponse<UndeliveredRequest>> {
  const { data } = await apiClient.get<PaginatedResponse<UndeliveredRequest>>(`${base}/resilience/undelivered`, { params: query })
  return data
}

export async function explain(groupId: number, query: ResilienceExplainQuery = {}): Promise<ResilienceExplanation> {
  const { data } = await apiClient.get<ResilienceExplanation>(`${base}/resilience/groups/${groupId}/explain`, { params: query })
  return data
}

export const resilienceAPI = {
  getSettings,
  updateSettings,
  stats,
  listUndelivered,
  explain
}

export default resilienceAPI

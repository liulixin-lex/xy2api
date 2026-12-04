/**
 * The accounts table's optional plan, privacy and plan-expiry columns (round 18, G1: one field a column). Until round 18
 * the three sat with the platform and the type in one optional "platform / type" column (PlatformTypeBadge's second
 * and third rows); the words, icons and washes are that badge's, unchanged (colours unchanged this round).
 */
import type { AccountPlatform, AccountType } from '@/types'
import { normalizePlanType, openAIPlanTypeLabel } from '@/utils/planType'

type Translate = (key: string, params?: Record<string, unknown>) => string

export interface PlanView {
  label: string
  className: string
  /** Grok's free plan has its own mark, the paid tiers a bolt. */
  icon: 'grok-free' | 'bolt' | null
}

const FREE_PLANS = new Set(['free', 'basic', 'xbasic'])

function planLabel(platform: AccountPlatform, planType: string, t: Translate): string {
  const key = normalizePlanType(planType)
  if (!key) return ''
  // ChatGPT's plan names (Pro 100 / Pro 200 / Pro 500, Business / Business Premium) are OpenAI's only.
  if (platform === 'openai') {
    const label = openAIPlanTypeLabel(planType)
    if (label) return label
  }
  switch (key) {
    case 'plus': return 'Plus'
    case 'team': return 'Team'
    case 'chatgptpro':
    case 'pro': return 'Pro'
    case 'free':
    case 'basic': return platform === 'grok' ? 'Grok Free' : 'Free'
    case 'supergrok': return 'SuperGrok'
    case 'supergroklite': return 'SuperGrok Lite'
    case 'supergrokplus': return 'SuperGrok Plus'
    case 'supergrokheavy': return 'SuperGrok Heavy'
    case 'heavy': return 'Heavy'
    case 'xbasic': return 'X Basic'
    case 'abnormal': return t('admin.accounts.subscriptionAbnormal')
    default: return planType
  }
}

const TYPE_WASH = 'pt-plan--type'

function planClass(platform: AccountPlatform, key: string): string {
  if (key === 'abnormal') return 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400'
  if (FREE_PLANS.has(key)) return 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
  if (platform === 'grok') {
    if (key.includes('heavy')) return 'bg-purple-100 text-purple-600 dark:bg-purple-900/30 dark:text-purple-300'
    if (key.includes('supergrok')) return 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-300'
    return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
  }
  if (key === 'plus') return 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300'
  if (key === 'team' || key === 'selfservebusinessprolite' ||
    (platform === 'openai' && ['selfservebusinessusagebased', 'business', 'enterprise', 'ent26', 'enterprisecbpautomation', 'enterprisecbpusagebased', 'edu', 'eduplus', 'edupro'].includes(key))) {
    return 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300'
  }
  if (key === 'pro' || key === 'chatgptpro' || key === 'prolite' || (platform === 'openai' && key === 'promax')) {
    return 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300'
  }
  return TYPE_WASH
}

/** The account's plan as PlatformTypeBadge wrote it, or null without one. */
export function accountPlan(platform: AccountPlatform, planType: string | undefined, t: Translate): PlanView | null {
  if (!planType) return null
  const label = planLabel(platform, planType, t)
  if (!label) return null
  const key = normalizePlanType(planType)
  const icon = platform !== 'grok' ? null : FREE_PLANS.has(key) ? 'grok-free' : key === 'supergrok' || key.includes('heavy') ? 'bolt' : null
  return { label, className: planClass(platform, key), icon }
}

/** A paid plan's end date ("2026-12-31"), or '' (none, a free plan, or not a date). */
export function planExpiresOn(planType: string | undefined, expiresAt: string | undefined): string {
  if (!expiresAt || !planType || FREE_PLANS.has(normalizePlanType(planType))) return ''
  const date = new Date(expiresAt)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export interface PrivacyView {
  label: string
  title: string
  className: string
  /** The shield's path (24px box): a tick when the setting holds, a mark when it failed. */
  icon: string
}

const SHIELD_CHECK = 'M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z'
const SHIELD_X = 'M12 9v3.75m0-10.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285zM12 18h.008v.008H12V18z'

/** The privacy setting of an OpenAI or Antigravity OAuth account, or null. */
export function accountPrivacy(platform: AccountPlatform, type: AccountType, mode: string | undefined, t: Translate): PrivacyView | null {
  if (type !== 'oauth' || !mode || (platform !== 'openai' && platform !== 'antigravity')) return null
  const ok = 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400'
  const fail = 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400'
  switch (mode) {
    case 'training_off': return { label: 'Private', title: t('admin.accounts.privacyTrainingOff'), className: ok, icon: SHIELD_CHECK }
    case 'training_set_cf_blocked': return { label: 'CF', title: t('admin.accounts.privacyCfBlocked'), className: 'bg-yellow-100 text-yellow-600 dark:bg-yellow-900/30 dark:text-yellow-400', icon: SHIELD_X }
    case 'training_set_failed': return { label: 'Fail', title: t('admin.accounts.privacyFailed'), className: fail, icon: SHIELD_X }
    case 'privacy_set': return { label: 'Private', title: t('admin.accounts.privacyAntigravitySet'), className: ok, icon: SHIELD_CHECK }
    case 'privacy_set_failed': return { label: 'Fail', title: t('admin.accounts.privacyAntigravityFailed'), className: fail, icon: SHIELD_X }
    default: return null
  }
}

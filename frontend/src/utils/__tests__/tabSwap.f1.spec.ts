import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Round 11, F1 (M's report §9 item 5): tab content that still switched in a single frame. Each place now brings the new
 * content in: a drawer through its swap key (UiDrawer), panels kept alive with v-show through v-swap-in after their
 * v-show, v-if / v-else branches through <SwapIn>. The mechanisms have their own tests (UiDrawer.spec, swapIn.spec);
 * this one keeps every place wired.
 */
const source = (path: string) => readFileSync(resolve(process.cwd(), 'src', path), 'utf8')

const drawers: Record<string, string> = {
  'features/prompt-audit/components/EventDetailDrawer.vue': 'tab',
  'components/admin/proxy/drawer/ProxyDrawer.vue': 'tab',
  'components/admin/group/drawer/GroupDrawer.vue': 'tab',
  'components/admin/redeem/RedeemDrawer.vue': 'tab',
  'components/admin/announcements/drawer/AnnouncementDrawer.vue': 'tab',
  'components/admin/user/drawer/UserDrawer.vue': 'tab',
  'components/admin/channel/drawer/ChannelDrawer.vue': 'tab',
  'components/admin/subscription/drawer/SubscriptionDrawer.vue': 'tab',
  'components/admin/dashboard/DashboardDrawers.vue': 'tab',
  'components/admin/account/drawer/AccountDrawer.vue': 'shownTab',
  'components/admin/promo/PromoDrawer.vue': 'tab',
  'views/admin/ops/components/OpsHealthDrawer.vue': 'tab',
  'views/admin/ops/components/OpsCodeErrorsDrawer.vue': 'view',
  'views/admin/ops/components/OpsSystemLogTable.vue': 'drawerTab',
  'views/admin/orders/OrderDrawer.vue': 'tab',
  'views/admin/ops/components/OpsResilienceDrawer.vue': 'tab'
}

const shownPanels: Record<string, [string, number]> = {
  'features/prompt-audit/PromptAuditView.vue': ['activeTab', 2],
  'views/admin/UsageView.vue': ['activeTab', 3],
  'views/admin/ChannelsView.vue': ['activeTab', 2],
  'components/admin/account/IQCheckResultsModal.vue': ['selected', 1],
  'components/admin/monitor/MonitorTemplateManagerDialog.vue': ['activeProvider', 1]
}

const branches = [
  'views/KeyUsageView.vue',
  'features/support-widget/SupportWidgetPanel.vue',
  'views/admin/SupportTicketsView.vue',
  'views/admin/ChannelMonitorView.vue',
  'views/user/ChannelStatusV2View.vue',
  'views/admin/ProxiesView.vue',
  'views/admin/RiskControlView.vue'
]

describe('tab content comes in (F1)', () => {
  it.each(Object.entries(drawers))('%s hands its drawer the tab as the swap key', (path, key) => {
    expect(source(path)).toMatch(new RegExp(`<UiDrawer\\b[^>]*:swap-key="${key}"`))
  })

  it.each(Object.entries(shownPanels))('%s brings its shown panel in', (path, [key, count]) => {
    const text = source(path)
    expect(text.split(`v-swap-in="${key}"`).length - 1).toBe(count)
    expect(text).toContain("import { vSwapIn } from '@/utils/swapIn'")
    // after the v-show, so the hidden panels stay still
    for (const tag of text.match(/<[a-zA-Z][^>]*v-swap-in="[^"]*"[^>]*>/g) ?? []) {
      if (tag.includes('v-show')) expect(tag.indexOf('v-show')).toBeLessThan(tag.indexOf('v-swap-in'))
    }
  })

  /** The first element tag inside each <SwapIn>, past whitespace and comments. */
  const tagsAfterSwapIn = (text: string): string[] => {
    const tags: string[] = []
    for (let at = text.indexOf('<SwapIn>'); at >= 0; at = text.indexOf('<SwapIn>', at + 1)) {
      let rest = text.slice(at + '<SwapIn>'.length).trimStart()
      while (rest.startsWith('<!--')) {
        const end = rest.indexOf('-->')
        rest = end < 0 ? '' : rest.slice(end + 3).trimStart()
      }
      tags.push(rest.slice(0, rest.indexOf('>') + 1))
    }
    return tags
  }

  it.each(branches)('%s swaps its tab branches through <SwapIn>', (path) => {
    const text = source(path)
    expect(tagsAfterSwapIn(text).some((tag) => /^<[A-Za-z][^>]*\bv-if=/.test(tag))).toBe(true)
    expect(text).toContain("import SwapIn from '@/components/ui/SwapIn'")
  })
})

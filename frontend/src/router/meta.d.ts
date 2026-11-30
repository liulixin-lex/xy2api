/**
 * Type definitions for Vue Router meta fields
 * Extends the RouteMeta interface with custom properties
 */

import 'vue-router'
import type { AdminModuleId } from '@/types/adminAccess'

declare module 'vue-router' {
  interface RouteMeta {
    /**
     * Whether this route requires authentication
     * @default true
     */
    requiresAuth?: boolean

    /**
     * Whether this route requires admin role
     * @default false
     */
    requiresAdmin?: boolean

    /** Admin module that grants this page (view level), or 'super_only'. Required on every requiresAdmin route. */
    permission?: AdminModuleId | 'super_only'

    /**
     * The page always sits in the app's frame (<AppLayout>): App.vue keeps one frame mounted across these routes, so
     * moving between them swaps only the page. Leave it off for pages whose frame depends on their own state.
     */
    shell?: boolean

    /**
     * Page title for this route
     */
    title?: string

    /**
     * Optional breadcrumb items for navigation
     */
    breadcrumbs?: Array<{
      label: string
      to?: string
    }>

    /**
     * Icon name for this route (for sidebar navigation)
     */
    icon?: string

    /**
     * Whether to hide this route from navigation menu
     * @default false
     */
    hideInMenu?: boolean

    /**
     * Whether this route requires internal payment system to be enabled
     * @default false
     */
    requiresPayment?: boolean

    /**
     * 是否要求风控中心功能开关已启用
     * @default false
     */
    requiresRiskControl?: boolean

    /**
     * Whether the support ticket (客户服务) switch must be on
     * @default false
     */
    requiresSupportTickets?: boolean

    /**
     * Hide the floating support chat bubble on this page
     * @default false
     */
    hideSupportWidget?: boolean

    /**
     * 是否要求订阅功能开关（subscription_enabled，opt-out）未被显式关闭
     * @default false
     */
    requiresSubscription?: boolean

    /**
     * i18n key for the page title
     */
    titleKey?: string

    /**
     * i18n key for the page description
     */
    descriptionKey?: string
  }
}

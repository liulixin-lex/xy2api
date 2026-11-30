/**
 * The most rows a page holds where a list's API caps its page size below the largest one a site can offer (1000:
 * setting_parse.go normalizeTablePreferences). Asked for more, these APIs serve the cap; the payment orders also echo
 * the size asked for, so a pager counting that size would leave the later rows out of reach.
 *
 * A page that offers the site's sizes passes its list's cap to the pager (maxPageSize), asks for no more, and pages by
 * the size the answer comes back with (review 11, G1 #1 for the risk log, G3 #1 for the rest). Each value is the
 * backend's own cap, its source named beside it.
 */
export const API_PAGE_CAPS = {
  /** admin/channel_monitor_handler.go List: monitorMaxPageSize */
  channelMonitors: 100,
  /** service/content_moderation.go ListLogs */
  riskLogs: 100,
  /** handler/redeem_handler.go GetHistory */
  redeemHistory: 100,
  /** handler/usage_handler.go ListErrors */
  myErrorRequests: 100,
  /** service/payment_service.go applyPagination (maxPageSize); the handlers echo the size asked for */
  paymentOrders: 100,
  /** service/support_ticket.go list: supportTicketMaxPageSize */
  supportTickets: 100,
  /** admin/affiliate_handler.go parseAffiliateRecordFilter (invites, rebates, transfers) */
  affiliateRecords: 100,
  /** admin/audit_log_handler.go List */
  auditLogs: 200,
  /** admin/ops_system_log_handler.go ListSystemLogs */
  opsSystemLogs: 200,
  /** admin/ops_handler.go ListRequestDetails */
  opsRequestDetails: 100,
  /** admin/ops_handler.go GetErrorLogs, ListRequestErrors, ListUpstreamErrors */
  opsErrorLogs: 500
} as const

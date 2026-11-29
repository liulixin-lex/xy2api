// Batch 3D redesigned pages: audit logs, announcements, support tickets, risk control, prompt audit and the ops
// dialogs (settings, alert rules, error and request details).
export default {
  opsDesk: {
    rulesCount: '{n} rules',
    errFilters: { code: 'Status code', phase: 'Phase', owner: 'Owner', view: 'Scope', allCodes: 'All codes', allPhases: 'All phases', allOwners: 'All owners' }
  },
  annDesk: {
    tabs: { overview: 'Overview', edit: 'Edit' },
    targeting: 'Audience',
    content: 'Content',
    record: 'Record',
    created: 'Created',
    updated: 'Updated',
    orGroup: 'Group {n}',
    noChange: 'Nothing changed',
    starts: 'Starts',
    ends: 'Ends',
    window: 'Starts / Ends'
  },
  auditDesk: {
    rangeAll: 'All',
    rangeChip: 'Window',
    custom: {
      fill: 'Fill in the start and the end',
      order: 'The end must be after the start',
      apply: 'Apply'
    },
    open: 'View details',
    drawer: {
      request: 'Request',
      actor: 'Actor',
      path: 'Path',
    }
  }
}

// The redesigned list pages of batch 3C (proxies, subscriptions, channels, channel monitor): the shared tool row and
// each page's bar, drawer and quick edit.
export default {
  paperList: {
    moreFilters: 'Filters',
    clearFilters: 'Clear filters',
    range: '{from}–{to} / {total}',
    moreActions: 'More actions'
  },
  proxiesDesk: {
    all: 'All',
    searchChip: 'Search',
    showPassword: 'Show password',
    hidePassword: 'Hide password',
    tools: {
      testAll: 'Test all connections',
      qualityAll: 'Quality check all',
      testSelected: 'Test {n} ticked',
      qualitySelected: 'Check {n} ticked'
    },
    drawer: {
      tabs: { overview: 'Overview', accounts: 'Accounts', edit: 'Edit' },
      connection: 'Connection',
      exit: 'Exit and quality',
      quality: 'Quality',
      updatedAt: 'Updated',
      fullEdit: 'Full edit',
      revert: 'Revert',
      saved: 'Saved · {time}'
    }
  }
}

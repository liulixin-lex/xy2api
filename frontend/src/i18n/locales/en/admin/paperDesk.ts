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
  },
  subscriptionsDesk: {
    platform: 'Platform',
    bulk: { extend: 'Adjust', reset_quota: 'Reset quota', revoke: 'Revoke', restore: 'Restore' },
    assign: { mode: 'Mode' },
    drawer: {
      tabs: { overview: 'Overview' },
      startsAt: 'Starts',
      createdAt: 'Created',
      revokedAt: 'Revoked',
      newExpiry: 'New expiry',
      saved: 'Adjusted · {time}'
    }
  },
  channelsDesk: {
    platforms: 'Platforms',
    models: '{n} models',
    intervals: '{n} intervals',
    updatedAt: 'Updated',
    fullEdit: 'Full edit',
    saved: 'Saved · {time}',
    tabs: { overview: 'Overview', edit: 'Edit' }
  },
  monitorDesk: {
    models: 'Models',
    primary: 'Primary model',
    extraModels: '{n} more models',
    lastChecked: 'Last checked',
    createdAt: 'Created',
    keyUnavailable: 'Key unreadable; enter it again',
    systemMode: 'System mode',
    sections: { run: 'Run' }
  }
}

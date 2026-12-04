// The redesigned list pages of batch 3C (proxies, subscriptions, channels, channel monitor): each page's bar, drawer
// and quick edit. The shared tool row's words are admin.listDesk (listDesk.ts).
export default {
  proxiesDesk: {
    all: 'All',
    searchChip: 'Search',
    showPassword: 'Show password',
    hidePassword: 'Hide password',
    tools: {
      testAll: 'Test all connections',
      qualityAll: 'Quality check all'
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
    // Round 18 (G1): the user and the group split into columns of their own.
    email: 'Email',
    username: 'User name',
    userId: 'User ID',
    rate: 'Rate',
    bulk: { extend: 'Adjust', reset_quota: 'Reset quota', revoke: 'Revoke', restore: 'Restore' },
    assign: { mode: 'Mode' },
    drawer: {
      tabs: { overview: 'Overview' },
      startsAt: 'Starts',
      createdAt: 'Created',
      revokedAt: 'Revoked',
      newExpiry: 'New expiry',
      saved: 'Adjusted · {time}',
      cannotShortenExpired: 'An expired subscription can only be extended'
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
    keyOk: 'Readable',
    systemMode: 'System mode',
    sections: { run: 'Run' }
  }
}

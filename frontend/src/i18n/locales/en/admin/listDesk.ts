// The redesigned list pages of batch 3A (users, groups): the shared tool row, the users' and the groups' bars and
// drawers.
export default {
  listDesk: {
    moreFilters: 'Filters',
    clearFilters: 'Clear filters',
    range: '{from}–{to} / {total}',
    all: 'All',
    any: 'Any',
    moreActions: 'More actions',
    number: {
      required: 'Enter a number',
      min: 'Must be at least {min}',
      max: 'Must be at most {max}',
      integer: 'Must be a whole number',
      decimals: 'At most {n} decimal places',
      step: 'Must be a multiple of {step}'
    },
    revisionConflict: 'Changed elsewhere'
  },
  usersDesk: {
    stampTip: 'Balance, concurrency and recent activity update every 10 s; usage every 30 s',
    keyStatus: {
      active: 'Active',
      inactive: 'Inactive',
      quota_exhausted: 'Quota used up',
      expired: 'Expired'
    },
    drawer: {
      tabs: { overview: 'Overview', keys: 'API keys', edit: 'Edit' },
      balance: 'Balance',
      frozen: 'Held {n}',
      usage: 'Actual cost',
      usageFailed: 'Could not load the usage',
      account: 'Account',
      rpm: 'RPM limit',
      unlimited: 'No limit',
      access: 'Groups',
      publicGroups: 'Public groups',
      publicAll: 'All',
      publicRestricted: 'Ticked ones only',
      noExpiry: 'No expiry',
      neverUsed: 'Never used',
      manageKeys: 'Manage keys',
      basics: 'Basics',
      limits: 'Limits',
      rpmInvalid: 'The RPM limit is a whole number of 0 or more; 0 is no limit',
      fullEdit: 'Full edit',
      revert: 'Revert',
      saved: 'Saved · {time}'
    }
  },
  groupsDesk: {
    stampTip: 'Account counts update every 10 s; capacity every 5 s and costs every 30 s',
    drawer: {
      tabs: { overview: 'Overview', edit: 'Edit' },
      concurrency: 'Concurrency',
      sessions: 'Sessions',
      noCapacity: 'No capacity data',
      billing: 'Billing and limits',
      rpmLimit: 'RPM limit',
      unlimited: 'No limit',
      limits: 'Subscription limits',
      basics: 'Basics',
      nameRequired: 'Enter the group name',
      fullEdit: 'Full edit',
      revert: 'Revert',
      saved: 'Saved · {time}'
    }
  }
}

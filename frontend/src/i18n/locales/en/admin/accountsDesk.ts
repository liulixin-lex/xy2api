// The redesigned accounts page (batch 2C): the status strip, the tool row, the floating bar and the account drawer.
export default {
  accountsDesk: {
    strip: {
      ariaLabel: 'Filter by status',
      total: 'All',
      allStatuses: 'All statuses, {n} in total',
      overload: 'Overloaded',
      siteWide: 'Site',
      statuses: {
        active: 'Active',
        error: 'Error',
        rate_limited: 'Rate limited',
        temp_unschedulable: 'Paused for now',
        unschedulable: 'Unschedulable',
        inactive: 'Inactive',
        disabled: 'Disabled'
      }
    },
    bar: {
      stampTip: 'Rows update every 3 s; status counts every 30 s',
      chipsMore: '{n} more filters',
      failed: 'Failed in the last action'
    },
    tools: {
      platforms: 'Platform',
      allPlatforms: 'All',
      allGroups: 'All groups',
      range: '{from}–{to} / {total}',
      columns: 'Columns'
    },
    bulk: {
      more: 'More bulk actions',
      result: '{action} · {ok} done',
      failed: '{n} failed',
      showFailed: 'Show the {n} failed accounts',
      selectedAll: 'All {n} results selected'
    },
    rate: {
      overLimit: 'Error rate above the {limit} reference of "{group}"'
    },
    drawer: {
      open: 'Open the details of {name}',
      openShort: 'Details',
      tabs: {
        overview: 'Overview',
        quality: 'Quality',
        usage: 'Usage windows',
        edit: 'Edit'
      },
      sub: '{platform} · ID {id}',
      head: {
        status: 'Status',
        schedule: 'Scheduling',
        concurrency: 'Concurrency',
        upstreamRate: 'Upstream rate',
        accountRate: 'Account rate',
        schedulable: 'Schedulable',
        notSchedulable: 'Not scheduled',
        priority: 'Priority {n}'
      },
      overLine: 'Recent error rate {rate} is above {groups}',
      overLineGroup: 'the reference line of group "{name}"',
      overview: {
        days: '{n} d',
        daysLabel: 'Days',
        metrics: 'Overview metrics',
        requests: 'Requests',
        tokens: 'Tokens',
        userCost: 'Charged',
        accountCost: 'Account cost',
        standard: 'Standard',
        dailyAvg: 'Daily avg',
        activeDays: '{n} active days',
        inProgress: 'In progress',
        noData: 'No data',
        today: 'Today',
        asOf: 'as of {time}',
        models: 'Models · by {metric}',
        endpoints: 'Inbound endpoints',
        upstream: 'Upstream',
        countTotal: '{n} · total {total}',
        rankMeta: 'Requests {requests} · Tokens {tokens} · Account cost {account} · Standard {standard}',
        loadFailed: 'Could not load the stats',
        retry: 'Retry',
        allStats: 'Full stats',
        trend: '{metric} trend'
      },
      quality: {
        title: 'Quality scheduling',
        unsupported: 'Only OpenAI accounts take part in quality scheduling',
        globalOn: 'On site-wide',
        globalOff: 'Off site-wide',
        stale: 'Stale',
        collectedAt: 'Collected {time}',
        since: 'Since {time}',
        lastHour: 'Last hour',
        scope: 'All groups and models · by upstream attempt',
        noSummary: 'No quality summary for this account',
        noSamples: 'No upstream attempts in the last hour',
        globalOffLine: 'Off site-wide: no group verdict applies, the account is scheduled as usual',
        staleLine: 'The summary is stale: verdicts do not apply for now',
        groups: 'Groups',
        verdict: 'Verdict {v}',
        notEffective: 'not applied',
        openPanel: 'Open the quality panel',
        noGroups: 'No groups',
        exempt: 'Exempt'
      },
      usage: {
        title: 'Usage windows',
        concurrency: 'Concurrency',
        inFlight: 'In flight',
        rpm: 'RPM',
        snapshot: 'Snapshot · {time}',
        groupShare: 'This group {n}'
      },
      edit: {
        basics: 'Account',
        name: 'Name',
        notes: 'Notes',
        schedule: 'Scheduling',
        schedulable: 'Schedulable',
        priority: 'Priority',
        groups: 'Groups',
        capacity: 'Capacity',
        concurrency: 'Concurrency',
        baseRpm: 'Base RPM',
        baseRpmOff: 'No limit',
        billing: 'Rate',
        rateMultiplier: 'Account rate',
        save: 'Save',
        revert: 'Revert',
        saved: 'Saved · {time}',
        invalid: 'This value is not valid',
        full: 'Full edit',
        noGroups: 'No groups to choose',
        otherPlatform: 'Other platform',
        mixedConfirm: 'The groups include another platform; confirm to save',
        conflict: '{fields} changed elsewhere meanwhile; saving overwrites it',
        overwrite: 'Overwrite',
        partSaved: '{fields} saved; scheduling not saved: {reason}',
        listJoin: ', '
      }
    }
  }
}

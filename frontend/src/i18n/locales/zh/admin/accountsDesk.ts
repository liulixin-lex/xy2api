// The redesigned accounts page (batch 2C): the status strip, the tool row, the floating bar and the account drawer.
export default {
  accountsDesk: {
    strip: {
      ariaLabel: '按状态筛选',
      total: '共',
      allStatuses: '全部状态，共 {n}',
      overload: '过载',
      siteWide: '全站',
      statuses: {
        active: '正常',
        error: '错误',
        rate_limited: '限流',
        temp_unschedulable: '临时不可调度',
        unschedulable: '不可调度',
        inactive: '停用',
        disabled: '已禁用'
      }
    },
    bar: {
      stampTip: '行数据每 3 秒更新；状态计数每 30 秒更新',
      chipsMore: '另 {n} 项筛选',
      failed: '本次操作失败'
    },
    tools: {
      platforms: '平台',
      allPlatforms: '全部',
      allGroups: '全部分组',
      range: '{from}–{to} / {total}',
      columns: '列设置'
    },
    bulk: {
      more: '更多批量操作',
      result: '{action} · 成功 {ok}',
      failed: '失败 {n}',
      showFailed: '筛出失败的 {n} 个账号',
      selectedAll: '已选全部 {n} 个结果'
    },
    rate: {
      overLimit: '错误率高于「{group}」参考上限 {limit}'
    },
    drawer: {
      open: '打开 {name} 的明细',
      openShort: '明细',
      tabs: {
        overview: '概览',
        quality: '质量',
        usage: '用量窗口',
        edit: '编辑'
      },
      sub: '{platform} · ID {id}',
      head: {
        status: '状态',
        schedule: '调度',
        concurrency: '并发',
        upstreamRate: '上游倍率',
        accountRate: '账号倍率',
        schedulable: '可调度',
        notSchedulable: '不调度',
        priority: '优先级 {n}'
      },
      overLine: '近期错误率 {rate} 高于{groups}',
      overLineGroup: '「{name}」组参考上限',
      overview: {
        days: '{n} 天',
        daysLabel: '统计天数',
        metrics: '概览指标',
        requests: '请求',
        tokens: 'Token',
        userCost: '实扣',
        accountCost: '账号成本',
        standard: '标准',
        dailyAvg: '日均',
        activeDays: '有记录 {n} 天',
        inProgress: '进行中',
        noData: '无数据',
        today: '今日',
        asOf: '截至 {time}',
        models: '模型 · 按{metric}',
        endpoints: '入站端点',
        upstream: '上游',
        countTotal: '{n} 个 · 合计 {total}',
        rankMeta: '请求 {requests} · Token {tokens} · 账号成本 {account} · 标准 {standard}',
        loadFailed: '统计读取失败',
        retry: '重试',
        allStats: '完整统计',
        trend: '{metric}趋势'
      },
      quality: {
        title: '质量调度',
        unsupported: '仅 OpenAI 账号参与质量调度',
        globalOn: '全局开启',
        globalOff: '全局关闭',
        stale: '已陈旧',
        collectedAt: '采集于 {time}',
        since: '{time} 起',
        lastHour: '近 1 小时',
        scope: '全部组、全部模型合计 · 按上游尝试',
        noSummary: '没有这个账号的质量摘要',
        noSamples: '近 1 小时没有上游尝试',
        globalOffLine: '全局关闭：各组判定都不生效，账号按常规调度',
        staleLine: '摘要已陈旧：判定暂不生效',
        groups: '各组',
        verdict: '判定 {v}',
        notEffective: '不生效',
        openPanel: '打开质量面板',
        noGroups: '没有分组',
        exempt: '豁免'
      },
      usage: {
        title: '用量窗口',
        concurrency: '并发',
        inFlight: '在途',
        rpm: 'RPM',
        snapshot: '快照 · {time}',
        groupShare: '本组 {n}'
      },
      edit: {
        basics: '账号',
        name: '名称',
        notes: '备注',
        schedule: '调度',
        schedulable: '可调度',
        priority: '优先级',
        groups: '分组',
        capacity: '容量',
        concurrency: '并发',
        baseRpm: '基础 RPM',
        baseRpmOff: '不限',
        billing: '倍率',
        rateMultiplier: '账号倍率',
        save: '保存',
        revert: '还原',
        saved: '已保存 · {time}',
        invalid: '这一项的值不合法',
        full: '完整编辑',
        noGroups: '没有可选分组',
        otherPlatform: '其他平台',
        mixedConfirm: '所选分组含其他平台，确认后保存',
        conflict: '{fields} 刚在别处改过，保存会覆盖',
        overwrite: '覆盖保存',
        partSaved: '{fields} 已保存，调度未保存：{reason}',
        listJoin: '、'
      }
    }
  }
}

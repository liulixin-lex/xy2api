// The redesigned list pages of batch 3A (users, groups): the shared tool row, the users' and the groups' bars and
// drawers.
export default {
  listDesk: {
    moreFilters: '更多筛选',
    clearFilters: '清除筛选',
    range: '{from}–{to} / {total}',
    all: '全部',
    any: '不限',
    moreActions: '更多操作',
    number: {
      required: '请填写数值',
      min: '不能小于 {min}',
      max: '不能大于 {max}',
      integer: '需为整数',
      decimals: '最多 {n} 位小数',
      step: '需为 {step} 的倍数'
    },
    revisionConflict: '已被他人修改'
  },
  usersDesk: {
    stampTip: '余额、并发与最近活动每 10 秒更新；用量每 30 秒更新',
    keyStatus: {
      active: '启用',
      inactive: '停用',
      quota_exhausted: '额度用尽',
      expired: '已过期'
    },
    drawer: {
      tabs: { overview: '概览', keys: 'API 密钥', edit: '编辑' },
      balance: '余额',
      frozen: '冻结 {n}',
      usage: '实扣用量',
      usageFailed: '用量读取失败',
      account: '账户',
      rpm: 'RPM 上限',
      unlimited: '不限',
      access: '可用分组',
      publicGroups: '公开分组',
      publicAll: '全部可用',
      publicRestricted: '仅限已勾选',
      noExpiry: '长期',
      neverUsed: '未使用',
      manageKeys: '管理密钥',
      basics: '基本',
      limits: '限额',
      rpmInvalid: 'RPM 上限需为不小于 0 的整数，0 表示不限',
      fullEdit: '完整编辑',
      revert: '还原',
      saved: '已保存 · {time}'
    }
  },
  groupsDesk: {
    stampTip: '账号计数每 10 秒更新；容量每 5 秒、费用每 30 秒更新',
    drawer: {
      tabs: { overview: '概览', edit: '编辑' },
      concurrency: '并发',
      sessions: '会话',
      noCapacity: '暂无容量数据',
      billing: '计费与限额',
      rpmLimit: 'RPM 上限',
      unlimited: '不限',
      limits: '订阅限额',
      basics: '基本',
      nameRequired: '请填写分组名称',
      fullEdit: '完整编辑',
      revert: '还原',
      saved: '已保存 · {time}'
    }
  }
}

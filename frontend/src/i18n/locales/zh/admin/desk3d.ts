// Batch 3D redesigned pages: audit logs, announcements, support tickets, risk control, prompt audit and the ops
// dialogs (settings, alert rules, error and request details).
export default {
  opsDesk: {
    rulesCount: '{n} 条规则',
    errFilters: { code: '状态码', phase: '阶段', owner: '归属', view: '范围', allCodes: '全部状态码', allPhases: '全部阶段', allOwners: '全部归属' }
  },
  annDesk: {
    tabs: { overview: '概览', edit: '编辑' },
    targeting: '展示条件',
    content: '内容',
    record: '记录',
    created: '创建于',
    updated: '更新于',
    orGroup: '条件组 {n}',
    noChange: '没有改动',
    starts: '开始',
    ends: '结束',
    window: '开始 / 结束'
  },
  auditDesk: {
    rangeAll: '全部',
    rangeChip: '时段',
    custom: {
      fill: '请填写开始和结束时间',
      order: '结束时间需晚于开始时间',
      apply: '应用'
    },
    open: '查看详情',
    drawer: {
      request: '请求',
      actor: '操作者',
      path: '路径',
    }
  }
}

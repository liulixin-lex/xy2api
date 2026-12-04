// The redesigned list pages of batch 3C (proxies, subscriptions, channels, channel monitor): each page's bar, drawer
// and quick edit. The shared tool row's words are admin.listDesk (listDesk.ts).
export default {
  proxiesDesk: {
    all: '全部',
    searchChip: '搜索',
    showPassword: '显示密码',
    hidePassword: '隐藏密码',
    tools: {
      testAll: '测试全部连接',
      qualityAll: '全部质量检测'
    },
    drawer: {
      tabs: { overview: '概览', accounts: '使用账号', edit: '编辑' },
      connection: '连接',
      exit: '出口与质量',
      quality: '质量',
      updatedAt: '更新时间',
      fullEdit: '完整编辑',
      revert: '还原',
      saved: '已保存 · {time}'
    }
  },
  subscriptionsDesk: {
    platform: '平台',
    // Round 18 (G1): the user and the group split into columns of their own.
    email: '邮箱',
    username: '用户名',
    userId: '用户 ID',
    rate: '倍率',
    bulk: { extend: '调整', reset_quota: '重置配额', revoke: '撤销', restore: '恢复' },
    assign: { mode: '方式' },
    drawer: {
      tabs: { overview: '概览' },
      startsAt: '开始时间',
      createdAt: '创建时间',
      revokedAt: '撤销时间',
      newExpiry: '调整后到期',
      saved: '已调整 · {time}',
      cannotShortenExpired: '已过期的订阅只能延长'
    }
  },
  channelsDesk: {
    platforms: '平台',
    models: '{n} 个模型',
    intervals: '{n} 个区间',
    updatedAt: '更新时间',
    fullEdit: '完整编辑',
    saved: '已保存 · {time}',
    tabs: { overview: '概览', edit: '编辑' }
  },
  monitorDesk: {
    models: '模型',
    primary: '主模型',
    extraModels: '另有 {n} 个附加模型',
    lastChecked: '最近检测',
    createdAt: '创建时间',
    keyUnavailable: '密钥无法读取，需重新填写',
    keyOk: '正常',
    systemMode: '系统模式',
    sections: { run: '运行' }
  }
}

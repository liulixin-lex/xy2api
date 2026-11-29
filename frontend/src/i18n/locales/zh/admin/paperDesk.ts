// The redesigned list pages of batch 3C (proxies, subscriptions, channels, channel monitor): the shared tool row and
// each page's bar, drawer and quick edit.
export default {
  paperList: {
    moreFilters: '更多筛选',
    clearFilters: '清除筛选',
    range: '{from}–{to} / {total}',
    moreActions: '更多操作'
  },
  proxiesDesk: {
    all: '全部',
    searchChip: '搜索',
    showPassword: '显示密码',
    hidePassword: '隐藏密码',
    tools: {
      testAll: '测试全部连接',
      qualityAll: '全部质量检测',
      testSelected: '测试已选 {n} 个',
      qualitySelected: '检测已选 {n} 个'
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
  }
}

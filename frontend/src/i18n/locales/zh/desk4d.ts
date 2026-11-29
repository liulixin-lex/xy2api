/**
 * 第四批 4D：个人资料、MCP 设置、工单、客服会话、公告弹窗、可用渠道、渠道状态、阅读页的新文案。
 */
export default {
  monitorDesk: {
    dataThrough: '数据至',
    window: '时间窗口',
    seconds: '每 {n} 秒',
    minutes: '每 {n} 分钟',
    overall: {
      operational: '全部正常',
      degraded: '部分异常'
    }
  },
  chatDesk: {
    chat: '会话',
    messages: '{count} 条消息',
    resolvedAt: '解决时间'
  },
  ticketDesk: {
    openOf: '未关闭',
    lastFromYou: '你最后回复',
    lastFromSupport: '客服已回复',
    closedAt: '关闭时间'
  },
  profileDesk: {
    mcpDirectory: 'MCP 设置分节',
    mcpSteps: '接入步骤',
    directory: '个人资料分节',
    account: '账户',
    danger: '危险操作'
  }
}

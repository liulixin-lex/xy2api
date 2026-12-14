# 网关韧性设置参考

本文列出网关韧性设置文档的完整结构、每个字段的默认值与取值范围，以及读写接口的语义，供需要通过接口或高级 JSON 修改设置的管理员查阅。各能力的作用与关闭时机见 [网关韧性](gateway-resilience.md)。

## 存储与读写

- 设置保存在 `settings` 表，键为 `gateway_resilience_settings`，值是一份 JSON 文档。
- 管理后台：**系统设置 → 网关服务 → 网关韧性**。顶部为总开关，每项能力一张卡片，底部“高级（完整 JSON）”可编辑全部字段，“恢复默认值”把表单重置为默认值（仍需保存）。只有超级管理员可以读取和修改。
- 接口：

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/v1/admin/settings/gateway-resilience` | 返回 `{"settings": 当前生效值, "defaults": 默认值}` |
| `PUT` | `/api/v1/admin/settings/gateway-resilience` | 提交的字段合并到当前设置；返回同样的结构 |

- `PUT` 的规则：
  - 只需提交要改的字段，未提交的字段保留当前值。
  - 数组整体替换；`budget.model_overrides` 与 `encrypted_state.group_overrides` 只要出现在请求体里，就整体替换原有映射（用来删除键）。
  - 未知字段拒绝。全部范围由服务端校验，任一字段不合法时返回 400，错误码 `GATEWAY_RESILIENCE_SETTINGS_INVALID`，消息列出全部问题，设置不生效。
- 生效：保存的实例立即生效，其他实例在正常情况下的刷新周期（10 秒）内从数据库读到新值。读取失败、超时或库中文档不合法时，实例保留最后一次有效值（这时可能比一个周期更旧）；冷启动读不到时使用默认值。
- 库中文档缺少的字段按默认值补齐，所以新版本新增的字段不需要手工写入。
- 保存没有版本校验：两位管理员基于旧页面先后保存时，后保存的覆盖先保存的。多人维护时，保存前先刷新页面。

## 默认文档

```json
{
  "enabled": true,
  "failure": {
    "transient_cooldown_seconds": 30,
    "retry_after_cap_seconds": 120,
    "balance_keywords_extra": [],
    "decision_v2": true,
    "relay_group_block": { "mode": "off", "groups": [] }
  },
  "session": {
    "enabled": true,
    "post_output_rebind": true,
    "streak_threshold": 2,
    "streak_window_seconds": 600,
    "avoid_seconds": 600
  },
  "anthropic_latency_hold": { "enabled": true },
  "same_site_hold": { "enabled": true },
  "collaboration_plaintext": { "enabled": false, "models": [], "observe_coverage": true },
  "collab": {
    "incremental_declarations": false,
    "records": true,
    "tree_affinity": false,
    "ladder": false,
    "lossless_first": false,
    "local_ending": { "mode": "off", "groups": [] },
    "record_routing": false,
    "strict_marker_veto": false
  },
  "last_resort": { "enabled": true },
  "balance": { "enabled": true, "pause_seconds": 300 },
  "budget": {
    "budget_start": "arrival",
    "budget_cut_attribution": "observe",
    "enabled": true,
    "max_attempts": 4,
    "pre_output_budget_seconds": 240,
    "first_output_timeout_seconds": { "default": 20, "high": 25, "xhigh": 30, "max": 30 },
    "anthropic_first_event_timeout_seconds": 90,
    "gemini_first_event_timeout_seconds": 60,
    "gemini_nonstream_timeout_seconds": 150,
    "model_overrides": {},
    "same_account_retry_max": 1,
    "gemini_same_account_retries": 1,
    "upstream_retry_after_cap_seconds": 60
  },
  "keepalive": {
    "enabled": true,
    "delay_seconds": 15,
    "interval_seconds": 10,
    "edges": ["cf", "esa"],
    "skip_official_oauth": true
  },
  "stall": { "enabled": true, "text_stall_seconds": 120, "gemini_text_stall_seconds": 240 },
  "disconnect": {
    "enabled": true,
    "cancel_undelivered": true,
    "partial_drain_max_seconds": 180,
    "abuse_guard": { "enabled": true, "threshold_per_hour": 30, "mode": "bill_upstream_cost" }
  },
  "errors": {
    "enabled": true,
    "no_account_retry_after": { "min": 2, "max": 30 },
    "config_retry_after_seconds": 60,
    "reservation_retry_after_seconds": 5,
    "negative_cache_seconds": 2,
    "fast_fail": { "enabled": true, "window_seconds": 30, "threshold": 10 },
    "turn_cap": { "enabled": true, "failures": 5, "window_seconds": 120 },
    "failed_frame_retry_after": true,
    "codex_retry_after_cap_seconds": 10
  },
  "fallback_group": { "enabled": true, "return_stable_seconds": 120, "binding_ttl_seconds": 600 },
  "reservation": { "cache_aware_estimate": true, "output_p99_cap": true },
  "stream": { "prelude_staging": true, "native_prelude_whitelist": true, "strict_terminal": true },
  "capability": { "stream_only_learning": true, "learn_ttl_seconds": 21600 },
  "fco_compat": { "mode": "reactive", "admin_names": [] },
  "encrypted_state": {
    "group_overrides": {},
    "rollout_percent": 100,
    "compaction_holdout_percent": 0,
    "current_task_holdout_percent": 0,
    "marker_detection": true,
    "classifier": "shadow",
    "negative_ttl_seconds": 3600,
    "negative_tenant_max_items": 4096,
    "negative_global_max_items": 65536,
    "compaction_on_reject": "inform_then_omit",
    "compaction_notice_ttl_seconds": 3600,
    "current_task_on_reject": "fail",
    "gemini_bridge_provenance": true,
    "gemini_bridge_sentinel": "legacy_bridge",
    "gemini_native_missing_signature": "preserve",
    "grok_compact_failed_status": "as_upstream",
    "claude_signature_clock": "request_budget",
    "origin_retry": "shadow",
    "issuer_wait_seconds": 5,
    "collab_lossless_send": "on",
    "error_budget": { "mode": "observe", "window_seconds": 604800, "max_new_visible_per_group": 5, "max_group_share_of_baseline": 0.1, "max_child_terminal_per_group": 20 },
    "lossy_grants": []
  }
}
```

所有开关都要求总开关 `enabled` 同时开启；关闭总开关时，下表的开关一律视为关闭。`encrypted_state` 一节例外，见该节说明。

## 字段

### 失败分类 `failure`

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `transient_cooldown_seconds` | 30 | 1–3600 | 瞬时失败的账号短冷却时长 |
| `retry_after_cap_seconds` | 120 | 1–3600 | 上游给出等待提示时的账号冷却上限；不截短请求内同账号的最早重试时刻 |
| `balance_keywords_extra` | `[]` | 最多 64 条，每条 2–128 字符 | 追加识别为“上游余额不足”的错误文案关键词 |
| `decision_v2` | true | 布尔 | 失败分类修正；也是仅流式学习后本请求立即换号的前提 |
| `relay_group_block.mode` | `off` | `off`、`groups`、`all` | 中转站以自己的分组过滤拦截请求时，是否换到别家上游；还要求 `errors.enabled` 开启。见 [失败分类与冷却](gateway-resilience.md#失败分类与冷却-failure) |
| `relay_group_block.groups` | `[]` | 正整数分组 ID 数组 | 仅在 `groups` 模式生效，空数组不覆盖任何分组 |

第三方 API Key 的 HTTP 与流内 429 同样以 `retry_after_cap_seconds` 封顶；上游给出的长配额重置时间不再当作冷却时长，上游重试提示给出的最早重试时刻仍然遵守。同一账号切换 Chat 与 Responses 时按本次实际地址判断，官方 Chat 地址继续使用官方配额窗口。

### 会话 `session`

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `enabled` | true | 布尔 | 会话失败改绑。关闭同时停用 OpenAI 首输出避让与救场交接 |
| `post_output_rebind` | true | 布尔 | 仅 OpenAI 账号：输出后首次失败即改绑；依赖 `session.enabled` |
| `streak_threshold` | 2 | 1–20 | 同一会话在同一账号上连续失败多少次后改绑 |
| `streak_window_seconds` | 600 | 1–86400 | 连续失败的计数窗口 |
| `avoid_seconds` | 600 | 1–86400 | 失败改绑的回避时长，也是 OpenAI 首输出避让从截止时刻起算的时长 |

### 单开关能力

| 字段 | 默认 | 说明 |
|---|---|---|
| `anthropic_latency_hold.enabled` | true | Claude 判慢让位 |
| `same_site_hold.enabled` | true | OpenAI 同站断流暂停 |
| `last_resort.enabled` | true | 末位兜底 |

### 协作消息明文化 `collaboration_plaintext`

默认开启 `observe_coverage`。原生 Responses HTTP 入口在准入时将已有的协作声明、无声明但有协作任务或密文、无协作证据分开记录到 `opaque_state.plaintext.class`。没有声明却有任务或密文的请求可通过 `undeclared_evidence` 查看。覆盖率为 `opaque_state.entry_count` 的 `plaintext_applied / plaintext_declared`，每个逻辑轮次最多计一次。未改写的声明可按 `plaintext.skip` 查看固定原因。需要停止记录覆盖率时，可显式设为 `false`，无需关闭明文改写。

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `enabled` | false | 布尔 | 功能开关 |
| `models` | `[]` | 最多 16 条，每条去首尾空白后 1–128 字符 | 已验证的实际出站模型；不区分大小写，重复项自动合并。清单为空时不转换任何请求 |
| `observe_coverage` | true | 布尔 | 记录协作声明与请求证据的覆盖情况，不开启明文改写 |

### 协作恢复 `collab`

| 字段 | 默认 | 说明 |
|---|---|---|
| `incremental_declarations` | false | 适配会话中途新增的协作工具声明；关闭沿用现有处理 |
| `records` | true | 记录签发、成功读取及明文投递，不改变转发；关闭后阶梯按没有这些记录处理 |
| `tree_affinity` | false | 加强会话树内账号粘性；未读密文租约抑制质量迁移还需开启 `ladder` 和 `lossless_first`；关闭沿用现有选号 |
| `ladder` | false | 先原样执行现有修复，仅在即将报错或不认领新密文证据时进入阶梯；关闭只走现有修复，不读取已终结、已替换状态 |
| `lossless_first` | false | 依赖阶梯，把阶梯提前到现有修复之前，减少静默丢失；同时控制未读密文租约抑制质量迁移（还需 `tree_affinity`）及重派借用明文线路（还需 `record_routing`）；少数情况下可能增加报错，知情后单独决定 |
| `local_ending.mode` | `off` | `off`、`groups`、`all`；依赖阶梯，对覆盖分组的符合条件回合进行本地收尾 |
| `local_ending.groups` | `[]` | 分组 ID 数组，通过现有分组选择器编辑；仅在 `groups` 模式生效，空数组不覆盖任何分组 |
| `record_routing` | false | 依赖阶梯，按记录排序恢复账号；重派临时借用可转换账号还需 `lossless_first`，不依赖 `tree_affinity`；关闭不带目标、不借用 |
| `strict_marker_veto` | false | 强密文证据否决明文标记，整体为 JSON 不单独否决；可能增加报错，不建议开启；关闭沿用现有检查 |

八项配置中，仅记录默认开启。优先保留内容、本地收尾与按记录路由在阶梯关闭时不可操作，但保留已保存选择。阶梯开启、记录关闭时，已终结及已替换状态仍读写；仅关闭本地收尾时不再产生新收尾，阶梯仍读取已有的已终结状态。各项修改只影响之后开始的请求。

旧后端缺少本节时，页面显示默认值，不把未修改的本节附加到其他设置的保存请求中。高级 JSON 缺少本节时保留当前编辑值。旧版本保存导致字段丢失后，再升级恢复上述默认值。默认现有修复先执行，阶梯失败返回保存的原有错误，保持状态、代码与可重试性；优先保留内容及严格标记检查有额外报错风险。服务端本节含 null 或不支持的值时只禁用本节，其他保存不发送它；未知扩展字段在普通保存及 JSON 往返中保留，页面不发送未操作的默认字段，不接受服务端未返回的未知字段。知情说明、用户注意事项及逐站验收见 [Codex 协作消息与恢复](codex-collaboration.md)。

### 余额暂停 `balance`

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `enabled` | true | 布尔 | 余额不足暂停 |
| `pause_seconds` | 300 | 30–3600 | 第 1 档暂停时长；第 2、3 档为它的 3 倍、12 倍 |

### 请求预算 `budget`

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `enabled` | true | 布尔 | 请求预算 |
| `max_attempts` | 4 | 1–10 | 每个文本请求最多尝试次数 |
| `pre_output_budget_seconds` | 240 | 60–290 | 首个输出前的总时长 |
| `budget_start` | `arrival` | `arrival` / `body_eof` | 截止时刻的锚点，见 [请求预算](gateway-resilience.md#请求预算-budget) |
| `budget_cut_attribution` | `observe` | `off` / `observe` / `enforce` | 预算截断的归因方式 |
| `first_output_timeout_seconds` | default 20、high 25、xhigh 30、max 30 | 每档 5 至预算总时长 | OpenAI 流式文本热尝试的首输出截止，按推理强度取档 |
| `anthropic_first_event_timeout_seconds` | 90 | 5 至预算总时长 | Anthropic 与 Antigravity 的首事件截止 |
| `gemini_first_event_timeout_seconds` | 60 | 5 至预算总时长 | Gemini 流式文本请求非最后候选的首事件截止 |
| `gemini_nonstream_timeout_seconds` | 150 | 5–290 | Gemini 非流式文本请求非最后候选的尝试截止（等完整响应）；超过剩余预算时按剩余预算；经 Cloudflare 的请求最多 90 秒 |
| `model_overrides` | `{}` | 键非空；值 5 至预算总时长 | 按模型覆盖首输出截止，键为精确模型名或以 `*` 结尾的前缀，最长前缀优先；命中时不再按推理强度取档 |
| `same_account_retry_max` | 1 | 0–5 | 一个请求内每个账号的同号重试次数上限 |
| `gemini_same_account_retries` | 1 | 0–5 | Gemini 普通瞬时失败的同号重试次数 |
| `upstream_retry_after_cap_seconds` | 60 | 1–600 | 本请求愿意等待上游恢复的上限，同时受剩余预算约束；超过上限跳过该账号，不截短等待后提前重试 |

### 首包前保活 `keepalive`

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `enabled` | true | 布尔 | 首包前保活 |
| `delay_seconds` | 15 | 5–60 | 请求开始多久仍无输出时发出第一拍 |
| `interval_seconds` | 10 | 5–30 | 心跳间隔 |
| `edges` | `["cf","esa"]` | 每项 1–16 位小写字母、数字或 `-` | 视为 CDN 的边缘名白名单 |
| `skip_official_oauth` | true | 布尔 | 官方 OAuth / Setup Token 账号不发起首包前保活 |

### 停滞检测 `stall`

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `enabled` | true | 布尔 | 停滞检测 |
| `text_stall_seconds` | 120 | 30–280 | 已输出后无有效上游活动多久判定断流 |
| `gemini_text_stall_seconds` | 240 | 30–280 | Gemini 流式文本请求使用的断流阈值，代替 `text_stall_seconds` |

Anthropic 上游（原生 Messages 与协议转换）的 `ping` 和 SSE 注释不算活动，用量（包括 0）、正文、控制与结束事件才算。输出前沿用首输出截止；没有首输出截止的读取，以及结束后读完剩余数据的阶段，沿用 `gateway.stream_data_interval_timeout`；不新增阈值。网关发给客户端的心跳不影响这些计时。

### 断开计费 `disconnect`

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `enabled` | true | 布尔 | 断开计费 |
| `cancel_undelivered` | true | 布尔 | 任何输出前断开时立即取消上游 |
| `partial_drain_max_seconds` | 180 | 1–3600 | 部分输出后断开，最多再读取上游多久以取得用量 |
| `abuse_guard.enabled` | true | 布尔 | 未送达滥用保护 |
| `abuse_guard.threshold_per_hour` | 30 | 1–100000 | 同一 API Key 每小时未送达超过此数视为滥用 |
| `abuse_guard.mode` | `bill_upstream_cost` | 只能为 `bill_upstream_cost` | 滥用时按上游成本计费 |

### 错误语义与防风暴 `errors`

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `enabled` | true | 布尔 | 错误语义与防风暴 |
| `no_account_retry_after` | min 2、max 30 | 1 ≤ min ≤ max ≤ 300 | 无可用账号时 `Retry-After` 的范围 |
| `config_retry_after_seconds` | 60 | 1–3600 | 配置原因导致无号时的 `Retry-After` |
| `reservation_retry_after_seconds` | 5 | 1–300 | 余额被在途请求占用时 429 的 `Retry-After`（带抖动） |
| `negative_cache_seconds` | 2 | 1–60 | 无号结论的负缓存时长 |
| `fast_fail` | 开，30 秒内 10 次 | 窗口 1–3600 秒，阈值 2–10000 | 同一 API Key 重复收到相同 503 时快速返回 |
| `turn_cap` | 开，连续 5 次、间隔 120 秒内 | 次数 2–30，窗口 10–3600 秒 | 同一会话连续耗尽失败的回合封顶 |
| `failed_frame_retry_after` | true | 布尔 | 合成的 `response.failed` 按情况附带重试时间 |
| `codex_retry_after_cap_seconds` | 10 | 0–30，0 表示不另设上限 | Codex 客户端收到的 `Retry-After` 上限 |

### 无号兜底分组 `fallback_group`

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `enabled` | true | 布尔 | 无号兜底分组 |
| `return_stable_seconds` | 120 | 1–86400 | 主分组持续健康多久后切回 |
| `binding_ttl_seconds` | 600 | 1–86400 | API Key 进入兜底后的记忆时长 |

### 在途预留 `reservation`

| 字段 | 默认 | 说明 |
|---|---|---|
| `cache_aware_estimate` | true | 余额预留按会话最近一次的缓存读比例估算输入费用 |
| `output_p99_cap` | true | 余额预留的输出 Token 取模型近 7 天 P99（下限 1024） |

### 流式开场与终止 `stream`

| 字段 | 默认 | 说明 |
|---|---|---|
| `prelude_staging` | true | 兼容转换与 Anthropic 直通推迟写出开场事件，正文前失败仍可换号 |
| `native_prelude_whitelist` | true | 原生 Responses 扩展可视为开场的事件 |
| `strict_terminal` | true | 明确识别流的失败终态 |

### 仅流式学习 `capability`

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `stream_only_learning` | true | 布尔 | 仅流式账号学习 |
| `learn_ttl_seconds` | 21600 | 600–86400 | 学习结果有效期；修改只影响之后新学到的记录 |

### 独立 function_call_output 兼容 `fco_compat`

Codex 客户端会发出不带 `call_id` 的具名 `function_call_output`（`namespace` 为 `agent`），部分第三方中转会以 400 拒绝这类请求。这一节配置网关如何把内置名单与管理员追加名单中的条目改写为普通用户消息。

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `mode` | `reactive` | `off`、`reactive`、`proactive` | `off` 不处理；`reactive` 在上游以该原因拒绝后改写并在同一账号重试一次；`proactive` 发往第三方中转前直接改写 |
| `admin_names` | `[]` | 最多 64 条，每条匹配 `^[A-Za-z0-9_]{1,128}$` | 追加的 `agent` 命名空间条目名。区分大小写，不去首尾空白（带空白即不合法）；重复项合并，保存后按字典序排列 |

- 内置规则占用的名字不能追加：`browser_info`、`goal_objective`、`untrusted_context`、`ide_context`、`untrusted_content`、`proposed_plan`、`terminal_info`、`browser_tabs`、`codex_apps_open_page`，以及所有以 `codex_apps_selected_page_part_` 开头的名字。
- `PUT` 时本节字段同样“未提交即保留当前值”；一旦提交就必须合法：`mode` 只能是上述三个字符串之一（空串、`null` 或其他类型返回 400），`admin_names` 必须是字符串数组（整体为 `null` 或含非字符串元素返回 400），整节为 `null` 也返回 400。库中文档缺少本节、本节为 `null` 或 `admin_names` 为 `null` 时仍按默认值补齐。
- 账号级覆盖：OpenAI API Key 账号的 `extra.openai_fco_compat_mode` 取 `off`、`reactive` 或 `proactive`；缺失或为 `null` 时继承本节的 `mode`，其他值在创建、编辑、更新 extra 和批量编辑时被拒绝（错误码 `OPENAI_FCO_COMPAT_MODE_INVALID`）。账号编辑页的“继承全局”会删除该键，批量编辑写入 `null`。
- 批量编辑只要带了该键（含 `null`），展开筛选条件后的全部目标都必须是 OpenAI API Key 账号，否则整批拒绝（错误码 `OPENAI_BULK_TARGET_INVALID`），一个都不写。
- CRS 同步与复制账号遇到不合法的值时删除该键（即继承全局），不让同步或复制失败；同步时本地已有的合法值保留。
- 生效模式：总开关 `enabled` 关闭或本节 `mode` 为 `off` 时，所有账号一律按 `off` 处理，账号覆盖不能绕过；否则账号覆盖优先于本节的 `mode`。
- 生效范围：只处理实际走 HTTP Responses 出口、平台为 OpenAI、类型为 API Key、`base_url` 指向第三方中转的账号（WebSocket 入站经桥接走 HTTP 出站时同样适用）。OAuth、官方直连（`api.openai.com` 及其子域、Azure OpenAI）、compact 请求和 Chat / Anthropic 协议上游不处理。
- 改写内容：命中的条目原位替换为一条 `role=user` 的消息，文本为 `<external_名称>原 output</external_名称>`（页面快照类在标签内各加一个换行），其余条目的字节不变。只改写 `call_id` 缺失或为 `null`、`output` 为字符串的条目；`call_id` 为空串或空白、`output` 为数组或对象的条目保持原样。内置名单里除 `untrusted_content`、`proposed_plan` 外的名字以及追加名单要求 `output` 去掉首尾空白后非空；两类页面快照还要求 `output` 符合页面快照格式。请求里任何一层有重复的 JSON 成员时整个请求不改写。请求里的 `function_call_output` 或 `"agent"` 只以 JSON 转义拼写出现（没有任何一处按字面写出）时，整个请求不改写，也不追加这些条目的 output 文本；原有用户内容的关键词检查不变。
- `reactive` 的重试：每个入站请求（WebSocket 为每一轮）最多一次，在同一账号上进行，计入请求的重试预算；已经向客户端输出内容（含首包前的保活帧）或客户端已断开时不重试。一次请求里证实需要改写之后，这次请求后续换到的账号直接按改写后的内容发送。
- `reactive` 与 `proactive` 的取舍：`reactive` 只在被拒后才改写，被拒的那次请求要完整上传两遍；同一会话里中转有时拒绝、有时放行原形，发出的历史前缀随之变化，会降低上游提示缓存的命中。`proactive` 每次都改写，前缀稳定、不重发，适合长期使用。
- 仍被拒绝时：上游以该原因拒绝而网关已没有可做的改写（条目不在名单内、改写后仍被拒、重试额度已用完），客户端收到 400 / `upstream_standalone_tool_output_unsupported`，见[客户端约定](gateway-resilience-client.md)。`off` 以及不在生效范围内的账号仍原样返回上游的错误。
- 内容审计：兼容层追加的这类条目的 output 文本只做关键词检查，不计入也不触发语义审计。站点配置了拦截关键词、内容审计处于“前置拦截”且审计策略不是“仅 API”时，只要本节 `mode` 不为 `off`，请求末尾新到的条目里命中名单的，会以改写后的文本追加进关键词检查（不截断）；Chat 入口用 `input` 而不是 `messages` 时相同。请求里有重复的 JSON 成员时不追加。
  - 只看请求末尾新到的条目：`input` 数组末尾连续的非模型条目（`role` 不是 assistant 的消息，或 `type` 以 `_output` 结尾的条目）。`additional_tools` 和 `compaction_trigger` 不截断这一段，但它们自身不参与检查；遇到其他条目（含 `item_reference`、`{}` 和未知类型）即截止。一轮起始时随用户消息附带的条目、工具循环途中在末尾新出现的独立条目会检查；其后已有模型输出的条目不再检查。
  - 检查发生在选择账号之前，只看全局 `mode`：无论请求最终发往哪类账号、账号是否单独覆盖、是否真的被改写，都会检查。
  - 这些条目是客户端自动附带的上下文（浏览器、终端、IDE 等），命中时按站点现有的关键词规则处理（拦截或仅记录）；只要条目之后还没有模型输出，带着它再发的请求仍会命中。`mode` 设为 `off` 可撤回这项检查。安全审计的提示词检查（prompt guard）不读取这些条目。
- 回滚到不含本节的旧版本后，如果在旧版本的管理页再保存一次韧性设置，本节内容会丢失，升级回来后需要重新填写。

### 加密内容处理 `encrypted_state`

这一节配置网关怎样处理上游签发、需要原样回传的不透明状态：OpenAI 的加密推理与压缩检查点、Codex 协作消息中的密文、Claude 的思考签名、Gemini 的思考签名和 Grok 的加密推理。0.7.2 起，新默认值覆盖全部分组。升级前保存的分组覆盖继续生效。升级 0.7.1 后，设置文档中没有 `encrypted_state` 一节的部署直接采用新默认值；需要旧行为的分组，可在 `group_overrides.<组号>` 中逐项覆盖为旧值。

例如，将 `group_overrides` 中某个分组键对应的值设为 `{"classifier":"legacy","compaction_on_reject":"legacy_omit","current_task_on_reject":"legacy_marker","gemini_bridge_provenance":false,"gemini_bridge_sentinel":"off","gemini_native_missing_signature":"sentinel","grok_compact_failed_status":"legacy_completed","claude_signature_clock":"fixed_10s","collab_lossless_send":"off"}` 可恢复原出厂行为。原来已为 `origin_retry`、`marker_detection` 或两个 holdout 比例单独配置覆盖的组应保留这些项；`collaboration_plaintext.observe_coverage` 是独立的全局设置。

- **不受总开关控制。** 总开关 `enabled` 不改变本节的取值。各键都可以按组覆盖，包括回到旧行为。
- **分类观测。** 默认 `classifier=shadow`，可按载体对照现行判断与统一分类。显式设为 `legacy` 时不运行统一分类。比较记录包含两个规则版本、一致或差异，以及新分类的种类和证据形态。未知错误只记录枚举、长度、计数和摘要。缺少真实派发序号时使用 `seq: null`，只保留分类及诊断，定位核对等待正式的发送记录。影子使用派发体副本。即使序号和字节都能对上，副本也只支持显式下标或唯一候选等诊断；策略版本 5 的影子记录中不会出现 `named_id`。后台单工作者最多接纳 8 个在途样本。每个样本最多复制 64 KiB 错误体、256 KiB 已知派发体及三段合计最多 1.5 KiB 的元数据，队列复制上限约 2.52 MiB。当前传输接线只提交错误，不为分类器在请求期间保留 WS 出站帧。队列满、单轮上限或进程字节预算耗尽时累计丢弃。导出时有未完比较会标记 `record=unknown`，迟到的比较计入进程计数。设回 `legacy` 对新建轮次生效。
- **采样口径。** 以接线覆盖的物理派发为单位记录上游拒绝。原生和透传 Responses 流的 bare `error` 与后续权威 `response.failed` 合并为一次，流提前退出时保留已触发重试或终止的拒绝。Antigravity Gemini 丢弃的模型兜底响应只记录 HTTP 状态。未独立采样的入口包括原生 WS 直接透传、WS 握手与 V2 预热、Claude API Key 的 Messages 透传与 Bedrock、Claude 转 Chat 和 Responses、Gemini Chat 的独立错误出口、Antigravity Chat 和 Responses 兼容出口、Antigravity API Key 直连与专用流、Grok 原生 Chat 和其他 raw Chat Completions、Responses `input_tokens` 以及 OpenAI 转 Anthropic 的兼容 `count_tokens`。Gemini 兼容层非流式和原生聚合数组没有逐元素采样。未建立上游响应的拨号失败和网关本地续接错误在拒绝分母之外。正文读失败、缺少 Gemini attempt guard，以及在采样点前被其他策略接管的响应也可能缺样。
- **按组覆盖。** `group_overrides` 的键是分组 ID（JSON 字符串形式的正整数），值是本节键的子集，未写的键继承全局值。`negative_global_max_items`、`error_budget.mode`、`error_budget.window_seconds` 与 `lossy_grants` 只有全局值。请求按其所属分组取值；被可用性兜底移到备用分组的请求仍按原分组取值。
- **实验分桶。** `claude_signature_clock`、`origin_retry`、`collab_lossless_send` 是实验开关：取值不等于旧行为时，只有按会话哈希落在 `rollout_percent` 以内的会话使用该取值（同一会话始终落在同一桶，各键独立分桶），其余会话作为同期对照桶保持旧行为（`origin_retry` 的对照桶为 `shadow`；它唯一分桶的取值 `on` 此版本尚未提供，库里已存的 `on` 按 `shadow` 运行，所以目前不分桶）。`rollout_percent` 为 100 时不需要会话标识；没有会话标识的请求在部分灰度时一律按对照桶处理。
- **保护性默认的同期对照桶（每个行为各自设置）。** 两项保护各有自己的对照比例：`compaction_holdout_percent` 只作用于 `compaction_on_reject=inform_then_omit`，`current_task_holdout_percent` 只作用于 `current_task_on_reject=fail`（各自至多 10）。某项保护的取值是保护性默认、且它自己的比例大于 0 时，该项才参加同期对照：按会话哈希落在比例以内的会话保持旧行为，其余执行保护；没有会话标识的请求不进入对照桶。比例为 0 就是“固定”：该项对全部会话执行所选取值，不参加对照。两项互不影响，同一分组可以一项试验、另一项固定，例如 `{"compaction_on_reject":"inform_then_omit","compaction_holdout_percent":10,"current_task_on_reject":"fail","current_task_holdout_percent":0}`。全局比例由分组逐项继承，分组里写 0 即在该组固定这一项。管理员固定的 `compaction_on_reject=fail`，以及需要授权的 `omit`、`marker`，在任何比例下都不参加对照；`omit`、`marker` 没有有效授权或授权到期时回到保护（`inform_then_omit`、`fail`），不会回到旧行为。
- **旧写法 `holdout_percent`。** 早期测试版本用一个 `holdout_percent` 同时控制两项。现在不再读取它：库里保留的旧键按未知键忽略，该层级的两项改为照常继承（分组继承全局的新键，全局没有新键时为 0，即不留对照）；通过 `PUT` 提交会返回 400，错误信息会给出两个替代键。要保持原来的效果，在同一层级（全局或同一分组）把两个新键都写成原来的值。早期测试版本不认识这两个新键，所以不能在旧版本上先改写：先在旧版本把 `error_budget.window_seconds` 改为 604800（否则升级后整份设置校验失败，运行中的实例保留上一次有效值、冷启动回到出厂设置），升级后在新版本的管理页保存两个新键、刷新核对生效，再开始试验。
- **子代理当前任务。** 全局默认 `current_task_on_reject=fail` 保护子线程的任务指令、补充消息和最后一个模型输出之后的加密回执。只有上游明确点名一个受保护的密文 part 才返回 `encrypted_content_rejected` 并提示父代理重派。无定位的拒绝只允许修复旧槽。显式覆盖为 `legacy_marker` 的分组沿用现行替换，成功交付后记录 `would_refuse_current_task`。该策略对继承全局值的分组生效，根线程仍不受影响。
- **改回旧行为。** 管理员可以按组恢复旧值，也可以恢复出厂默认值。把 `grok_compact_failed_status` 改回 `legacy_completed` 会重新把压缩失败写成完成。把 `compaction_on_reject` 改回 `legacy_omit` 会沿用删除检查点的现行修复；把 `current_task_on_reject` 改回 `legacy_marker` 会再次以短标记替换子代理任务。观察模式下改回出厂默认值可直接保存；比出厂默认更严格的覆盖仍须满足止损线扩大准入条件。

兼容修复的本地记忆按分组、原会话键和 API Key 所属用户隔离。无租户的直接调用使用独立容量。WebSocket 入站与桥接沿用会话记忆，握手凭据轮换后仍可命中。原生 HTTP、透传和 M3 继续使用各自原有的账号和凭据版本条件。补写会为该会话整组摘要续期，使用原 WS 粘连 TTL；下表的 `negative_*` 值尚未接入这条兼容路径。

可用韧性指标观察兼容处理。进程内的 `legacy_encrypted_strip` 分别统计普通 400 后的 Messages→Grok 剥离（`messages_grok_ordinary_400`）和跨透传模式换号剥离（`cross_mode`）。`legacy_encrypted_learning` 分别统计顶层记忆提交（`top_level`）和 M3 新增槽的提交（`m3_slot`），每次提交计一次。

| 字段 | 默认 | 范围 | 说明 |
|---|---|---|---|
| `group_overrides` | `{}` | 至多 4096 个分组 | 按组覆盖，见上 |
| `rollout_percent` | 100 | 0–100 | 实验开关的启用比例，可按组覆盖 |
| `compaction_holdout_percent` | 0 | 0–10 | `compaction_on_reject=inform_then_omit` 的同期对照比例，为 0 即固定，可按组覆盖 |
| `current_task_holdout_percent` | 0 | 0–10 | `current_task_on_reject=fail` 的同期对照比例，为 0 即固定，可按组覆盖 |
| `marker_detection` | true | 布尔 | 检测模型输出与入站历史里的已知改写标记，支持按组覆盖，见[上游指纹和标记检测](#上游指纹和标记检测) |
| `classifier` | `shadow` | `legacy`、`shadow` | `shadow` 让统一的拒绝分类与现有判断并行运行并记录差异，不改变结果；`legacy` 不运行 |
| `negative_ttl_seconds` | 3600 | 60–86400 | “某项内容对某账号无效”记录的逐项有效期 |
| `negative_tenant_max_items` | 4096 | 1–1048576，且不超过全局上限 | 每个租户的上述记录条目上限 |
| `negative_global_max_items` | 65536 | 1–16777216，且不低于租户上限 | 单个进程的上述记录条目上限，只有全局值 |
| `compaction_on_reject` | `inform_then_omit` | 全局：`legacy_omit`、`inform_then_omit`；分组另可 `fail`、`omit` | 唯一的压缩检查点在无损恢复之后仍被上游拒绝时：`legacy_omit` 保持现行（修复路径可以删除检查点）；`inform_then_omit` 同一会话、同一检查点第一次返回一条说明错误，再次发送时删除检查点继续；`fail` 始终返回错误；`omit` 不告知直接删除，只在该组有有效的 `lossy_grants` 授权时生效，否则按 `inform_then_omit` |
| `compaction_notice_ttl_seconds` | 3600 | 60–86400 | 上述“已告知”状态的有效期 |
| `current_task_on_reject` | `fail` | 全局：`legacy_marker`、`fail`；分组另可 `marker` | 子代理的当前任务无法被上游读取时：`legacy_marker` 保持现行（替换为短标记）；`fail` 不替换，结束该子代理请求；`marker` 替换为短标记，只在该组有有效授权时生效，否则按 `fail` |
| `gemini_bridge_provenance` | true | 布尔，可按组覆盖 | 桥接保留并核对 Chat 工具调用上的 Google 签名来源；默认 `gemini_bridge_sentinel=legacy_bridge` 只授权已核实的 Gemini 3 API Key 路径补位当前轮每步的第一个缺签调用。设为 `false` 可恢复旧桥行为 |
| `gemini_bridge_sentinel` | `legacy_bridge` | 全局、分组均可：`off`、`legacy_bridge` | 使用 `legacy_bridge` 时，只为已核实的 Google Gemini 3 API Key 路径授权旧桥兼容补位，且仅限当前轮每步第一个缺签调用。授权分组和截止日应记录在部署记录中 |
| `gemini_native_missing_signature` | `preserve` | `preserve`、`sentinel` | `preserve` 不补齐首调用缺失的签名字段，已有无效值继续按现有规则清理；`sentinel` 沿用现行首调用补位 |
| `grok_compact_failed_status` | `as_upstream` | `as_upstream`、`legacy_completed` | Grok 压缩启用 `as_upstream` 后，成功必须有明确的 completed 状态、数组 output 和恰好一个可用的 compaction 检查点（`compaction_summary` 也按该类型计数）。失败时，JSON 客户端收到带上游原因的 HTTP 502，流式客户端收到 `response.created` 后的 `response.failed` 或 `response.incomplete`。`legacy_completed` 会重新把失败写成完成，仅在旧路径实际写出改写后的完成结果时记录 `would_fail_grok_compact`。SSE 密文补回仅在响应归属与输出项位置都能证明时执行，归属或槽位有歧义时保留旧完整输出。compact 回放保留密文原有的首尾空白。|
| `claude_signature_clock` | `request_budget` | `request_budget`、`fixed_10s` | Claude Messages 收到明确的思考签名拒绝时，`request_budget` 允许 10 秒门槛之后按一级整流重发一次，`fixed_10s` 使用固定门槛。实验开关 |
| `origin_retry` | `shadow` | `off`、`shadow` | 不可替代内容被上游拒绝时的处理线索：`shadow` 只记录（不改变请求），`off` 不记录。`on`（把原样的请求先换一个账号发送一次）此版本尚未提供：保存时返回 400，库里已存的 `on` 照常加载、按 `shadow` 运行。见下 |
| `issuer_wait_seconds` | 5 | 0–30 | 为“回到原出口”预留的等待上限；该步骤尚未提供，目前不起作用 |
| `collab_lossless_send` | `on` | `off`、`on` | 关闭旧阶梯时，对原生非流式 Responses 的协作密文终局拒绝，允许在当前预算内向一个尚未尝试、通过准入的 OpenAI API Key 账号再发一次。须有完整的拒绝和发送计数，未向客户端输出，且入站与实际出站的整个 `input` 数组逐字节相同。额外发送失败时交付保存的原错误。当前仅处理 256 KiB 以内的请求，跳过续接、托管工具及配对不明的历史。默认启用后，每个被拒的协作轮最多多发一次上游请求。若组内账号共享紧张的上游额度，可按组设为 `off` |
| `error_budget.mode` | `observe` | `observe`、`enforce` | 会新增可见错误的保护性行为的试验止损线：`observe` 只计数；`enforce` 越线后锁住该保护、暂停向更多分组扩大并告警，不改写任何分组的取值 |
| `error_budget.window_seconds` | 604800 | 只能是 604800 | 止损线统计最近 7 天的滚动窗口（168 个小时计数，保存 8 天）；保留此键只为显示窗口，其它取值返回 400 |
| `error_budget.max_new_visible_per_group` | 5 | 0–1000000 | 每个行为、每个分组在窗口内新增可见终局的上限，可按组覆盖 |
| `error_budget.max_group_share_of_baseline` | 0.1 | 0–1 | 每个分组全部行为合计相对同期基线的上限，可按组覆盖 |
| `error_budget.max_child_terminal_per_group` | 20 | 0–1000000 | 每个分组子代理专用终止的上限，可按组覆盖 |
| `lossy_grants` | `[]` | 至多 256 条 | 有损继续的按组授权，见下 |

对 OpenAI Responses HTTP 入口，`inform_then_omit` 先记录告知状态，再返回 HTTP 400。已提交的 SSE 连接以 `response.failed` 发送同一说明，记录为流内告知，后续 HTTP 请求仍需发出 400 才记录为知情。存储不可用或读写、续期失败时，按旧版修复和重试。状态写入后客户端断开时，已记录的状态继续有效。收到 400 后仍会自动重发的无人值守客户端，可能在下一次请求中以缩减后的上下文继续。需要始终保留检查点并返回说明时，可按组使用 `fail`。HTTP→WS 沿用旧版重连修复。当前实现暂停直接扣次，`omit` 走保护路径。

告知状态按 API Key、显式会话和检查点派生，Redis 只保存状态、计数和时间。未提供显式会话时，同一 API Key 下带同一检查点的分支共享状态。读写状态失败时不返回说明，按旧版修复和重试。多实例部署需要所有实例都具备该功能后再启用，回退旧二进制后状态随 TTL 过期。当前版本的原路重试只有影子观测。

- **不可替代内容被拒时的处理线索（`origin_retry`）。** 不可替代内容指请求里唯一的压缩检查点和子代理的当前任务。上游拒绝这类内容、现行做法已经决定删除或替换它重发、或以这次拒绝结束请求时，`shadow` 在现行做法写出任何内容之前记录一条线索：被拒的是哪一类内容，以及“若将来提供原样换号发送，这次会不会尝试”。判断只用手上已有的事实（拒绝是否点名了这项内容、是否已向客户端输出、请求的入口与传输方式、账号类型、是否续接已存储的响应、是否带可能由上游执行的工具等），不查询账号、不等待、不占名额、不写任何账号、会话或负证据状态，请求的发送、修复与返回与 `off` 完全相同。“会尝试”只是上限：是否真有可用的未试账号、剩余的尝试次数与时间是否够用，此版本不评估。记录写在请求的不透明状态记录里，记录器接入之前没有任何输出。早期测试版本允许保存 `on`。库里仍存着 `on`（全局或分组覆盖）时，整份设置照常加载，`on` 按 `shadow` 运行：记录与分桶都与 `shadow` 相同，这些请求不算参加了试验。在管理页保存含 `on` 的设置会返回 400，错误信息指明可用取值 `off`、`shadow`；管理页保存的是整份设置，所以要先把 `on` 改掉，其他改动才能保存。

`claude_signature_clock=request_budget` 仅对普通 Claude Messages 转发生效。晚到的拒绝需要通过内置思考签名判定，具有明确的上游 400 拒绝、有效的一级整流改写和至少 2 秒的请求余量。已经输出模型内容的请求，以及原错误可能触发换号的请求，继续走原错误处理路径。流式重发的首事件时限取 Anthropic 首事件配置与请求剩余时间的较小值，非流式重发使用请求的共同截止时间。重发被拒或在交付前超时时，客户端收到最初的拒绝。流式内容已经输出后，上游失败以一个流内错误结束，已观察到的用量照常计费。流式客户端在输出后断开时，沿用现有排空时限继续读取用量。

启用前先确认入口已记录每个逻辑请求的分桶和恢复漏斗，且 `error_budget.mode` 已设为 `enforce`。按组设置 `fixed_10s` 可退出试验。

流式重发已经输出内容后，如果上游再次返回内置规则识别的思考签名错误，客户端在流内错误中看到第一次签名拒绝的原文。启用流式开场暂存时，客户端在重发的开场暂存期间断开，转发与早到重发一样立即结束，并保留已观察到的用量。

- `lossy_grants` 每条授权的字段：`group_id`（正整数，至多 9007199254740991）、`category`（`compaction_omit` 或 `m3_marker_current_task`）、`max_count`（1–1000000）、`expires_at`（RFC 3339 时间，必填）、`reviewer`（复核人，1–64 字符）、`end_condition`（结束条件，1–256 字符）、`version`（正整数，至多 9007199254740991）。组号与版本的上限是浏览器能精确往返的最大整数，更大的值会被管理页舍入，所以直接拒绝。同一分组、类别与版本不能重复。本版本不消费，记录保留在文档中；有损操作回到保护。
- `PUT` 时本节字段“未提交即保留当前值”；`group_overrides` 或 `lossy_grants` 一旦出现在请求体里就整体替换（用来删除分组或授权），写 `null` 即清空；某个分组的覆盖整体替换，不与原有覆盖合并。未知字段拒绝；只能按组设置的取值写在全局时返回 400。
- 两位管理员同时编辑时，后保存的一方会覆盖先保存的改动（保存以各自打开页面时的内容为底稿）。授权与分组的改动请一个人串行保存，保存后刷新确认。
- 回滚到不含本节的旧版本后，如果在旧版本的管理页再保存一次韧性设置，本节内容会丢失，升级回来后按默认值生效。蓝绿两个版本同时在线期间，不要通过旧版本的管理页保存。


## 上游指纹和标记检测

**账号管理 → 更多操作 → 上游软件指纹**显示授权主机数。拥有“上游地址”权限时可看到主机名、账号归属、完整版本和公开设置特征，同时拥有账号管理权限时可手动排队探测。其他账号查看者只看到软件档位、数字主版本、截断到分钟的探测时间和固定状态。已有有效指纹时，连续三次普通探测失败才显示“未知”，缓存保留 7 天。官方直连按公开厂商域名识别，跳过网络探测。

部署配置 `upstream_fingerprint.account_ids` 默认为空。启用后，自动探测和手动触发以规范化主机名共用 Redis 预约，每主机每 24 小时最多探测一次。专用客户端直接连接通过公网校验的 IP，并使用原主机名完成 TLS 校验。配置了代理的账号跳过探测。含下划线的主机也跳过探测，拥有“上游地址”权限时可在列表查看原因。若同一主机另有获准直连的账号，可通过该直连账号探测。任务只读取 HTTPS 公开设置接口。DNS 解析、全部拨号尝试、TLS 握手和读取共用 5 秒总时限，正文最多 64 KiB，拒绝重定向和压缩响应。将 `upstream_fingerprint.enabled` 设为 `false` 并重启可停用探测。

软件家族和版本区间来自公开设置的响应形态，可用于核对站点版本。Ranxi 系从 2.21.3 起包含历史省略功能，从 2.27.0 起包含回程显示清理。功能的实际开关状态由站点运营人员确认。系统日志 `opaque_state.fingerprint` 在两个有效快照的软件家族、版本或特征字段集合变化时告警。

`marker_detection` 覆盖 Responses HTTP JSON、SSE 和 WebSocket，以及 OpenAI 网关的 Chat 与 Messages 兼容响应。仅在输出命中标记时同步扫描原始请求。HTTP 转发提前中断且终止事件仍可能由入口补写时，以及 WebSocket 轮次中途中断时，已交付片段的命中记为 `indeterminate`。入站扫描预算按每 MiB 12 毫秒计算，最少 5 毫秒，绝对上限 150 毫秒。只有输出命中时，扫描才会推迟 HTTP 响应结束、并发槽释放和用量记录，响应结束最多因此延后 150 毫秒。WebSocket 正常轮次命中时，扫描也可能推迟下一轮准入，采用相同上限。超出扫描预算时记为 `indeterminate`（无法判定）。

匹配在单个 JSON 字符串内进行，识别一层 JSON 转义，工具参数作为字符串扫描。只有携带完整可见历史且入站没有同文的输出命中才计为 `first_output`。服务端续接、存储的提示词、WebSocket 会话级输入、按文件 ID 或 URL 引入的文档和图片、Chat 助手消息中按 `audio.id` 引用的音频、`tool_search_output` 与 `additional_tools` 输入项、托管工具调用后的输出、扫描未完成，均计为 `indeterminate`。托管工具包括服务端工具搜索及 Anthropic 代码执行结果。协议转换合并文本且无法保留托管工具的原始位置时，整次输出命中均计为 `indeterminate`。没有输出命中、入站超出 256 KiB 或扫描未完成时，助手历史 `in_history` 与用户引用 `user_quoted` 计为 `null`。

入站扫描只匹配 JSON 字符串里的文字。附件和内联图片不做额外解码，双层序列化后二次转义的标记、跨字符串拆分的标记可能无法识别。历史压缩项或加密推理项中携带的旧标记也不可见，模型复述时可能再次计为 `first_output`。

每次 HTTP 转发尝试或 WebSocket 轮次最多扫描 256 KiB 已交付输出。超出输出预算或没有可扫描文本时，`output_scannable` 为 `false`，计数为 `null`。SSE 按输出项和文本块跨分片匹配，复用完成事件中的项标识去重。

`first_output` 命中触发 `opaque_state.marker`，包含账号 ID、上游主机摘要、指纹家族和固定标记类别 `gateway_m3`、`ranxi`、`riteldevs` 或 `cpa_bps`。每实例同一账号和标记类别每五分钟最多排队一条告警。`marker_alert_queue_dropped_total` 和 `marker_alert_dedup_dropped_total` 分别记录队列和去重表满时本进程累计丢弃的告警。检测只用于观测，记录和告警使用计数、枚举与摘要。

### 加密状态试验止损线

`encrypted_state.error_budget.mode` 默认是 `observe`。后台每 15 秒读取已落库的计费和未计费终局，在共享 Redis 中按网关请求、保护行为和规则版本去重。计数与告警可以用于灰度准备。请求线程继续使用已有设置快照。

最近 168 个 UTC 小时桶构成滚动窗口，最早边界有不到一小时的误差。小时桶保留 8 天。同一请求命中多项保护时，每个行为各计一次，组总量计一次。默认单项上限为 5，子代理专用终止另设上限 20。组总量上限为同期该组 V0 的 10%，分母取同窗已确认不透明拒绝伴随终局失败的去重请求。零分母只检查绝对线。第 6 个普通终局以及之后的在途超量都计入，剩余额度可以为负数。Gemini 损坏签名计数、告警，保留厂商要求的保护。

**管理端接口**沿用 `/api/v1/admin` 的认证和韧性设置 PUT 的字段合并规则。

| 操作 | 接口及参数 |
| --- | --- |
| 看实时计数与锁 | `GET /resilience/groups/:id/error-budget`，返回行为计数、余量、锁定原因与最早复核 Unix 时间、组总量、V0 和各授权版本余量。 |
| 查同组效果 | `GET /resilience/groups/:id/error-budget/report`。按相同模型、客户端族、试验、分桶规则版本给出每万次差值和 Wilson 区间端点之差。请求与可信逻辑轮分列；缺对照的一侧、缺可比内容的分母以空值表示。可用 `baseline_week_start`（RFC 3339）指定已测量的历史周，对有损动作检查 1.5 倍告警线，基线为零时每周 20 次告警。 |
| 启用执行 | 两色均升级、核对 Redis、补记进度和同组数据后，`PUT /settings/gateway-resilience` 写入 `encrypted_state.error_budget.mode=enforce`。请求头带 `X-Budget-Deployment: both-supported` 和 `X-Budget-Review-ID: <正整数部署记录号>`。部署记录由站点管理员核实。 |
| 扩大试验 | 先单独完成执行模式发布，再在设置 PUT 上带 `X-Budget-Review-ID`，引用同组无损恢复实测或保守暴露上界和明示有界试验授权。越线时暂停该行为的扩大。紧急扩大另加 `X-Budget-Override: emergency`，以独立审计事件登记。 |
| 人工解锁 | 越线满 7 天后 `PUT /resilience/groups/:id/error-budget/unlock`，提交如 `{"behavior":"checkpoint_protection","rule_version":1,"review_id":42}`。复核当前版本成功后，规则版本加一，重新计数；锁本身没有 TTL。 |
| 停用执行 | 用设置 PUT 把模式改为 `observe`。持久锁可由管理员复核，观察模式暂停扩大，仍可保存普通配置。 |

有损授权可以保存，本版本不消费。管理端高级 JSON 可维护 `lossy_grants`；设置 GET 和 PUT 在设置文档外返回 `lossy_grant_consumption_enabled=false`，状态接口的各授权可消费余量为 0。扣减入口总是返回 false，消费者对 `omit` 采用 `inform_then_omit`、对 `marker` 采用 `fail`。部署时两色均需升级，并重新确认执行模式以清除旧清单。Redis 备份可能包含旧余额。从备份恢复 Redis 后，撤销并重新签发所有授权（新版本）。重新签发的记录在本版本同样只作保存。

扩大保护试验需要共享发布记录已确认为 `enforce` 且可读，同时符合既有证据和锁定条件。设置为各项出厂默认值不算扩大，在观察模式下也可保存。观察模式、Redis 失联、发布缺失或尚在进行时，其他扩大请求返回 HTTP 409，管理端返回拒绝原因。普通设置及收缩仍可保存。

报表里的 `comparison` 分别列出可归属请求和可关联、两端完整的逻辑轮，取消、未知与 V3 单列。`b13_v0`、`b13_terminals_by_rule`、`b14_logical_turns`、`b15_v3_stop_line_lossy` 使用已有观测查询，可对照拒绝归因、链内恢复、有损次数、授权阶段和影子暴露上界。报表中的记录覆盖仅统计已落库请求；独立入口分母仍取 `opaque_state.entry_count` 的平台汇总。缺少历史周、可关联链、对照样本或实际交付证据时，先补足数据再决定是否扩大。

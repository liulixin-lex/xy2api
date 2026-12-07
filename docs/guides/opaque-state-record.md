# 不透明状态观测记录

上游下发、要求客户端下一轮原样带回的内容——OpenAI/Codex 的加密推理（`encrypted_content`）、压缩检查点、协作消息里的密文，Claude 的思考签名与 `redacted_thinking`，Gemini 的 `thoughtSignature`，xAI 的加密推理——网关看不懂，也不能改。本文说明网关为这类内容记下的观测记录：每次实际发给上游的内容里带了多少、上游拒绝了哪一次、网关做了哪些修复、哪一次发送把结果交付给了客户端，以及用来统计的查询。读者是排障和做统计的管理员与运维。

记录只计数，不改变任何请求的结果：不读请求体的副本，不改发出的字节、发送次数、重试和取消的时机，也不改客户端收到的响应。记录器缺失、摘要器未安装、观测超出时间预算或记录代码出错时，请求照常进行，记录为空、不完整或标为未知；记录代码自身的异常被吞下并计入健康计数 `fault_*`（见“系统事件”）。

**时间预算。** 读取请求体的观测工作都有硬预算，与请求体大小无关：入口一个（`IngressObservationBudget`，1 ms：入站普查与链摘要共用），每次发送一个（`DispatchObservationBudget`，1 ms：出站普查与收到拒绝后的定位共用）。每一步按固定大小的块推进（普查每 32 KiB 或每 512 次访问、链摘要每 64 KiB 读一次时钟），预算用完立即停止并如实标注（普查 `partial`、没有链摘要、不定位、不投影错误），不等待。超过 32 MiB 的请求体不读，直接记未知。记录器为空时任何观测都不读请求体。观测文件（`opaque_*.go`）里对请求或响应字节的读取只经过这些带预算的入口（普查、链摘要、拒绝定位里的错误投影与核对），源码静态检查逐个列出允许的调用方，其它任何 JSON 解码、`gjson` 查找、合法性校验或字节搜索都会让测试失败；会话来源、Gemini 交付等其余观测只用业务代码本来就做出的判断。1 ms 的依据：开发机上普查普通对话历史约 3.5 GB/s（纯文本更快）、链摘要（SHA-256）约 3 GB/s，入口约 1.5 MiB 以内的请求体能完整计数并得到链摘要，每次发送约 3.5 MiB 以内能完整计数；更大的请求体标为不完整，而不是拖慢请求。

## 存在哪里

| 位置 | 内容 |
|---|---|
| `usage_logs.opaque_state`、`gateway_unbilled_requests.opaque_state`（JSONB，迁移 `329_usage_opaque_state.sql`） | 每个网关请求（逻辑轮）一份记录；WebSocket 每个 turn 一份。导出点见下文“结算与导出” |
| 管理端使用记录与请求历史 | 管理员接口带 `opaque_state`（未计费请求的记录也在请求历史里），用户端接口不带 |
| 系统日志（组件 `opaque_state`） | 下文“系统事件”，全部带 `gateway_request_id`，覆盖率计数按平台 |
| 进程内计数 | 覆盖率与健康计数都是固定枚举的独立原子计数器，**不占用**韧性指标的明细键表；每分钟以事件写出（`opaque_state.entry_count`、`opaque_state.counters`） |

### 结算与导出

每个逻辑轮（HTTP 请求或 WebSocket 的一个 turn）有一个同步结算点，顺序固定：下行写入结束（行的写入方在转发返回之后运行）→ 仍未结束的发送结算（发送捕获在开始时登记的结算回调，记下此刻已知的取消与流终态）→ 确认“未交付”豁免与行归属 → 唯一一次导出 → 把行交给现有的计费 / 未计费持久化。计费写行时在豁免判定之后导出；没有计费行时由请求收尾导出。导出本身是记录器里的一个临界区（`opaquestate.Recorder.Export`）：终局按最后一次发送的证据封顶（见 `final`）、检查“每个动作都有触发它的已分类拒绝”（否则整条记录 `unknown`）、没有报告会话来源的记为 `unknown`、封存、序列化，全部在同一把锁里完成，所以不会有写入落在检查与封存之间；基础契约的公共导出 `OpaqueTurn.Export` 与直接 `Seal` 也走同一段逻辑。持久化、系统事件与计数只读这份封存后的值。导出后到达的写入被丢弃，按窗口计入事件 `opaque_state.writes_after_seal`；各入口的对照测试断言这个数为 0。

记录里只有计数、枚举、经过校验的数字下标和域分离摘要（服务端密钥派生的 HMAC，128 位十六进制；凭据摘要只显示前 8 位 `cv8`）。不含密文、签名、条目 ID 原值、请求或响应正文、上游错误原文和账号名。

### 写库不会让用量行失败

可选列不能让用量记录写入失败，分两层保证：

1. **写入前按类型重建。** 记录先解码成逐字段的类型结构：枚举必须是登记过的值，数字必须是范围内的非负整数，摘要必须是规定长度的十六进制，未知字段丢弃，再重新编码。所以写进去的一定是合法 JSON，也只含已知的字段和值。超过 128 KiB、版本不对、不能解码或校验不通过时整列写 `NULL`，计入健康计数 `storage_refused_size` / `storage_refused_decode` / `storage_refused_invalid`。读出时（管理端详情）再按同一规则重建一次。
2. **数据库拒绝时以 `NULL` 重写一次。** 若写入仍因数据错误失败（SQLSTATE 22 类，或 54000），同一行把这一列换成 `NULL` 重写一次，计 `storage_null_retry`；重写也失败计 `storage_null_retry_failed`，返回重写的错误——也就是没有这一列时同样会遇到的错误。在事务里写入时用保存点回到这一行之前，不影响事务里已写的内容。单条、批量、尽力批量、不取返回值的写入、未计费请求和计费命令（命令里带的记录）都走这一层。

## 记录字段

| 字段 | 含义 |
|---|---|
| `v` | 记录版本，当前为 1 |
| `record` | `complete` / `sampled` / `truncated`（条目或计数超过上限，被丢弃的条目数见 `dropped`）/ `unknown`（导出时发现某个动作找不到触发它的拒绝，或某次发送的响应无法归属到具体发送，整条记录标为不完整） |
| `platform` | 入站普查使用的平台（认证分组的平台；组合分组为 `other`） |
| `in`、`in_state` | 入站普查：冻结的原始请求中各类不透明内容的数量，`protected` 是受保护槽（`checkpoint` 最新的压缩检查点、`current_task` 子代理当前任务的尾段密文）。`in_state` 为空表示完整：计数是“只有 N 个”，`protected` 是确切的受保护槽（`{}` 表示没有）；`partial` 表示计数是下限，即“看到 N 个”（超出时间预算，或某个协议位置上的对象有歧义键而未计入），此时 `protected` 为 `null`（不报告，不等于没有）；`unknown` 表示没有计数（不是 JSON（含括号不配对、不合法的数字或字面量）、逻辑请求不在声明的位置、同一容器出现两次、容器是协议没有定义的形态、超过 32 MiB 或预算在开始前已用完），计数为 0、不可用，`protected` 为 `null` |
| `session_source` | 会话键来源：`header`（客户端在请求头里显式给出的会话）、`body_key`（请求体里的会话键，如 `prompt_cache_key`、`metadata.user_id`）、`parent_response`（Grok 用 `previous_response_id` 作粘性种子：它指向父响应，证明不了同一会话或同一轮的重试）、`content_seed`（按内容推出，包括 Gemini CLI 正文里的临时目录标识）、`fallback`（兜底键）、`none`（没有会话键）、`unknown`（该入口没有报告来源）。**只有 `header` 算会话证据**。来源是选种子的函数在它实际走的分支里一并返回的固定值（Claude 的 `GenerateSessionHashWithSource`、OpenAI/Grok 的显式会话函数），不为观测再解析任何请求字段；拿不到这个值的入口在导出时记 `unknown` |
| `not_sent` | 准备了发送却没有写出任何字节的次数（连接失败、发送前取消、本地拒绝、重复的协作请求等）；它们没有 `seq` |
| `dispatch[]` | 每次实际发送一条，见下节 |
| `rejections[]` | 已分类的上游拒绝；`seq` 是收到这次拒绝的那次发送；`kind` 只取错误本身能确认的类别，网关按宽泛的内置规则或管理员配置的关键词判定为拒绝、而错误不能确认类别时记 `unconfirmed`（不是厂商诊断）；`form` 和 `locator` 说明拒绝里点名的位置是否在**这次发送登记的字节**里核实过（`named_id` 按条目 ID、`named_index` 按下标、`sole_candidate` 唯一候选、`none` 未定位；未登记的发送一律 `none`） |
| `actions[]` | 实际执行（或拒绝执行）的动作；`trigger_seq` 是触发它的拒绝所在的发送（必须有对应的拒绝，否则整条记录标 `unknown`），`applied_seq` 是带着这次修改发出的发送，`lossy` 表示有损，`learned` 表示会写入影响后续请求的记忆 |
| `shadow[]` | 影子决策：某个保护性策略若启用会怎样（`would`）。只记录，不读写会影响后续请求的记忆，不改变选号、请求体和客户端结果 |
| `out` | 交付输出中的不透明内容 |
| `markers` | 标记检测；`output_scannable=false` 时三个计数为 `null`，“没扫描”和“扫描后零命中”不混为一谈 |
| `placeholders` | 网关写进发送内容的占位：`claude_retry_text`、`claude_tool_text`（签名整流第一、二级，只在带着占位的重发真的发出后计 1）、`m3`（协作密文短标记，按替换的槽数）。`assistant_removed`、`websearch` 这类需要再扫描请求体才能数出的占位不提供 |
| `late_signature[]` | Claude 签名拒绝的晚到漏斗：距上游重试循环开始的毫秒数、是否已过 10 秒窗口、内置模式还是账号关键词命中、所在对照桶、阶段与未进入原因 |
| `continuation[]` | 续接不可用的原因：`cache_error`（存储故障）、`record_expired`（记录不存在或已过期）、`lane_conflict`（绑定被并发改变）、`unsupported`（记录形态或路由不支持）、`collab_unavailable`（协作别名读取失败）、`unknown`（错误没有说明原因）。归属不符是鉴权结果，不记。对客户端返回的错误码不变 |
| `chain` | 逻辑轮代理链的键：会话键摘要、入站请求体摘要（整份请求体的 SHA-256，再按租户做 HMAC；入口预算内算不完整份就不输出，不用弱摘要代替）、`trusted`（由记录器按本记录的 `session_source` 得出，只有 `header` 为真；调用方给不进来） |
| `final` | 网关终局：`outcome`（`completed` / `failed` / `failed_after_output` / `canceled` / `unknown`）、`delivery`、网关自己选择的保护性终局动作 `action` 与归属的保护性行为 `behavior`、规则版本，`rejected` 表示本请求有已分类拒绝。由冻结的请求结果得出，在导出时由记录器按最后一次发送（编号最大、且没有因上限被丢弃）的交付证据封顶，谁先写下的终局都一样：`completed` 要求那次发送 `delivery=completed`，`failed_after_output` 要求它至少交付了语义输出，否则记 `unknown`；请求级 `delivery` 强于那次发送时降到那次发送确立的程度，那次发送没有确立任何交付（或没有那次发送）时为空（未知）。终局自己的 `action`、`behavior`、规则版本与状态码保留 |
| `dropped` / `invalid` | 超过上限被丢弃的条目数 / 被校验拒绝的输入数（观测写入丢弃率） |

### 每次发送（`dispatch[]`）

一次发送是网关批准的一次实际发出：一次 HTTP `RoundTrip`（传输层已写出请求头），或写给上游 WebSocket 的一个请求帧。`seq` 从 1 开始，只在写出时编号；没有写出的准备计入 `not_sent`。只记录模型请求：经共享上游客户端和带票据的 Codex 客户端发出、有账号的非 GET 请求，以及插件提交的请求；获取模型列表、下载图片等旁路请求不算。

| 字段 | 含义 |
|---|---|
| `account_id`、`cv8` | 账号与这次发送实际出示的凭据摘要前 8 位（只作展示；凭据刷新前后不同）。WebSocket 帧的凭据取自建连时的请求头，只在记录这一帧时才计算摘要，建连本身不计算 |
| `sent` | 收到响应头为 `yes`；已开始写出、却没收到响应（传输错误、取消、WebSocket 帧写入失败）为 `uncertain`。WebSocket 帧交给写入函数后、写入函数返回前，这次写入归帧自己；逻辑轮的同步结算点会“认领”所有尚未返回的帧写入，把它们定为 `uncertain`（已发出但未确认，计入 `frame_write_unconfirmed`），写入函数之后才返回时什么也不写（计入 `frame_write_claimed_late`，不算封存后写入）；结算前返回的写入照常记 `yes` 或错误 |
| `receipts`、`receipts_exact` | 同一次 `RoundTrip` 里传输层自动重发造成的上游实际接收次数；不能确定时 `receipts_exact=false`（插件只报告“已提交”，WebSocket 帧不知道上游是否收到） |
| `out`、`out_state` | 这次实际发出的字节里各类不透明内容的数量（与 `in` 同一口径），只对登记了正文的发送计数（见下文“正文登记”），在构造请求时按登记的切片普查一次，计入这次发送的预算。`out_state=partial` 表示计数是下限；未登记的发送和不能解析时 `out_state=unknown`、`out` 为 `null`——未知不会被记成“没有” |
| `pre` | 准备这次发送时做过的发送前处理，如 `store_false_normalize`、`negative_hit`、`m3_derive`、`websearch_filter`；对整个账号尝试只做一次的处理记在该尝试的首次发送上，同一尝试内由修复派生的重发不重复记。`store_false_normalize` 与 `websearch_filter` 记 1 表示该步骤改写了请求体（项数需要再读请求体，不提供） |
| `applied` | 这次发送内容已经体现的修复动作 ID |
| `conv` | **这一次**发送上的有损协议转换（失败的发送上的转换不会算到后面成功的发送上） |
| `vendor_dropped` | 厂商报告的丢弃；未报告为 `null`，不记 0 |
| `http_status`、`stream_status` | 外层 HTTP 状态与流内终态分开记：流内失败时外层如实为 200（已收到响应头）或 0 |
| `outcome` | `ok`、`rejected`（收到已分类拒绝）、`upstream_error`（其他 ≥400，或流内的错误事件）、`first_output_timeout`、`stall_timeout`、`transport_error`、`canceled`；读取方知道结束了却说不清原因时为 `unknown`（例如流在终止事件前断开）；没有人看到结局时留空，不猜 |
| `delivery` | 只由确知交付程度的读取方写，并且只取读取方为自己本来就在维护的状态，不为记录另做解析：OpenAI 流读到成功终态；Claude 流转发到终止事件（同时 `stream_status=completed`）或非流响应转发完；Gemini 读取方自己的结束原因判定（已排除 `FINISH_REASON_UNSPECIFIED`）见到候选结束、且没见到错误、被拦截的提示或同一响应里的多个候选时为 `completed`（流同时 `stream_status=completed`；兼容路径按转换器读到的首个候选的结束原因）。Gemini 流没有终止事件：读取方见到内容却没见到这样的结束时记 `semantic_output`（部分交付）、`outcome=unknown`；读取方没有明确事实时（只有用量、空对象、截断的 JSON、读取方原样透传而没有读取的 JSON 回退）只记 `unknown`。请求收尾时**不**按请求结局回填；留空表示不知道，不表示没交付 |
| `upstream_request_id_hash` | 上游请求 ID 的摘要（租户域） |

同一网关请求里，每个发出的请求体各有一个“发送计划”，绑定它的发送前处理、转换和已应用的动作；同一账号尝试内的修复重发是新的计划。传输层只做与请求体大小无关的固定工作（编号、凭据摘要、状态），从不调用 `GetBody`、不复制请求体。同一个计划被发出不止一次（客户端层的回退重发、307/308 重定向重发请求体）时，读取响应的一方分不清读的是哪一次的响应：它们不再写入任何派发事实，整条记录标 `unknown`。重定向同样处理：HTTP 客户端跟随重定向时（`net/http` 为下一跳创建的请求带着上一跳的响应），读取方手里的最终响应属于后一跳，这次发送的状态码与交付记未知（可被跟随的 3xx 不记为这次发送的状态码），读取方不再写入，记录标 `unknown`；后一跳的 GET 不是模型发送。

### 正文登记

学习级证据（点名条目的负证据）只能来自“登记的正文就是线上字节”的发送。登记只有一个入口，由结构保证：

- `resilience.NewDispatchRequest` 用传入的切片同时创建 `http.Request` 的正文并登记同一个切片；`resilience.WriteDispatchFrame` 把传入的切片原样交给 WebSocket 写帧函数并登记同一个切片。除此之外没有登记途径：源码静态检查断言仓库里只有这两个构造函数（经由同一个内部函数）设置 `DispatchStart.Body`，且它们发送的就是登记的那个参数。
- 登记只记身份（底层数组地址与长度），不复制、不哈希、不保活；点名的条目只在同一个切片上、在声明的逻辑根内核实（Gemini Code Assist 外壳在 `request` 对象内，由构造器显式声明，不为观测去读正文判断；WebSocket 在 `response.create` 帧内）。
- 构造之后还可能再编码、再序列化、再改写的发送路径不登记：它们只保留发送计数、发送前处理与转换、传输事实，出站计数为未知，拒绝不定位。
- 调用点白名单（源码静态检查）：登记构造函数（上面两个，以及调用它们的包级函数，按调用关系传递找出）只能在白名单里的函数中调用，每个函数的调用次数也固定；白名单里每个调用点带一个路径名，每个路径名都对应一个端到端环回测试（经观测传输层发到本机上游，断言上游收到的字节就是登记的切片）和一个反向对照（同一路径在没有记录器时什么也不登记，上游收到的字节相同）；标为不登记的路径各有“没有登记”的环回断言。新增调用点、改动次数、把构造函数当作值传递，测试都会失败。这项检查只看语法：经指针形参、类型别名、包级字面量、接口或反射改写 `DispatchStart.Body` 的写法跟踪不到，所以这些写法本身被直接拒绝（检查断言现有代码里没有类型别名、记录包之外的 `*DispatchStart`、包级 `DispatchStart` 字面量，以及在提到 `DispatchStart` 的文件里使用反射）。

| 发送路径 | 正文登记 | 原因 |
|---|---|---|
| Claude 主路径（`buildUpstreamRequest`）、Anthropic API Key 透传 | 登记 | 构造后原样发出 |
| 带分组提示的统一构造器：Gemini 原生、Claude 兼容、Chat Completions 兼容（AI Studio 平体）、Gemini Code Assist 外壳、Grok Responses（`/v1/responses` 转发）、OpenAI 与 Anthropic 的 `count_tokens`、Antigravity 的 Anthropic 上游 | 登记 | 构造后原样发出 |
| Grok 的 Messages 桥、Chat Completions 桥、WS→HTTP 桥与图片描述探测 | 不登记（同样的字节与请求头，经不登记的构造器） | 构造后还可能被改写，或不是会话轮的辅助请求 |
| WebSocket 直通（客户端帧原样写给上游） | 登记 | 写帧函数收到的就是登记的切片 |
| OpenAI 原生 HTTP（Responses、Chat Completions、Messages 经 OpenAI、compact）、OpenAI 透传、OpenAI 分组的 Anthropic 原生上游、Chat Completions 管线、WS→HTTP 桥 | 不登记 | 构造后可能被身份轮换、GPT-5.5 Lite 兼容、函数输出改写或转换重放替换正文 |
| WebSocket 入站代理模式（连接池）与 HTTP→WS（v2） | 不登记 | 写帧时再次编码 |
| Claude Vertex | 不登记 | 本轮未纳入正文登记 |
| 插件 | 不登记 | 插件自己构造并发送请求；没有它实际发出字节的物理证据，`out` 为 `null`、`out_state=unknown`（不沿用发送计划对交给它的正文的计数） |
| 未经上述构造器的发送（Antigravity 原生 Gemini 外壳、Grok 媒体、图片等） | 不登记 | 没有发送计划，出站计数未知 |

### 入站普查口径

普查与拒绝定位使用同一套逻辑根声明：HTTP 入站请求与平体是请求体本身；WebSocket 请求帧必须是 `response.create`，逻辑请求是帧里的 `response` 对象（没有时是帧本身），两处同时带容器视为歧义、记 `unknown`；Gemini Code Assist 外壳的逻辑请求是 `request` 对象，外壳顶层同时带 `contents` 记 `unknown`。只看协议规定的位置，不搜索工具参数、输出字符串和用户 JSON：

- Responses `input`：条目数组；单个条目对象（网关的修复也接受这种写法）按一个条目计；文本与 `null` 没有条目；其他形态记 `unknown`。Claude `messages`、Gemini `contents` 只接受数组（或 `null`），其他形态记 `unknown`。
- Responses `input[]`：`reasoning` 带非空 `encrypted_content`（xAI 分组记 `grok_reasoning`）；`compaction`、`compaction_summary` 带密文；`context_compaction` 只在密文非空时计入（类型本身不等于有密文）；`agent_message.content[]`、`function_call_output.output[]` 中的 `encrypted_content` part；`encrypted_function_args` 为非空字符串列表的 `function_call` / `custom_tool_call` 计一个 `collab_call`（空列表表示协作明文；`null`、字符串、对象或含空串的列表是异常形态，不计入任何类别）；不带这个字段的调用与其他容器（`message`、`custom_tool_call_output` 等）一样，其中的密文与密文 part 单列 `other_encrypted`。口径与拒绝定位时判定条目家族的规则一致。
- 字段名和类型名的转义写法（如 `encrypted\u005fcontent`）与原写法是同一个名字。比较时只解码长度不超过协议名上限的写法，用固定缓冲区、不分配；更长的不可能是协议名，不解码。同一对象里同一个键出现两次（包括普通写法与转义写法并存、Responses 条目的 `id` 重复、Gemini part 里 `thoughtSignature` 与 `thought_signature` 并存）算歧义：该对象不计，普查标 `partial`，整次普查不报告任何受保护槽（即使别处已确定有检查点）。
- Claude `messages[].content[]`：带签名的 `thinking`、带 `data` 的 `redacted_thinking`、`web_search_tool_result` 中的搜索结果密文。
- Gemini `contents[].parts[]`：带 `thoughtSignature`（或 `thought_signature`）的 part，并行调用每个都计。

普查是一次原地扫描，不把请求体解码成对象树，也不做任何全文搜索：空白、字符串、数字和无关容器都按固定大小的块跳过，每块后检查时间预算，用完即停、标 `partial`（此时不报告受保护槽）。跳过的容器在固定大小的栈上核对括号配对（嵌套超过 1024 层或括号不配对记 `unknown`），协议位置与成员值上的数字和字面量按 JSON 语法核对；它不是完整的 JSON 校验器（跳过的容器内部的标量、字符串里的转义与控制字符不逐一核对），入口在普查前已做过请求体校验。另有两项上限：超过 32 MiB 的请求体不读、标 `unknown`；访问的数组元素与对象成员超过 131072 个即停、标 `partial`。分配与请求体大小无关。

入站普查记在逻辑轮上，也是写入负证据的前提：只有普查完整（`in_state` 为空）时才能判断哪些槽受保护，`partial` 或 `unknown` 的轮不产生学习许可。入站请求体摘要（用于逻辑轮链）是整份请求体的 SHA-256，与普查共用入口预算、按 64 KiB 的块推进，算不完就没有摘要，存入记录前再按租户做 HMAC。

HTTP 请求在入口的请求体校验之后、派生任何发送内容之前普查（只在观测开启、请求会开始逻辑轮时）；`count_tokens`、Embeddings 和图片接口不计。WebSocket 没有请求体中间件，每个 turn 按 `response.create` 根普查自己的请求帧（网关加入分组提示之前），所以经网关补全历史的 turn，`in` 也包含补回的内容。

### 已接入的记录点

| 路径 | 记录 |
|---|---|
| 入口（HTTP） | 普查、平台、覆盖分母、请求体摘要；请求准入后开始一个逻辑轮 |
| WebSocket | 首帧开始一个逻辑轮；之后每个不重新选号的 turn 复用会话、开始新的逻辑轮，各自导出；计费交接按 turn 带上对应记录 |
| 上游 HTTP 发送、WebSocket 请求帧、插件发送 | 每次写出一条 `dispatch[]`，未写出计 `not_sent`；正文是否登记见上表 |
| OpenAI 流终态 | 该次发送的 `stream_status`、`outcome` 与 `delivery`；处理器退出时才结束的发送捕获在导出前结算（客户端离开记 `canceled`，已读到的流终态照记） |
| Claude 流与非流（主路径与 API Key 透传） | 转发到终止事件：`stream_status=completed`、`delivery=completed`；流内错误事件：`stream_status=error`、`upstream_error`；客户端离开：`canceled`；连接断开：`transport_error`；其他中断：`unknown` |
| Gemini（原生、Claude 兼容、Chat Completions 兼容） | 账号尝试返回时，按读取方自己的事实（见 `delivery`）：见到有效结束记交付；原生流见到内容却没见到有效结束记部分交付；客户端离开记 `canceled`；其余 `unknown`；中间被替换的发送保留传输层的状态与结局。转发每一帧时不为记录做任何解析 |
| OpenAI WebSocket（入站代理模式）的 `invalid_encrypted_content` 错误事件 | `rejections[]`（`carrier=ws_error`），记在收到它的那个请求帧上；该模式不登记帧，不定位；错误照旧透传 |
| OpenAI 请求级状态拒绝（原生与透传，含 SSE 内、网关把上游 SSE 缓冲成 JSON 时与输出开始后的拒绝） | `rejections[]`，在收到它的那次发送上（缓冲读取器拿到的是这次尝试的派发句柄）；被修复后成功的请求同样保留触发修复的拒绝 |
| OpenAI 同账号修复与旧负证据预删 | 修复按修复本身选中的条目记为有损动作（单项按类型：推理项 `reasoning_omit`、压缩项 `compaction_omit`；整体清除按清除的各项类型计数，作用域 `family`），由重发带上；预删记 `negative_hit` |
| M3 替换 | 替换前在当前发送上补记触发它的拒绝（错误能确认类别时按类别，否则 `unconfirmed`），再记 `m3_marker` 动作 |
| Claude 签名整流 | 只在业务已经决定整流时记：触发拒绝（错误本身确认的类别；内置宽泛规则或管理员关键词命中时为 `unconfirmed`）、晚到漏斗条目（内置还是关键词命中取自整流判定本身，不为观测重复调用会打印日志的旧判断）、第一、二级整流动作（只在整流函数返回了新的请求体时记，有损）与占位 |
| 搜索块过滤、`store:false` 回放归一、M3 预替换与替换 | 发送前处理、占位、`m3_marker` 动作 |
| 会话哈希 | `session_source`（首次判定为准，兜底键可以替换“无”） |
| HTTP 续接与协作别名 | `continuation[]` |
| 请求收尾 | 终局、会话键摘要、影子暴露上界（见下），然后导出 |

**影子暴露上界（`would_*`）。** 导出前，若某个现行有损动作被一次**交付了完整响应**（`delivery=completed`）的发送带着（`applied` 里有它的 ID），就记一条对应保护策略的影子：`compaction_omit` → `would_refuse_checkpoint`，`m3_marker_current_task` → `would_refuse_current_task`，`gemini_sentinel_native_unknown` → `would_fail_missing_signature_native`，`grok_compact_nonterminal` → `would_fail_grok_compact`。带着动作的发送失败了、没发出，或完整响应是别的发送交付的，都不算暴露。它们只是暴露上界：关掉旧行为后同一请求可能走别的路径成功，不能当作新增报错的估计。

## 系统事件

全部写入运维监控的系统日志（组件 `opaque_state`，级别 Info），字段只取自记录的类型化值。

| 事件 | 时机与字段 |
|---|---|
| `opaque_state.entry_count` | 每分钟每个平台一条（进程停止时再写一次最后的不完整窗口），只写非零项：`entries`（准入的逻辑轮，在准入边界、构造逻辑轮之前计，每条网关请求记录只计一次）、`turn_failed`（准入了却没能建立带记录器的逻辑轮）、`with_opaque`（普查发现不透明内容）、`census_partial`、`census_unknown`、`census_none`（未普查）、`exported`（导出了记录）、`export_empty`、`export_failed`、`dropped`（未收尾即被替换），以及 `window_start_unix`、`window_end_unix` |
| `opaque_state.counters` | 每分钟一条（有才写），进程级健康计数：`fault_<位置>`（观测代码异常被吞下）、`late_waiver`（导出之后才到的“未交付”豁免，应为 0）、`storage_refused_size` / `storage_refused_decode` / `storage_refused_invalid` / `storage_null_retry` / `storage_null_retry_failed`（写库）、`frame_write_unconfirmed`（结算时仍未返回的 WebSocket 帧写入，被结算认领、记为已发出但未确认）、`frame_write_claimed_late`（已被认领的帧写入之后才返回：什么也不写，不计入封存后写入） |
| `opaque_state.dispatch` | 导出时，记录里第二次及以后的每次发送：`gateway_request_id`、`seq`、`account_id`、`sent`、`http_status`、`outcome`、`delivery`、`upstream_request_id_hash` |
| `opaque_state.rejection` / `.action` / `.shadow` | 导出时，记录里的每一条（拒绝带定位来源，不带嵌套的定位细节） |
| `opaque_state.writes_after_seal` | 每分钟一条（有才写）：这一窗口里在记录导出之后才到达、因此被丢弃的写入次数 `writes_after_seal` 与进程累计 `writes_after_seal_total`。非零说明有路径晚于这一行的写入方导出才记录（例如计费已写行之后，处理器退出时才把一次未完成的发送标为取消）；已存的记录不受影响 |

`resilience.m3_replaced`、`resilience.m3_state_switch`、`resilience.m3_terminal`、`resilience.fallback_group`、`resilience.fallback_return` 也带 `gateway_request_id`，可与使用记录关联。

**覆盖率**用入口计数核对，不用“已有记录的行”自证：

```text
记录覆盖率 = 同一窗口带非空 opaque_state 的行数 ÷ entry_count 的 entries 之和
不透明内容覆盖率 = in 里有不透明内容的行数 ÷ entry_count 的 with_opaque 之和
```

`entries` 与 `turn_failed + exported + export_empty + export_failed + dropped` 之差是还没收尾的请求；`exported` 与有记录的行数之差是写库时置空（见 `storage_*`）或用量行本身没写成的请求。两边都按实例汇总；入口计数在请求准入时计、记录在请求收尾时写，窗口边缘会有少量错位。

## 未提供的内容

以下内容本版本不提供，相关字段为未知或空，统计时不要当作 0：

- `vendor_dropped`：没有厂商报告丢弃的入口，恒为 `null`（消费未知）。
- 在线代理链（跨实例、可信轮 ID、晚到修正）：只有离线的 B14 查询；进程内的重试链计数已移除。
- V3 的父子关联：B15 把缺少同一根任务结局证据的终止计入 `v3_unknown`。
- Antigravity 原生 Gemini 外壳的发送计划：这些发送没有计划，出站计数未知、不登记、不记终态。
- 学习级证据只在上文“正文登记”允许登记的路径上可用。

## 统计查询

查询放在 `backend/internal/repository/opaquestatequeries/`，每个文件一条只读 PostgreSQL 语句，参数 `$1`、`$2` 是时间窗（`timestamptz`，左闭右开），B14 另有 `$3`（同一链相邻两次请求的最大间隔秒数，建议 300）。

**对任何合法记录都不报错。** 每处取值先检查 JSON 类型：类型转换、数组长度和展开都写在 `CASE WHEN jsonb_typeof(...)` 里面（`AND`/`OR` 不保证求值顺序，`CASE` 保证），缺字段、`null`、空值或类型不符的值按“没有”处理。单元测试在本地临时数据库里用迁移 329 建列，除了逐条核对语义的合成记录，还对数百份随机变形的合法记录（删字段、换成 `null`/空数组/字符串/数字、非对象根）逐个运行全部查询，并静态检查每处转换都在 `CASE` 里。

**每个网关请求只算一次。** 同一请求同时有用量行和未计费行时以用量行为准；没有记录的行单列 `requests_without_record`，不悄悄排除。

| 文件 | 指标 |
|---|---|
| `b01_classified_rejections.sql` | B1：已分类拒绝按平台、`kind`/`form`/`family` 与定位方式的次数。分母是同一平台、发出的内容里带该家族内容的发送次数（`dispatch[].out`）。每次发送的平台取它自己账号的平台（`dispatch[].account_id` 关联 `accounts.platform`），不是请求的入站平台；找不到账号的发送记平台 `unknown`；`out` 未知的发送单列（`sends_out_unknown`），不当作“没带”；只计了一部分（`out_state=partial`）而没看到该家族内容的发送单列为“暂无法判断”（`sends_undetermined`：没读到的部分里可能有），既不算带也不算没带 |
| `b09_markers.sql` | B9：标记命中，只以可扫描输出的请求为分母；未扫描与无可扫描输出分列 |
| `b10_known_lossy_success.sql` | B10：已知有损成功，只看 `delivery=completed` 的那次发送：它的有损发送前处理、已应用的有损动作、它自己的转换与厂商丢弃。完成却没有这样一次发送的请求列为“交付者未知”，不归到最后一次发送；厂商未报告的列为“消费未知”。另报全部发送的有损分布与普查 `partial`/`unknown` 的请求（记录里缺 `in`、`in` 为 `null` 或 `in_state=unknown` 都算 `unknown`） |
| `b13_v0.sql` | B13：V0（失败且有确诊类别的拒绝，见下文），按分组、平台、客户端族与拒绝类别；仅脱敏、取消分列；“分组对照口径”另含网关自己的保护性终局、未发出即结束和流内失败。每万次比率的分母是整个对照组（分组、平台、客户端族）里普查发现不透明内容的请求数（`group_requests_with_opaque`），拒绝类别只拆分子 |
| `b13_terminals_by_rule.sql` | B13 归账：每个失败终局唯一归到一条规则与规则版本（网关选择的保护性行为 > 厂商拒绝 > 未发出即结束 > 流内失败），`also_*` 列给出同时命中的较低规则，便于按别的口径重算 |
| `b13_v0_error_table.sql` | B13 并行序列：在运维错误表上按历史文字判据统计（每个网关请求一次）。它只是文字判据序列，看不到没有错误行的请求，也不套用下游状态码与失败帧判据，只用来和 `b13_v0` 对比趋势 |
| `b14_logical_turns.sql` | B14：逻辑轮代理链。同一密钥、同一可信会话摘要、同一请求体摘要、相邻间隔不超过 `$3` 秒的请求为一条链，每条链按最后一个请求唯一归类：`vr`（之前失败、最后完成且交付）、`v1`（最后失败）、`tail_canceled`、`tail_unknown`、`ok`、`no_failure_unknown_tail`。V1 与 VR 互斥，“失败→完成→失败”归 V1。无会话证据或无记录的请求单列 unknown、留在可关联率的分母里；间隔断开的链与靠近窗口边缘的链单列 |
| `b15_v3_stop_line_lossy.sql` | B15：子代理专用终止（V3）、各保护性行为的终局（只算网关自己选择的失败终局，按分组）、影子暴露上界、止损线锁定、有损授权使用与有损动作 |

V0 判据在 `b13_v0` 与 `b14_logical_turns` 中是同一段文字（测试核对两者一致）：失败终局，且有**确诊分类词表**里的拒绝类别。词表是明确列出的白名单（不含 `none`、`relay_redacted` 与 `unconfirmed`），测试逐个核对记录词表里的每个类别要么在白名单里、要么被明确排除，以后新增的类别在归类之前不会进入 V0。只有 `unconfirmed` 拒绝的失败单列为“未确诊”（B13 的 `unconfirmed_failures` 与类别为 `unconfirmed` 的行、B14 的 `unconfirmed_failure_requests`、B13 归因里的 `unconfirmed_rejection`），仍算分组对照口径的失败终局。V3 按网关请求去重，分别给出总量、已知接回并完成、已知中断和未知。目前缺少经确认的根任务结局，已知两列为 `NULL`，每个专用终止均计入未知，作为中断的保守上界。统计月频次时，用自然月窗口的 `v3_total` 报实数；最近完整 14 天的 `v3_total × 30 / 14` 单列为外推数。

**代价与索引。** 每条查询都先用 `created_at` 限定两张表（以及运维错误表）的时间窗，走已有的 `created_at` 索引；`opaque_state` 列没有索引，查询会读取并解析窗口内的每份记录，B14 还要按密钥、会话与请求体摘要排序窗口内的链。适合有界窗口（几小时到一天）或在只读副本上离线分析。若要常态化，可另做迁移加表达式索引（例如按终局），不在本功能范围内。

在 psql 16 及以上用 `\bind` 执行（其他版本可把语句包进 `PREPARE`）：

```sql
BEGIN READ ONLY;
-- 粘贴 b13_v0.sql 的内容（去掉末尾分号），然后：
\bind '2026-12-01 00:00:00+00' '2026-12-02 00:00:00+00' \g
ROLLBACK;
```

## 上线与回滚

- 迁移 329 在两张表上各加一个可空 JSONB 列，按 `lock_timeout=1s`、`NOWAIT` 争锁，争锁失败由发布流程稍后重试；没有默认值、回填或索引。
- 回滚到旧二进制时旧代码忽略这一列；已写入的列与事件不撤回。
- 记录与事件不依赖 Redis；观测失败不影响请求。

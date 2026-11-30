# 颜色令牌（第十一轮 C1，C2 照参考图调清爽）

页面只用令牌，不写十六进制，也不再新写 Tailwind 色阶类（`text-emerald-600` 之类）。颜色只出现在有含义的地方：页面框架（浮条、纸、线、导航）是中性色，品牌橘只用在交互状态上。

C2 之后的底色：浅色是纯白卡片放在极浅的冷灰页面底上（`#ffffff` / `#f3f7fa`），深色是中性炭黑（`#17181a` / `#0f1012`），都不带米色和棕调。令牌名一个没改，页面不用跟着改。

## 角色

| 角色 | 令牌 | 用在 |
|---|---|---|
| 中性 | `--surface-recessed / base / raised / elevated / head`、`--ink-1…4`、`--line`、`--line-strong`、`--paper-line` | 页面底、纸（卡片）、抬起的格（KPI 未选中格、退后的行）、浮层、表头；字的四级；线 |
| 品牌橘（交互） | `--brand`、`--brand-ink`、`--brand-soft`、`--on-brand`、`--focus-ring` | 主按钮、导航当前项、选中、焦点环、链接、当前页码 |
| 状态 | `--ok / --warn / --err / --info`，各带 `-ink`、`-soft` | 状态胶囊、状态点、状态字 |
| 大号数字 | `--ok-display / --warn-display / --err-display / --info-display` | 可用率、KPI 主数字这类大字（≥ 24px，或 ≥ 18.66px 粗体）按状态着色。对卡片 ≥ 3:1 的最亮一档；小字仍用 `-ink` |
| 指标 | `--m-token / request / cost / cache`，各带 `-ink` | 图表和指标数字 |
| 平台 | `--plat-<id>`、`--plat-<id>-ink`、`--plat-<id>-soft` | 平台徽章、分组（随所属平台）、平台图标 |
| 倍率分档 | `--tier-1 … --tier-5`，各带 `-ink`、`-soft` | 倍率数字和倍率胶囊 |
| 通用类别 | `--cat-1 … --cat-8`，各带 `-ink`、`-soft` | 角色、类型、方式这类没有顺序的标签 |
| 探测 | `--probe-ok / slow / fail / empty` | 渠道状态的探测条、健康点 |

值在 `theme/graphite-light.css`、`theme/graphite-dark.css`（中性、品牌、状态、指标、材质）和 `category.css`（平台、分档、类别、探测）里，深浅两色各一套，页面不用写 `dark:`。

## 三件套怎么用

- `--x`：点、条、图标、描边。对纸 ≥ 3:1（浅色的类别色对页面底也 ≥ 3:1，选中描边落在页面底上也看得清）。
  - 例外（浅色，主控定）：负责人要清新明亮，这几种颜色按参考图的亮度取，不到 3:1。
    - `--warn` 和 `--probe-slow`：清新亮琥珀 `#eca902`，对纸约 2:1。色相离品牌橘 28°，两者不会混。
    - `--probe-ok`：翠绿 `#02bb7b`，约 2.5:1；`--probe-fail`：亮红 `#ff6a6c`，约 2.8:1。
  - 为什么可以：
    - 警告都另有文字（胶囊字、读数或提示卡），字用 `--warn-ink`，大字用 `--warn-display`；
    - 探测记录的状态另有高度（正常满高、慢约 60%、失败约 35%）和点按、聚焦时的读数，不只靠颜色。
  - 例外只用于条、点、色块这类图形。探测色上不压字；探测相关的字（可用率、延迟）用 `-ink`（小字 ≥ 4.5:1）或 `-display`（大字 ≥ 3:1）。
  - 深色不需要例外，这几种颜色对纸都 ≥ 6:1。
- `--x-ink`：字。对纸 ≥ 4.5:1，在自己的淡底和选中的深一档底上也 ≥ 4.5:1（卡片上、页面底上都算）。
- `--x-soft`：淡底。C2 照参考图调淡：浅色 8%，深色 15%（`--soft-mix`）；琥珀明度高，浅色淡底取 12%，读起来和别的颜色一样浓。

胶囊默认：`background: var(--x-soft); color: var(--x-ink)`。
选中：`background: color-mix(in oklab, var(--x) var(--sel-mix), transparent); box-shadow: inset 0 0 0 1.5px var(--x)`，同时设 `aria-pressed="true"` 或 `aria-selected`。选中靠描边和属性表达，不能只靠颜色。

## 材质（C2）

- **卡片**（纸、表格容器、KPI 带）：纯白实心面，`--r-struct` 12px 圆角，一道极淡的边线 `--paper-line`（浅色 7.5%），一层柔和扩散的影 `--paper-shadow`。层次靠影，不靠框。页面不用自己再画边框和阴影。
- **页面底**：`--surface-recessed`。浅色顶部有一层几乎察觉不到的天蓝晕染（`--wash-top`、`--wash-mid`，400px 内散尽），只铺在页面底上（`fx-space.css` §2），卡片和浮条上没有。深色没有晕染。
- **侧栏**：`--shell-side`。浅色是纯白（白色外壳 + 冷灰画布），深色和页面底同一层。
- **表格的浅表头**：`--surface-head`（浅色 `#f6f8fa`，比白卡片略深、比页面底浅；深色 `#1f2023`）。DataTable 的 `bg-surface-header`（`--color-bg-header`）读它，表头字 `--ink-3` 在上面 ≥ 7:1。行是白底，行线用 `--line`，不画斑马纹。
- **中性胶囊**（密钥、模型名这类等宽小胶囊）：`--tone-neutral-fill` 加 `--ink-2`，或者 `--color-bg-pill`。

## 现成的钩子

- 平台：元素上写 `data-pf="<平台>"`，就能拿到 `--pf`、`--pf-ink`、`--pf-fill`、`--pf-line`、`--pf-sel`（`theme/accents.css`）。Tailwind 类可以用 `utils/platformColors.ts` 的 `platformBadgeLightClass()`、`platformTextClass()`；内联样式可以用 `platformToken()` 拼 `var(--plat-${id})`。
- 倍率：`utils/rateTier.ts` 的 `rateBand(rate)` 返回 1–5，没有有效倍率时返回 0（中性）。
  - 字用 `rateBandClass(rate)`（`rate-t1…5`）。
  - 胶囊写 `data-tier="1…5"`，拿到 `--tr`、`--tr-ink`、`--tr-soft`（`styles/status.css`）。
  - 分档从冷到暖：`[0, 0.05)` 蓝、`[0.05, 1)` 青、`1` 绿、`(1, 1.25)` 琥珀、`≥ 1.25` 珊瑚红。
  - 只分高低两档的旧写法 `rateTierClass()`（`rate-low` / `rate-high`）仍可用，颜色取第 2 档、第 4 档的字色。
- 状态胶囊：`.st-pill` 里放 `StatusDot`，或者写 `data-tone="ok|warn|error|info|exempt"`（`styles/status.css`）。
- 类别（F0，唯一一张表）：`utils/categoryTone.ts` 的 `CATEGORY_TONES` 写着每种类别的每个取值取哪个色（支付方式、订单类型、兑换类型、计费方式、协议、账号类型、请求类型等），同一含义（余额、订阅）只定义一次，前台后台同色。
  - 标签用 `components/common/CategoryTag.vue`：`<CategoryTag kind="paymentMethod" :value="row.payment_type">`；嵌在一行字里只着字的加 `ink`。不认识的值是中性标签。
  - 一行一个账号、一条请求这类热表格，不为每行多建组件：直接写 `<span class="cat-tag" :data-cat="categoryCat(kind, value)">`（只着字用 `cat-ink`）。
  - 其他地方要颜色：`categoryCat(kind, value)` 写到元素的 `data-cat` 上，就能拿到 `--ct`、`--ct-ink`、`--ct-soft`（`styles/status.css`）；图形用 `toneMark(categoryTone(kind, value))`。
  - 分段筛选：`UiSegmented` 加 `seg--tone`，每个选项给 `tone: categoryTone(...)`；平台分段再加 `seg--pf`。
  - 新的类别加进这张表，不要在页面或组件里另写映射。
- 旧的类型标签：`.hue-tag.hue-tag--<色>`，或者 `.hue-tag[data-pf]`（运维错误类型、用户角色）。新标签不要再用。
- 探测：`components/admin/monitor/monitorStatus.ts` 的 `MONITOR_FILL`、`MONITOR_INK`、`monitorPillClass()`。

## 平台对应的颜色

| 平台 | 颜色 | 平台 | 颜色 |
|---|---|---|---|
| openai | 绿 | deepseek | 青 |
| anthropic | 珊瑚橙 | minimax | 玫红 |
| gemini | 蓝 | composite | 湖蓝 |
| antigravity | 品红 | opencode_go | 琥珀 |
| kimi | 粉 | typesafe | 天蓝 |
| zhipu | 靛蓝 | cline | 紫 |
| grok | 墨色 | command_code / 未登记 | 中性 |

## 通用类别的顺序

1 天蓝 · 2 紫 · 3 青绿 · 4 粉 · 5 琥珀 · 6 靛蓝 · 7 绿 · 8 珊瑚。

同一组标签按出现频率从 1 往后取。一屏里不要同时用到 5 种以上。

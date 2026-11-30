# 颜色令牌（第十一轮 C1 起；C2 清爽底色；C3 浅绿浅蓝、天蓝交互、去琥珀；C4 浅、亮、通透）

页面只用令牌，不写十六进制，也不再新写 Tailwind 色阶类（`text-emerald-600` 之类）。颜色只出现在有含义的地方：页面框架（浮条、纸、线、导航）是中性色，交互色只用在交互状态上。

现在的底色和色调（C3，负责人补充三：「整体还是以浅绿浅蓝色为主，不要这种土黄色或琥珀色」；C4，补充四：「颜色尽量用浅色，亮色比较透的颜色，不要过深过脏」，又「界面最好干净一些」）：
- 浅色：纯白卡片放在极浅的冷灰页面底上（`#ffffff` / `#f3f7fa`），页面底上的薄荷、天蓝悬浮背景只比页面底差一丝。
- 深色：参考图三的偏冷深炭（页 `#14171e`、纸 `#1c2128`、浮层 `#2b2f37`），强调色是亮薄荷和亮天蓝。
- 全站没有琥珀和黄：警告是橙珊瑚，慢和降级是浅一档的薄荷。
- C4：淡底是同色相的亮色低透明度（更浅、更透、不发灰）；字取刚好过线、彩度最高的一档；深色的字发光不霓虹，深色的淡底是清透的有色玻璃；倍率 1× 从钢蓝灰改成淡紫蓝；主按钮是亮天蓝实底 + 深天蓝藏青字；线更淡，纸只有一层很淡的影。
- 令牌名都没改（只新增了几个），页面不用跟着改。数值由 `设计规划/开发/C4/_work/palette.mjs` 按对比度算出，改色先改那里。

## 角色

| 角色 | 令牌 | 用在 |
|---|---|---|
| 中性 | `--surface-recessed / base / raised / elevated / head`、`--ink-1…4`、`--line`、`--line-strong`、`--paper-line` | 页面底、纸（卡片）、抬起的格（KPI 未选中格、退后的行）、浮层、表头；字的四级；线 |
| 交互（天蓝） | `--brand`、`--brand-ink`、`--brand-strong`、`--brand-soft`、`--on-brand`、`--focus-ring`、`--brand-ring` | 主按钮（`--btn-primary-bg`：亮天蓝实底，字是 `--on-brand` 深天蓝藏青）、导航当前项、选中、焦点环、链接、当前页码 |
| 状态 | `--ok / --slow / --warn / --err / --info`，各带 `-ink`、`-soft` | 状态胶囊、状态点、状态字 |
| 大号数字 | `--ok-display / --warn-display / --err-display / --info-display` | 可用率、KPI 主数字这类大字（≥ 24px，或 ≥ 18.66px 粗体）按状态着色。对卡片 ≥ 3:1 的最亮一档；小字仍用 `-ink`，大数字后面 13px 的单位（`%`、`ms`）也是小字，用同一状态的 `-ink` |
| 指标 | `--m-token / request / cost / cache`，各带 `-ink` | 图表和指标数字 |
| 平台 | `--plat-<id>`、`--plat-<id>-ink`、`--plat-<id>-soft` | 平台徽章、分组（随所属平台）、平台图标 |
| 倍率分档 | `--tier-1 … --tier-5`，各带 `-ink`、`-soft` | 倍率数字和倍率胶囊 |
| 通用类别 | `--cat-1 … --cat-8`，各带 `-ink`、`-soft` | 角色、类型、方式这类没有顺序的标签 |
| 探测 | `--probe-ok / slow / fail / empty` | 渠道状态的探测记录、健康点 |

值在 `theme/graphite-light.css`、`theme/graphite-dark.css`（中性、交互、状态、指标、材质）和 `category.css`（平台、分档、类别、探测）里，深浅两色各一套，页面不用写 `dark:`。数值由 `设计规划/开发/C4/_work/palette.mjs` 按对比度算出；平台的色相沿用 C2，只调明度和彩度。

## 交互色和状态色（C4）

| | 色相 | 浅色（点 / 字） | 深色（点 / 字） | 说明 |
|---|---|---|---|---|
| 交互 `--brand` | 天蓝偏青 228 | `#059ac7` / `#016e90`；主按钮是亮天蓝实底 `#28c5fb` + 深天蓝藏青字 `#002132`（8.3:1） | `#02c5ff` / `#50cdff`；主按钮同样是亮天蓝实底 + 深天蓝藏青字（8.3:1） | 深浅两色同一个主按钮 |
| 健康 `--ok` | 薄荷 163 | `#02a271` / `#017550` | `#16df9e` / `#60efb5` | |
| 慢、降级 `--slow` | 浅一档的亮薄荷 166 | `#42e5af` / `#04796c` | `#67f0bd` / `#74e9d6` | 点和条用 `--slow`（浅色是有意的例外，见下），字用 `--slow-ink`（偏青），胶囊写 `data-tone="slow"`；提示卡里是 `slow` 档（`--tip-slow-dot` / `--tip-slow`，往提示字色拉过，浅深两种提示底上点 ≥ 3:1、字 ≥ 4.5:1） |
| 警告 `--warn` | 橙珊瑚 42 | `#eb6529` / `#b24100` | `#ff8b5d` / `#ffa37f` | 偏红不偏黄，和错误差 28°；点取满彩度的九成，柔和不刺眼 |
| 错误 `--err` | 玫红 14 | `#ff4a6d` / `#ca0246` | `#ff8290` / `#ff9ea7` | |
| 信息 `--info` | 青 205 | `#049daa` / `#03717b` | `#0ad3e3` / `#07d6e7` | 让开交互色 |

- 平台的身份色不变：Anthropic 仍是珊瑚橙，OpenCode Go 仍是琥珀（它是平台的标识，不是状态）。
- 交互天蓝和平台蓝（Gemini 256、Typesafe 240）、请求指标的天空蓝（238）靠位置和形状区分：交互色只出现在按钮、当前项、选中描边和焦点环上。

## 三件套怎么用

- `--x`：点、条、图标、描边。对纸 ≥ 3:1（浅色的类别色对页面底也 ≥ 3:1，选中描边落在页面底上也看得清）。
  - 例外（浅色，有意为之）：负责人要清新明亮，下面几种按参考图的亮度取，不到 3:1：
    - `--slow`、`--probe-slow`：浅一档的亮薄荷 `#42e5af`，对白卡片约 1.6:1；
    - `--probe-ok`：亮薄荷 `#02c086`，约 2.4:1。
  - 占位例外（深浅两色都有）：`--probe-empty` 是还没探测的空槽，只占位，不是状态，明度保持现在这样，不为对比度加深：
    - 浅色 `#e3e8ee` 对白卡片 1.23:1；
    - 深色 `#343a44` 对纸 `#1c2128` 1.41:1，对页面底 `#14171e` 1.57:1。
    - 空槽不带信息：标题写实际探测次数，读数和详情只列真实的探测。
  - 为什么可以：
    - 慢和降级都另有文字（胶囊字、读数或提示卡），字用 `--slow-ink`；
    - 探测记录的状态另有高度（正常满高、慢约 60%、失败约 35%）和点按、聚焦时的读数，不只靠颜色。
  - 例外只用于条、点、色块这类图形，上面不压字。
  - 第二波的浅色琥珀例外（`#e9a800` / `#eca902`）已经作废：警告的橙珊瑚对卡片 3.3:1，不需要例外。
  - 深色除了上面的占位例外，不需要例外：`--probe-ok` 9.3:1、`--probe-slow` 11.4:1、`--probe-fail` 6.3:1（对纸 `#1c2128`）。
- `--x-ink`：字。取刚好过线、彩度最高的一档（C4）：在纸、页面底、自己的淡底、选中底、广场胶囊 15% 的悬停底上都 ≥ 4.5:1，不往深里压。深色的字亮度 .8–.86、彩度 .1–.15：发光，不是粉白，也不霓虹。
- 提示卡（`.sq-tip`）的状态字：提示卡是反色的，浅色里是深底 `#0e1217`，深色里是浅底 `#f6f8fa`。
  - 浅色：状态色往提示字色（白）混 30%（`--tip-ok` 等），对深底 8.3–8.6:1。
  - 深色：同样的混法只有 3.2–4.2:1，所以 `schedQuality.css` 紧跟 `.sq-tip` 给深色的浅底单独写了一套字色（和 `.sq-tip` 一样不分层：主题文件在 `xy` 层里，压不过它），同样取刚好过线、彩度最高的一档：正常 `#00815a` 4.60、回退 `#c44800` 4.62、错误 `#e0004d` 4.61、信息 `#007d87` 4.61、豁免 `#8842ff` 4.62（第十一轮 G3）。
  - 点默认和字同色；慢、观察、停止的点各有自己的令牌。两种提示底上，每个状态的字 ≥ 4.5:1、点 ≥ 3:1。
- `--x-soft`：淡底。C4 起写成 `color-mix(in oklab, #亮色 N%, transparent)`：同色相的亮色低透明度，而不是深一些的 `--x` 的 8%。
  - 浅色合在白卡片上 L ≥ .97，比原来更浅、更干净（同样的浅，彩度更高，不发灰）；
  - 深色合在纸上是清透的有色玻璃（彩度 .03–.05），不是浑浊的灰膜（C3 的 .02），也不是深宝石色块；色相按纸的冷色补偿过，并避开暗处发脏的两块：绿色往冷里偏（不发橄榄），橙色往珊瑚红偏（不发棕）；
  - `--soft-mix`（8% / 15%）还留着，只给自己调淡底的页面用。

胶囊默认：`background: var(--x-soft); color: var(--x-ink)`。
选中：`background: color-mix(in oklab, var(--x) var(--sel-mix), transparent); box-shadow: inset 0 0 0 1.5px var(--x)`，同时设 `aria-pressed="true"` 或 `aria-selected`。选中靠描边和属性表达，不能只靠颜色。C4 起 `--sel-mix` 是浅色 10%、深色 18%：选中主要靠那一圈描边，底只比淡底深一点（负责人：「选中、悬停：用很轻的淡底或细的同色描边其一，不要两种叠加」）。新写的选中态二选一：要么只换淡底，要么只加描边。

## 形状（C3：圆角收小一档）

| 令牌 | 值 | 用在 |
|---|---|---|
| `--r-probe` | 2px | 探测记录的块 |
| `--r-tag` | 4px | 状态胶囊、类型标签、数字小签、读数小签 |
| `--r-chip` | 6px | 筛选片、可点的标签 |
| `--r-ctl` | 6px | 按钮、输入框、下拉框、分段控件（底片 4px，同心） |
| `--r-struct` | 8px | 纸、卡片、表格外框、KPI 带、桌面抽屉 |
| `--r-float` | 10px | 浮条、弹层、菜单、命令面板（里面的行 `--r-nest` = 4px，同心） |
| `--r-dialog` | 12px | 对话框 |
| `--r-sheet` | 16px | 手机底部面板、手机底栏 |
| `--r-round` | 999px | 只给头像、状态点、开关这类本来就是圆的东西 |

胶囊不再是全圆的药丸，改为小圆角矩形。Tailwind 的 `rounded-lg` / `-xl` / `-2xl` / `-3xl` 跟着刻度收小（6 / 8 / 12 / 16）。

## 线、影、悬停（C4：「界面最好干净一些」）

- 线：冷石板色（`--line-rgb: 30, 50, 76`）的透明度，不是中性灰。浅色行线 `--line` 8%、强线 `--line-strong` 13%、纸边 `--paper-line` 6%；深色 7% / 12%。够分层就好，不出现灰重的线。
- 影：内容面（纸、卡片、表格容器、KPI 带）只有一层很淡的扩散影 `--paper-shadow`；只有浮起来的层（浮条、浮层、悬停漂浮的卡片）有明显的影。
- 悬停：`--surface-hover` 是很淡的干净天蓝（`rgba(30, 110, 180, .05)`），不是灰膜；按下 9%。
- 表头：`--surface-head` 是比白卡片略深一点的冷白 `#f5f8fb`。
- `--ink-4` 收深一点（`#6b7279`），在页面底上也有 4.5:1。

## 材质（C2 清爽底 + C3 找回现代感）

一屏里的效果少而准，全部是静态 CSS：没有 SVG 折射、没有脚本、没有颗粒、没有发光。代码在 `theme/fx-optics.css`。

- **卡片**（纸、表格容器、KPI 带）：纯白实心面，`--r-struct` 8px 圆角。
  - 液态边：边线上淡下浓（`--paper-edge-top / side / bottom`，光从上面来），浅色顶边几乎没有，深色顶边是一道细亮线；
  - 深色上沿一层很淡的光泽（`--paper-sheen`，140px 内散尽）；
  - 一层很淡的扩散影（`--paper-shadow`，C4 起只有一层）；
  - `card` 工具类和 `card-glass` 用 `--paper-rim`（一组内描边）画同样的边。页面不用自己再画边框和阴影。
- **页面底**：`--surface-recessed`。
  - 浅色顶部一层几乎察觉不到的天蓝晕染（`--wash-top`、`--wash-mid`，400px 内散尽，吸顶雾带铺同一段）；
  - 悬浮背景：左下一片薄荷、右上到右侧一片天蓝（`--wash-mint`、`--wash-sky`，C4 起只比页面底差一丝：oklab 距离浅色 ≤ .026、深色 ≤ .018）。线性渐变，边缘散得很开，不成团、不成片、不发光、不动；顶部 140px 用遮罩让开。
- **浮条**（控制条、工具条）：磨砂。`--acrylic-bar-bg`（浅色 76%、深色 72% 的纸色）加 `--acrylic-filter`（`blur(18px) saturate(1.7) brightness(1.04)`），顶边一道细亮线（`--acrylic-glint`）。静止时透出悬浮背景，吸顶后滚过的内容在下面化开。手机底栏同一种（80%）。
- **浮层**（下拉、弹层、抽屉、对话框、命令面板）：亚克力，更实一点（浮层 86%，对话框 92%），`--acrylic-pop-filter`（22px）。提示气泡、Toast 仍是实心面（会排队）。
- **侧栏**：半透明的白（深色是页面底色），透出左下那片薄荷；它下面只有静止的页面底，所以不模糊。
- **降级**：`<html data-transparency="reduce">`（外观菜单「降低透明度」，默认跟随系统）或浏览器不支持 `backdrop-filter` 时，`--acrylic-*` 全部退回实色，阴影和细边线保留。
- **预算**：同屏 `backdrop-filter` ≤ 4 块。两条浮条 + 一个浮层 + 浮层里的一个下拉；模态层打开、页面变成 inert 时浮条换实色。新加磨砂请只用 `--acrylic-*` 令牌，别写死 `blur()`。
- **表格的浅表头**：`--surface-head`（浅色 `#f6f8fa`，深色 `#20252c`）。DataTable 的 `bg-surface-header`（`--color-bg-header`）读它，表头字 `--ink-3` 在上面 ≥ 7:1。
- **中性胶囊**（密钥、模型名这类等宽小胶囊）：`--tone-neutral-fill` 加 `--ink-2`，或者 `--color-bg-pill`。

## 悬停漂浮（C3 共享钩子）

可点的卡片和格子写 `data-hover-float`（不带值）：

- 悬停上浮 2px（`--float-lift`），只动 `transform`，标准档弹簧（`--spring-standard`，M 的 `utils/interactionSpring.ts` 写在 `<html>` 上；不支持 `linear()` 时退回 ease-out）；
- 影由 `::after` 的透明度加深（`--float-shadow`，影本身不做动画）；
- 只在 `@media (hover: hover) and (pointer: fine)` 下生效，上浮还要 `:root[data-motion="full"]`；触屏不浮，减少动效时不浮；
- 钩子占用元素的 `::after`，并给没有定位的元素设 `position: relative`（特异度 0）。

不要挂在这些地方（一个元素只有一个 `transform` 的写者）：

- 表格行、按钮（按钮用 M 的按压回弹，它按 `PRESS_SKIP = '[data-hover-float]'` 跳过漂浮元素）；
- 页面区块入场和设置分组、`v-swap-in` 容器（`riseIn` 作用于主区第二层的前 4 块）：悬停会打断入场，挂到卡片里面的可点元素上；
- `.pop`、`.palette`、`.drawer`、`.modal-content`、`.select-dropdown-portal`、`.seg__thumb`、`.tgl__knob`、`.digit__strip`、Toast；
- 自己已用 `::after` 的元素；里面有不经 Teleport 的 `position: fixed` 浮层的元素。

## 现成的钩子

- 平台：元素上写 `data-pf="<平台>"`，就能拿到 `--pf`、`--pf-ink`、`--pf-fill`、`--pf-line`、`--pf-sel`（`theme/accents.css`）。Tailwind 类可以用 `utils/platformColors.ts` 的 `platformBadgeLightClass()`、`platformTextClass()`；内联样式可以用 `platformToken()` 拼 `var(--plat-${id})`。
- 倍率：`utils/rateTier.ts` 的 `rateBand(rate)` 返回 1–5，没有有效倍率时返回 0（中性）。
  - 字用 `rateBandClass(rate)`（`rate-t1…5`）。
  - 胶囊写 `data-tier="1…5"`，拿到 `--tr`、`--tr-ink`、`--tr-soft`（`styles/status.css`）。
  - 分档（便宜的偏绿、1× 居中、贵的偏珊瑚）：`[0, 0.05)` 绿、`[0.05, 1)` 青绿、`1` 淡紫蓝（C4：原来的钢蓝灰发灰）、`(1, 1.25)` 橙珊瑚、`≥ 1.25` 玫红。
  - 只分高低两档的旧写法 `rateTierClass()`（`rate-low` / `rate-high`）仍可用，颜色取第 2 档、第 4 档的字色。
- 状态胶囊：`.st-pill` 里放 `StatusDot`，或者写 `data-tone="ok|slow|warn|error|info|exempt"`（`styles/status.css`）。`slow` 是慢和降级（浅薄荷，字偏青，和 `ok` 的饱和薄荷一眼分得开）。
- 类别（F0，唯一一张表）：`utils/categoryTone.ts` 的 `CATEGORY_TONES` 写着每种类别的每个取值取哪个色（支付方式、订单类型、兑换类型、计费方式、协议、账号类型、请求类型等），同一含义（余额、订阅）只定义一次，前台后台同色。
  - 标签用 `components/common/CategoryTag.vue`：`<CategoryTag kind="paymentMethod" :value="row.payment_type">`；嵌在一行字里只着字的加 `ink`。不认识的值是中性标签。
  - 一行一个账号、一条请求这类热表格，不为每行多建组件：直接写 `<span class="cat-tag" :data-cat="categoryCat(kind, value)">`（只着字用 `cat-ink`）。
  - 其他地方要颜色：`categoryCat(kind, value)` 写到元素的 `data-cat` 上，就能拿到 `--ct`、`--ct-ink`、`--ct-soft`（`styles/status.css`）；图形用 `toneMark(categoryTone(kind, value))`。
  - 分段筛选：`UiSegmented` 加 `seg--tone`，每个选项给 `tone: categoryTone(...)`；平台分段再加 `seg--pf`。
  - 新的类别加进这张表，不要在页面或组件里另写映射。
- 旧的类型标签：`.hue-tag.hue-tag--<色>`，或者 `.hue-tag[data-pf]`（运维错误类型、用户角色）。新标签不要再用。
- 探测：`components/admin/monitor/monitorStatus.ts` 的 `MONITOR_FILL`、`MONITOR_INK`、`monitorPillClass()`。
- Tailwind 的 `amber-*`、`yellow-*` 色阶类仍能用（页面里还有几百处），但它们现在是同一条橙珊瑚色阶（`theme/accents.css`），新代码请用令牌。`primary-*` 是交互天蓝的色阶。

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

1 湛蓝 · 2 紫 · 3 青绿 · 4 粉 · 5 水青 · 6 靛蓝 · 7 绿 · 8 珊瑚。

同一组标签按出现频率从 1 往后取。一屏里不要同时用到 5 种以上。

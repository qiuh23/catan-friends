---
name: "卡坦岛 · 海图羊皮纸实体桌"
description: "以满屏活体 3D 海岸微缩沙盘为舞台的「海图 × 羊皮纸 × 陶釉/黄铜实体桌游」界面，承接「一起玩」家族器物工艺与空间操作文法"
colors:
  primary: "#173b3d"
  text: "#173b3d"
  muted: "#58695e"
  paper: "#f5f0e3"
  paper-raised: "#faf6eb"
  paper-edge: "#dfd4bc"
  paper-night: "#eee0c8"
  ocean: "#b8d8d2"
  surface-alt: "#eae3d2"
  line: "#cdc2a9"
  brass: "#b8914b"
  brass-deep: "#8b6a32"
  accent: "#b65c35"
  accent-deep: "#8b4021"
  on-accent: "#ffffff"
  focus: "#9a4c26"
  wood: "#397456"
  brick: "#ae674a"
  sheep: "#66863e"
  wheat: "#a28027"
  ore: "#637e8c"
  feedback-gain: "#c99b3f"
  feedback-robber: "#493e57"
  feedback-select: "#c99b3f"
typography:
  body:
    fontFamily: "\"Segoe UI\",\"Microsoft YaHei\",system-ui,sans-serif"
    fontSize: "14px"
    lineHeight: 1.6
  title:
    fontFamily: "\"Noto Serif SC\",\"Songti SC\",SimSun,serif"
    fontSize: "32px"
    fontWeight: 700
    lineHeight: 1.45
rounded:
  control: "8px"
  panel: "12px"
  pill: "999px"
spacing:
  sm: "8px"
  md: "16px"
  lg: "24px"
focus:
  width: "3px"
  offset: "3px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
---

# 卡坦岛 · 海图羊皮纸实体桌

## Overview

卡坦岛以「海图 × 羊皮纸 × 陶釉/黄铜实体桌游」作为不可互换的单品桌游美学体系：海岸微缩 3D 岛屿始终占据核心舞台，所有界面器物以温润暖棉纸微肌理（`#f5f0e3`）、海图双细线黄铜内框（`#b8914b`）、墨青航海字迹（`#173b3d`）、陶橙火漆主印章（`#b65c35` / `#8b4021`）及实体纸板/木块底部厚边（`#dfd4bc`）工艺承托，告别扁平白色表单感。

在严格保留「一起玩」家族 L1 器物工艺与 L2 四层一屏首页 / 房间外壳 / 局内「北-中-周-南」空间文法（左上唯一归航芯片、实体票根房间码芯片与「轮到你了」木质提示）的同时，通过场景昼夜氛围轻联动，让白天日光海岸纸面与黄昏/深夜烛光羊皮纸（`#eee0c8`）平滑过渡，始终与 3D 暖灯夜景浑然一体且正文对比度维持 ≥ 7:1。

## Colors

界面语义颜色的唯一数值来源为 `src/tokens.css`，与本文件 frontmatter 和 `.impeccable/design.json` 的 `extensions.tokens` 逐项一致。其他 CSS 文件只引用既有语义 token 或经 `color-mix(in oklab, ...)` 派生表面，不再散落独立色值或 `color: white` 硬编码。

- **UI 语义色（日光海岸纸面）**：墨青正文 `--ink`（`#173b3d`，在 `--paper` 上对比度 `10.67:1`）、次级文字 `--muted`（`#58695e`，对比度 `5.13:1`）、暖棉纸表面 `--paper`（`#f5f0e3`）、象牙高光面 `--paper-raised`（`#faf6eb`）、纸板厚边 `--paper-edge`（`#dfd4bc`）、亚麻浅托 `--surface-alt`（`#eae3d2`）、海图外框线 `--line`（`#cdc2a9`）、古铜装饰细线 `--brass`（`#b8914b`）与深古铜 `--brass-deep`（`#8b6a32`）、陶橙火漆主强调 `--accent`（`#b65c35`）与火漆厚边 `--accent-deep`（`#8b4021`）、反白文字 `--on-accent`（`#ffffff`，对比度 `4.59:1`）、焦点 `--focus`（`#9a4c26`）。
- **昼夜 UI 氛围轻联动（烛光羊皮纸）**：`src/board3d.js` 将 3D 场景昼夜暖度系数 `warmth`（`0` 日光 → `0.52` 黄昏 → `1` 深夜）经量化节流写入 `html` 的 `--scene-warmth`，通过 `color-mix(in oklab, ...)` 连续插值 `--ui-paper`（至 `--paper-night: #eee0c8`）、`--ui-paper-raised`（`#f5ead6`）、`--ui-paper-edge`（`#c2aa83`）、`--ui-surface-alt`（`#e0cfa9`）、`--ui-line`（`#b99e74`）、`--ui-brass`（`#cfa252`）与 `--ui-muted`（`#4f5d52`）。深夜烛光羊皮纸下墨青正文对比度达 `9.35:1`（次级表面 `8.1:1`，弱文字 `≥ 4.75:1`），无刺眼冷白反光且稳定高于 7:1 正文标准。
- **资源身份色**：五资源语义 token `--wood`（`#397456`）、`--brick`（`#ae674a`）、`--sheep`（`#66863e`）、`--wheat`（`#a28027`）、`--ore`（`#637e8c`）；名称、图形与颜色共同标识资源。
- **场景与美术装饰色**：二维地块与 3D 地形校准共用 `src/terrain.js` 亮色地形表（wood `#477e5f`、brick `#b97854`、sheep `#7d9c4f`、wheat `#b08f31`、ore `#6d8794`、desert `#dfc88d`）。3D 数字陶片与港口标牌采用同源的暖羊皮纸底、古铜双线细框与衬线数字排版。
- **行动反馈色**：生产、合法落点与选中统一采用 `--feedback-gain` / `--feedback-select`（`#c99b3f`）；强盗地面与受扰反馈采用 `--feedback-robber`（`#493e57`）。

## Typography

- **双字体族严控**：全站仅使用系统无衬线 `--font`（`"Segoe UI","Microsoft YaHei",system-ui,sans-serif`）与自托管书卷衬线 `--font-display`（`"Noto Serif SC","Songti SC",SimSun,serif`），全局启用 `font-variant-numeric: tabular-nums`。
- **自托管展示字体**：`public/fonts/noto-serif-sc-display-600.woff`（`600`）与 `public/fonts/noto-serif-sc-display-700.woff`（`700`）在 `src/tokens.css` 同源加载（SIL OFL 1.1），零外链字体依赖。扩展覆盖至：首页主标题 `#home-welcome h1`、品牌名、回合横幅与候场横幅主标题、所有原生弹窗头、奖项名牌与港口/玩家详情标题、结算大标题，以及资源手牌数量、玩家盾牌分数、骰子点数合计、目标分与步进筹码数字。
- **9 档字阶与 5 档字重**：严格使用 `11 / 12 / 13 / 14 / 16 / 18 / 20 / 24 / 32px`（`--font-size-11` 至 `--font-size-32`）及 `400 / 500 / 600 / 700 / 800`（`--font-weight-400` 至 `--font-weight-800`）；真实信息文字不小于 `11px`。

## Layout

### 1. 首页四层一屏骨架（手机竖屏零滚动）
1. **常驻极简顶栏（`.topbar`）**：左侧为全局唯一的 `[←]`「一起玩」归航芯片（位于品牌前，`44×44px`）+ 卡坦岛海图铭牌品牌标与当前站点小字（国内站 / 海外站 / 本地）；右侧仅保留纯图标工具按钮（音效开关、画质设置、玩法规则、海外站隐私/举报），不展示可见汉字标签。
2. **满屏主舞台（占视口 60%–70%）**：全屏海面与活体 3D 海岸岛屿、海图卷轴主标题「开拓这座岛」，首页舞台控件仅保留 `2D/3D` 切换。
3. **底部浮岛动作坞（`#home-dock`，桌面 `max-width: 440px`）**：暖棉纸双细线内框与厚边底托，顶部紧凑昵称区，下方严格三格——`创建房间`（陶橙火漆印章唯一主操作）、`加入房间`、`单人练习`。点击分别打开独立弹窗（`#create-dialog`、`#join-dialog`、`#practice-dialog`）。
4. **降级信息条（`.home-meta-strip`）**：三格动作按钮下方以古铜细线分隔的单行区，展示条件恢复链接「继续 {房间码}」与默认收起的「在线房间」（空状态严格为 `暂无公开房间`）。

### 2. 候场与局内「北-中-周-南」空间分区
对局决策与设置共用原生弹窗 `#stage-dialog`，同一时刻只显示一个工作区。海外站聊天可浮在棋盘上，弹窗打开时收起。

- **北侧工具**。左上角的归航芯片暂离保席。候场时旁边显示非练习房的房间码，开局后房间码移入右上菜单。移动镜头后出现复位罗盘，暂停自动跟随时出现恢复按钮。
- **回合铭牌**。`#turn-banner` 显示当前行动者、阶段、双骰和自己的分数。5–6 人局对本人和旁观者都标明「主回合」或「配对建设」。断线、重连、暂停和强制任务优先显示。
- **棋盘与玩家轨**。`#board` 铺满视口。`#player-orbit` 仅在棋盘生成后出现，显示颜色、简称或电脑标、公开分、资源牌和发展卡张数、持有的奖项、离线及配对标记。点选后在全桌面板突出该玩家。镜头取景、行动气泡与聊天预览都要避让玩家轨。拖图时所有局内浮层淡至 0.12 并停用指针事件。
- **手牌与落子**。`#hand` 常态显示五资源、超七张警示和发展卡入口。开局布置、移动强盗、免费铺路和主动建造期间，`.is-placing-ref` 保留五种数量，标出本次消耗。`.placing-bar` 显示费用和合法位置数，仅主动建造可以取消。
- **行动坞**。各尺寸都点「建造」才展开配方。主回合可与玩家交易或直达银行，配对建设只显示建造、银行／港口和结束阶段。非本人行动时只在收到报价后出现单个查看入口。终局隐藏手牌和行动高亮，`.finished-dock` 独立提供查看结算、房主再来一局和退出房间。关掉结算窗可继续看岛。

### 3. 断点与视口测量
- 宽度只分 `640px`、`950px`、`1190px` 三个断点。手机竖屏在顶栏下横排玩家，手牌与行动坞上下排列。超过 640px 改用右轨，超过 950px 底栏并排居中，超过 1190px 放宽详情区。
- 短横屏使用 `(orientation: landscape) and (max-height: 600px)`，玩家在右侧分列。宽度允许时手牌与操作左右分置，交易双栏，提交区随内容滚动。
- 常驻界面的纯舞台面积目标为手机竖屏至少 90%、平板和短横屏至少 92%、桌面至少 95%。使用实际可见区域的并集核验，占位测量不包含透明触控扩展区。

## Stage & Camera

- **首页活体舞台契约**：`src/home-showcase.js` 本地确定性示例，零网络、零房间占用，手动拖动立即暂停巡航，弹窗/后台暂停时钟。
- **局内镜头契约**：手动优先，支持自由旋转缩放、自动跟随与「全局」一键复位。
- **昼夜氛围轻联动与可读性保障**：3D 场景按房间权威时钟在白天、黄昏与夜晚间连续过渡，UI 通过 `--scene-warmth` 平滑由日光棉纸过渡至烛光羊皮纸与柔和古铜高光边，同时保证所有文字与图标对比度持续高于 WCAG AA / 7:1 正文标准。
- **稳健回退**：WebGL 异常时自动切换至同源海图风格的 `src/board.js` 二维交互棋盘（完整键盘落子）。

## In-Game Feedback

- 弃牌或抢夺打断面板时保存原面板与草稿。「暂收看盘面」后可从回合铭牌恢复。任务结束时重验原面板，失效则提示并返回棋盘。
- 交易先显示本人手牌变化，接受报价、接受还价和选择抢夺目标均需再次确认。仍有未成交报价时，结束回合也需确认。批量兑换逐笔等待新快照，失败时说明已成交笔数与中断原因。
- 提交期间锁定写操作，收到确认和更新的版本后再解锁。弹窗开启时暂停外部提示，操作错误写入 `#stage-feedback`。
- 公开行动优先在棋盘目标附近显示短提示，空间不足时收束到回合栏下方的行动摘要。
- 海外版只为在线时收到的其他玩家新消息显示预览，并在更多工具按钮上显示未读数。打开聊天后，窗体随可视视口调整，手机键盘弹出时停靠在键盘上方。

## Elevation & Depth

全站器物厚边与软阴影收敛为三档语义 token，以真实纸板/木块底部微厚边（`--ui-paper-edge`）叠加海岸墨影替代扁平漂浮感：
- `--shadow-1`（`0 2px 0 color-mix(in oklab, var(--ui-paper-edge) 92%, transparent), 0 4px 12px color-mix(in oklab, var(--ink) 14%, transparent)`）：静置实体卡片、顶栏胶囊、归航芯片与票根房间码芯片。
- `--shadow-2`（`0 3px 0 color-mix(in oklab, var(--ui-paper-edge) 94%, transparent), 0 9px 24px color-mix(in oklab, var(--ink) 18%, transparent)`）：底部浮岛动作坞、对局动作托盘与海图回合铭牌。
- `--shadow-3`（`0 4px 0 color-mix(in oklab, var(--ui-paper-edge) 92%, transparent), 0 18px 46px color-mix(in oklab, var(--ink) 30%, transparent)`）：原生 top-layer 羊皮纸弹窗。

## Shapes & Icons

- **圆角标尺**：`--radius-sm: 8px`、`--radius-md: 12px`、`--radius-lg: 14px`、`--radius-pill: 999px`、`--radius-circle: 50%`；语义别名 `--radius-control` / `--radius-panel`。
- **精工桌游蚀刻图标**：`src/icons.js` 统一使用圆头圆连接、`stroke-width: 1.65` 与 4 档尺寸（`16 / 20 / 24 / 40px`），由 `src/styles/base.css` 的 `.icon` 唯一控制。核心桌游图标重绘为版画蚀刻风格：村庄（尖顶木屋与烟囱）、城市（双塔雉堞砖堡）、道路（透视石板古道）、发展卡（火漆封缄羊皮卷）、交易（航海天平）、视角（四向航海罗盘与定向指针），告别通用办公线框感。

## Tokens

`src/tokens.css` 是全站颜色、材质与尺度的唯一定义源，`.impeccable/design.json` 的 `extensions.tokens` 保持 1:1 机器可读镜像。

| 类别 | Token | 值与用途 |
| --- | --- | --- |
| 字体 | `--font` / `--font-display` | 系统无衬线栈 / 自托管 `Noto Serif SC` 600 & 700 WOFF + 衬线回退 |
| 正文与弱文字 | `--ink` / `--muted` / `--muted-night` | `#173b3d` / `#58695e` / `#4f5d52` |
| 棉纸与烛光纸面 | `--paper` / `--paper-raised` / `--paper-edge` / `--paper-night` | `#f5f0e3` / `#faf6eb` / `#dfd4bc` / `#eee0c8` |
| 次级表面与海面 | `--surface-alt` / `--surface-alt-night` / `--ocean` | `#eae3d2` / `#e0cfa9` / `#b8d8d2` |
| 古铜与边框 | `--brass` / `--brass-deep` / `--brass-night` / `--line` / `--line-night` | `#b8914b` / `#8b6a32` / `#cfa252` / `#cdc2a9` / `#b99e74` |
| 火漆强调与焦点 | `--accent` / `--accent-deep` / `--on-accent` / `--focus` | `#b65c35` / `#8b4021` / `#ffffff` / `#9a4c26` |
| 五资源 | `--wood` / `--brick` / `--sheep` / `--wheat` / `--ore` | `#397456` / `#ae674a` / `#66863e` / `#a28027` / `#637e8c` |
| 行动反馈 | `--feedback-gain` / `--feedback-robber` / `--feedback-select` | `#c99b3f` / `#493e57` / `#c99b3f` |
| 昼夜 UI 纸面 | `--ui-surface` | `color-mix(in oklab, var(--ui-paper) 97%, transparent)` |
| UI 控件悬停 | `--ui-control-hover` | `color-mix(in oklab, var(--ink) 8%, var(--ui-surface-alt))` |
| UI 控件激活 | `--ui-control-active` | `color-mix(in oklab, var(--wood) 12%, var(--ui-paper))` |
| UI 焦点 | `--ui-focus` | `var(--focus)`，解析为 `#9a4c26` |
| 材质与海图内框 | `--paper-grain` / `--chart-border` / `--chart-rule` / `--chart-inset` | 纯 CSS 棉纸纤维微肌理、外墨线与内黄铜细框 |
| 字阶 | `--font-size-{值}` | `11 / 12 / 13 / 14 / 16 / 18 / 20 / 24 / 32px` |
| 字重 | `--font-weight-{值}` | `400 / 500 / 600 / 700 / 800` |
| 图标 | `--icon-inline` / `--icon-button` / `--icon-toolbar` / `--icon-empty` / `--icon-stroke` | `16 / 20 / 24 / 40px` / `1.65` |
| 圆角 | `--radius-sm` / `--radius-md` / `--radius-lg` / `--radius-pill` / `--radius-circle` | `8px / 12px / 14px / 999px / 50%`（别名 `--radius-control`/`--radius-panel`） |
| 间距 | `--space-1` … `--space-6` | `4 / 8 / 12 / 16 / 24 / 32px` |
| 阴影 | `--shadow-1` / `--shadow-2` / `--shadow-3` | 三档实体纸板厚边 + 暖墨软阴影 |
| 层级 | `--z-base` … `--z-toast` | `0 / 10 / 20 / 30 / 40 / 50 / 60` |
| 动效 | `--duration-1` / `--duration-2` / `--duration-3` / `--ease` | `120ms / 180ms / 240ms` / `cubic-bezier(.2,.7,.3,1)` |
| 触控目标 | `--touch-size` | `44px`（全站交互命中热区 `≥ 44×44px`） |

- **焦点环**：通用控件与二维棋盘的 `:focus-visible` 使用 `3px solid var(--ui-focus)` 和 `outline-offset: 3px`。
- **减动效**：`@media (prefers-reduced-motion: reduce)` 在 `src/tokens.css` 中将 `--duration-1/2/3` 统一置为 `0ms`。

## Components & Craft

- **首页主标题（`#home-welcome h1`）**：暖羊皮纸海图卷轴标牌，双细线黄铜内框 + 实体厚边，`Noto Serif SC` 700，昼夜文字对比度均 ≥ 9:1。
- **「一起玩」左上归航芯片（`.lobby-return-button`）**：固定左上角（`44×44px`，品牌前），保留倾斜四格家族微徽记与安全暂离保席协议。
- **实体牌券感房间码芯片（`.room-code-chip`）**：暖棉纸票根、虚线印记内框与复制图标，剪贴板不可用时平滑降级手动复制窗。
- **实体手牌资源卡（`.resource-card`）** 搭配图案、简称和 14px 粗体衬线数字，零库存降至 0.45 不透明度。
- **动作坞（`#play-dock`）与陶橙火漆主按钮**：建造区嵌于微凹木/纸卡槽中；所有唯一主操作（创建房间、开始游戏、掷骰、结束回合、兑换/成交）均赋予陶橙火漆印章表面、双缘高光与厚实按压反馈。
- **玩家芯片（`.orbit-chip`）** 使用珐琅色点及衬线分数，暖金外框标出当前行动者，终局移除。
- **弹窗仪式感**：所有原生 `<dialog>` 统一暖羊皮纸双线内框、古铜装饰分隔线与 `Noto Serif SC` 标题；结算页加入奖杯桂冠/火漆徽章与榜首古铜勋阶。

## Do's and Don'ts

- **坚持**：保持五资源 UI 颜色、图形与 3D 地形一致；数字标记与合法落点优先清晰；手机竖屏首页零滚动、短横屏手牌与操作坞同屏可达；所有交互控件热区 `≥ 44×44px`。
- **禁止**：禁用紫蓝渐变、玻璃拟态与 emoji；不在客户端把 3D 模型当规则真相源；不暴露隐藏手牌；不让返回大厅触发退房；不给顶栏图标加回可见汉字标签；不引入外部网络字体。
- **最近验收基线（阶段 4，2026-12-01）**：覆盖「首页 / 局内白天 / 局内深夜 / 交易弹窗 / 结算弹窗」在桌面（`1280×800`）、手机竖屏（`390×844`）与短横屏（`844×390`）实机截图验收及双站构建。

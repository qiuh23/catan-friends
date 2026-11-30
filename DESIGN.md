---
name: "卡坦岛 · 海岸实体桌"
description: "以满屏活体 3D 海岸岛屿为中心的好友桌游界面，承接「一起玩」家族器物工艺与空间操作文法"
colors:
  primary: "#173b3d"
  text: "#173b3d"
  muted: "#65776b"
  paper: "#f7f6f0"
  ocean: "#b8d8d2"
  surface-alt: "#e9ede3"
  line: "#d6ded3"
  accent: "#b65c35"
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

# 卡坦岛 · 海岸实体桌

## Overview

卡坦岛以「海岸实体桌」作为不可互换的单品桌游名片：海面（`#b8d8d2`）、暖纸浮岛卡片（`#f7f6f0`）、墨青正文（`#173b3d`）、陶橙主强调（`#b65c35`）与五资源低多边形岛屿构成主视觉，棋盘始终拥有最高视觉优先级。

在保留卡坦岛单品材质、活体 3D 岛屿舞台、双频道通知引擎与地图避让气泡的基础上，全面承接「一起玩」家族的实体桌游器物工艺（L1）与四层一屏首页 / 房间外壳 / 局内「北-中-周-南」空间文法（L2）：左上唯一归航芯片、实体牌券感可复制房间码芯片与「轮到你了」呼吸脉冲及木质提示音。

## Colors

界面语义颜色的唯一数值来源为 `src/tokens.css`，与本文件 frontmatter 和 `.impeccable/design.json` 的 `extensions.tokens` 逐项一致。其他 CSS 文件只引用既有语义 token 或经 `color-mix()` 派生透明表面，不再散落独立色值或 `color: white` 硬编码。

- **UI 语义色**：墨青正文 `--ink`（`#173b3d`）、次级文字 `--muted`（`#65776b`）、暖纸表面 `--paper`（`#f7f6f0`）、海面背景 `--ocean`（`#b8d8d2`）、次级控件表面 `--surface-alt`（`#e9ede3`）、分隔线 `--line`（`#d6ded3`）、主强调陶橙 `--accent`（`#b65c35`）、强调面反白文字 `--on-accent`（`#ffffff`，在 `--accent` 上对比度约 4.59:1，满足 WCAG AA）、焦点 `--focus`（`#9a4c26`）。
- **资源身份色**：五资源语义 token `--wood`（`#397456`）、`--brick`（`#ae674a`）、`--sheep`（`#66863e`）、`--wheat`（`#a28027`）、`--ore`（`#637e8c`）；名称、图形与颜色共同标识资源。
- **场景与美术装饰色**：二维地块与 3D 地形校准共用 `src/terrain.js` 亮色地形表（wood `#477e5f`、brick `#b97854`、sheep `#7d9c4f`、wheat `#b08f31`、ore `#6d8794`、desert `#dfc88d`），实例化前校准 V9 GLB 顶面与资源装饰色相并保留面间明暗与地层轮廓。数字标记不受光照影响。
- **行动反馈色**：生产、合法落点与选中统一采用 `--feedback-gain` / `--feedback-select`（`#c99b3f`）；强盗地面与受扰反馈采用 `--feedback-robber`（`#493e57`）。

## Typography

- **正文与界面**：全站统一系统无衬线栈 `--font`（`"Segoe UI","Microsoft YaHei",system-ui,sans-serif`），默认启用 `font-variant-numeric: tabular-nums`。
- **自托管展示字体**：`public/fonts/noto-serif-sc-display-600.woff`（`font-weight: 600`）与 `public/fonts/noto-serif-sc-display-700.woff`（`font-weight: 700`）在 `src/tokens.css` 通过 `@font-face` 以 `font-display: swap` 同源加载（SIL OFL 1.1，见 `public/fonts/source.json` 与 `public/fonts/OFL.txt`），零外链字体依赖。首页主标题 `#home-welcome h1`（「开拓这座岛」）使用 `--font-display` 配合 `font-size-adjust: from-font` 抑制字体切换抖动。
- **9 档字阶与 5 档字重**：严格使用 `11 / 12 / 13 / 14 / 16 / 18 / 20 / 24 / 32px`（`--font-size-11` 至 `--font-size-32`）及 `400 / 500 / 600 / 700 / 800`（`--font-weight-400` 至 `--font-weight-800`）；真实信息文字不小于 `11px`。

## Layout

### 1. 首页四层一屏骨架（手机竖屏零滚动）
1. **常驻极简顶栏（`.topbar`）**：左侧为全局唯一的 `[←]`「一起玩」归航芯片（位于品牌前，`44×44px`）+ 卡坦岛品牌标与当前站点小字（国内站 / 海外站 / 本地）；右侧仅保留纯图标工具按钮（音效开关、画质设置、玩法规则、海外站隐私/举报），不展示可见汉字标签。
2. **满屏主舞台（占视口 60%–70%）**：全屏海面与活体 3D 海岸岛屿、主标题「开拓这座岛」，首页舞台控件仅保留 `2D/3D` 切换（不搬运局内镜头条或暂停/复位按钮）。
3. **底部浮岛动作坞（`#home-dock`，桌面 `max-width: 440px`）**：顶部一行紧凑昵称区（国内站固定词库 + 骰子换昵称图标；海外站单行可编辑输入），下方并排严格三格——`创建房间`（唯一主操作色 `--accent` / `--on-accent`）、`加入房间`、`单人练习`。点击各自打开独立弹窗（`#create-dialog`、`#join-dialog`、`#practice-dialog`），不再将建房与进房合并或铺在首页。
4. **降级信息条（`.home-meta-strip`）**：位于三格动作按钮下方单行区——仅当本机存在可恢复房时展示小字「继续 {房间码}」链接；「在线房间」默认收起为单行摘要，展开空状态严格为 `暂无公开房间`。

### 2. 候场与局内「北-中-周-南」空间分区
原旧版左右常驻侧栏已全面退场（`#left-panel` / `#right-panel` 隐藏），所有辅助面板均收束进原生 top-layer 弹窗（`#stage-dialog`）：
- **北（顶栏壳层 `#stage-tools` + `#turn-banner`）**：左侧为唯一 `[←]` 归航芯片 + 可点击复制房间码芯片（非练习房）+ 局内视角控制（全局 / 跟随）；中央为候场状态条或回合横幅；右侧为纯图标工具组（音效、房主暂停/继续、海外聊天、记录、设置）。
- **中（主舞台 `#board`）**：全屏固定视口 3D/2D 海岸棋盘，占有效视野 65%–75%。
- **周（玩家状态轨 `#player-orbit`）**：紧凑头像环显示各玩家颜色、在线/准备标记、分值与当前行动指示，点击打开玩家详情与奖项弹窗。
- **南（手牌托盘 `#hand` + 唯一动作坞 `#play-dock`）**：候场显示 `邀请朋友`、`加电脑`、`玩法` 与主按钮（`开始游戏` 或 `准备`/`取消准备`）；对局中显示建造、交易与掷骰/结束回合操作，轮到当前玩家时点亮边框与 1 次柔和呼吸脉冲。

### 3. 断点与视口测量
- **宽度断点**：全站仅使用 `640px`（手机竖屏）、`950px`（平板/窄桌面）、`1190px`（宽桌面严格大于 `width > 1190px`）。
- **短横屏**：统一使用 `(orientation: landscape) and (max-height: 600px)`，仅由 `src/table.css` 与 `src/ui/theme.css` 两处管理。短横屏首页将标题与 `2D/3D` 置左、动作坞靠右停泊，中央完整留给岛屿；局内保持棋盘居中偏左、手牌与操作坞同屏可达。
- **JS 视口阈值**：`src/main.js` 通过 `visualViewport` 实时更新 `--visual-height` / `--visual-top` 适配软键盘；桌内宽度 `<630px` 启用 `compact-hud`、`<548px` 启用 `stacked-hud`；`homePadding()` 实测顶栏、标题、动作坞与安全区包围盒后动态计算岛屿净空。

## Stage & Camera

- **首页活体舞台契约**：使用 `src/home-showcase.js` 本地确定性示例数据，零网络、零房间占用。30 秒舒缓循环依次建造 4 处村庄（2 处升级城市）与 6 段道路，镜头约 5 分钟绕岛一周，并用旋转对称包围盒统一构图，旋转时不反复缩放或改俯角。玩家拖动/缩放/点击地图时立即暂停自动巡航；弹窗打开或页面切后台（`visibilitychange`）暂停时钟；`prefers-reduced-motion: reduce` 或 2D 自动回退静态招牌构图；进房后彻底释放展示层。
- **局内镜头契约**：支持自由旋转、缩放与「自动跟随」聚焦公开事件，但严格**手动优先**——用户手动拖动、缩放、选落点、输入文字、打开弹窗或断线时立即抑制/取消自动运镜，并提供「全局」一键复位视角。
- **昼夜时钟与 HUD 解耦**：对局 3D 场景按房间权威场景时钟在白天、黄昏与夜晚间连续过渡，建筑窗户透出暖光，但所有暖纸 UI 壳层与文字保持自身稳定语义对比度，不随环境变暗失可读性。
- **稳健回退**：WebGL 不可用或上下文异常时自动切换至 `src/board.js` 二维交互棋盘（支持键盘 Tab 聚焦合法落点与 Enter 落子）并给出明确提示，确保对局可完整继续。

## Elevation & Depth

全站软阴影收敛为三档语义 token，同档组件共用同一 token：
- `--shadow-1`（`0 3px 14px #173b3b14`）：静置卡片、顶栏胶囊、归航芯片与房间码芯片。
- `--shadow-2`（`0 7px 24px #21483b12`）：底部浮岛动作坞、对局动作坞、回合横幅与浮动面板。
- `--shadow-3`（`0 16px 44px #173b3b26`）：原生 top-layer 模态弹窗。

## Shapes & Icons

- **圆角标尺**：`--radius-sm: 8px`、`--radius-md: 12px`、`--radius-lg: 14px`、`--radius-pill: 999px`、`--radius-circle: 50%`；语义别名 `--radius-control` 指向 `--radius-sm`、`--radius-panel` 指向 `--radius-md`。组件 CSS 不再散落 `10px`、`16px` 或硬编码 `999px`。棋盘六边形与 3D 棋子几何不受 UI 圆角约束。
- **线性图标**：`src/icons.js` 统一使用圆头圆连接、`stroke-width: 1.65`（家族允差 1.65–1.75）；4 档尺寸（`16px` 行内 / `20px` 按钮 / `24px` 工具栏与入口瓷砖 / `40px` 空状态）由 `src/ui/theme.css` 的 `.icon` 唯一控制。资源插画与骰面独立管理，不套 `.icon` 尺度。

## Tokens

`src/tokens.css` 是全站颜色与尺度的唯一定义源，`.impeccable/design.json` 的 `extensions.tokens` 保持 1:1 机器可读镜像。

| 类别 | Token | 值与用途 |
| --- | --- | --- |
| 字体 | `--font` / `--font-display` | 系统无衬线栈 / 自托管 `Noto Serif SC` 600 & 700 WOFF + 衬线回退 |
| 正文与弱文字 | `--ink` / `--muted` | `#173b3d` / `#65776b` |
| 表面与海面 | `--paper` / `--ocean` / `--surface-alt` | `#f7f6f0` / `#b8d8d2` / `#e9ede3` |
| 强调、反白、焦点与边框 | `--accent` / `--on-accent` / `--focus` / `--line` | `#b65c35` / `#ffffff` / `#9a4c26` / `#d6ded3` |
| 五资源 | `--wood` / `--brick` / `--sheep` / `--wheat` / `--ore` | `#397456` / `#ae674a` / `#66863e` / `#a28027` / `#637e8c` |
| 行动反馈 | `--feedback-gain` / `--feedback-robber` / `--feedback-select` | `#c99b3f` / `#493e57` / `#c99b3f` |
| UI 纸面 | `--ui-surface` | `color-mix(in srgb, var(--paper) 95%, transparent)` |
| UI 控件悬停 | `--ui-control-hover` | `color-mix(in srgb, var(--ink) 10%, var(--surface-alt))` |
| UI 控件激活 | `--ui-control-active` | `color-mix(in srgb, var(--wood) 10%, var(--paper))` |
| UI 焦点 | `--ui-focus` | `var(--focus)`，解析为 `#9a4c26` |
| 字阶 | `--font-size-{值}` | `11 / 12 / 13 / 14 / 16 / 18 / 20 / 24 / 32px` |
| 字重 | `--font-weight-{值}` | `400 / 500 / 600 / 700 / 800` |
| 图标 | `--icon-inline` / `--icon-button` / `--icon-toolbar` / `--icon-empty` / `--icon-stroke` | `16 / 20 / 24 / 40px` / `1.65` |
| 圆角 | `--radius-sm` / `--radius-md` / `--radius-lg` / `--radius-pill` / `--radius-circle` | `8px / 12px / 14px / 999px / 50%`（别名 `--radius-control`/`--radius-panel`） |
| 间距 | `--space-1` … `--space-6` | `4 / 8 / 12 / 16 / 24 / 32px` |
| 阴影 | `--shadow-1` / `--shadow-2` / `--shadow-3` | 三档海岸暖灰软阴影 |
| 层级 | `--z-base` … `--z-toast` | `0 / 10 / 20 / 30 / 40 / 50 / 60` |
| 动效 | `--duration-1` / `--duration-2` / `--duration-3` / `--ease` | `120ms / 180ms / 240ms` / `cubic-bezier(.2,.7,.3,1)` |
| 触控目标 | `--touch-size` | `44px`（全站交互命中热区 `≥ 44×44px`） |

- **焦点环**：通用控件与二维棋盘的 `:focus-visible` 使用 `3px solid var(--ui-focus)` 和 `outline-offset: 3px`。
- **减动效**：`@media (prefers-reduced-motion: reduce)` 在 `src/tokens.css` 中将 `--duration-1/2/3` 统一置为 `0ms`；站内减动效开关同步抑制回合脉冲与 3D 展示/镜头动画。

## Components & Craft

- **首页主标题（`#home-welcome h1`）** 使用 `--ink` 与 90% 不透明度的 `--paper` 胶囊底板，昼夜切换时文字对比度至少为 `7:1`。
- **「一起玩」左上归航芯片（`.lobby-return-button`）**：固定位于左上角（`44×44px`，品牌前），显示 `←` 图标与右上角倾斜四格家族微徽记（`#b65c35`/`#397456`/`#a28027`/`#173b3d`），`aria-label` 与 `title` 严格为「返回游戏大厅」。全站唯一入口，设置/玩家面板/结算窗不重复放返回大厅链接。
- **归航保席协议红线**：候场与对局中点击归航芯片弹出确认窗，确认后**一律只安全断开当前连接，不发送 `leave` 也不清除本地恢复凭据**，房主与非房主均保留原席位并可通过首页「继续」或原链接回到同一座位。主动腾位仅走独立的「退出房间」，房主「解散房间」独立带二次确认。
- **实体牌券感房间码芯片（`.room-code-chip`）**：候场与局内顶栏共享，带虚线票根内边与复制图标（`aria-label="复制房间码"`）。点击复制带站点前缀（`A-`/`C-`）的公开码并经系统 Toast 频道提示「已复制房间码」；剪贴板不可用时平滑降级为支持遮罩 / `×` / `Esc` 三关闭的手动复制窗（`#copy-dialog`）。
- **「轮到你了」多模态信号**：轮到我方可行动回合时，南侧 `#play-dock` 边框高亮并触发 1 次柔和呼吸脉冲（减动效模式下为静态高亮框）；同时由 `src/sound-cues.js` 通过纯 Web Audio 合成播放温润克制的木质轻叩提示音（另含掷骰脆响与落子低叩），默认开启、顶栏与设置可一键静音，按房间/回合去重并遵守刷新静默与非活跃静音。
- **弹窗关闭与焦点**：常规原生 `<dialog>` 统一配置 `closedby="any"` 并保留 Safari 遮罩点击回退（`src/dialogs.js`），全部支持点遮罩、`×`、`Esc` 三关闭与焦点自动归还；`dialog:modal` 与 `dialog::backdrop` 均声明 `overscroll-behavior: contain` 防止背景滚动穿透。
- **交易与资源卡**：资源卡使用 `--paper`、数量固定 `18px/700`，缺料或零库存使用 `saturate(.4)` 与 `--muted`。交易页签采用 `2px --accent` 下划线，五列步进器采用纵向 `44×44px` 点击区配 `32px` 圆形视觉，确认区保留在弹窗正常滚动流内。

## In-Game Feedback

- **两级操作防误触**：掷骰子、结束回合、接受报价等明确单步动作直达提交并在等待服务端确认期间锁定防双击；建造（道路/村庄/城市）与移动强盗采用先选模式/高亮合法落点、再点棋盘落点提交的两段式交互，点空白处或 `Esc` 可取消预选。
- **强制决策窗暂收与恢复**：7 点弃牌与强盗选目标为规则强制决策，禁止误触遮罩跳过，但提供「暂收看盘面」按钮收起查看棋盘，并在顶部回合横幅保留「继续弃牌 / 继续选择」一键重开。
- **双频道通知引擎与地图避让**：
  - **频道 A（系统 Toast，`#toast`）** 使用 `var(--z-toast)`（`60`）与原生 popover 顶层，负责复制房间码、邀请成功、重连与操作校验提示。
  - **频道 B（局内公开行动播报，`#action-feedback`）** 使用 `var(--z-banner)`（`30`），引线使用 `calc(var(--z-banner) - 1)`（`29`）。`NoticeQueue` 与 `ActionFeedbackCursor` 按服务端事件 ID 去重、重连不重播历史、突发合并摘要、弹窗打开时暂停队列，并通过 `placeMapBubble()` 避让数字标、手牌、玩家轨与底部操作坞。

## Do's and Don'ts

- **坚持**：保持五资源 UI 颜色、图标与棋盘地形一致；数字标记与合法落点优先清晰不被装饰或气泡遮挡；手机竖屏首页零滚动、短横屏手牌与操作坞同屏可达；所有交互控件热区 `≥ 44×44px`。
- **禁止**：不在客户端把 3D 模型当成规则真相源；不在公共界面暴露任何隐藏手牌或未公开胜利点卡；不让返回大厅触发退房或清空恢复凭据；不给顶栏图标按钮加回可见汉字标签；不引入外部网络字体或大体积外链音频。
- **最近验收基线（阶段 2，2026-11-30）**：覆盖桌面（`1280×800`）、手机竖屏（`390×844`）与短横屏（`667×375`）多断点实机验收，以及国内站（`SITE_EDITION=cn`）与海外站（`SITE_EDITION=global`）双站构建。

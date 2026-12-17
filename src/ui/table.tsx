import { memo, useEffect, useState } from "react";
import { QualityChoice } from "./quality";
import { RESOURCES, LABELS, total } from "../../shared/board.js";
import { COSTS, DEV_NAMES, SHORT_LABELS, tradeRatio } from "../../shared/game.js";
import { buildAvailability, buildNames, tradeRestriction } from "../commerce.js";
import { playableDevelopment, stageCountdown } from "../stage-ui-model.js";
import { portOwners } from "../ports.js";
import { rulesLabel, remainingTime } from "../room-ui.js";
import { Icon, Button, ResourceArt, Die, initial, playerStyle, LobbyReturnChip, RoomCodeChip } from "./primitives";
import {
  ownPlayer,
  type Build,
  type GameView,
  type Resource,
  type RollLedger,
  type RoomModel,
} from "./types";
import { GamePanel, PlayerList, RoomSettings, ResultPanel } from "./entry";
import { TradePanel } from "./commerce";
import { DOMESTIC } from "../site-config.js";

const resources = RESOURCES as Resource[];
const shortLabels = SHORT_LABELS as Record<Resource, string>;
const builds = Object.keys(buildNames) as Build[];

export function StageTools({ model: m }: { model: RoomModel }) {
  const s = m.state;
  const paused = s.room?.paused;
  const canPause = m.isHost && s.board && s.phase !== "lobby" && s.phase !== "finished";
  const showCode = !s.room?.practice && m.publicCode;
  const viewLabel = m.flat ? "视角：切至 3D" : "视角：切至 2D";
  const me = s.players?.find((p) => p.id === s.me);
  const renameRemaining = s.renameRemaining ?? 0;
  const unread = !DOMESTIC && !m.domestic ? m.unreadChat : 0;
  const unreadBadge = unread > 99 ? "99+" : unread;
  return (
    <>
      <div className="stage-primary">
        <LobbyReturnChip lobbyURL={m.lobbyURL} inRoom />
        {s.phase === "lobby" && showCode && <RoomCodeChip code={m.publicCode} copied={m.codeCopied} />}
        {m.cameraMoved && s.board && (
          <Button id="camera-reset" action="overview" className="stage-icon-btn camera-reset-btn"
            aria-label="复位视角" title="复位视角">
            <Icon name="focus" />
          </Button>
        )}
        {s.board && m.autoFollow && m.followPaused && (
          <Button action="resumeFollow" className="stage-icon-btn" aria-label="恢复自动跟随" title="恢复自动跟随">
            <Icon name="follow" />
          </Button>
        )}
      </div>
      <div className="stage-utilities">
        <Button id="stage-menu-toggle" action="toggleStageMenu" className="stage-icon-btn"
          aria-haspopup="menu" aria-expanded={m.stageMenuOpen} aria-controls="stage-menu"
          aria-label="更多对局工具"
          title="更多对局工具">
          <Icon name="menu" />
          {paused && <span className="paused-dot" role="img" aria-label="对局已暂停" title="对局已暂停" />}
        </Button>
        {!DOMESTIC && !m.domestic && (
          <Button id="stage-chat-toggle" action="openChat" className="stage-icon-btn"
            aria-label={unread ? `围桌聊聊，${unread} 条未读消息` : "围桌聊聊"} title="围桌聊聊"
            aria-haspopup="dialog" aria-expanded={m.chatOpen} aria-controls={m.chatOpen ? "room-chat" : undefined}>
            <Icon name="chat" />
            {unread > 0 && <span className="chat-unread" aria-hidden="true">{unreadBadge}</span>}
          </Button>
        )}
        <div id="stage-menu" className="stage-menu" role="menu" aria-label="更多对局工具" hidden={!m.stageMenuOpen}>
          {s.phase !== "lobby" && showCode && (
            <Button action="copyRoomCode" className="menu-room-code" role="menuitem">
              <span>房间码 {m.publicCode}</span><Icon name={m.codeCopied ? "check" : "copy"} />
            </Button>
          )}
          {!DOMESTIC && !m.domestic && s.phase !== "lobby" && me && !me.bot && (
            <Button action="openRename" role="menuitem" aria-haspopup="dialog" disabled={renameRemaining === 0}>
              <Icon name="edit" /><span>修改昵称</span><small>{renameRemaining > 0 ? "剩余 1 次" : "已使用"}</small>
            </Button>
          )}
          <Button action="openLog" role="menuitem" aria-haspopup="dialog">
            <Icon name="log" /><span>岛屿记事</span>
          </Button>
          {canPause && (
            <Button action={paused ? "resumeGame" : "pauseGame"} role="menuitem"
              className={paused ? "pause-control is-paused" : "pause-control"}
              disabled={paused ? !m.canSubmitWhilePaused : !m.canSubmit}>
              <Icon name={paused ? "play" : "pause"} />
              <span>{paused ? "继续对局" : "暂停对局"}</span>
            </Button>
          )}
          <Button action="toggleSound" role="menuitem">
            <Icon name={m.soundEnabled ? "volume" : "volumeOff"} /><span>{m.soundEnabled ? "音效：开" : "音效：关"}</span>
          </Button>
          <Button action="toggleFlat" role="menuitem" aria-label={`当前 ${m.flat ? "2D" : "3D"}，${viewLabel}`}>
            <Icon name="focus" /><span>{viewLabel}</span><small>{m.flat ? "2D" : "3D"}</small>
          </Button>
          <Button action="openSettings" role="menuitem" aria-haspopup="dialog">
            <Icon name="settings" /><span>画质与设置</span>
          </Button>
          <Button action="rules" role="menuitem" aria-haspopup="dialog">
            <Icon name="book" /><span>玩法规则</span>
          </Button>
        </div>
      </div>
    </>
  );
}

const awards = [
  ["longest", "road", "最长道路"],
  ["army", "knight", "最大军队"],
  ["harbormaster", "harbor", "卡坦港口"],
] as const;

export function PlayerOrbit({ model: m }: { model: RoomModel }) {
  const s = m.state;
  if (!s.board) return null;
  return (
    <nav id="player-orbit" aria-label="玩家与公开战况">
      {s.players.map((p, i) => {
        const active = s.phase !== "finished" && i === s.turn;
        const paired = active && s.phase === "action" && s.pairStep === "secondary";
        const held = awards.filter(([key]) => s[key] === p.id);
        const detail = [p.name, p.bot && "电脑", p.id === s.me && "你", !p.online && "离线",
          paired ? "配对建设" : active && "行动中", `${p.points} 分`, `${p.cards} 张资源`,
          `${p.developmentCount} 张发展卡`, ...held.map(a => a[2])].filter(Boolean).join("，");
        return (
          <Button key={p.id} action="openPlayerDetail" data-player={p.id}
            className={`orbit-chip${active ? " is-active" : ""}${p.id === s.me ? " self" : ""}`}
            style={playerStyle(p.color)} aria-label={detail} title={detail} aria-haspopup="dialog"
            aria-current={active || undefined}>
            <span className="orbit-identity">
              <i className="turn-dot" />
              {p.bot && <Icon name="bot" />}
              <span className="orbit-name">{p.id === s.me ? "你" : initial(p.name, m.domestic)}</span>
              <b>{p.points}</b>
            </span>
            <span className="orbit-counts">
              <span><Icon name="cards" />{p.cards}</span>
              <span><Icon name="development" />{p.developmentCount}</span>
            </span>
            {!p.online && <i className="offline-dot" />}
            {(paired || held.length > 0) && <span className="orbit-badges">
              {paired && <span>配</span>}
              {held.map(([key, glyph]) => <Icon key={key} name={glyph} />)}
            </span>}
          </Button>
        );
      })}
    </nav>
  );
}

function SubmissionStatus({ model: m }: { model: RoomModel }) {
  return m.submissionHint ? <p className="submission-status" role="status">{m.submissionHint}</p> : null;
}

export function GameControls({ model: m }: { model: RoomModel }) {
  const controls = dockContent(m);
  if (!controls || !m.submissionHint) return controls;
  return <><SubmissionStatus model={m} />{controls}</>;
}

function dockContent(m: RoomModel) {
  const s = m.state;
  const disabled = !m.canSubmit;
  if (s.phase === "finished") return (
    <div className="turn-actions finished-dock">
      <Button action="openResult" className="secondary">查看结算</Button>
      {m.isHost && <Button action="rematch" className="primary" disabled={disabled}>再来一局</Button>}
      <Button action="leaveRoom" className="secondary" disabled={disabled}>退出房间</Button>
    </div>
  );
  if (s.room?.paused) return null;
  const placing = m.placingInfo;
  if (placing) {
    const cost = Object.entries(placing.cost) as [Resource, number][];
    return (
      <div className="placing-bar">
        {m.selectedBuild ? (
          <Button action="closeCost" className="placing-cancel-pill" disabled={disabled}>
            <Icon name={m.selectedBuild} /><span>{placing.label} · 取消</span>
          </Button>
        ) : <strong>{placing.label}</strong>}
        <span className="placing-cost">{cost.length ? cost.map(([r,n]) =>
          <span key={r} className={`mini-resource ${r}`}><Icon name={r} />{shortLabels[r]}{n}</span>) : "免费"}</span>
        <span>可选 {placing.count} 处</span>
      </div>
    );
  }
  if (!m.myTurn) {
    const offer = s.offer;
    return s.phase === "action" && offer && offer.from !== s.me ? (
      <Button action="trade" className="offer-alert-pill" disabled={disabled}>
        <Icon name="trade" /><span>{s.players.find(p => p.id === offer.from)?.name || "对手"} 报价 · 查看</span>
      </Button>
    ) : null;
  }
  const me = ownPlayer(s);
  if (s.phase === "roll") {
    const canPlayDev = me.dev.some(c => playableDevelopment(s, c));
    return (
      <div className="turn-actions roll-actions">
        <Button action="roll" className="primary roll-cta" disabled={disabled}>
          <Icon name="dice" /><span>掷骰子</span>
        </Button>
        {canPlayDev && (
          <Button action="openHand" className="secondary dev-cta" disabled={disabled}>
            <Icon name="development" /><span>打发展卡</span>
          </Button>
        )}
      </div>
    );
  }
  if (s.phase !== "action") return null;
  if (m.confirmingEnd && s.offer?.from === s.me) return (
    <div className="turn-actions end-confirm">
      <span>当前有未成交报价，结束将撤销</span>
      <Button action="confirmEndTurn" className="primary" disabled={disabled}>确认结束</Button>
      <Button action="cancelEndTurn" className="secondary" disabled={disabled}>取消</Button>
    </div>
  );
  const secondary = s.pairStep === "secondary";
  const bestRate = Math.min(...resources.map(r => tradeRatio(s, s.me, r)));
  const slots = builds.map(kind => ({ kind, info: buildAvailability(s, kind) }));
  const hasAnyAffordable = slots.some(({ info }) => info.can);
  const offerCount = s.offer ? 1 + (s.offer.counters?.length || 0) : 0;
  const shortage = slots.find(({ kind, info }) => kind === m.shortageBuild && info.status === "shortage");
  return (
    <>
      {m.buildMenuOpen && (
        <div className="build-recipe-bar" aria-label="建造配方">
          <div className="build-slots">
            {slots.map(({ kind, info }) => {
              const cost = Object.entries(COSTS[kind]) as [Resource, number][];
              const description = cost.map(([r, n]) => `${LABELS[r]}${n}`).join("、");
              const statusText = info.status === "shortage" ? info.shortageText : info.reason;
              return (
                <button key={kind} type="button" className={`build-slot status-${info.status}`}
                  data-build={kind} data-status={info.status} disabled={disabled}
                  aria-label={`${buildNames[kind]}，${description}${statusText ? `，${statusText}` : ""}`}
                  aria-pressed={shortage?.kind === kind || (kind === "development" && m.confirmingDev)}
                  title={statusText || description}>
                  <Icon name={kind} />
                  <span className="build-name">{buildNames[kind]}</span>
                  {info.status === "shortage" && <span className="shortage-badge">{info.badge}</span>}
                  <span className="recipe-dots" aria-hidden="true">
                    {cost.flatMap(([r, n]) => Array.from({ length: n }, (_, i) => (
                      <i key={`${r}-${i}`} className={`recipe-dot ${r}${i >= me.hand[r] ? " is-missing" : ""}`} />
                    )))}
                  </span>
                </button>
              );
            })}
          </div>
          {m.confirmingDev ? (
            <div className="build-inline-bar">
              <span>购买发展卡（羊1 麦1 矿1）</span>
              <Button action="buyDevelopment" className="primary" disabled={disabled}>确认购买</Button>
              <Button action="cancelBuildPrompt" className="secondary">取消</Button>
            </div>
          ) : shortage && (
            <div className="build-inline-bar shortage">
              <span>{buildNames[shortage.kind]} · {shortage.info.shortageText}</span>
              <Button action="tradeForShortage" data-resource={shortage.info.missing[0].resource}
                data-build-kind={shortage.kind} className="primary" disabled={disabled}>去换取缺口资源</Button>
              <Button action="cancelBuildPrompt" className="secondary">关闭</Button>
            </div>
          )}
        </div>
      )}
      <div className="turn-actions action-dock">
        <Button action="toggleBuildMenu" className={`secondary build-toggle${hasAnyAffordable ? " has-ready" : ""}`}
          aria-expanded={m.buildMenuOpen} disabled={disabled}>
          <Icon name="settlement" /><span>建造</span><Icon name="chevronDown" className="caret" />
        </Button>
        {!secondary && <Button action="trade" className="secondary" disabled={disabled}>
          <Icon name="trade" /><span>交易</span>{offerCount > 0 && <b className="offer-count">{offerCount}</b>}
        </Button>}
        <Button action={secondary ? "trade" : "openBank"} className="secondary" disabled={disabled}>
          <Icon name="harbor" /><span>{secondary ? "银行／港口" : "银行"} {bestRate}:1</span>
        </Button>
        <Button action="endTurn" className="primary" disabled={disabled}>
          <Icon name="arrow" /><span>{s.pairStep === "secondary" ? "结束阶段" : "结束回合"}</span>
        </Button>
      </div>
    </>
  );
}
export function lobbyBlockerSummary(state: GameView, isHost: boolean) {
  const hostId = state.room?.hostId || state.players[0]?.id;
  const humans = state.players.filter((p) => !p.bot);
  const offline = humans.filter((p) => !p.online).map((p) => p.name);
  const unready = humans.filter((p) => p.id !== hostId && p.online && !p.ready).map((p) => p.name);
  const parts = [];
  if (state.players.length < 3) parts.push(`还差 ${3 - state.players.length} 人`);
  if (offline.length) parts.push(`离线：${offline.join("、")}`);
  if (unready.length) parts.push(`未准备：${unready.join("、")}`);
  return parts.join(" · ") || (isHost ? "全部就绪 · 可开始游戏" : "全部就绪 · 等待房主开始");
}

function Countdown({ model: m, protection = false }: { model: RoomModel; protection?: boolean }) {
  const { room } = m.state;
  const [now, setNow] = useState(Date.now);
  const running = Boolean(room?.turnTimer && !room.paused && (
    protection ? room.turnTimer.actors.some(c => c.graceDeadlineAt != null) : room.turnSeconds
  ));
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [running]);
  const clock = stageCountdown(m.state, m.receivedAt, now);
  if (!clock) return null;
  if (!protection) {
    const { seconds } = clock.primary;
    return <span role="timer" aria-live="off" className="turn-time" data-urgent={!room?.paused && seconds != null && seconds <= 10}>
      {seconds == null ? "不限时" : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}
    </span>;
  }
  const pending = room?.disconnectIntervention;
  if (!clock.protectedPlayers.length && !pending?.length) return null;
  return (
    <div className="disconnect-bar">
      {clock.protectedPlayers.length > 0 && <span role="timer" aria-live="off">
        断线保护{room?.paused && "已暂停"} · {clock.protectedPlayers.map((c: {name: string; grace: number}) => `${c.name} ${c.grace}秒`).join("、")}
      </span>}
      {pending?.length && <>
        <span>{m.state.players.filter(p => pending.includes(p.id)).map(p => p.name).join("、")} 仍离线</span>
        {m.isHost && <div>
          <Button action="resolveDisconnected" disabled={!m.canSubmit} className="primary">代为执行默认动作</Button>
          <Button action="pauseGame" disabled={!m.canSubmit}>暂停等待</Button>
        </div>}
      </>}
    </div>
  );
}

export function Banner({ model: m }: { model: RoomModel }) {
  const s = m.state;
  if (s.phase === "lobby") {
    const blocker = m.submissionHint || lobbyBlockerSummary(s, m.isHost);
    return (
      <Button action="openPlayers" className="waiting-banner" aria-haspopup="dialog">
        <strong>已入座 {s.players.length} 人（满 3 人可开局，最多 6 人）</strong>
        <small title={blocker}>{blocker}</small>
      </Button>
    );
  }
  if (!s.board) return null;

  const p = s.players[s.turn];
  const me = ownPlayer(s);
  const paused = s.room?.paused;
  const disconnected = m.connectionState !== "online";
  const finished = s.phase === "finished";
  const task = m.task;
  const winner = s.players.find(player => player.id === s.winner);
  const glyph = disconnected ? "offline" : paused ? "pause" : finished ? "trophy" : "";
  const paired = s.pairStep === "secondary";
  const actor = m.myTurn ? "你" : p.name;
  let pairLabel = "";
  let label = m.myTurn ? "你的回合" : p.name;
  if (disconnected) label = m.connectionState === "reconnecting" ? "正在重连" : m.statusText || "连接中断";
  else if (paused) label = m.isHost ? "对局已暂停" : "房主已暂停对局";
  else if (m.pendingSubmission) label = m.submissionHint;
  else if (task) label = s.phase === "discard" ? `须弃 ${s.discards[s.me]} 张牌` : "选择抢夺对手";
  else if (finished) label = `${winner?.name || "对局"} 获胜`;
  else if (s.phase === "discard") label = "等待其他玩家弃牌";
  else if (s.phase.startsWith("setup-")) label = m.placingInfo?.label || `${actor} 布置开局`;
  else if (s.phase === "robber") label = m.myTurn ? "点击高亮移动强盗" : `${actor} 移动强盗`;
  else if (s.phase === "steal") label = `${actor} 选择抢夺对手`;
  else if (s.phase === "road-building") label = m.placingInfo?.label || `${actor} 免费铺路`;
  else if (paired || s.players.length >= 5) {
    pairLabel = paired ? "配对建设" : "主回合";
    label = `${actor} · ${pairLabel}`;
  }
  else if (s.phase === "roll") label = m.myTurn ? "你的回合 · 掷骰" : `${actor} 掷骰中`;
  return (
    <>
      <div className={`turn-hub${!finished && m.myTurn ? " your-turn" : ""}`} style={playerStyle(p.color)}>
        <Button action="openPlayers" className="hub-trigger" aria-label="查看全桌玩家与奖项" aria-haspopup="dialog">
          {glyph ? <Icon name={glyph} /> : <span className="turn-dot" aria-hidden="true" />}
          <span className="hub-label" title={label}>
            {pairLabel ? <><span>{actor}</span> · {pairLabel}</> : label}
          </span>
          {s.dice && !disconnected && !m.pendingSubmission && !finished && !paused && !task && !s.phase.startsWith("setup-") && (
            <span className={`dice-pair${m.diceMotion ? ` dice-${m.diceMotion.phase}` : ""}`}
              data-roll-phase={m.diceMotion?.phase} role="img"
              aria-label={`骰子 ${s.dice.join(" 加 ")}，合计 ${totalDice(s.dice)}`}>
              {s.dice.map((n, i) => <Die key={i} value={n} />)}
              <b>{totalDice(s.dice)}</b>
            </span>
          )}
          {!paused && !disconnected && !task && !finished && (
            <span className="hub-score">{me.points}分<Icon name="chevronDown" /></span>
          )}
        </Button>
        {!finished && <Countdown model={m} />}
        {paused && m.isHost ? (
          <Button action="resumeGame" className="task-shortcut" disabled={!m.canSubmitWhilePaused}>继续</Button>
        ) : !paused && task ? (
          <Button action="focusTask" className="task-shortcut" disabled={!m.canSubmit} title={m.submissionHint || task.title}>{s.phase === "discard" ? "去弃牌" : "去选择"}</Button>
        ) : finished && <Button action="openResult" className="task-shortcut">结算</Button>}
      </div>
      {!finished && <Countdown model={m} protection />}
      {m.modelStatus && !m.modelStatus.hidden && (
        <div className="board-model-status" role="status" aria-live="polite">
          <span>{m.modelStatus.text}</span>
          {m.modelStatus.canRetry && <Button action="retryModels">重试</Button>}
        </div>
      )}
    </>
  );
}

const totalDice = (dice: number[]) => dice.reduce((a, b) => a + b, 0);

export function Hand({ model: m }: { model: RoomModel }) {
  if (!m.state.board || m.state.phase === "finished") return null;
  const placing = m.placingInfo;
  const me = ownPlayer(m.state);
  const handTotal = total(me.hand);
  const gainItems = m.handGains?.items || [];
  const gainedMap = new Map(gainItems.map((item) => [item.resource, item.count]));
  return (
    <div className={`hand-tray${placing ? " is-placing-ref" : ""}`} aria-label="你的资源与手牌">
      {gainItems.length > 0 && (
        <div className="hand-gain-strip" role="status" aria-live="polite"
          aria-label={`本次收获 ${gainItems.map(item => `${LABELS[item.resource]}加${item.count}`).join("，")}`}
          data-roll-id={m.handGains?.id}>
          {gainItems.map(({ resource, count }) => (
            <span key={resource} className={`hand-gain-chip ${resource}`}>+{shortLabels[resource]}<b>{count}</b></span>
          ))}
        </div>
      )}
      <div className="micro-hand-bar">
        <div className="resource-hand">
          {resources.map(r => (
            <div key={r}
              className={`resource-card ${r}${me.hand[r] ? "" : " unavailable"}${gainedMap.has(r) ? " gained" : ""}`}
              role="img" aria-label={`${LABELS[r]} ${me.hand[r]} 张${placing?.cost[r] ? `，消耗 ${placing.cost[r]}` : ""}`}
              title={`${LABELS[r]}：${me.hand[r]} 张，银行剩余 ${m.state.bank[r]} 张`}>
              <ResourceArt resource={r} /><span className="hand-label">{shortLabels[r]}</span><strong>{me.hand[r]}</strong>
              {placing?.cost[r] && <small className="cost-delta">-{placing.cost[r]}</small>}
            </div>
          ))}
          {!placing && <><span className="hand-divider" aria-hidden="true" />
          <Button action="openHand" className="hand-entry" aria-label={`发展卡与库存，${me.dev.length} 张发展卡`}>
            <Icon name="development" /><b>{me.dev.length}</b>
            {me.dev.some(c => playableDevelopment(m.state, c)) && <i className="dev-ready" title="有可打的发展卡" />}
          </Button></>}
        </div>
        {!placing && handTotal > 7 && (
          <Button action="handLimitInfo" className="hand-limit-alert"
            aria-label={`当前手牌 ${handTotal} 张，超过 7 张掷出 7 须弃半`} title="超过 7 张若掷出 7 须弃半">
            <Icon name="alert" /><span>{handTotal}张</span>
          </Button>
        )}
      </div>
    </div>
  );
}
function QuantityFields({ model: m, prefix, limits, required }: {
  model: RoomModel;
  prefix: "discard" | "plenty";
  limits: Record<Resource, number>;
  required: number;
}) {
  const selected = total(Object.fromEntries(resources.map(r => [r, Number(m.draft.get(`${prefix}-${r}`)) || 0])));
  const complete = selected === required;
  const disabled = !m.canSubmit;
  return (
    <>
      <div className="qty-grid">
        {resources.map(r => {
          const id = `${prefix}-${r}`;
          const value = Number(m.draft.get(id)) || 0;
          const max = limits[r];
          const canAdd = !disabled && value < max && selected < required;
          const target = { "data-qty-prefix": prefix, "data-resource": r };
          return (
            <div key={r} className={`qty-card ${r}${value > 0 ? " chosen" : ""}`}>
              <Button {...target} className="qty-card-body" data-delta="1" disabled={!canAdd}
                aria-label={`增加一张${LABELS[r]}，可选 ${max} 张`}>
                <ResourceArt resource={r} /><span>{LABELS[r]}</span><small>余 {max}</small>
              </Button>
              <div className="qty-stepper">
                <Button {...target} data-delta="-1" disabled={disabled || value === 0}
                  aria-label={`减少一张${LABELS[r]}`}>−</Button>
                <output id={id} data-qty-output="" data-value={value} aria-label={`已选${LABELS[r]}`}>{value}</output>
                <Button {...target} data-delta="1" disabled={!canAdd} aria-label={`增加一张${LABELS[r]}`}>+</Button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="decision-submit">
        <output className={`quantity-summary${complete ? " complete" : ""}`} aria-live="polite">已选 {selected} / {required} 张</output>
        <button type="submit" className="primary" disabled={disabled || !complete}>
          {prefix === "discard" ? "确认弃牌" : `打出${DEV_NAMES.plenty}`}
        </button>
      </div>
    </>
  );
}

export function ActionPanel({ model: m }: { model: RoomModel }) {
  const s = m.state;
  const me = ownPlayer(s);
  if (s.room?.paused) return null;
  if (s.phase === "discard" && s.discards[s.me])
    return (
      <section className="choice-panel quantity-choice">
        <SubmissionStatus model={m} />
        <form id="discard-form">
          <QuantityFields model={m} prefix="discard" limits={me.hand} required={s.discards[s.me]} />
        </form>
        <Button action="closeStagePanel" className="secondary decision-dismiss">暂收看盘面</Button>
      </section>
    );
  if (s.phase === "steal" && m.myTurn) {
    const selected = s.players.find(p => p.id === m.selectedVictimId && s.legal.victims.includes(p.id));
    return (
      <section className="choice-panel">
        <SubmissionStatus model={m} />
        <p>选择一位对手，随机抽取对方的一张资源牌。</p>
        {s.legal.victims.map(id => {
          const player = s.players.find(p => p.id === id);
          return player && (
            <Button key={id} className="secondary" data-victim={id} disabled={!m.canSubmit}
              aria-pressed={selected?.id === id} style={playerStyle(player.color)}>
              <i className="turn-dot" />{player.name} · {player.cards} 张手牌
            </Button>
          );
        })}
        {selected && <Button action="confirmSteal" className="primary" disabled={!m.canSubmit}>
          确认抢夺 {selected.name}
        </Button>}
        <Button action="closeStagePanel" className="secondary decision-dismiss">暂收看盘面</Button>
      </section>
    );
  }
  if (m.panel === "trade") return <TradePanel model={m} />;
  if (m.panel === "development" && m.cardId) {
    const card = me.dev.find((c) => c.id === m.cardId);
    if (!card) return null;
    return (
      <section
        className={`choice-panel ${card.type === "plenty" ? "quantity-choice" : ""}`}
      >
        <div className="panel-heading">
          <h2>{DEV_NAMES[card.type]}</h2>
          <Button
            action="closePanel"
            className="square"
            aria-label="关闭操作面板"
          >
            <Icon name="close" />
          </Button>
        </div>
        <SubmissionStatus model={m} />
        {card.type === "plenty" && <p>从银行选择共两张资源。</p>}
        <form id="development-form">
          {card.type === "plenty" ? (
            <QuantityFields model={m} prefix="plenty" limits={s.bank} required={2} />
          ) : card.type === "monopoly" ? (
            <>
              <label htmlFor="monopoly-resource">
                收取所有对手的哪种资源？
              </label>
              <select id="monopoly-resource" data-persist="" disabled={!m.canSubmit} defaultValue="ore">
                {resources.map((r) => (
                  <option key={r} value={r}>
                    {LABELS[r]}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <p>
              {card.type === "knight"
                ? "移动强盗，并从一位相邻对手手中抽一张资源。"
                : "免费铺设两条道路，仍需连接自己的路网。"}
            </p>
          )}
          {card.type !== "plenty" && (
            <div className="decision-submit">
              <button type="submit" className="primary" disabled={!m.canSubmit}>
                打出{DEV_NAMES[card.type]}
              </button>
            </div>
          )}
        </form>
      </section>
    );
  }
  return null;
}
function DevelopmentPanel({ model: m }: { model: RoomModel }) {
  const s = m.state,
    me = ownPlayer(s);
  if (!s.board) return null;
  return (
    <>
      <SubmissionStatus model={m} />
      <div className="development-hand">
        {me.dev.length ? (
          me.dev.map((c) => (
            <button
              key={c.id}
              data-card={c.id}
              disabled={!m.canSubmit || !playableDevelopment(s, c)}
              title={
                c.type === "victory"
                  ? "私下自动计入胜利点"
                  : c.bought >= s.turnNo
                    ? "本回合购入，下回合可用"
                    : "打出这张发展卡"
              }
            >
              <Icon
                name={
                  {
                    knight: "knight",
                    roadBuilding: "road",
                    plenty: "wheat",
                    monopoly: "trade",
                    victory: "trophy",
                  }[c.type]
                }
              />
              <span>{DEV_NAMES[c.type]}</span>
              {c.bought >= s.turnNo && c.type !== "victory" && (
                <small>新</small>
              )}
            </button>
          ))
        ) : (
          <div className="hand-empty">
            <Icon name="development" />
            <p>暂无发展卡</p>
          </div>
        )}
      </div>
      <details id="hand-stock-details" className="stock-disclosure">
        <summary>剩余棋子与银行余量（手牌 {total(me.hand)} 张）</summary>
        <div className="piece-stock" aria-label="剩余棋子">
          {[
            [
              "road",
              15 - s.board.edges.filter((e) => e.owner === s.me).length,
              "道路",
            ],
            [
              "settlement",
              5 -
                s.board.vertices.filter((v) => v.owner === s.me && v.level === 1)
                  .length,
              "村庄",
            ],
            [
              "city",
              4 -
                s.board.vertices.filter((v) => v.owner === s.me && v.level === 2)
                  .length,
              "城市",
            ],
          ].map(([key, n, name]) => (
            <span key={key} aria-label={`剩余${name} ${n}`} title={`剩余${name}`}>
              <Icon name={String(key)} />
              <b>{n}</b>
              <small>{name}</small>
            </span>
          ))}
        </div>
        <div className="bank-stock" aria-label="银行资源">
          <small>银行</small>
          {resources.map((r) => (
            <span
              key={r}
              className={r}
              aria-label={`银行${LABELS[r]} ${s.bank[r]} 张`}
              title={`银行${LABELS[r]}`}
            >
              <Icon name={r} />
              <b>{s.bank[r]}</b>
            </span>
          ))}
        </div>
      </details>
    </>
  );
}
export const ChatPanel = /* @__PURE__ */ memo(function ChatPanel({ messages, canSend, selfName, canRename, renameRemaining }: {
  messages: GameView["chat"];
  canSend: boolean;
  selfName: string;
  canRename: boolean;
  renameRemaining: number;
}) {
  return (
    <section id="room-chat" role="dialog" aria-labelledby="room-chat-title">
      <div className="chat-heading">
        <h2 id="room-chat-title">围桌聊聊</h2>
        <Button action="closeChat" className="square" aria-label="关闭聊天">
          <Icon name="close" />
        </Button>
      </div>
      {canRename && (
        <div className="chat-personal">
          <strong>{selfName}</strong>
          <Button action="openRename" className="chat-rename-btn" aria-haspopup="dialog" disabled={renameRemaining === 0}>
            {renameRemaining > 0 ? "修改昵称 · 1 次" : "本局已改名"}
          </Button>
        </div>
      )}
      <div
        id="chat-messages"
        className="chat-log"
        role="log"
        aria-live="polite"
        tabIndex={0}
        aria-label="聊天记录"
      >
        {messages.length ? (
          messages.map((c) => (
            <p key={c.id} data-message-id={c.id} className="chat-bubble">
              <strong>{c.name}</strong>
              <span>{c.text}</span>
              <Button
                action="openReport"
                className="chat-report"
                data-report-message={c.id}
                aria-label={`举报 ${c.name} 的消息`}
                title="举报消息"
              >
                <Icon name="flag" />
              </Button>
            </p>
          ))
        ) : (
          <div className="chat-empty">
            <Icon name="chat" />
            <p>和朋友打声招呼。</p>
          </div>
        )}
      </div>
      <form id="chat-form">
        <input
          id="chat-input"
          data-persist=""
          maxLength={200}
          autoComplete="off"
          placeholder="说点什么…"
          aria-label="聊天消息"
        />
        <button
          type="submit"
          className="square"
          aria-label="发送消息"
          disabled={!canSend}
        >
          <Icon name="send" />
        </button>
      </form>
      <div className="chat-footer">
        <Button action="report" className="text-button">
          <Icon name="shield" />
          隐私 / 举报
        </Button>
      </div>
    </section>
  );
});
function Retention({ model: m }: { model: RoomModel }) {
  const room = m.state.room;
  if (!room) return null;
  const remaining = remainingTime(room.expiresAt, room.serverNow, m.receivedAt);
  return (
    <section
      className={`retention-notice ${remaining ? "has-deadline" : ""}`}
      role="status"
    >
      <strong>
        {room.paused
          ? "房主已暂停对局"
          : room.practice
            ? "个人练习房"
            : room.visibility === "private"
              ? "私密房间"
              : "公开房间"}
      </strong>
      <p id="room-retention">
        {remaining
          ? `${room.practice ? "练习房离线保留" : room.retentionReason === "paused" ? "本次暂停固定期限" : "房主离线保留"} · 剩余 ${remaining}，到期后房间关闭并清理。`
          : room.practice
            ? "练习房离线后保留 10 分钟，暂停不延长期限。"
            : room.paused
              ? "等待房主恢复。首次离线后固定保留最多 4 小时。"
              : "房主在线时保留房间；对局中断线可用原身份返回。"}
      </p>
    </section>
  );
}
function RoomNavigation({ model: m }: { model: RoomModel }) {
  const s = m.state;
  return (
    <div className="room-navigation">
      {m.isHost &&
        s.phase !== "lobby" &&
        !s.room?.practice &&
        s.players.some((p) => p.id !== s.me && !p.bot && p.online) && (
          <Button
            action="transferMenu"
            className="text-button"
            disabled={!m.canSubmitWhilePaused}
          >
            转交房主
          </Button>
        )}
      <Button action="leaveRoom" className="text-button" disabled={!m.canSubmitWhilePaused}>
        <Icon name="exit" />退出房间
      </Button>
      {m.isHost && (
        <Button
          action="dissolve"
          className="danger-button"
          disabled={!m.canSubmitWhilePaused}
        >
          解散房间
        </Button>
      )}
    </div>
  );
}
function PortDetail({ model: m }: { model: RoomModel }) {
  const s = m.state,
    b = s.board,
    p = b?.ports.find((p) => p.id === m.selectedPort);
  if (!p || !b) return null;
  const owned = portOwners(b, p).includes(s.me);
  const tradeBlocked = tradeRestriction(s);
  return (
    <section className="port-detail">
      {p.resource === "any" ? (
        <Icon name="harbor" />
      ) : (
        <ResourceArt resource={p.resource} />
      )}
      <h3>
        {p.resource === "any"
          ? "普通港口 · 3:1"
          : LABELS[p.resource] + "港口 · 2:1"}
      </h3>
      <div className="port-endpoints">
        {p.vertices.map((id) => {
          const v = b.vertices[id],
            owner = s.players.find((p) => p.id === v.owner);
          return (
            <span key={id} style={playerStyle(owner?.color || "var(--line)")}>
              <Icon name={v.level === 2 ? "city" : "settlement"} />
              落点 {id + 1}
              <br />
              {owner ? owner.name : "建造后可用"}
            </span>
          );
        })}
      </div>
      <p>
        {owned
          ? "你可使用此港口"
          : "任一端点建村庄或城市即可使用"}
      </p>
      {owned && (
        <Button
          className="primary port-trade-action"
          action="openPortTrade"
          data-port-resource={p.resource}
          disabled={Boolean(tradeBlocked) || !m.canSubmit}
        >
          <Icon name="trade" />
          {tradeBlocked || "使用此港口兑换"}
        </Button>
      )}
    </section>
  );
}
function RollLedgerCard({
  ledger,
  state,
}: {
  ledger: RollLedger;
  state: RoomModel["state"];
}) {
  const roller = state.players.find((player) => player.id === ledger.actorId);
  return (
    <article className="roll-ledger-entry" aria-label={`掷骰 ${ledger.sum} 产出账本`}>
      <div className="roll-ledger-head">
        <span className="roll-ledger-actor">
          {roller?.name || "玩家"} 掷出
        </span>
        <span className="roll-ledger-dice">
          {ledger.dice[0]} + {ledger.dice[1]} = <b>{ledger.sum}</b>
        </span>
      </div>
      {ledger.sum === 7 ? (
        <p className="roll-ledger-note">触发强盗 · 超过 7 张手牌须弃半</p>
      ) : (
        <>
          {ledger.payouts.length > 0 ? (
            <div className="roll-ledger-payouts">
              {ledger.payouts.map(({ playerId, resources: bag }) => {
                const owner = state.players.find((player) => player.id === playerId);
                return (
                  <div
                    key={playerId}
                    className={`roll-ledger-row${playerId === state.me ? " is-me" : ""}`}
                    style={playerStyle(owner?.color || "var(--ui-brass)")}
                  >
                    <span className="roll-ledger-player">{owner?.name || "玩家"}</span>
                    <span className="roll-ledger-gains">
                      {resources
                        .filter((r) => (bag[r] || 0) > 0)
                        .map((r) => (
                          <span key={r} className={`roll-gain-pill ${r}`}>
                            +{shortLabels[r]}
                            {bag[r]}
                          </span>
                        ))}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="roll-ledger-note">本次无地块产出</p>
          )}
          {ledger.blocked.length > 0 && (
            <p className="roll-ledger-blocked">
              <Icon name="shield" />
              强盗阻断：
              {ledger.blocked
                .map((b) => `${b.resource === "desert" ? "沙漠" : LABELS[b.resource]}（${b.number}）`)
                .join("、")}
            </p>
          )}
          {ledger.shortages.length > 0 && (
            <p className="roll-ledger-shortage">
              银行缺货未发：{ledger.shortages.map((r) => LABELS[r]).join("、")}
            </p>
          )}
        </>
      )}
    </article>
  );
}
function RenamePanel({ currentName, renameRemaining, busy, error }: {
  currentName: string;
  renameRemaining: number;
  busy: boolean;
  error: string;
}) {
  return (
    <section className="rename-panel">
      <p>当前昵称：<strong>{currentName}</strong></p>
      <p id="rename-rule">本局开局后可修改一次昵称（1–16 个字符），修改后全桌同步更新。</p>
      <form id="rename-form" aria-busy={busy}>
        <label htmlFor="rename-input">新昵称</label>
        <input id="rename-input" data-persist="" name="name" type="text" maxLength={16} required
          autoComplete="nickname" autoCorrect="off" autoCapitalize="none" spellCheck={false}
          enterKeyHint="done" defaultValue={currentName} readOnly={busy}
          aria-invalid={error ? true : undefined} aria-describedby={error ? "rename-rule rename-error" : "rename-rule"} />
        {error && <p id="rename-error" className="form-error" role="alert">{error}</p>}
        <Button type="submit" className="primary" disabled={busy || renameRemaining === 0}>确认修改昵称</Button>
      </form>
    </section>
  );
}
export function StageContent({ model: m }: { model: RoomModel }) {
  const s = m.state;
  if (!DOMESTIC && !m.domestic && m.stagePanel === "rename" && s.phase !== "lobby") {
    const me = s.players.find((p) => p.id === s.me);
    if (me && !me.bot) return <RenamePanel currentName={me.name} renameRemaining={s.renameRemaining ?? 0}
      busy={m.renameBusy || m.status !== "connected"} error={m.renameError} />;
  }
  if (m.stagePanel === "players")
    return s.phase === "lobby" ? (
      <PlayerList model={m} />
    ) : (
      <GamePanel model={m} />
    );
  if (m.stagePanel === "log")
    return (
      <div className="activity-log" aria-label="岛屿记事">
        {s.log.map((l, i) =>
          l.ledger ? (
            <RollLedgerCard key={l.id ?? i} ledger={l.ledger} state={s} />
          ) : (
            <p key={l.id ?? i}>{l.text}</p>
          ),
        )}
      </div>
    );
  if (m.stagePanel === "settings" && s.phase === "lobby")
    return (
      <>
        <RoomSettings model={m} />
        <Retention model={m} />
        <RoomNavigation model={m} />
      </>
    );
  if (m.stagePanel === "settings")
    return (
      <>
        <p className="settings-meta">
          <span className={`connection ${m.status}`}>
            <i />
            {m.statusText}
          </span>
        </p>
        <Retention model={m} />
        <p className="rules-summary">
          {rulesLabel(s.options)} · {s.targetPoints || 10} 分获胜
        </p>
        <QualityChoice model={m} id="table-graphics-quality" />
        <fieldset className="action-preferences">
          <legend>行动与镜头</legend>
          <label>
            <input
              id="auto-follow"
              type="checkbox"
              defaultChecked={m.autoFollow && !m.followPaused}
            />
            <Icon name="follow" />
            自动跟随
          </label>
          <label>
            <input
              id="reduce-motion"
              type="checkbox"
              defaultChecked={m.reducedMotion}
            />
            <Icon name="pause" />
            减少动态
          </label>
          <Button action="toggleFlat">
            <Icon name="focus" />{m.flat ? "当前 2D · 切换至 3D" : "当前 3D · 切换至 2D"}
          </Button>
          <details className="preference-help">
            <summary>镜头说明</summary>
            <p>
              拖动或缩放会暂停跟随。复位可回到全局，重新勾选「自动跟随」可恢复跟随。
            </p>
          </details>
        </fieldset>
        <div className="settings-grid">
          <Button action="invite"><Icon name="link" />邀请朋友</Button>
          {!DOMESTIC && !m.domestic && (
            <Button action="report" className="text-button">
              <Icon name="shield" />隐私 / 举报
            </Button>
          )}
        </div>
        <RoomNavigation model={m} />
      </>
    );
  if (m.stagePanel === "hand") return <DevelopmentPanel model={m} />;
  if (m.stagePanel === "port") return <PortDetail model={m} />;
  if (m.stagePanel === "result") return <ResultPanel model={m} />;
  return (
    <section id="decision-panel" tabIndex={-1} aria-label="当前操作">
      {m.task && <Countdown model={m} />}
      <ActionPanel model={m} />
    </section>
  );
}

import { QualityChoice } from "./quality";
import { RESOURCES, LABELS, total } from "../../shared/board.js";
import { COSTS, DEV_NAMES, SHORT_LABELS } from "../../shared/game.js";
import { buildAvailability, tradeRestriction } from "../commerce.js";
import { portOwners } from "../ports.js";
import { rulesLabel, remainingTime } from "../room-ui.js";
import { Icon, Button, ResourceArt, Die, playerStyle, LobbyReturnChip, RoomCodeChip } from "./primitives";
import {
  ownPlayer,
  type Build,
  type GameView,
  type Resource,
  type RollLedger,
  type RoomModel,
  type UIModel,
} from "./types";
import { PlayerDetail, PlayerList, RoomSettings, ResultPanel } from "./entry";
import { TradePanel, CostPanel } from "./commerce";

const resources = RESOURCES as Resource[];
const shortLabels = SHORT_LABELS as Record<Resource, string>;
const buildNames: Record<Build, string> = {
  road: "道路",
  settlement: "村庄",
  city: "城市",
  development: "发展卡",
};
export function CameraControls({ model: m }: { model: UIModel }) {
  return (
    <>
      <Button
        id="camera-overview"
        action="overview"
        className="camera-overview"
        aria-label="回到全局"
        title="回到全局"
      >
        <Icon name="focus" />
        <span>全局</span>
      </Button>
      <Button
        id="camera-follow"
        action="toggleFollow"
        aria-pressed={m.autoFollow && !m.followPaused}
        aria-label={
          !m.autoFollow
            ? "镜头跟随已关闭，开启自动跟随"
            : m.followPaused
              ? "镜头手动控制，恢复自动跟随"
              : "镜头正在自动跟随，关闭自动跟随"
        }
        title="仅控制镜头，不会暂停对局；拖动或缩放后进入手动视角"
      >
        <Icon name="follow" className="camera-state-icon" />
        <span>
          {!m.autoFollow ? "关闭" : m.followPaused ? "手动" : "跟随"}
        </span>
      </Button>
      <Button
        id="camera-view-mode"
        action="toggleFlat"
        className="camera-view-toggle"
        aria-pressed={m.flat}
        aria-label={m.flat ? "切换三维棋盘" : "切换二维棋盘"}
        title={m.flat ? "切换三维棋盘" : "切换二维棋盘"}
      >
        <span>{m.flat ? "3D" : "2D"}</span>
      </Button>
    </>
  );
}
export function StageTools({ model: m }: { model: RoomModel }) {
  const paused = m.state.room?.paused;
  const canPause = m.isHost && m.state.board && m.state.phase !== "finished";
  return (
    <>
      <div className="stage-primary">
        <LobbyReturnChip lobbyURL={m.lobbyURL} inRoom />
        {!m.state.room?.practice && m.publicCode && <RoomCodeChip code={m.publicCode} copied={m.codeCopied} />}
        <div
          id="camera-toolbar"
          role="group"
          aria-label="棋盘视角"
          data-follow-state={
            !m.autoFollow ? "off" : m.followPaused ? "manual" : "following"
          }
        >
          <CameraControls model={m} />
        </div>
      </div>
      <div className="stage-utilities">
        <Button
          id="stage-menu-toggle"
          action="toggleStageMenu"
          aria-haspopup="menu"
          aria-expanded={m.stageMenuOpen}
          aria-controls="stage-menu"
          aria-label="更多对局工具"
          title="更多对局工具"
        >
          <Icon name="menu" />
          {!m.domestic && m.unreadChat > 0 && <span className="chat-unread badge">{m.unreadChat}</span>}
          {paused && <span className="paused-dot" role="img" aria-label="对局已暂停" title="对局已暂停" />}
        </Button>
        <div id="stage-menu" className="stage-menu" role="menu" aria-label="更多对局工具" hidden={!m.stageMenuOpen}>
          {!m.domestic && (
            <Button action="openChat" role="menuitem" aria-haspopup="dialog">
              <Icon name="chat" /><span>围桌聊聊</span>
              {m.unreadChat > 0 && <span className="menu-badge">{m.unreadChat}</span>}
            </Button>
          )}
          <Button action="openLog" role="menuitem" aria-haspopup="dialog">
            <Icon name="log" /><span>岛屿记事</span>
          </Button>
          {canPause && (
            <Button
              action={paused ? "resumeGame" : "pauseGame"}
              role="menuitem"
              className={`pause-control${paused ? " is-paused" : ""}`}
              aria-label={paused ? "继续对局" : "暂停对局"}
              disabled={m.busy || m.status !== "connected"}
            >
              <Icon name={paused ? "play" : "pause"} />
              <span>{paused ? "继续对局" : "暂停对局"}</span>
            </Button>
          )}
          <Button action="toggleSound" role="menuitem" aria-pressed={!m.soundEnabled}>
            <Icon name={m.soundEnabled ? "volume" : "volumeOff"} /><span>{m.soundEnabled ? "音效：开" : "音效：关"}</span>
          </Button>
          <Button action="openSettings" role="menuitem" aria-haspopup="dialog">
            <Icon name="settings" /><span>对局设置</span>
          </Button>
          <Button action="rules" role="menuitem" aria-haspopup="dialog">
            <Icon name="book" /><span>玩法规则</span>
          </Button>
        </div>
      </div>
    </>
  );
}
export function GameControls({ model: m }: { model: RoomModel }) {
  const s = m.state,
    disabled = m.busy || m.status !== "connected" || s.room?.paused;
  const activeCost = m.inspectedBuild || m.selectedBuild;
  const offerCount = s.offer ? 1 + (s.offer.counters?.length || 0) : 0;
  return (
    <>
      {activeCost && <CostPanel model={m} kind={activeCost} />}
      <section className="build-section" aria-label="建造">
        {(Object.keys(buildNames) as Build[]).map((k) => {
          const info = buildAvailability(s, k);
          const cost = Object.entries(COSTS[k])
            .map(([r, n]) => `${LABELS[r as Resource]} ${n}`)
            .join("，");
          const placing = m.selectedBuild === k;
          const inspecting = m.inspectedBuild === k;
          const active = placing || inspecting;
          return (
            <button
              key={k}
              type="button"
              className={`build-button status-${info.status}${active ? " selected" : ""}${placing ? " placing" : ""}`}
              data-build={k}
              data-status={info.status}
              aria-label={
                placing
                  ? `取消放置${buildNames[k]}`
                  : `建造${buildNames[k]}，${cost}${info.badge ? `，${info.badge}` : ""}`
              }
              aria-pressed={active}
              title={`${buildNames[k]} · ${cost}${info.reason ? `（${info.reason}）` : ""}`}
              aria-description={
                info.reason === "资源不足"
                  ? info.shortageText
                  : info.reason || (info.free ? "本次免费" : "点击建造并查看费用")
              }
            >
              <Icon name={k} />
              <span className="build-name">{buildNames[k]}</span>
              {info.badge && (
                <small className={`build-badge status-${info.status}`}>
                  {info.badge}
                </small>
              )}
            </button>
          );
        })}
      </section>
      <div className="turn-actions">
        <Button action="trade" className="secondary" aria-label="资源交易">
          <Icon name="trade" />
          <span>交易{offerCount ? ` · ${offerCount}` : ""}</span>
        </Button>
        {s.phase === "roll" && m.myTurn ? (
          <Button
            action="roll"
            className="primary"
            disabled={disabled}
            aria-label="掷出骰子"
          >
            <Icon name="dice" />
            <span>掷骰</span>
          </Button>
        ) : (
          <Button
            action="endTurn"
            className="primary"
            disabled={disabled || !m.myTurn || s.phase !== "action"}
          >
            <Icon name="arrow" />
            <span>{s.pairStep === "secondary" ? "结束阶段" : "结束回合"}</span>
          </Button>
        )}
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
  if (state.players.length < 3) parts.push(`还差 ${3 - state.players.length} 人即可开局（当前 ${state.players.length}/3）`);
  if (offline.length) parts.push(`离线：${offline.join("、")}`);
  if (unready.length) parts.push(`未准备：${unready.join("、")}`);
  return parts.join(" · ") || (isHost ? "全部就绪 · 可开始游戏" : "全部就绪 · 等待房主开始");
}

export function Banner({ model: m }: { model: RoomModel }) {
  const s = m.state;
  if (s.phase === "lobby") {
    const blocker = lobbyBlockerSummary(s, m.isHost);
    return (
      <div className="waiting-banner">
        <strong>
          {s.room?.visibility === "private" ? "私密房间" : "公开房间"} · {s.players.length} / 6 人
        </strong>
        <small title={blocker}>{blocker}</small>
      </div>
    );
  }
  if (!s.board) return null;
  const p = s.players[s.turn],
    task = m.task;
  const descriptions: Record<string, string> = {
    "setup-settlement": "放置村庄",
    "setup-road": "铺设起始道路",
    roll: "等待掷骰",
    action: m.selectedBuild
      ? `选择${buildNames[m.selectedBuild]}位置`
      : s.pairStep === "secondary"
        ? "配对建设阶段"
        : "交易 · 建造",
    discard: "等待弃牌",
    robber: "选择强盗地块",
    steal: "选择被抢玩家",
    "road-building": `免费道路 · 还可建 ${s.freeRoads} 条`,
    finished: "对局结束",
  };
  const glyph =
    m.status !== "connected"
      ? "offline"
      : s.room?.paused
        ? "pause"
        : {
            "setup-settlement": "settlement",
            "setup-road": "road",
            roll: "dice",
            action: m.selectedBuild || "trade",
            discard: "cards",
            robber: "shield",
            steal: "cards",
            "road-building": "road",
            finished: "trophy",
          }[s.phase] || "island";
  return (
    <div
      className={`turn-banner ${m.myTurn ? "your-turn" : ""} ${task ? "needs-attention" : ""}`}
      style={playerStyle(p.color)}
    >
      <span className="turn-dot" style={{ background: p.color }} />
      <div className={s.startingPlayer && s.phase.startsWith("setup-") ? "starting-player-copy" : undefined}>
        <strong>
          {s.room?.paused
            ? "对局已暂停"
            : task
              ? task.title
              : s.phase === "finished"
                ? "对局结束"
                : m.myTurn
                  ? "你的回合"
                  : p.name}
        </strong>
        <span
          className={`turn-description ${m.status !== "connected" ? "connection-warning" : ""}`}
        >
          <Icon name={glyph} />
          {m.status !== "connected"
            ? m.statusText
            : s.room?.paused
              ? "电脑与操作已停止"
              : task
                ? "需要处理"
                : descriptions[s.phase] || ""}
        </span>
        {s.startingPlayer && s.phase.startsWith("setup-") && (
          <span className="turn-description starting-player-note">
            先手：{s.players[s.startingPlayer.index].name} · {s.startingPlayer.dice.join("+")}={totalDice(s.startingPlayer.dice)}
            {s.startingPlayer.rounds > 1 ? `（加掷 ${s.startingPlayer.rounds - 1} 轮）` : ""}
          </span>
        )}
      </div>
      <div className="banner-trailing">
        {s.dice && s.phase !== "finished" && (
          <div
            className={`dice-pair${m.diceMotion ? ` dice-${m.diceMotion.phase}` : ""}`}
            data-roll-phase={m.diceMotion?.phase}
            role="img"
            aria-label={`骰子 ${s.dice.join(" 加 ")}，合计 ${totalDice(s.dice)}`}
          >
            {s.dice.map((n, i) => (
              <Die key={i} value={n} />
            ))}
            <b>{totalDice(s.dice)}</b>
          </div>
        )}
        {s.room?.paused && m.isHost ? (
          <Button
            action="resumeGame"
            className="task-shortcut"
            disabled={m.busy || m.status !== "connected"}
          >
            继续对局
          </Button>
        ) : task ? (
          <Button action="focusTask" className="task-shortcut">
            {s.phase === "discard" ? "继续弃牌" : "继续选择"}
          </Button>
        ) : s.phase === "finished" ? (
          <Button action="openResult" className="task-shortcut">
            结算
          </Button>
        ) : null}
      </div>
    </div>
  );
}
const totalDice = (dice: number[]) => dice.reduce((a, b) => a + b, 0);
export function Hand({ model: m }: { model: RoomModel }) {
  if (!m.state.board) return null;
  const me = ownPlayer(m.state);
  const handTotal = total(me.hand);
  const build = m.inspectedBuild || m.selectedBuild;
  const cost = build ? buildAvailability(m.state, build).cost : {};
  const gainItems = !build && m.handGains?.items?.length ? m.handGains.items : [];
  const gainedMap = new Map(gainItems.map((item) => [item.resource, item.count]));
  return (
    <div className="hand-tray" aria-label="你的资源与手牌">
      {gainItems.length > 0 && (
        <div
          className="hand-gain-strip"
          role="status"
          aria-live="polite"
          aria-label={`本次收获 ${gainItems.map((item) => `${LABELS[item.resource]}加${item.count}`).join("，")}`}
          data-roll-id={m.handGains?.id}
        >
          {gainItems.map(({ resource, count }) => (
            <span key={resource} className={`hand-gain-chip ${resource}`}>
              +{shortLabels[resource]}
              <b>{count}</b>
            </span>
          ))}
        </div>
      )}
      <div className="resource-hand">
        {resources.map((r) => (
          <div
            key={r}
            className={`resource-card ${r}${me.hand[r] < (cost[r] || 1) ? " unavailable" : ""}${gainedMap.has(r) ? " gained" : ""}`}
            role="img"
            aria-label={`${LABELS[r]} ${me.hand[r]} 张`}
            title={`${LABELS[r]}：${me.hand[r]} 张，银行剩余 ${m.state.bank[r]} 张`}
          >
            <span className="resource-art">
              <ResourceArt resource={r} />
            </span>
            <strong>{me.hand[r]}</strong>
          </div>
        ))}
        <div
          className={`hand-total${handTotal > 7 ? " over-limit" : ""}`}
          role="status"
          aria-label={`你的资源手牌共 ${handTotal} 张${handTotal > 7 ? "，超过 7 张掷出 7 须弃半" : ""}`}
          title={handTotal > 7 ? `手牌共 ${handTotal} 张 · 超过 7 张掷出 7 须弃半` : `当前资源手牌共 ${handTotal} 张`}
        >
          <Icon name="cards" />
          <strong>{handTotal}</strong>
        </div>
        <Button
          action="openHand"
          className="hand-entry"
          aria-label={`你的手牌，${me.dev.length} 张发展卡`}
        >
          <Icon name="development" />
          <b>{me.dev.length}</b>
        </Button>
      </div>
    </div>
  );
}
function ResourceField({
  resource: r,
  prefix,
  max,
}: {
  resource: Resource;
  prefix: string;
  max: number;
}) {
  return (
    <label className={`resource-input ${r}`} htmlFor={`${prefix}-${r}`}>
      <span>
        <Icon name={r} />
        {LABELS[r]}
      </span>
      <input
        data-persist=""
        id={`${prefix}-${r}`}
        type="number"
        inputMode="numeric"
        min="0"
        max={max}
        defaultValue="0"
        aria-label={`${prefix === "discard" ? "弃掉" : "获取"}${LABELS[r]}数量`}
      />
    </label>
  );
}
export function ActionPanel({ model: m }: { model: RoomModel }) {
  const s = m.state,
    me = ownPlayer(s);
  if (s.room?.paused)
    return (
      <section className="choice-panel">
        <h2>对局已暂停</h2>
        <p>等待房主继续对局。</p>
        {m.isHost && (
          <Button
            action="resumeGame"
            className="primary"
            disabled={m.busy || m.status !== "connected"}
          >
            继续对局
          </Button>
        )}
      </section>
    );
  if (s.phase === "discard" && s.discards[s.me])
    return (
      <section className="choice-panel quantity-choice">
        <h2>弃掉 {s.discards[s.me]} 张资源</h2>
        <form id="discard-form" data-required-count={s.discards[s.me]}>
          <div className="quantity-fields">
            {resources.map((r) => (
              <ResourceField
                key={r}
                resource={r}
                prefix="discard"
                max={me.hand[r]}
              />
            ))}
          </div>
          <div className="decision-submit">
            <output className="quantity-summary" aria-live="polite">
              已选 0 / {s.discards[s.me]} 张
            </output>
            <button className="primary" disabled={m.busy}>
              确认弃牌
            </button>
          </div>
        </form>
        <Button action="closeStagePanel" className="secondary decision-dismiss">暂收看盘面</Button>
      </section>
    );
  if (s.phase === "steal" && m.myTurn)
    return (
      <section className="choice-panel">
        <h2>选择一位对手</h2>
        <p>随机抽取对方的一张资源牌。</p>
        {s.legal.victims.map((id) => (
          <button key={id} className="secondary" data-victim={id}>
            {s.players.find((p) => p.id === id)?.name} <Icon name="arrow" />
          </button>
        ))}
        <Button action="closeStagePanel" className="secondary decision-dismiss">暂收看盘面</Button>
      </section>
    );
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
        {card.type === "plenty" && <p>从银行选择共两张资源。</p>}
        <form
          id="development-form"
          data-required-count={card.type === "plenty" ? "2" : undefined}
        >
          {card.type === "plenty" ? (
            <div className="quantity-fields">
              {resources.map((r) => (
                <ResourceField
                  key={r}
                  resource={r}
                  prefix="plenty"
                  max={s.bank[r]}
                />
              ))}
            </div>
          ) : card.type === "monopoly" ? (
            <>
              <label htmlFor="monopoly-resource">
                收取所有对手的哪种资源？
              </label>
              <select id="monopoly-resource" data-persist="" defaultValue="ore">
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
          <div className="decision-submit">
            {card.type === "plenty" && (
              <output className="quantity-summary" aria-live="polite">
                已选 0 / 2 张
              </output>
            )}
            <button className="primary" disabled={m.busy}>
              打出{DEV_NAMES[card.type]}
            </button>
          </div>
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
      <div className="development-hand">
        {me.dev.length ? (
          me.dev.map((c) => (
            <button
              key={c.id}
              data-card={c.id}
              disabled={
                m.busy ||
                s.room?.paused ||
                !m.myTurn ||
                !["roll", "action"].includes(s.phase) ||
                s.playedDev ||
                c.type === "victory" ||
                c.bought >= s.turnNo
              }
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
      <p className="small muted">资源 {total(me.hand)} 张 · 胜利点卡私下计分</p>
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
    </>
  );
}
export function ChatPanel({ model: m }: { model: RoomModel }) {
  return (
    <section className="chat-section">
      <div
        id="chat-messages"
        className="chat-log"
        role="log"
        aria-label="聊天记录"
      >
        {m.state.chat.length ? (
          m.state.chat.map((c) => (
            <p key={c.id} data-message-id={c.id} className="chat-bubble">
              <strong>{c.name}</strong>
              <span>{c.text}</span>
              <button
                type="button"
                className="chat-report"
                data-report-message={c.id}
                aria-label={`举报 ${c.name} 的消息`}
                title="举报消息"
              >
                <Icon name="flag" />
              </button>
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
          id="chat-message"
          data-persist=""
          maxLength={200}
          placeholder="说点什么…"
          aria-label="聊天消息"
        />
        <button
          className="square"
          aria-label="发送消息"
          disabled={m.chatBusy || m.status !== "connected"}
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
}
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
        s.phase !== "finished" && (
          <Button
            action={s.room?.paused ? "resumeGame" : "pauseGame"}
            className="secondary"
            disabled={m.busy || m.status !== "connected"}
          >
            {s.room?.paused ? "继续对局" : "暂停对局"}
          </Button>
        )}
      {m.isHost &&
        s.phase !== "lobby" &&
        !s.room?.practice &&
        s.players.some((p) => p.id !== s.me && !p.bot && p.online) && (
          <Button
            action="transferMenu"
            className="text-button"
            disabled={m.busy}
          >
            转交房主
          </Button>
        )}
      <Button action="leaveRoom" className="text-button" disabled={m.busy}>
        <Icon name="exit" />退出房间
      </Button>
      {m.isHost && (
        <Button
          action="dissolve"
          className="danger-button"
          disabled={m.busy || m.status !== "connected"}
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
          disabled={Boolean(tradeBlocked) || m.busy || m.status !== "connected"}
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
function SoundPreference({ enabled }: { enabled: boolean }) {
  return (
    <label>
      <input id="sound-enabled" type="checkbox" defaultChecked={enabled} />
      <Icon name="volume" />
      局内提示音
    </label>
  );
}
export function StageContent({ model: m }: { model: RoomModel }) {
  const s = m.state;
  if (m.stagePanel === "chat" && !m.domestic) return <ChatPanel model={m} />;
  if (m.stagePanel === "players")
    return s.phase === "lobby" ? (
      <>
        <p className="rules-summary">
          {s.players.length} / 6 人 · 电脑与真人均计入开局人数
        </p>
        <PlayerList model={m} />
      </>
    ) : (
      <PlayerDetail model={m} />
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
        <fieldset className="action-preferences">
          <legend>音效</legend>
          <SoundPreference enabled={m.soundEnabled} />
        </fieldset>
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
          <SoundPreference enabled={m.soundEnabled} />
          <label>
            <input
              id="auto-follow"
              type="checkbox"
              defaultChecked={m.autoFollow}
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
          <details className="preference-help">
            <summary>镜头说明</summary>
            <p>
              拖动或缩放后，点「跟随」恢复。选择落点、输入或打开面板时保持视角。提示随地图位置显示；完整行动可在记录查看。
            </p>
          </details>
        </fieldset>
        <div className="settings-grid">
          {[
            ["zoom", "zoomIn", "放大"],
            ["minus", "zoomOut", "缩小"],
            ["reset", "reset", "复位"],
            ["", "toggleFlat", m.flat ? "3D 三维棋盘" : "2D 二维棋盘"],
            ["book", "rules", "玩法规则"],
            ["link", "invite", "邀请朋友"],
          ].map(([glyph, action, label]) => (
            <Button
              key={action}
              action={action}
              aria-label={
                action === "toggleFlat"
                  ? m.flat
                    ? "切换三维棋盘"
                    : "切换二维棋盘"
                  : undefined
              }
            >
              {glyph && <Icon name={glyph} />} {label}
            </Button>
          ))}
        </div>
        {!m.domestic && (
          <Button action="report" className="text-button">
            <Icon name="shield" />
            隐私 / 举报
          </Button>
        )}
        <RoomNavigation model={m} />
      </>
    );
  if (m.stagePanel === "hand") return <DevelopmentPanel model={m} />;
  if (m.stagePanel === "port") return <PortDetail model={m} />;
  if (m.stagePanel === "result") return <ResultPanel model={m} />;
  return (
    <section id="decision-panel" tabIndex={-1} aria-label="当前操作">
      <ActionPanel model={m} />
    </section>
  );
}


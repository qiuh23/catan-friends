import { createRoot } from "react-dom/client";
import { createPortal, flushSync } from "react-dom";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { COSTS } from "../../shared/game.js";
import { retentionRules } from "../room-ui.js";
import { isPlayableTurn } from "../sound-cues.js";
import { LABELS } from "../../shared/board.js";
import { Icon, Button, LobbyReturnChip, SoundToggle } from "./primitives";
import {
  HomeDock,
  EntryDialogs,
  OptionsFields,
  LobbyControls,
} from "./entry";
import { StageTools, PlayerOrbit, GameControls, Banner, Hand, StageContent, ChatPanel } from "./table";
import { QualityChoice } from "./quality";
import { DOMESTIC } from "../site-config.js";
import type { UIModel, RoomModel, Resource, Build } from "./types";

let snapshot: UIModel;
let commitCount = 0;
export function getUICommitCount() {
  return commitCount;
}
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
function Interface() {
  const m = useSyncExternalStore(subscribe, () => snapshot),
    room = m as RoomModel,
    s = m.state;
  useLayoutEffect(() => { commitCount++; });
  const editionLabel = m.deploymentStatus === "checking" ? "正在连接服务器" : m.backendId === "local" ? "本地" : m.domestic ? "国内站" : "海外站";
  const activeTurn = m.status === "connected" && isPlayableTurn(s);
  const chatSelf = !DOMESTIC && !m.domestic && m.chatOpen && s?.players.find((p) => p.id === s.me);
  return (
    <>
      <header className="topbar" hidden={Boolean(s)}>
        {!s && (
          <>
            <div className="topbar-left">
              <LobbyReturnChip lobbyURL={m.lobbyURL} inRoom={Boolean(m.code)} />
              <a className="brand" data-home-link="" href="/" aria-label="卡坦岛好友桌首页">
                <span className="brand-mark"><Icon name="island" /></span>
                <span>卡坦岛 <small className="entry-server">{editionLabel}</small></span>
              </a>
            </div>
            <nav>
              <SoundToggle enabled={m.soundEnabled} />
              <Button action="openQuality" aria-label="画质设置" title="画质设置">
                <Icon name="settings" />
              </Button>
              <Button action="rules" aria-label="玩法规则" title="玩法规则">
                <Icon name="book" />
              </Button>
              {!DOMESTIC && !m.domestic && (
                <Button action="report" aria-label="隐私 / 举报" title="隐私 / 举报">
                  <Icon name="shield" />
                </Button>
              )}
            </nav>
          </>
        )}
      </header>
      <main
        id="table"
        className={`table ${s ? "in-room playing" : "home"} ${s?.phase === "lobby" ? "waiting" : ""} ${m.task ? "has-required-task" : ""} ${m.panel ? "has-open-panel" : ""} ${m.placingMode ? "is-placing" : ""} ${m.isPanning ? "is-panning" : ""}`}
      >
        <aside id="left-panel" />
        <section className="board-area" aria-label="游戏棋盘">
          <div
            id="board"
            aria-busy={m.busy || (Boolean(m.code) && m.status !== "connected")}
          />
          <div id="fx-layer" className="fx-layer" aria-hidden="true" />
          <div className="board-top" id="turn-banner" aria-live="polite">
            {s && <Banner model={room} />}
          </div>
          <section id="action-feedback" aria-label="公开行动反馈" hidden>
            <p
              id="action-feedback-text"
              role="status"
              aria-live="polite"
              aria-atomic="true"
            />
          </section>
          <section id="action-summary" className="action-summary" aria-label="行动摘要" hidden>
            <p id="action-summary-text" role="status" aria-live="polite" aria-atomic="true" />
          </section>
          <div className="board-controls">
            {m.code && (
              <Button action="reset" className="square" aria-label="复位视角">
                <Icon name="reset" />
              </Button>
            )}
            <button
              className="square"
              id="flat-toggle"
              type="button"
              aria-label={m.flat ? "切换三维棋盘" : "切换二维棋盘"}
            >
              {m.flat ? "3D" : "2D"}
            </button>
          </div>
          <div id="tile-hint" className="tile-hint">
            拖动旋转 · 双指或滚轮缩放
          </div>
          <div id="island-caption">
            {!s?.board && (
              <>
                <strong>卡坦岛</strong>
                <span>从一座村庄开始</span>
              </>
            )}
          </div>
          <svg
            id="action-feedback-leader"
            aria-hidden="true"
            {...{ hidden: "" }}
          >
            <defs>
              <mask id="feedback-line-mask" maskUnits="userSpaceOnUse">
                <rect width="100%" height="100%" fill="white" />
                <g id="feedback-line-cutouts" />
              </mask>
            </defs>
            <path mask="url(#feedback-line-mask)" />
          </svg>
        </section>
        <nav id="stage-tools" aria-label="对局工具">
          {s && <StageTools model={room} />}
        </nav>
        {s?.board && <PlayerOrbit model={room} />}
        <div className="stage-bottom">
          <div id="hand">{s && <Hand model={room} />}</div>
          <section
            id="play-dock"
            className={activeTurn ? `your-turn${m.turnPulse ? " turn-pulse" : ""}` : undefined}
            aria-label="建设与回合操作"
          >
            {s &&
              (s.phase === "lobby" ? (
                <LobbyControls model={room} />
              ) : (
                s.board && <GameControls model={room} />
              ))}
          </section>
        </div>
        <aside id="right-panel" />
        <section id="home-welcome" aria-label="欢迎来到卡坦岛">
          <h1>开拓这座岛</h1>
        </section>
        <HomeDock model={m} />
        <div id="home-safe-area" aria-hidden="true" />
      </main>
      {!DOMESTIC && !m.domestic && s && m.chatOpen && createPortal(
        <ChatPanel messages={s.chat} canSend={!m.chatBusy && m.status === "connected"}
          selfName={chatSelf ? chatSelf.name : ""} canRename={s.phase !== "lobby" && Boolean(chatSelf && !chatSelf.bot)}
          renameRemaining={s.renameRemaining ?? 0} />,
        document.body,
        `${m.code}:${s.me}`
      )}
      <section id="quality-hint" className="quality-hint" aria-label="画质建议" hidden={!m.qualityHint}>
        <span role="status">画面卡顿，切换省电？</span>
        <Button action="lowerQuality">降低</Button>
        <Button action="keepQuality">保持</Button>
        <Button action="dismissQualityHint" className="square" aria-label="关闭画质建议"><Icon name="close" /></Button>
      </section>
      <dialog id="quality-dialog" closedby="any" aria-labelledby="quality-dialog-title">
        <div className="dialog-heading">
          <h2 id="quality-dialog-title">画质设置</h2>
          <Button action="closeQuality" className="square" aria-label="关闭画质设置"><Icon name="close" /></Button>
        </div>
        <QualityChoice model={m} />
      </dialog>
      <dialog id="stage-dialog" aria-labelledby="stage-dialog-title">
        <div className="dialog-heading">
          <h2 id="stage-dialog-title">{m.stageTitle}</h2>
          <Button
            action="closeStagePanel"
            className="square"
            aria-label={m.workspace.kind === "mandatoryTask" ? "暂收看盘面" : "关闭面板"}
            disabled={Boolean(m.bankProgress)}
          >
            <Icon name="close" />
          </Button>
        </div>
        <p id="stage-feedback" role="status" aria-live="polite" />
        <div id="stage-dialog-content">
          {s && m.stagePanel && <StageContent model={room} />}
        </div>
      </dialog>
      <dialog id="room-dialog" closedby="any" aria-labelledby="room-dialog-title">
        <div className="dialog-heading">
          <h2 id="room-dialog-title">{m.confirmation?.title}</h2>
          <Button
            action="cancelRoomDialog"
            className="square"
            aria-label="关闭房间确认"
          >
            <Icon name="close" />
          </Button>
        </div>
        <div id="room-dialog-copy">
          <p>{m.confirmation?.description}</p>
          {m.confirmation?.chooseTransfer && s && (
            <>
              <label htmlFor="transfer-choice">选择在线玩家</label>
              <select id="transfer-choice">
                {s.players
                  .filter((p) => p.id !== s.me && !p.bot && p.online)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </>
          )}
        </div>
        <div className="dialog-actions">
          <Button action="cancelRoomDialog" className="secondary">
            取消
          </Button>
          <Button
            action="confirmRoomDialog"
            className="primary"
            disabled={m.busy}
          >
            {m.confirmation?.confirmText || "确认"}
          </Button>
        </div>
      </dialog>
      <div id="toast" popover="manual" role="status" aria-live="polite" aria-atomic="true" />
      <dialog id="rules-dialog" aria-labelledby="rules-title" closedby="any">
        <div className="dialog-heading">
          <h2 id="rules-title">玩法规则</h2>
          <Button
            action="closeRules"
            className="square"
            aria-label="关闭玩法规则"
          >
            <Icon name="close" />
          </Button>
        </div>
        <Rules domestic={m.domestic} />
      </dialog>
      {!DOMESTIC && !m.domestic && (
        <dialog id="report-dialog" closedby="any" aria-labelledby="report-title">
          <div className="dialog-heading">
            <h2 id="report-title">隐私 / 举报</h2>
            <Button
              action="closeReport"
              className="square"
              aria-label="关闭举报说明"
            >
              <Icon name="close" />
            </Button>
          </div>
          <div id="report-copy">
            <Report model={m} />
          </div>
        </dialog>
      )}
      <dialog id="practice-dialog" closedby="any" aria-labelledby="practice-title">
        <div className="dialog-heading">
          <h2 id="practice-title">单人练习</h2>
          <Button
            action="closePractice"
            className="square"
            aria-label="关闭练习设置"
          >
            <Icon name="close" />
          </Button>
        </div>
        <form id="practice-form">
          <div id="practice-options">
            <OptionsFields
              prefix="practice"
              turnSeconds={0}
              options={m.practiceOptions}
              count={m.practiceCount}
            />
          </div>
          <div
            id="practice-seats"
            className="practice-seats"
            aria-live="polite"
          >
            <span>
              <Icon name="users" />你 <b>1</b>
            </span>
            <span aria-hidden="true">+</span>
            <span>
              <Icon name="bot" />
              电脑 <b>{m.practiceCount - 1}</b>
            </span>
          </div>
          <p id="practice-feedback" role="alert" />
          <button
            id="practice-start"
            type="submit"
            className="primary"
            disabled={m.busy || m.deploymentStatus !== "ready"}
          >
            <Icon name="bot" />
            开始游戏
          </button>
        </form>
      </dialog>
      <EntryDialogs model={m} />
      <dialog id="copy-dialog" aria-labelledby="copy-title" closedby="any">
        <div className="dialog-heading">
          <h2 id="copy-title">{m.manualCopy?.title}</h2>
          <Button action="closeCopy" className="square" aria-label="关闭手动复制">×</Button>
        </div>
        <p id="copy-description">{m.manualCopy?.description}</p>
        <input
          id="copy-manual-value"
          aria-label={m.manualCopy?.title}
          aria-describedby="copy-description"
          value={m.manualCopy?.value || ""}
          readOnly
        />
        <Button action="closeCopy" className="primary">完成</Button>
      </dialog>
    </>
  );
}
function Rules({ domestic }: { domestic: boolean }) {
  return (
    <div className="rules-copy">
      <p>
        经典基础版为 3–4 人；5–6 人扩充采用大岛屿与 2025
        配对回合。基础版默认达到 <strong>10 个胜利点</strong>
        获胜。可选拓展在建房时选择，开局前由房主调整，规则对所有人公开。
      </p>
      <h3>地图和牌库</h3>
      <p><strong>基础版</strong>有 19 个地块、9 个港口，银行每种资源各 19 张。25 张发展卡中有 14 张骑士、5 张胜利点、2 张道路建设、2 张丰收、2 张垄断。</p>
      <p><strong>5–6 人扩充</strong>有 30 个地块、11 个港口，银行每种资源各 24 张。34 张发展卡中有 20 张骑士、5 张胜利点、3 张道路建设、3 张丰收、3 张垄断。</p>
      <p>单人练习可选 3–6 人总人数，系统自动用电脑玩家补齐空位。</p>
      <h3>先为自己找个好位置</h3>
      <p>
        开局自动为每位玩家掷双骰，点数最高者先手；最高同分者继续加掷。
        从先手开始，每人放置两座村庄与两条道路：第一轮按座次顺序放置，第二轮反向放置。放置结束后仍由先手开始正式回合。第二座村庄会收取相邻地块各
        1 张资源（沙漠除外）。开局的道路必须连接刚放置的村庄。
      </p>
      <p>
        每人最多同时拥有 15 条道路、5 座村庄、4 座城市。村庄之间至少隔一个空交叉点。开局后，新村庄还要连接自己的道路。
        新道路须连接自己的建筑或路网，不能穿过对手的建筑。城市由自己的村庄升级，升级后村庄棋子收回。
      </p>
      <h3>掷骰、收获、交易、建造</h3>
      <p>
        掷出两枚骰子，数字对应的地块向相邻村庄生产 1 张资源，向城市生产 2
        张。所有玩家都可能收获。随后可多次交易、建造或购买发展卡，完成后结束回合。
      </p>
      <p>银行库存不足时按资源分别结算。若该资源只有一位玩家应得，剩余库存全部给他。若同一次掷骰有多位玩家应得且不够全部发放，本次所有人都拿不到该资源，其他资源照常结算。</p>
      <div className="rules-costs">
        {Object.entries(COSTS).map(([k, c]) => (
          <div key={k}>
            <Icon name={k} />
            <b>
              {
                {
                  road: "道路",
                  settlement: "村庄",
                  city: "城市",
                  development: "发展卡",
                }[k as Build]
              }
            </b>
            {Object.entries(c).map(([r, n]) => (
              <span
                key={r}
                className={`mini-resource ${r}`}
                title={`${LABELS[r as Resource]} ${n}`}
              >
                <Icon name={r} />
                {n}
              </span>
            ))}
          </div>
        ))}
      </div>
      <h3>强盗与七点</h3>
      <p>
        掷出 7 时不生产资源。手牌超过 7
        张资源的玩家须弃掉一半（向下取整）。全部弃完后，当前玩家将强盗移到另一格。强盗所在格停止生产。
        只能选择在新地块相邻交叉点有建筑且至少有 1 张资源牌的对手，随机抽取其 1 张资源牌。没有合法目标就直接继续。
      </p>
      <h3>把资源换成机会</h3>
      <p>
        主玩家在行动阶段可发起报价，双方交换的资源不能重叠，给出和索取都至少 1 张。其他人可以接受、拒绝或还价。拒绝后不能直接接受原报价，但可以重新还价。
        发起人可以接受还价、拒绝还价、修改或撤销报价。报价和还价时检查自己给出的资源，成交时再核对双方库存，任一方不足就不能成交。成交或结束回合会取消未决报价和还价。
      </p>
      <p>
        银行默认 4:1。港口任一端有自己的村庄或城市即可使用，普通港口 3:1，对应专属港口 2:1。每次用同种资源换取银行有库存的另一种资源 1 张。
      </p>
      <h3>发展卡与额外得分</h3>
      <p>
        每回合最多使用一张非胜利点发展卡，当回合购买的不能使用。骑士移动强盗；道路建设免费建造最多两条路；丰收从银行取两张资源；垄断收取所有对手的一种资源。胜利点卡私下自动计分。
        以前回合购买的发展卡也可以在掷骰前打出。此时使用骑士或道路建设，处理完强盗或免费铺路后会回到掷骰前，仍须掷骰。
      </p>
      <p>
        村庄 1 分，城市 2 分。最长道路至少 5 段、最大骑士军队至少 3 张，各值 2
        分。对手建筑会截断道路。最长道路、最大军队和卡坦港口并列第一时，原持有者若也在并列者中则保留，否则无人持有。
      </p>
      <p>
        只检查当前行动玩家是否获胜，开局布置期间不判胜。其他玩家即使因奖项转移达到目标分，也要等到自己行动时仍达标才能获胜。
      </p>
      <h3>可选拓展（2025 规则）</h3>
      <p>
        <strong>友善强盗：</strong>公开分不超过 2
        分的玩家受到保护，只看公开胜利点，不计隐藏胜利点卡。不能将强盗移到其建筑相邻地块或抢夺该玩家。没有安全地块时退回沙漠，也可留在当前沙漠。掷出 7 仍正常弃牌。
      </p>
      <p>
        <strong>卡坦港口：</strong>港口村庄计 1 港口分、城市计 2 分，首达 3
        港口分取得 2 胜利分奖励，严格超过现持有者时转交。启用后目标为 11
        胜利分。两项变体均兼容 3–6
        人，按开局实际入座人数自动匹配基础版或人数扩充，之后冻结至本局结束。
      </p>
      <h3>5–6 人扩充 · 2025 配对回合</h3>
      <p>
        每个常规回合由主玩家掷骰并行动，之后由相隔三个座位的配对玩家进行建设阶段：可建造、买与用发展卡、银行及港口交易，不掷骰也不与玩家交易。然后主玩家顺时针轮换。配对玩家也可在自己的建设阶段达到目标分获胜。
      </p>
      <h3>计时与断线保护</h3>
      <p>
        多人房默认 120 秒，练习默认不限时。房主可在开局前选不限时、60、90、120 或 180 秒。掷骰、行动和配对建设按所选时限分别计时。
        开局放村庄、铺路每步最多 60 秒，弃牌、移动强盗、抢夺每步最多 45 秒。
      </p>
      <p>
        限时到点后系统会代放合法棋子、掷骰、按规定弃牌、移动强盗或抢夺。行动和配对建设超时则撤销报价并结束该阶段。
        轮到你时断线，当前步骤累计冻结最多 30 秒，掷骰与行动共用这 30 秒，多人弃牌时各自计时。限时房保护结束后继续倒计时，重连时若剩余不足 10 秒，每步可补至 10 秒一次。
        不限时房不会自动代打，保护结束后房主可选择「代为执行默认动作」或「暂停等待」。
      </p>
      <h3>暂离与保留</h3>
      <p>
        房主暂停后，对局操作、电脑、回合倒计时和断线保护同时冻结{!DOMESTIC && !domestic && "，聊天仍可用"}。恢复后从剩余时间继续。
        {retentionRules}暂停期间房主重连不延长时限。练习房暂停也不延长时限。
        返回游戏大厅保留座位和本机恢复凭据。只有等待开局的非房主点「退出房间」才会释放席位。房主可单独确认解散房间。
      </p>
    </div>
  );
}
function Report({ model: m }: { model: UIModel }) {
  const info = m.reportInfo;
  if (!info) return <p>正在读取本站配置…</p>;
  if (info.failed) return <p>暂时无法读取举报联系方式，请稍后重新打开。</p>;
  const subject = `卡坦岛举报 · ${m.backendId} · ${m.code ? m.publicCode : "首页"}`,
    body = `线路：${location.origin}\n房间：${m.code ? m.publicCode : "无"}\n${m.reportContext}\n举报原因：\n\n请勿提供恢复凭据、完整手牌或证件。`;
  return (
    <>
      <p>
        举报聊天、昵称或房间问题，可提供线路、房间码、发送者、时间和原因。站长人工核实后可隐藏消息、重置昵称、限制该游戏身份或关闭房间。
      </p>
      {m.reportContext && <p className="report-context">{m.reportContext}</p>}
      <p>
        {info.contact ? (
          <>
            举报邮箱：
            <a
              id="report-mail"
              href={`mailto:${info.contact}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}
            >
              {info.contact} · 用邮件举报
            </a>
          </>
        ) : (
          "本站举报联系方式待配置，邮件举报暂不可用。"
        )}
      </p>
      <p className="small muted">
        点击邮箱会打开邮件编辑器，由你确认发送。请勿附恢复凭据、完整手牌或证件。
      </p>
      <p>
        普通聊天仅保留本房间最近 {Number(info.chatLimit) || 100} 条，最长{" "}
        {Number(info.chatDays) || 7} 天，关闭房间后清理。
        {info.retentionDays
          ? `必要处置记录按当前配置保留 ${Number(info.retentionDays)} 天；人工保全项至明确解除。`
          : "处置记录留存期限待配置。"}
        {info.adminReady
          ? "站长处置接口已配置；具体举报由人工核实。"
          : "站长处置接口尚未启用。"}
      </p>
      <p className="small muted">
        以上是当前运行配置，适用备案、留存及处置要求仍需运营者核实。
      </p>
    </>
  );
}
let root: ReturnType<typeof createRoot> | undefined;
/** Commit synchronously before the retained scene and modal adapters measure DOM.
 * This tree is never keyed by server revision: scene, fields and focus stay alive. */
export function renderUI(model: UIModel) {
  flushSync(() => {
    snapshot = model;
    if (!root) {
      root = createRoot(document.getElementById("app")!);
      root.render(<Interface />);
    } else {
      listeners.forEach((fn) => fn());
    }
  });
}

import type { ReactNode } from "react";
import { RESOURCES, LABELS, total } from "../../shared/board.js";
import { afford, tradeRatio } from "../../shared/game.js";
import {
  buildNames,
  shortResourceNames,
  tradeRestriction,
} from "../commerce.js";
import { Button, Icon, ResourceArt, playerStyle } from "./primitives";
import { ownPlayer } from "./types";
import type { Bundle, GameView, Resource, RoomModel } from "./types";

const resources = RESOURCES as Resource[];
const labels = LABELS as Record<Resource, string>;
const shortLabels = shortResourceNames as Record<Resource, string>;
type TradeSide = "give" | "want";
type Amounts = Partial<Bundle>;

function ResourceBundle({ cards }: { cards: Amounts }) {
  const present = resources.filter((resource) => (cards[resource] || 0) > 0);
  return present.length ? (
    present.map((resource) => (
      <span
        key={resource}
        className={`exchange-resource ${resource}`}
        aria-label={`${labels[resource]} ${cards[resource]} 张`}
      >
        <ResourceArt resource={resource} />
        <b>{cards[resource]}</b>
        <span className="resource-label">{labels[resource]}</span>
      </span>
    ))
  ) : (
    <span className="empty-resource">选资源</span>
  );
}

/** Quantities remain visible even when the surrounding picker already names
 * both sides. The accessible labels always describe the player's perspective. */
function ExchangePreview({
  give,
  want,
  headings = false,
}: {
  give: Amounts;
  want: Amounts;
  headings?: boolean;
}) {
  return (
    <div className="exchange-preview" aria-label="交换预览">
      <div aria-label="你付出">
        {headings && <small>你付出</small>}
        <ResourceBundle cards={give} />
      </div>
      <span aria-hidden="true">→</span>
      <div aria-label="你获得">
        {headings && <small>你获得</small>}
        <ResourceBundle cards={want} />
      </div>
    </div>
  );
}

const tradeViews = [["players", "跟朋友换"], ["bank", "跟银行换"]] as const;

function ResourcePicker({
  side,
  values,
  opposite,
  state,
  disabled,
  prefix = "",
}: {
  side: TradeSide;
  values: Bundle;
  opposite: Bundle;
  state: GameView;
  disabled: boolean;
  prefix?: "" | "counter-";
}) {
  const me = ownPlayer(state),
    direction = side === "give" ? "付出" : "获得";
  return (
    <div className="exchange-resources">
      {resources.map((resource) => {
        const maximum =
          side === "give"
            ? me.hand[resource]
            : state.profile?.resourceCount || 19;
        const count = values[resource],
          blocked = disabled || opposite[resource] > 0 || count >= maximum;
        const holding = `持有 ${me.hand[resource]} 张${labels[resource]}`;
        return (
          <div
            key={resource}
            className={`exchange-card ${resource}${count ? " chosen" : ""}`}
          >
            <button
              type="button"
              className="resource-pick"
              data-resource={resource}
              data-side={side}
              data-draft-prefix={prefix || undefined}
              data-delta="1"
              aria-label={`增加${direction}${labels[resource]}`}
              title={side === "give" ? holding : `选择获得${labels[resource]}`}
              disabled={blocked}
            >
              <ResourceArt resource={resource} />
              <span className="resource-label">{labels[resource]}</span>
              <span className="pick-plus-hint" aria-hidden="true">+</span>
            </button>
            <div className="exchange-stepper">
              <button
                type="button"
                data-resource={resource}
                data-side={side}
                data-draft-prefix={prefix || undefined}
                data-delta="-1"
                aria-label={`减少${direction}${labels[resource]}`}
                disabled={disabled || !count}
              >
                −
              </button>
              <output aria-label={`${labels[resource]}已选 ${count}`}>
                {count}
              </output>
              <button
                type="button"
                data-resource={resource}
                data-side={side}
                data-draft-prefix={prefix || undefined}
                data-delta="1"
                aria-label={`增加${direction}${labels[resource]}`}
                disabled={blocked}
              >
                +
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function bankResource(
  value: string | boolean | undefined,
  fallback: Resource,
): Resource {
  return typeof value === "string" && resources.includes(value as Resource)
    ? (value as Resource)
    : fallback;
}

function BankPicker({
  side,
  selected,
  disabled,
  opposite,
  state,
}: {
  side: TradeSide;
  selected: Resource;
  disabled: boolean;
  opposite: Resource;
  state: GameView;
}) {
  const me = ownPlayer(state);
  return (
    <div className={`exchange-resources bank-choices bank-${side}`}>
      {resources.map((resource) => {
        const count =
          side === "give" ? me.hand[resource] : state.bank[resource];
        const ratio = side === "give" ? tradeRatio(state, state.me, resource) : 0;
        const canExchange = side === "give" ? count >= ratio : count > 0 && resource !== opposite;
        const stock =
          side === "give"
            ? `持有 ${count} 张${labels[resource]}，当前汇率 ${ratio}:1${canExchange ? "，可兑换" : "，不足"}`
            : `银行库存 ${count} 张${labels[resource]}`;
        return (
          <button
            key={resource}
            type="button"
            className={`exchange-card ${resource}${selected === resource ? " chosen" : ""}${canExchange ? " can-exchange" : " insufficient"}`}
            data-bank-side={side} disabled={disabled}
            data-resource={resource}
            aria-pressed={selected === resource}
            aria-label={`${side === "give" ? "付出" : "获得"}${labels[resource]}，${stock}`}
            title={stock}
          >
            <ResourceArt resource={resource} />
            <span className="resource-label">{shortLabels[resource]}</span>
            {side === "give" ? (
              <span className="bank-card-meta">
                <b>{count}</b>
                <em className={`bank-rate${ratio < 4 ? " port-rate" : ""}`}>
                  {ratio}:1
                </em>
              </span>
            ) : (
              <small aria-label={stock}>
                {count ? `余 ${count}` : "缺货"}
              </small>
            )}
          </button>
        );
      })}
    </div>
  );
}

function readBundleDraft(
  draft: Map<string, string | boolean>,
  hand: Bundle,
  prefix: "" | "counter-" = "",
): { give: Bundle; want: Bundle } {
  const give = Object.fromEntries(
    resources.map((resource) => [
      resource,
      Math.min(hand[resource], Number(draft.get(`${prefix}give-${resource}`)) || 0),
    ]),
  ) as Bundle;
  const want = Object.fromEntries(
    resources.map((resource) => [
      resource,
      give[resource] ? 0 : Number(draft.get(`${prefix}want-${resource}`)) || 0,
    ]),
  ) as Bundle;
  return { give, want };
}

function HandPreview({hand, give, want}: {hand: Bundle; give: Bundle; want: Bundle}) {
  const changes = resources.flatMap(r => {
    const after = hand[r] - (give[r] || 0) + (want[r] || 0);
    return after === hand[r] ? [] : [`${shortLabels[r]} ${hand[r]}→${after}`];
  });
  return <p className="trade-preview">成交后手牌预览 · {changes.join(" · ")}</p>;
}

function ConfirmTrade({offerId, counterId, disabled}: {offerId: string; counterId?: string; disabled: boolean}) {
  return (
    <div className="confirm-trade">
      <strong>确认按此成交？</strong>
      <Button action="confirmAcceptTrade" data-offer-id={offerId} data-counter-id={counterId}
        className="primary" disabled={disabled}>确认成交</Button>
      <Button action="cancelAcceptTrade" className="secondary">取消</Button>
    </div>
  );
}

function RateStrip({state, disabled}: {state: GameView; disabled: boolean}) {
  const rates = resources.map(resource => ({resource, ratio: tradeRatio(state, state.me, resource)}));
  const hasPort = rates.some(rate => rate.ratio < 4);
  return (
    <div className="rate-strip" aria-label="你的港口与汇率">
      <strong>{hasPort ? "你的港口与汇率" : "默认银行 4:1"}</strong>
      {rates.filter(rate => !hasPort || rate.ratio < 4).map(({resource, ratio}) => (
        <Button key={resource} data-rate-resource={resource} disabled={disabled} className={resource}
          title={`选择付出${labels[resource]}`}>
          <Icon name={resource} />{shortLabels[resource]}
          {ratio < 4 && (ratio === 2 ? " 2:1 专属" : " 3:1 普通")}
        </Button>
      ))}
    </div>
  );
}

export function TradePanel({ model }: { model: RoomModel }) {
  const { state, draft, bankProgress, pendingBuildIntent } = model,
    me = ownPlayer(state);
  const secondary = state.pairStep === "secondary";
  const view = secondary ? "bank" : model.tradeView;
  const offline = !model.canSubmit;
  const { give, want } = readBundleDraft(draft, me.hand, "");
  const { give: counterGive, want: counterWant } = readBundleDraft(draft, me.hand, "counter-");
  let body: ReactNode;
  if (view === "bank") {
    const from = bankResource(draft.get("bank-give"), "wood"),
      to = bankResource(draft.get("bank-want"), "ore");
    const ratio = tradeRatio(state, state.me, from);
    const maxRepeats = from !== to ? Math.min(Math.floor(me.hand[from] / ratio), state.bank[to]) : 0;
    const repeatCount = bankProgress?.total ?? Math.max(1, Math.min(maxRepeats, Number(draft.get("bank-count")) || 1));
    const repeats = Array.from({ length: Math.min(maxRepeats, 5) }, (_, i) => i + 1);
    if (maxRepeats > 5) repeats.push(maxRepeats);
    const reason =
      tradeRestriction(state) ||
      (from === to
        ? "选择两种不同资源"
        : me.hand[from] < ratio
          ? `还差 ${ratio - me.hand[from]} 张${labels[from]}（需 ${ratio}:1）`
          : !state.bank[to]
            ? "银行暂时缺货"
            : "");
    body = (
      <>
        <RateStrip state={state} disabled={offline} />
        <div className="exchange-body">
          <h3>
            你付出{" "}
            <small className="rate-source">
              <Icon name={ratio === 4 ? "trade" : "harbor"} />
              {ratio === 4 ? "银行" : ratio === 3 ? "普通港" : "专属港"} {ratio}
              :1
            </small>
          </h3>
          <BankPicker disabled={offline} side="give" selected={from} opposite={to} state={state} />
          <h3>你获得</h3>
          <BankPicker disabled={offline} side="want" selected={to} opposite={from} state={state} />
        </div>
        <div className={`exchange-footer ${reason || offline ? "trade-unavailable" : "trade-ready"}`}>
          {!bankProgress && maxRepeats >= 2 && !reason && (
            <div className="bank-repeat-bar" role="group" aria-label="兑换次数">
              <span>次数：</span>
              {repeats.map(n => (
                <Button key={n} data-bank-count={n} aria-pressed={repeatCount === n} disabled={offline}>×{n}</Button>
              ))}
            </div>
          )}
          <ExchangePreview give={{ [from]: ratio * repeatCount }} want={{ [to]: repeatCount }} />
          {bankProgress ? (
            <p className="exchange-reason" role="status">正在兑换 {bankProgress.done}/{bankProgress.total}…</p>
          ) : reason ? (
            <p className="exchange-reason" role="status">{reason}</p>
          ) : repeatCount > 1 && <p className="exchange-reason">将分 {repeatCount} 笔依次提交</p>}
          <Button
            className="primary"
            action="exchangeBank"
            disabled={Boolean(reason) || offline}
          >
            兑换 {repeatCount} 张{labels[to]}
          </Button>
        </div>
      </>
    );
  } else {
    const restriction = tradeRestriction(state, true),
      offer = state.offer,
      isMine = offer?.from === state.me;
    const counters = offer?.counters || [];
    const declinedBy = offer?.declinedBy || [];
    const iDeclined = Boolean(offer && !isMine && declinedBy.includes(state.me));
    const myCounter = offer && !isMine ? counters.find((c) => c.from === state.me) || null : null;
    const canCompose =
      state.players[state.turn]?.id === state.me && !restriction;
    const editingCounter = offer && !isMine && model.counterOfferId === offer.id;
    if (canCompose && (!offer || (isMine && model.tradeComposing))) {
      const reason = !total(give) || !total(want) ? "两边各选至少一种资源" : "";
      body = (
        <>
          <div className="exchange-body">
            <h3>你付出</h3>
            <ResourcePicker disabled={offline}
              side="give"
              values={give}
              opposite={want}
              state={state}
            />
            <h3>你获得</h3>
            <ResourcePicker disabled={offline}
              side="want"
              values={want}
              opposite={give}
              state={state}
            />
          </div>
          <div className={`exchange-footer ${reason || offline ? "trade-unavailable" : "trade-ready"}`}>
            <ExchangePreview give={give} want={want} />
            {reason && (
              <p className="exchange-reason" role="status">
                {reason}
              </p>
            )}
            <div className="exchange-actions">
              {offer && <Button className="secondary" action="cancelCompose">返回当前报价</Button>}
              <Button className="primary" action="publishTrade" disabled={Boolean(reason) || offline}>
                {offer ? "发布并替换报价" : "发布公开报价"}
              </Button>
            </div>
          </div>
        </>
      );
    } else if (editingCounter) {
      const proposer = state.players.find((player) => player.id === offer.from);
      const reason = restriction || (!total(counterGive) || !total(counterWant) ? "两边各选至少一种资源" : "");
      body = (
        <>
          <div className="exchange-body">
            <h3>你付出（还价给 {proposer?.name || "对方"}）</h3>
            <ResourcePicker disabled={offline}
              side="give"
              values={counterGive}
              opposite={counterWant}
              state={state}
              prefix="counter-"
            />
            <h3>你获得</h3>
            <ResourcePicker disabled={offline}
              side="want"
              values={counterWant}
              opposite={counterGive}
              state={state}
              prefix="counter-"
            />
          </div>
          <div className={`exchange-footer ${reason || offline ? "trade-unavailable" : "trade-ready"}`}>
            <ExchangePreview give={counterGive} want={counterWant} />
            {reason && (
              <p className="exchange-reason" role="status">
                {reason}
              </p>
            )}
            <div className="exchange-actions">
              <Button className="secondary" action="cancelCounter">
                返回报价
              </Button>
              <Button
                className="primary"
                action="submitCounter"
                data-offer-id={model.counterOfferId || offer.id}
                disabled={Boolean(reason) || offline}
              >
                发送还价
              </Button>
            </div>
          </div>
        </>
      );
    } else if (offer) {
      const reason =
        restriction ||
        (iDeclined
          ? "你已拒绝该报价，可改价还价或等待新报价"
          : !isMine && !afford(me.hand, offer.want)
            ? "你的付款资源不足"
            : "");
      const declinedNames = declinedBy
        .map((id) => state.players.find((player) => player.id === id)?.name)
        .filter(Boolean);
      const nonProposerCount = state.players.filter((player) => player.id !== offer.from).length;
      body = (
        <>
          <div className={`exchange-body current-offer ${isMine ? "trade-pending" : reason || offline ? "trade-unavailable" : "trade-ready"}`}>
            <h3>
              {isMine
                ? "你发出的报价"
                : `${state.players.find((player) => player.id === offer.from)?.name || "玩家"} 的报价`}
            </h3>
            <ExchangePreview
              give={isMine ? offer.give : offer.want}
              want={isMine ? offer.want : offer.give}
              headings
            />
            {!isMine && <HandPreview hand={me.hand} give={offer.want} want={offer.give} />}
            {isMine ? (
              <p className="offer-status-note">
                {declinedNames.length >= nonProposerCount && nonProposerCount > 0
                  ? "其余玩家均已拒绝，可改价重发或撤销"
                  : declinedNames.length
                    ? `已拒绝：${declinedNames.join("、")}`
                    : "等待其他玩家接受或还价"}
              </p>
            ) : (
              <p className="offer-status-note">
                {myCounter
                  ? "你已发出改价还价，等待对方回应（仍可直接接受原报价）"
                  : iDeclined
                    ? "你已拒绝此报价，仍可改价还价"
                    : "核对后确认成交，也可拒绝或改价还价"}
              </p>
            )}
            {!isMine && myCounter && (
              <div className="counter-card my-counter">
                <div className="counter-head">
                  <strong>你发出的还价</strong>
                  <small>等待对方回应</small>
                </div>
                <ExchangePreview give={myCounter.give} want={myCounter.want} />
              </div>
            )}
            {isMine && counters.length > 0 && (
              <div className="counter-list" aria-label="收到的还价">
                {counters.map((counter) => {
                  const sender = state.players.find((player) => player.id === counter.from);
                  const canAccept = !restriction && !offline && afford(me.hand, counter.want);
                  return (
                    <div
                      key={counter.id}
                      className="counter-card"
                      style={playerStyle(sender?.color || "var(--ui-brass)")}
                    >
                      <div className="counter-head">
                        <strong>
                          <span className="counter-dot" aria-hidden="true" />
                          {sender?.name || "对手"} 还价
                        </strong>
                        {!afford(me.hand, counter.want) && <small className="counter-short">你的资源不足</small>}
                      </div>
                      <ExchangePreview give={counter.want} want={counter.give} />
                      <HandPreview hand={me.hand} give={counter.want} want={counter.give} />
                      {model.confirmAcceptOfferId === offer.id && model.confirmAcceptCounterId === counter.id ? (
                        <ConfirmTrade offerId={offer.id} counterId={counter.id} disabled={!canAccept} />
                      ) : <div className="counter-actions">
                        <Button
                          className="secondary"
                          action="declineCounter"
                          data-offer-id={offer.id}
                          data-counter-id={counter.id}
                          disabled={Boolean(restriction) || offline}
                        >
                          拒绝还价
                        </Button>
                        <Button
                          className="primary"
                          action="acceptCounterTrade"
                          data-offer-id={offer.id}
                          data-counter-id={counter.id}
                          disabled={!canAccept}
                        >
                          接受还价
                        </Button>
                      </div>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className={`exchange-footer ${isMine ? "trade-pending" : reason || offline ? "trade-unavailable" : "trade-ready"}`}>
            <p className="exchange-reason" role="status">
              {reason || "资源未锁定，成交以最新状态为准"}
            </p>
            {isMine ? (
              <div className="exchange-actions">
                <Button className="secondary" action="cancelTrade" data-offer-id={offer.id}
                  disabled={Boolean(reason) || offline}>撤销报价</Button>
                <Button className="primary" action="startCompose" disabled={!canCompose || offline}>改价重发</Button>
              </div>
            ) : model.confirmAcceptOfferId === offer.id && !model.confirmAcceptCounterId ? (
              <ConfirmTrade offerId={offer.id} disabled={Boolean(reason) || offline} />
            ) : (
              <div className="exchange-actions">
                <Button
                  className="secondary"
                  action="declineTrade"
                  data-offer-id={offer.id}
                  disabled={Boolean(restriction) || offline || iDeclined}
                >
                  {iDeclined ? "已拒绝" : "拒绝"}
                </Button>
                <Button
                  className="secondary"
                  action="startCounter"
                  data-offer-id={offer.id}
                  disabled={Boolean(restriction) || offline}
                >
                  改价
                </Button>
                <Button
                  className="primary"
                  action="acceptTrade"
                  data-offer-id={offer.id}
                  disabled={Boolean(reason) || offline}
                >
                  成交
                </Button>
              </div>
            )}
          </div>
        </>
      );
    } else
      body = (
        <div className="exchange-body exchange-empty">
          <Icon name="trade" />
          <p>暂无朋友报价 · 轮到你的行动阶段可发起交易</p>
        </div>
      );
  }
  return (
    <section className="exchange" aria-label="资源交易">
      <div className="exchange-tabs" role="group" aria-label="交易方式">
        {tradeViews.map(([id, label]) => (
          <Button key={id} data-trade-view={id} aria-pressed={view === id}
            disabled={offline || (secondary && id === "players")}>{label}</Button>
        ))}
      </div>
      {secondary && <p className="trade-note">配对建设仅支持银行／港口兑换</p>}
      {model.submissionHint && (!bankProgress || model.connectionState !== "online") &&
        <p className="submission-status" role="status">{model.submissionHint}</p>}
      {pendingBuildIntent && <div className="build-intent">
        <span>正在为「建造{buildNames[pendingBuildIntent]}」补齐缺口 · 换齐后自动返建</span>
        <Button action="dismissBuildIntent" className="text-button" disabled={offline}>取消返建</Button>
      </div>}
      {body}
    </section>
  );
}

type AwardThreshold = {
  key: "longest" | "army" | "harbormaster";
  stat: "roadLength" | "knights" | "harborPoints";
  minimum: number;
  unit: string;
  verb: string;
};

export function awardGapText(state: GameView, { key, stat, minimum, unit, verb }: AwardThreshold) {
  const holder = state.players.find((p) => p.id === state[key]);
  const myCount = state.players.find((p) => p.id === state.me)?.[stat] || 0;
  const others = state.players.filter((p) => p.id !== state.me);
  const bestRival = Math.max(0, ...others.map((p) => p[stat] || 0));
  if (holder?.id === state.me) {
    return `你正持有（${myCount} ${unit}）· 领先最近对手 ${Math.max(0, myCount - bestRival)} ${unit}`;
  }
  if (holder) {
    const holderCount = holder[stat] || 0;
    const need = Math.max(1, Math.max(minimum, holderCount + 1) - myCount);
    return `持有人 ${holder.name} ${holderCount} ${unit}，你 ${myCount} ${unit}，${verb} ${need} ${unit}超越`;
  }
  if (myCount >= minimum && bestRival === myCount) {
    return `当前平手（${myCount} ${unit}），${verb} 1 ${unit}超越独享`;
  }
  const target = bestRival >= minimum ? bestRival + 1 : minimum;
  const need = Math.max(1, target - myCount);
  return `待获得 · 门槛 ${minimum} ${unit}，你 ${myCount} ${unit}，还差 ${need} ${unit}`;
}

export function AwardPanel({ state }: { state: GameView }) {
  const awards: (AwardThreshold & {glyph: string; label: string})[] = [
    {
      key: "longest",
      glyph: "road",
      label: "最长道路",
      stat: "roadLength",
      minimum: 5,
      unit: "段",
      verb: "再接",
    },
    {
      key: "army",
      glyph: "knight",
      label: "最大军队",
      stat: "knights",
      minimum: 3,
      unit: "张",
      verb: "再出",
    },
  ];
  if (state.options?.harbormaster)
    awards.push({
      key: "harbormaster",
      glyph: "harbor",
      label: "卡坦港口",
      stat: "harborPoints",
      minimum: 3,
      unit: "分",
      verb: "再得",
    });
  return (
    <div className="award-progress">
      {awards.map((award) => {
        const { key, glyph, label, stat, minimum } = award;
        return (
          <section key={key}>
            <h3>
              <Icon name={glyph} />
              {label}
              <b>+2 分</b>
            </h3>
            <p className="award-gap">{awardGapText(state, award)}</p>
            <div>
              {state.players.map((player) => (
                <span
                  key={player.id}
                  style={playerStyle(player.color)}
                  className={state[key] === player.id ? "award-holder" : ""}
                >
                  {player.name} <b>{player[stat] || 0}</b> / {minimum}
                </span>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

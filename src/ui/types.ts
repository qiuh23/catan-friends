/** Only the current player's server-filtered projection crosses into React.
 * No authority object, token, deck order or random stream belongs in this model. */
export type Resource = "wood" | "brick" | "sheep" | "wheat" | "ore";
export type Bundle = Record<Resource, number>;
export type Build = "road" | "settlement" | "city" | "development";
export type Phase =
  | "lobby"
  | "setup-settlement"
  | "setup-road"
  | "roll"
  | "action"
  | "discard"
  | "robber"
  | "steal"
  | "road-building"
  | "finished";
export interface Options {
  friendlyRobber?: boolean;
  harbormaster?: boolean;
  playerExpansion?: "base" | "five-six-2025";
}
export interface Development {
  id: string;
  type: "knight" | "roadBuilding" | "plenty" | "monopoly" | "victory";
  bought: number;
}
export interface PlayerView {
  id: string;
  name: string;
  color: string;
  bot: boolean;
  online: boolean;
  ready?: boolean;
  renameUsed?: boolean;
  nicknameBadge?: number;
  cards: number;
  developmentCount: number;
  points: number;
  knights?: number;
  roadLength?: number;
  harborPoints?: number;
  hand?: Bundle;
  dev?: Development[];
}
export interface BoardView {
  vertices: {
    id: number;
    x: number;
    z: number;
    owner: string | null;
    level: number;
  }[];
  edges: { id: number; a: number; b: number; owner: string | null }[];
  ports: { id: number; resource: Resource | "any"; vertices: number[] }[];
  tiles: {
    id: number;
    resource: Resource | "desert";
    number: number | null;
    vertices: number[];
    x: number;
    z: number;
  }[];
}
export interface RollPayout {
  playerId: string;
  resources: Partial<Bundle>;
}
export interface RollBlockedTile {
  tileId: number;
  resource: Resource | "desert";
  number: number | null;
}
export interface RollLedger {
  id: number;
  turnNo: number;
  actorId: string;
  dice: [number, number];
  sum: number;
  payouts: RollPayout[];
  blocked: RollBlockedTile[];
  shortages: Resource[];
}
export interface TradeCounterOffer {
  id: string;
  offerId: string;
  from: string;
  give: Bundle;
  want: Bundle;
  turnNo?: number;
}
export interface TradeOffer {
  id: string;
  from: string;
  give: Bundle;
  want: Bundle;
  turnNo?: number;
  declinedBy?: string[];
  counters?: TradeCounterOffer[];
}
export interface GameView {
  phase: Phase;
  me: string;
  renameRemaining: 0 | 1;
  players: PlayerView[];
  options: Options;
  board: BoardView | null;
  turn: number;
  startingPlayer?: { index: number; dice: [number, number]; rounds: number };
  turnNo: number;
  pairStep: "primary" | "secondary";
  targetPoints: number;
  bank: Bundle;
  dice: number[] | null;
  lastRoll?: RollLedger | null;
  discards: Record<string, number>;
  playedDev: boolean;
  freeRoads: number;
  deckCount: number;
  winner: string | null;
  longest: string | null;
  army: string | null;
  harbormaster: string | null;
  offer: TradeOffer | null;
  legal: {
    settlement: number[];
    road: number[];
    city: number[];
    robber: number[];
    victims: string[];
  };
  profile?: { resourceCount: number; minPlayers: number; maxPlayers: number };
  room?: {
    hostId: string;
    visibility: string;
    practice: boolean;
    paused: boolean;
    turnSeconds?: number;
    turnTimer?: { actors: {
      id: string;
      offline: boolean;
      deadlineAt: number | null;
      remainingMs: number | null;
      graceDeadlineAt: number | null;
      graceRemainingMs: number;
    }[] } | null;
    disconnectIntervention?: string[] | null;
    expiresAt?: number;
    serverNow?: number;
    retentionReason?: string;
  };
  log: { id?: number; text: string; ledger?: RollLedger }[];
  chat: { id: string; name: string; text: string; sentAt: number }[];
}
export interface PublicRoom {
  code: string;
  phase: Phase;
  status: string;
  playerCount: number;
  maxPlayers: number;
  hostName: string;
  options: Options;
}
export interface Task {
  key: string;
  title: string;
  description: string;
}
export interface BankProgress {
  done: number;
  total: number;
  give: Resource;
  want: Resource;
}
export interface TradeContext {
  tab: "players" | "bank";
  composing: boolean;
  counterOfferId: string;
  pendingBuildIntent: Build | "";
  confirmAcceptOfferId: string;
  confirmAcceptCounterId: string;
  bankProgress: BankProgress | null;
}
export type StageWorkspace =
  | {kind: "idle"}
  | {kind: "placing"; buildKind: Exclude<Build, "development">; fromPendingBuild?: boolean}
  | {kind: "sheet"; sheet: "trade"; context: TradeContext}
  | {kind: "sheet"; sheet: "development"; context: {cardId: string}}
  | {kind: "sheet"; sheet: "port"; context: {portId: number}}
  | {kind: "sheet"; sheet: "players"; context: {focusPlayerId: string}}
  | {kind: "sheet"; sheet: "log" | "settings" | "hand" | "result" | "rename"; context: Record<string, never>}
  | {kind: "mandatoryTask"; taskKey: string; taskKind: "discard" | "steal";
      selectedVictimId: string; stashed: StageWorkspace | null};
export interface PendingSubmission {
  actionType: string;
  sentRevision: number;
  acked: boolean;
  label: string;
}
export interface UIModel {
  workspace: StageWorkspace;
  pendingSubmission: PendingSubmission | null;
  connectionState: "online" | "reconnecting" | "offline";
  canSubmit: boolean;
  canSubmitWhilePaused: boolean;
  submissionHint: string;
  selectedVictimId: string;
  focusPlayerId: string;
  pendingBuildIntent: Build | "";
  confirmAcceptOfferId: string;
  confirmAcceptCounterId: string;
  confirmingEnd: boolean;
  bankProgress: BankProgress | null;
  placingInfo: {mode: Build | "robber"; label: string; count: number; cost: Partial<Bundle>} | null;
  state: GameView | null;
  domestic: boolean;
  backendId: string;
  deploymentStatus: "checking" | "ready" | "error";
  code: string;
  publicCode: string;
  status: string;
  statusText: string;
  busy: boolean;
  isHost: boolean;
  myTurn: boolean;
  selectedBuild: Build | "";
  placingMode: Build | "robber" | "";
  buildMenuOpen: boolean;
  confirmingDev: boolean;
  shortageBuild: Build | "";
  cameraMoved: boolean;
  isPanning: boolean;
  modelStatus: { text: string; canRetry: boolean; hidden: boolean } | null;
  panel: string;
  cardId: string;
  stagePanel: string;
  stageMenuOpen: boolean;
  stageTitle: string;
  selectedPort: number | null;
  tradeView: string;
  tradeComposing: boolean;
  counterOfferId?: string;
  draft: Map<string, string | boolean>;
  handGains: { id: number; items: { resource: Resource; count: number }[] } | null;
  diceMotion?: { id: number; phase: "rolling" | "settled" } | null;
  flat: boolean;
  soundEnabled: boolean;
  codeCopied: boolean;
  turnPulse: boolean;
  manualCopy: { title: string; description: string; value: string } | null;
  graphicsQuality: "cinematic" | "standard" | "smooth";
  qualityHint: boolean;
  autoFollow: boolean;
  followPaused: boolean;
  reducedMotion: boolean;
  unreadChat: number;
  chatOpen: boolean;
  chatBusy: boolean;
  renameBusy: boolean;
  renameError: string;
  task: Task | null;
  entryError: string;
  terminalMessage: string;
  nickname: { id: string; name: string } | null;
  name: string;
  invite: string;
  last: { code: string } | null;
  returnableRooms: string[];
  lobbyURL: string | null;
  roomList: {
    status: string;
    rooms: PublicRoom[];
    error: string;
    nextCursor: string | null;
    moreStatus: string;
    moreError: string;
  };
  receivedAt: number;
  reportInfo: {
    failed?: boolean;
    contact?: string;
    chatLimit?: number;
    chatDays?: number;
    retentionDays?: number;
    adminReady?: boolean;
  } | null;
  reportContext: string;
  confirmation: {
    title: string;
    description: string;
    confirmText: string;
    chooseTransfer?: boolean;
  } | null;
  practiceOptions: Options;
  practiceCount: number;
}
export type RoomModel = UIModel & { state: GameView };
export const ownPlayer = (s: GameView) =>
  s.players.find((p) => p.id === s.me)! as PlayerView & {
    hand: Bundle;
    dev: Development[];
  };

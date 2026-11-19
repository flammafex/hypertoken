/**
 * Cuttle Web - Browser UI
 *
 * One table renderer serves both local play (vs the heuristic AI) and online
 * play through the authoritative room server. Both paths first build the same
 * "view" from data the player is allowed to see (the local engine's
 * observation, or the server's per-player snapshot) and render only that.
 */

import { CuttleGame } from './CuttleGame.bundle.min.js';

// ============================================================================
// Constants
// ============================================================================
const MAX_HISTORY = 80;
const TYPEWRITER_SPEED = 16; // ms per character
const AI_THINK_MIN = 750;
const AI_THINK_MAX = 1350;
const BANNER_MS = 1000;
const RESOLUTION_PAUSE = 550;
const AUTO_PASS_DELAY = 700;
const ONLINE_AUTO_PASS_MIN_MS = 1500;
const ONLINE_AUTO_PASS_MAX_MS = 4500;

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
const wideLayout = window.matchMedia('(min-width: 1100px)');

const VARIANT_NAMES = { classic: 'Classic', standard: 'Standard', cutthroat: 'Cutthroat', team: 'Team' };
const SUIT_SYMBOL = { clubs: '♣', diamonds: '♦', hearts: '♥', spades: '♠' };
const SUIT_NAME = { clubs: 'Clubs', diamonds: 'Diamonds', hearts: 'Hearts', spades: 'Spades' };
const SUIT_ROW = { clubs: 0, diamonds: 1, hearts: 2, spades: 3 };
const RANK_COL = { A: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 7, 9: 8, 10: 9, J: 10, Q: 11, K: 12 };
const RANK_NAME = {
  A: 'Ace', 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven',
  8: 'Eight', 9: 'Nine', 10: 'Ten', J: 'Jack', Q: 'Queen', K: 'King',
};

// Auto-detect WebSocket server URL based on current page location
function getDefaultServerUrl() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  // Use /ws path for nginx reverse proxy
  return `${protocol}//${window.location.host}/ws`;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ============================================================================
// State
// ============================================================================
const state = {
  mode: null,            // null | 'local' | 'online'
  variant: 'classic',
  game: null,            // local CuttleGame
  playerIndex: 1,        // the human; goes first in 2-player
  gameToken: 0,          // bumps on every new game so stale async loops stop
  view: null,

  selectedId: null,      // card picked in hand or the Seven zone
  targetFilter: null,    // a target picked on the board, narrowing the moves

  gameStartTime: null,
  timerId: null,

  history: [],           // { text, subject, playerIndex }
  chronicleQueue: [],
  isTyping: false,
  lastEvent: '',
  prompt: '',

  aiRunning: false,
  thinkingSeat: null,
  bannerKey: null,
  prevHandIds: null,
  prevFieldIds: null,
  gameOver: false,

  // Online
  socket: null,
  serverState: null,
  roomCode: null,
  numPlayers: 2,
  lastSyncedHistory: 0,
  pendingSend: false,
  autoPassKey: null,
  autoScrapKey: null,
  pendingTimer: null,
  connectionLost: false,
};

// ============================================================================
// DOM
// ============================================================================
const $ = (id) => document.getElementById(id);
const el = {
  app: $('app'),
  table: $('table'),
  seats: $('seats'),
  midline: $('midline'),
  deck: $('deck'),
  deckCount: $('deck-count'),
  scrap: $('scrap'),
  scrapTop: $('scrap-top'),
  scrapCount: $('scrap-count'),
  stackZone: $('stack-zone'),
  stackLabel: $('stack-label'),
  stackCards: $('stack-cards'),
  stackDesc: $('stack-desc'),
  sevenZone: $('seven-zone'),
  sevenLabel: $('seven-label'),
  sevenCards: $('seven-cards'),
  banner: $('phase-banner'),
  bannerText: $('phase-banner-text'),
  myArea: $('my-area'),
  myName: $('my-name'),
  myScore: $('my-score'),
  myPointsValue: $('my-points-value'),
  myGoalValue: $('my-goal-value'),
  myMeter: $('my-meter'),
  myTurn: $('my-turn'),
  myPoints: $('my-points'),
  myPerms: $('my-perms'),
  hand: $('hand'),
  chronicle: $('chronicle'),
  chronicleTitle: $('chronicle-title'),
  chronicleList: $('chronicle-list'),
  chronicleClose: $('chronicle-close'),
  logToggle: $('log-toggle'),
  menuBtn: $('menu-btn'),
  variantChip: $('variant-chip'),
  timerValue: $('timer-value'),
  status: $('status'),
  statusEvent: $('status-event'),
  statusPrompt: $('status-prompt'),
  selectedInfo: $('selected-info'),
  selectedCard: $('selected-card'),
  selectedDesc: $('selected-desc'),
  actions: $('actions'),
  preview: $('card-preview'),
  previewCard: $('preview-card'),
  previewName: $('preview-name'),
  previewType: $('preview-type'),
  previewDesc: $('preview-desc'),
  // Dialogs
  startDialog: $('start-dialog'),
  lobbyDialog: $('lobby-dialog'),
  rulesDialog: $('rules-dialog'),
  scrapDialog: $('scrap-dialog'),
  menuDialog: $('menu-dialog'),
  gameOverDialog: $('gameover-dialog'),
  // Start
  invite: $('invite'),
  inviteCode: $('invite-code'),
  startRulesVariant: $('start-rules-variant'),
  // Lobby
  lobbyConnecting: $('lobby-connecting'),
  lobbySelect: $('lobby-select'),
  lobbyRoom: $('lobby-room'),
  lobbyError: $('lobby-error'),
  lobbyErrorText: $('lobby-error-text'),
  lobbyStatusText: $('lobby-status-text'),
  lobbyPlayers: $('lobby-players'),
  createRoomVariant: $('create-room-variant'),
  roomCodeText: $('room-code-text'),
  roomLink: $('room-link'),
  roomCodeInput: $('room-code-input'),
  serverUrl: $('server-url'),
  // Rules / scrap / menu / game over
  rulesTitle: $('rules-title'),
  rulesText: $('rules-text'),
  scrapInstruction: $('scrap-instruction'),
  scrapCards: $('scrap-cards'),
  menuInfo: $('menu-info'),
  newGame: $('new-game'),
  gameOverKicker: $('game-over-kicker'),
  gameOverTitle: $('game-over-title'),
  gameOverMessage: $('game-over-message'),
  gameOverScores: $('game-over-scores'),
  gameOverHistory: $('game-over-history'),
  playAgain: $('play-again'),
  leaveGame: $('leave-game'),
};

// ============================================================================
// Players and labels
// ============================================================================
function variantPlayers(variant) {
  if (variant === 'cutthroat') return 3;
  if (variant === 'team') return 4;
  return 2;
}

function getNumPlayers() {
  if (state.mode === 'online') return state.serverState?._gameState?.numPlayers || state.numPlayers;
  return variantPlayers(state.variant);
}

function getAIPlayers() {
  const players = [];
  for (let i = 0; i < getNumPlayers(); i++) {
    if (i !== state.playerIndex) players.push(i);
  }
  return players;
}

function isPartner(idx) {
  const me = state.playerIndex;
  return state.variant === 'team' && me >= 0 && idx !== me && idx % 2 === me % 2;
}

/** Seats clockwise from the player, so the table reads left to right. */
function seatOrder() {
  const n = getNumPlayers();
  const me = state.playerIndex;
  if (me < 0) return Array.from({ length: n }, (_, i) => i);
  const order = [];
  for (let k = 1; k < n; k++) order.push((me + k) % n);
  return order;
}

function seatLabel(idx) {
  const me = state.playerIndex;
  if (idx === me) return 'You';
  if (me < 0) return `Player ${idx + 1}`;
  if (isPartner(idx)) return 'Partner';
  const foes = seatOrder().filter((i) => !isPartner(i));
  return foes.length > 1 ? `Foe ${foes.indexOf(idx) + 1}` : 'Foe';
}

/** Lower-case form for the middle of a sentence. */
function seatRef(idx) {
  return idx === state.playerIndex ? 'you' : seatLabel(idx);
}

function seatPossessive(idx) {
  return idx === state.playerIndex ? 'your' : `${seatLabel(idx)}'s`;
}

function variantName(variant = state.variant) {
  return VARIANT_NAMES[variant] || 'Classic';
}

// ============================================================================
// Cards
// ============================================================================
function isRed(card) {
  return card.suit === 'hearts' || card.suit === 'diamonds';
}

function cardShort(card) {
  if (!card) return '?';
  if (card.isJoker) return 'Joker';
  return `${card.rank}${SUIT_SYMBOL[card.suit] || ''}`;
}

function cardName(card) {
  if (!card) return 'Unknown card';
  if (card.isJoker) return card.suit === 'hearts' ? 'Red Joker' : 'Black Joker';
  return `${RANK_NAME[card.rank] || card.rank} of ${SUIT_NAME[card.suit] || card.suit}`;
}

function pointValue(rank) {
  if (rank === 'A') return 1;
  if (rank === 'J' || rank === 'Q' || rank === 'K') return 0;
  return parseInt(rank, 10) || 0;
}

function goalFor(variant, permanents) {
  const kings = (permanents || []).filter((p) => p.type === 'king').length;
  const goals = variant === 'cutthroat'
    ? [14, 9, 5, 0]
    : (variant === 'standard' || variant === 'team')
      ? [21, 14, 10, 5, 0]
      : [21, 14, 10, 7, 5];
  return goals[Math.min(kings, goals.length - 1)];
}

/**
 * Create a face-up card. Board cards are images; hand and Seven cards are
 * buttons. Text comes from fixed lookup tables, never from raw wire strings.
 */
function createCard(card, { button = false, label, role = 'img' } = {}) {
  const node = document.createElement(button ? 'button' : 'div');
  if (button) node.type = 'button';
  else node.setAttribute('role', role);
  node.className = `card face ${isRed(card) ? 'red' : 'black'}`;
  node.dataset.cardId = String(card.id);

  let col;
  let row;
  if (card.isJoker) {
    row = 4;
    col = card.suit === 'hearts' ? 1 : 2;
    node.classList.add('joker');
  } else {
    col = RANK_COL[card.rank] ?? 0;
    row = SUIT_ROW[card.suit] ?? 0;
  }
  node.style.setProperty('--col', col);
  node.style.setProperty('--row', row);

  const idx = document.createElement('span');
  idx.className = 'idx';
  idx.setAttribute('aria-hidden', 'true');
  const r = document.createElement('b');
  r.textContent = card.isJoker ? '★' : (RANK_NAME[card.rank] ? card.rank : '?');
  const s = document.createElement('i');
  s.textContent = card.isJoker ? '' : (SUIT_SYMBOL[card.suit] || '');
  idx.append(r, s);
  node.append(idx);

  node.setAttribute('aria-label', label || cardName(card));
  node._card = card;
  return node;
}

function createBack() {
  const node = document.createElement('span');
  node.className = 'card card-back';
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/** Card effect text for the preview and the selected-card strip. */
function getCardInfo(card) {
  const v = state.variant;
  if (card.isJoker) {
    return { type: 'Joker', desc: v === 'team'
      ? 'Take a royal (Jack, Queen or King) from any player and give it to anyone.'
      : 'Steal a royal (Jack, Queen or King) from an opponent.' };
  }
  const modern = v === 'standard' || v === 'team';
  const effects = {
    A: { type: 'Points or one-off', desc: '1 point, or scrap every point card on the table.' },
    2: { type: 'Points or one-off', desc: '2 points, destroy a permanent, or counter a one-off.' },
    3: { type: 'Points or one-off', desc: '3 points, or take any card from the scrap pile.' },
    4: { type: 'Points or one-off', desc: '4 points, or make an opponent discard 2 cards.' },
    5: { type: 'Points or one-off', desc: v === 'classic' ? '5 points, or draw 2 cards.' : '5 points, or discard 1 card and draw 3.' },
    6: { type: 'Points or one-off', desc: '6 points, or scrap every permanent on the table.' },
    7: { type: 'Points or one-off', desc: v === 'classic' ? '7 points, or draw a card and play it right away.' : '7 points, or look at the top 2 cards and play one.' },
    8: { type: 'Points or permanent', desc: v === 'cutthroat'
      ? '8 points, or Glasses: see one opponent’s hand.'
      : '8 points, or Glasses: see your opponent’s hand.' },
    9: { type: 'Points or one-off', desc: v === 'classic'
      ? '9 points, or return a permanent to its owner’s hand.'
      : v === 'cutthroat'
        ? '9 points, or return a permanent; its owner skips a turn.'
        : '9 points, or return a permanent; it can’t be replayed next turn.' },
    10: { type: 'Points', desc: '10 points. Can scuttle any lower point card.' },
    J: { type: 'Permanent', desc: 'Attach to a point card to take control of it.' },
    Q: { type: 'Permanent', desc: 'Protects your other cards from being targeted.' },
    K: { type: 'Permanent', desc: v === 'cutthroat'
      ? 'Lowers your goal: 14 → 9 → 5 → 0.'
      : modern ? 'Lowers your goal: 21 → 14 → 10 → 5 → 0.' : 'Lowers your goal: 21 → 14 → 10 → 7 → 5.' },
  };
  return effects[card.rank] || { type: 'Card', desc: '' };
}

// ============================================================================
// View model: everything the table shows, built from visible data only
// ============================================================================
function buildView() {
  if (state.mode === 'online') return buildOnlineView();
  return buildLocalView();
}

function buildLocalView() {
  const me = state.playerIndex;
  const obs = state.game.getObservation(me);
  const players = [];
  players[me] = {
    hand: obs.myHand,
    handSize: obs.myHand.length,
    pointCards: obs.myPointCards,
    permanents: obs.myPermanents,
    points: obs.myPoints,
    goal: obs.myGoal,
  };
  for (const o of obs.opponents) {
    // The engine only fills `hand` when this player's Glasses allow it.
    players[o.playerIndex] = {
      hand: o.hand,
      handSize: o.handSize,
      pointCards: o.pointCards,
      permanents: o.permanents,
      points: o.points,
      goal: o.goal,
    };
  }
  return finishView({
    phase: obs.phase,
    currentPlayer: obs.currentPlayer,
    deckSize: obs.deckSize,
    scrap: obs.scrap,
    pendingOneOff: obs.pendingOneOff,
    pendingRoyal: obs.pendingRoyal,
    sevenDrawnCard: obs.sevenDrawnCard,
    sevenRevealedCards: obs.sevenRevealedCards,
    discardCount: obs.discardCount,
    discardingPlayer: obs.discardingPlayer,
    skipTurnPlayers: obs.skipTurnPlayers || [],
    frozenIds: obs.frozenCardIds || [],
    glassesTarget: obs.glassesTargetPlayer,
    winner: obs.winner,
    isDraw: obs.isDraw,
    actions: state.game.getValidActions(me),
  }, players);
}

function buildOnlineView() {
  const gs = state.serverState._gameState;
  const gd = gs.game;
  const me = state.playerIndex;
  const variant = gs.variant || state.variant;
  const players = gd.players.map((p) => {
    // The server sends hidden hands as arrays of nulls.
    const hidden = p.hand.some((c) => c === null);
    return {
      hand: hidden ? null : p.hand,
      handSize: p.hand.length,
      pointCards: p.pointCards || [],
      permanents: p.permanents || [],
      points: 0,
      goal: goalFor(variant, p.permanents),
    };
  });
  for (const p of players) {
    for (const pc of p.pointCards) {
      if (players[pc.controller]) players[pc.controller].points += pointValue(pc.card.rank);
    }
  }
  const peek = gd.glassesPeekTargets?.[me];
  return finishView({
    phase: gd.phase,
    currentPlayer: gd.currentPlayer,
    deckSize: gd.deck.length,
    scrap: gd.scrap || [],
    pendingOneOff: gd.pendingOneOff,
    pendingRoyal: gd.pendingRoyal,
    sevenDrawnCard: gd.sevenDrawnCard,
    sevenRevealedCards: gd.sevenRevealedCards,
    discardCount: gd.discardCount,
    discardingPlayer: gd.discardingPlayer,
    skipTurnPlayers: gd.skipTurnPlayers || [],
    frozenIds: gd.frozenCardIds || [],
    glassesTarget: peek >= 0 ? peek : null,
    winner: gd.winner,
    isDraw: gd.isDraw,
    actions: me >= 0 ? (state.serverState.validActions?.[me] || []) : [],
  }, players);
}

function finishView(base, players) {
  const me = state.playerIndex;
  const all = [];
  players.forEach((p, owner) => {
    for (const pc of p.pointCards) all.push({ pc, owner });
  });
  players.forEach((p, i) => {
    p.index = i;
    p.field = all.filter((x) => x.pc.controller === i);
    p.hasGlasses = p.permanents.some((perm) => perm.type === 'eight' || perm.card?.rank === '8');
  });

  // Index every visible card so move labels can name targets.
  const cards = new Map();
  const add = (card, owner, zone) => { if (card && card.id !== undefined) cards.set(card.id, { card, owner, zone }); };
  players.forEach((p, i) => {
    (p.hand || []).forEach((c) => add(c, i, 'hand'));
    p.permanents.forEach((perm) => add(perm.card, i, 'permanent'));
  });
  for (const { pc } of all) {
    add(pc.card, pc.controller, 'points');
    pc.attachedJacks.forEach((j) => add(j, pc.controller, 'jack'));
  }
  base.scrap.forEach((c) => add(c, undefined, 'scrap'));
  if (base.sevenDrawnCard) add(base.sevenDrawnCard, me, 'seven');
  (base.sevenRevealedCards || []).forEach((c) => add(c, me, 'seven'));

  const turnActions = base.actions.filter((a) => !a.startsWith('peek:'));
  const view = { ...base, players, me: me >= 0 ? players[me] : null, cards, turnActions };
  view.myTurn = turnActions.length > 0;
  view.acting = actingPlayer(view);
  view.sevenCards = sevenCardsFor(view);
  return view;
}

function findCardOwner(view, cardId) {
  return view.cards.get(cardId)?.owner;
}

/** Whose decision the table is waiting on. */
function actingPlayer(view) {
  const n = view.players.length;
  switch (view.phase) {
    case 'counter': {
      const p = view.pendingOneOff;
      if (!p) return view.currentPlayer;
      if (p.counterChain.length % 2 === 1) return p.player;
      if (p.targetPlayer !== undefined && p.targetPlayer !== null) return p.targetPlayer;
      if (p.target) {
        const owner = findCardOwner(view, p.target.cardId);
        if (owner !== undefined) return owner;
      }
      return n === 2 ? 1 - p.player : (p.player + 1) % n;
    }
    case 'resolve_four':
      return view.discardingPlayer ?? (1 - view.currentPlayer);
    case 'royal_response':
      return view.pendingRoyal?.respondersRemaining?.[0] ?? null;
    case 'complete':
      return null;
    default:
      return view.currentPlayer;
  }
}

function sevenCardsFor(view) {
  if (view.phase === 'resolve_seven' && view.sevenDrawnCard) return [view.sevenDrawnCard];
  if (view.phase === 'resolve_seven_choose' && view.sevenRevealedCards) return view.sevenRevealedCards;
  return [];
}

// ============================================================================
// Moves
// ============================================================================
function baseType(action) {
  const t = action.split(':')[0];
  return t.startsWith('seven_') ? t.slice(6) : t;
}

/** Card id a move targets on the board, if any. */
function targetOf(action) {
  const p = action.split(':');
  const t = baseType(action);
  if ((t === 'scuttle' || t === 'permanent' || t === 'joker') && p.length > 2) return parseInt(p[2], 10);
  if (t === 'oneoff' && p.length > 3 && ['permanent', 'pointCard', 'card'].includes(p[2])) return parseInt(p[3], 10);
  return null;
}

/** Player a move targets (Four in 3+ player games). */
function targetSeatOf(action) {
  const p = action.split(':');
  if (baseType(action) === 'oneoff' && p[2] === 'target') return parseInt(p[3], 10);
  return null;
}

function actionsForCard(view, cardId) {
  const list = view.turnActions.filter((a) => {
    const p = a.split(':');
    return p.length > 1 && parseInt(p[1], 10) === cardId && p[0] !== 'choose';
  });
  // Classic Seven: an unplayable card offers a bare "scrap_seven".
  if (view.phase === 'resolve_seven' && view.sevenDrawnCard?.id === cardId && view.turnActions.includes('scrap_seven')) {
    list.push('scrap_seven');
  }
  return list;
}

function selectedActions(view) {
  if (state.selectedId === null) return [];
  let list = actionsForCard(view, state.selectedId);
  if (state.targetFilter !== null) {
    const f = state.targetFilter;
    const narrowed = list.filter((a) => (f.type === 'card' ? targetOf(a) === f.id : targetSeatOf(a) === f.id));
    if (narrowed.length) list = narrowed;
  }
  return list;
}

function describeTargetCard(view, id) {
  const info = view.cards.get(id);
  if (!info) return 'a card';
  if (info.owner === undefined) return cardShort(info.card);
  return `${seatPossessive(info.owner)} ${cardShort(info.card)}`;
}

function oneOffEffect(rank) {
  const v = state.variant;
  return {
    A: 'scrap all point cards',
    3: 'take a card from the scrap',
    4: 'opponent discards 2',
    5: v === 'classic' ? 'draw 2' : 'discard 1, draw 3',
    6: 'scrap all permanents',
    7: v === 'classic' ? 'draw 1 and play it' : 'look at 2, play 1',
  }[rank] || 'one-off';
}

/** Button text for a move. Plain words, names the target. */
function actionLabel(action, view) {
  const p = action.split(':');
  const type = baseType(action);
  const card = p.length > 1 ? view.cards.get(parseInt(p[1], 10))?.card : null;
  const target = targetOf(action);
  const dest = p.length > 3 && (type === 'permanent' || type === 'joker') ? parseInt(p[3], 10) : null;

  switch (type) {
    case 'draw': return 'Draw';
    case 'pass':
      if (view.phase === 'counter') return 'Let it resolve';
      if (view.phase === 'royal_response') return 'Let it through';
      return 'Pass';
    case 'point':
      return card ? `Play for ${pointValue(card.rank)} point${pointValue(card.rank) === 1 ? '' : 's'}` : 'Play for points';
    case 'oneoff': {
      const seat = targetSeatOf(action);
      if (seat !== null) return `One-off: ${seatLabel(seat)} discards 2`;
      if (target !== null) {
        const what = describeTargetCard(view, target);
        if (card?.rank === '9') return `Return ${what} to hand`;
        return `Destroy ${what}`;
      }
      return card ? `One-off: ${oneOffEffect(card.rank)}` : 'Play as one-off';
    }
    case 'permanent': {
      if (target !== null) {
        const what = describeTargetCard(view, target);
        if (dest !== null) {
          return dest === state.playerIndex ? `Take ${cardShort(view.cards.get(target)?.card)}` : `Give ${cardShort(view.cards.get(target)?.card)} to ${seatLabel(dest)}`;
        }
        return `Steal ${what}`;
      }
      if (card?.rank === '8') return 'Play as Glasses';
      if (card?.rank === 'Q') return 'Play Queen';
      if (card?.rank === 'K') return 'Play King';
      return 'Play as permanent';
    }
    case 'scuttle':
      return target !== null ? `Scuttle ${describeTargetCard(view, target)}` : 'Scuttle';
    case 'joker': {
      const tCard = target !== null ? view.cards.get(target)?.card : null;
      if (dest !== null) {
        return dest === state.playerIndex ? `Take ${cardShort(tCard)}` : `Move ${cardShort(tCard)} to ${seatLabel(dest)}`;
      }
      return target !== null ? `Steal ${describeTargetCard(view, target)}` : 'Steal a royal';
    }
    case 'counter': return card ? `Counter with ${cardShort(card)}` : 'Counter';
    case 'discard':
    case 'five_discard':
      return card ? `Discard ${cardShort(card)}` : 'Discard';
    case 'choose': return card ? `Take ${cardShort(card)}` : 'Take it';
    case 'nine_response': return card ? `Block with ${cardShort(card)}` : 'Block with a 9';
    case 'scrap_seven': return 'Scrap it (can’t be played)';
    case 'peek': return `Peek at ${seatLabel(parseInt(p[1], 10))}`;
    default: return action;
  }
}

function describePending(view) {
  const p = view.pendingOneOff;
  if (!p) return '';
  const who = p.player === state.playerIndex ? 'You' : seatLabel(p.player);
  const c = p.card;
  let effect;
  if (c.rank === '2' && p.target) effect = `destroy ${describeTargetCard(view, p.target.cardId)}`;
  else if (c.rank === '9' && p.target) effect = `return ${describeTargetCard(view, p.target.cardId)} to hand`;
  else if (c.rank === '4') {
    const t = p.targetPlayer ?? (view.players.length === 2 ? 1 - p.player : null);
    effect = t !== null && t !== undefined ? `${seatRef(t)} discard${t === state.playerIndex ? '' : 's'} 2 cards` : 'an opponent discards 2 cards';
  } else effect = oneOffEffect(c.rank);
  const counters = p.counterChain.length;
  const tail = counters ? ` (countered ${counters}×)` : '';
  return `${who} played ${cardShort(c)} as a one-off: ${effect}${tail}.`;
}

// ============================================================================
// Rendering
// ============================================================================
function render() {
  if (!state.mode) return;
  if (state.mode === 'local' && !state.game) return;
  if (state.mode === 'online' && !state.serverState?._gameState?.game) return;

  const focus = snapshotFocus();
  const view = buildView();
  state.view = view;

  // Drop a selection that no longer has moves (turn moved on, card left hand).
  if (state.selectedId !== null && (!canAct(view) || actionsForCard(view, state.selectedId).length === 0)) {
    state.selectedId = null;
    state.targetFilter = null;
  }

  el.app.dataset.mode = state.mode;
  el.app.dataset.players = String(view.players.length);
  el.app.classList.toggle('is-my-turn', canAct(view));

  renderSeats(view);
  renderMidline(view);
  renderMine(view);
  renderActionBar(view);
  applyTargets(view);
  fitTable();
  restoreFocus(focus);
  maybeBanner(view);
}

/**
 * Shrink every card a little when the table's content is taller than the
 * space it has (full fields, Jacks, a Glasses reveal, a short window).
 */
function fitTable() {
  const t = el.table;
  const style = getComputedStyle(t);
  const pad = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  const gaps = parseFloat(style.rowGap || '0') * 2;
  const measure = () => {
    const mid = Math.max(0, ...[...el.midline.children]
      .filter((c) => !c.hidden && c !== el.banner)
      .map((c) => c.offsetHeight)) + 8;
    return el.seats.offsetHeight + mid + (el.myArea.hidden ? 0 : el.myArea.offsetHeight) + pad + gaps;
  };
  let fit = 1;
  t.style.setProperty('--fit', '1');
  // Text and padding don't scale, so a couple of passes may be needed.
  for (let pass = 0; pass < 4; pass++) {
    const have = t.clientHeight;
    const needed = measure();
    if (have === 0 || needed <= have) return;
    const next = Math.max(0.55, fit * (have / needed) * 0.97);
    if (next >= fit - 0.005) return;
    fit = next;
    t.style.setProperty('--fit', fit.toFixed(3));
  }
}

let fitFrame = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(fitFrame);
  fitFrame = requestAnimationFrame(() => { if (state.mode && state.view) fitTable(); });
});

function canAct(view) {
  if (!view || !view.myTurn || state.gameOver) return false;
  if (state.mode === 'local' && state.aiRunning) return false;
  if (state.mode === 'online' && state.pendingSend) return false;
  return true;
}

function renderScore(container, points, goal) {
  const pct = goal > 0 ? Math.min(100, (points / goal) * 100) : 100;
  container.innerHTML = '';
  const num = document.createElement('span');
  num.className = 'score-num';
  const b = document.createElement('b');
  b.textContent = String(points);
  const g = document.createElement('span');
  g.className = 'score-goal';
  g.textContent = `/${goal}`;
  num.append(b, g);
  const meter = document.createElement('span');
  meter.className = 'meter';
  meter.setAttribute('aria-hidden', 'true');
  const fill = document.createElement('span');
  fill.className = 'meter-fill';
  fill.style.setProperty('--pct', `${pct}%`);
  meter.append(fill);
  container.append(num, meter);
  container.classList.toggle('is-close', goal > 0 && points / goal >= 0.7);
}

function pointCardNode(entry) {
  const { pc, owner } = entry;
  const wrap = document.createElement('div');
  wrap.className = 'pc';
  wrap.setAttribute('role', 'listitem');
  const stolen = owner !== pc.controller;
  const jacks = pc.attachedJacks || [];
  let label = `${cardName(pc.card)}, ${pointValue(pc.card.rank)} point${pointValue(pc.card.rank) === 1 ? '' : 's'}`;
  if (stolen) label += `, taken from ${seatRef(owner)}`;
  if (jacks.length) label += `, ${jacks.length} Jack${jacks.length > 1 ? 's' : ''} attached`;
  const main = createCard(pc.card, { label });
  wrap.append(main);
  jacks.forEach((jack, k) => {
    const j = createCard(jack, { label: `${cardName(jack)}, attached to the ${cardName(pc.card)}` });
    j.classList.add('jack');
    j.style.setProperty('--k', k);
    wrap.append(j);
  });
  if (jacks.length) {
    wrap.classList.add('has-jacks');
    wrap.style.setProperty('--jacks', jacks.length);
  }
  if (stolen) {
    wrap.classList.add('is-stolen');
    wrap.title = `Taken from ${seatRef(owner)}`;
  }
  return wrap;
}

function permanentNode(perm) {
  const names = { eight: 'Glasses', queen: 'protects', king: 'lowers goal' };
  const extra = perm.card?.rank === '8' ? 'Glasses' : names[perm.type];
  const node = createCard(perm.card, { label: `${cardName(perm.card)}${extra ? `, ${extra}` : ''}`, role: 'listitem' });
  return node;
}

function fillField(rowPoints, rowPerms, player) {
  rowPoints.innerHTML = '';
  rowPerms.innerHTML = '';
  for (const entry of player.field) rowPoints.append(pointCardNode(entry));
  for (const perm of player.permanents) rowPerms.append(permanentNode(perm));
  rowPoints.classList.toggle('is-empty', player.field.length === 0);
  rowPerms.classList.toggle('is-empty', player.permanents.length === 0);
  rowPoints.style.setProperty('--ov', overlapFor(player.field.length));
  rowPerms.style.setProperty('--ov', overlapFor(player.permanents.length));
}

/** Tighter overlap as a row fills up, so it keeps its width. */
function overlapFor(count, base = 0.18) {
  if (count <= 3) return String(-base);
  return String(-Math.min(0.66, base + (count - 3) * 0.11));
}

function renderSeats(view) {
  const frag = document.createDocumentFragment();
  const order = seatOrder();
  for (const i of order) {
    const p = view.players[i];
    if (!p) continue;
    const seat = document.createElement('article');
    seat.className = 'seat';
    seat.dataset.seat = String(i);
    if (isPartner(i)) seat.classList.add('is-partner');
    if (view.acting === i && !state.gameOver) seat.classList.add('is-acting');
    if (state.thinkingSeat === i) seat.classList.add('is-thinking');
    const nameId = `seat-name-${i}`;
    seat.setAttribute('aria-labelledby', nameId);
    // The article is the size container; its body does the layout.
    const body = document.createElement('div');
    body.className = 'seat-body';

    // Head: name, score, tags
    const head = document.createElement('div');
    head.className = 'seat-head';
    const name = document.createElement('h3');
    name.className = 'seat-name';
    name.id = nameId;
    name.textContent = seatLabel(i);
    const score = document.createElement('div');
    score.className = 'score';
    score.setAttribute('aria-label', `${p.points} of ${p.goal} points`);
    renderScore(score, p.points, p.goal);
    head.append(name, score);

    if (view.skipTurnPlayers.includes(i)) {
      const tag = document.createElement('span');
      tag.className = 'seat-tag';
      tag.textContent = 'Skips a turn';
      head.append(tag);
    }
    if (state.thinkingSeat === i) {
      const tag = document.createElement('span');
      tag.className = 'seat-tag thinking';
      tag.innerHTML = '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>';
      tag.append(document.createTextNode(' thinking'));
      head.append(tag);
    }
    const peekAction = `peek:${i}`;
    if (view.actions.includes(peekAction)) {
      const peeking = view.glassesTarget === i;
      if (peeking) {
        const tag = document.createElement('span');
        tag.className = 'seat-tag glasses';
        tag.textContent = 'Peeking';
        head.append(tag);
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'peek-btn';
        btn.dataset.action = peekAction;
        btn.textContent = 'Peek';
        btn.setAttribute('aria-label', `Look at ${seatPossessive(i)} hand with your Glasses`);
        head.append(btn);
      }
    }
    body.append(head);

    // Hand: backs, or faces when Glasses allow it
    const hand = document.createElement('div');
    hand.className = 'seat-hand';
    const revealed = Array.isArray(p.hand) && p.handSize > 0;
    if (revealed) {
      hand.classList.add('is-revealed');
      hand.setAttribute('role', 'list');
      hand.setAttribute('aria-label', `${seatPossessive(i)} hand, seen through your Glasses`);
      for (const c of p.hand) hand.append(createCard(c, { role: 'listitem' }));
      hand.style.setProperty('--ov', overlapFor(p.hand.length, 0.4));
    } else {
      hand.setAttribute('aria-label', `${p.handSize} card${p.handSize === 1 ? '' : 's'} in hand`);
      hand.setAttribute('role', 'img');
      const shown = Math.min(p.handSize, 8);
      for (let k = 0; k < shown; k++) hand.append(createBack());
    }
    const count = document.createElement('span');
    count.className = 'hand-count';
    count.setAttribute('aria-hidden', 'true');
    count.textContent = String(p.handSize);
    hand.append(count);
    body.append(hand);

    // Field
    const field = document.createElement('div');
    field.className = 'field';
    const pts = document.createElement('div');
    pts.className = 'field-row points-row';
    pts.setAttribute('role', 'list');
    pts.setAttribute('aria-label', 'Points');
    const perms = document.createElement('div');
    perms.className = 'field-row perms-row';
    perms.setAttribute('role', 'list');
    perms.setAttribute('aria-label', 'Permanents');
    fillField(pts, perms, p);
    field.append(pts, perms);
    body.append(field);
    seat.append(body);

    frag.append(seat);
  }
  el.seats.innerHTML = '';
  el.seats.append(frag);
  el.seats.dataset.count = String(order.length);
}

function renderMidline(view) {
  // Deck
  const canDraw = canAct(view) && view.turnActions.includes('draw');
  el.deckCount.textContent = String(view.deckSize);
  el.deck.classList.toggle('is-empty', view.deckSize === 0);
  el.deck.classList.toggle('is-live', canDraw);
  el.deck.setAttribute('aria-label', canDraw ? `Draw a card. ${view.deckSize} left in the deck.` : `Deck, ${view.deckSize} cards left.`);

  // Scrap
  el.scrapCount.textContent = String(view.scrap.length);
  el.scrapTop.innerHTML = '';
  if (view.scrap.length) {
    const top = createCard(view.scrap[view.scrap.length - 1]);
    top.setAttribute('aria-hidden', 'true');
    top.removeAttribute('role');
    el.scrapTop.append(top);
  }
  const picking = canAct(view) && view.phase === 'resolve_three';
  el.scrap.classList.toggle('is-live', picking);
  el.scrap.setAttribute('aria-label', picking
    ? `Scrap pile, ${view.scrap.length} cards. Open it to choose a card.`
    : `Scrap pile, ${view.scrap.length} cards. Open to look through it.`);

  // One-off or royal waiting to resolve
  el.stackCards.innerHTML = '';
  if (view.pendingOneOff) {
    const p = view.pendingOneOff;
    el.stackZone.hidden = false;
    el.stackZone.dataset.kind = 'oneoff';
    el.stackLabel.textContent = p.counterChain.length ? `Countered ×${p.counterChain.length}` : 'One-off';
    el.stackCards.append(createCard(p.card, { label: `${cardName(p.card)}, played by ${seatRef(p.player)}` }));
    p.counterChain.forEach((c) => {
      const arrow = document.createElement('span');
      arrow.className = 'chain-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      el.stackCards.append(arrow);
      el.stackCards.append(createCard(c, { label: `${cardName(c)}, counter` }));
    });
    el.stackDesc.textContent = describePending(view);
  } else if (view.pendingRoyal) {
    const r = view.pendingRoyal;
    el.stackZone.hidden = false;
    el.stackZone.dataset.kind = 'royal';
    el.stackLabel.textContent = 'Royal played';
    el.stackCards.append(createCard(r.card, { label: `${cardName(r.card)}, played by ${seatRef(r.player)}` }));
    el.stackDesc.textContent = `${r.player === state.playerIndex ? 'You play' : `${seatLabel(r.player)} plays`} ${cardShort(r.card)}. A 9 can send it back.`;
  } else {
    el.stackZone.hidden = true;
  }

  // Seven
  el.sevenCards.innerHTML = '';
  if (view.sevenCards.length) {
    el.sevenZone.hidden = false;
    el.sevenLabel.textContent = view.phase === 'resolve_seven' ? 'You drew — play it' : 'Pick one to play';
    for (const c of view.sevenCards) {
      const node = createCard(c, { button: true });
      const has = actionsForCard(view, c.id).length > 0;
      node.classList.toggle('is-playable', has && canAct(view));
      if (state.selectedId === c.id) {
        node.classList.add('is-selected');
        node.setAttribute('aria-pressed', 'true');
      } else {
        node.setAttribute('aria-pressed', 'false');
      }
      el.sevenCards.append(node);
    }
  } else {
    el.sevenZone.hidden = true;
  }
}

function renderMine(view) {
  const me = view.me;
  el.myArea.hidden = !me;
  if (!me) return;

  el.myPointsValue.textContent = String(me.points);
  el.myGoalValue.textContent = String(me.goal);
  el.myMeter.style.setProperty('--pct', `${me.goal > 0 ? Math.min(100, (me.points / me.goal) * 100) : 100}%`);
  el.myScore.setAttribute('aria-label', `Your score: ${me.points} of ${me.goal} points`);
  el.myScore.classList.toggle('is-close', me.goal > 0 && me.points / me.goal >= 0.7);
  el.myArea.classList.toggle('is-acting', view.acting === state.playerIndex && !state.gameOver);

  const myMove = canAct(view);
  el.myTurn.hidden = !myMove;
  el.myTurn.textContent = turnPillText(view);

  // Field, with a short pop on newly arrived cards
  fillField(el.myPoints, el.myPerms, me);
  const fieldIds = new Set([...me.field.map((x) => x.pc.card.id), ...me.permanents.map((p) => p.card.id)]);
  if (state.prevFieldIds) {
    for (const id of fieldIds) {
      if (!state.prevFieldIds.has(id)) el.myArea.querySelector(`.field [data-card-id="${id}"]`)?.classList.add('is-new');
    }
  }
  state.prevFieldIds = fieldIds;

  // Hand
  const frozen = new Set(view.frozenIds);
  const handIds = new Set();
  const frag = document.createDocumentFragment();
  me.hand.forEach((c, i) => {
    handIds.add(c.id);
    const moves = actionsForCard(view, c.id);
    let label = cardName(c);
    if (frozen.has(c.id)) label += ', frozen this turn';
    const node = createCard(c, { button: true, label });
    const d = i - (me.hand.length - 1) / 2;
    node.style.setProperty('--rot', `${(d * Math.min(2.4, 16 / me.hand.length)).toFixed(2)}deg`);
    node.style.setProperty('--drop', `${(d * d * 1.1).toFixed(1)}px`);
    node.setAttribute('aria-pressed', state.selectedId === c.id ? 'true' : 'false');
    if (state.selectedId === c.id) node.classList.add('is-selected');
    if (myMove && moves.length) node.classList.add('is-playable');
    if (myMove && !moves.length) node.classList.add('is-dim');
    if (frozen.has(c.id)) node.classList.add('is-frozen');
    if (state.prevHandIds && !state.prevHandIds.has(c.id)) node.classList.add('is-new');
    if (i < 9) {
      const key = document.createElement('kbd');
      key.className = 'card-key';
      key.setAttribute('aria-hidden', 'true');
      key.textContent = String(i + 1);
      node.append(key);
    }
    frag.append(node);
  });
  el.hand.innerHTML = '';
  el.hand.append(frag);
  el.hand.dataset.count = String(me.hand.length);
  el.hand.style.setProperty('--ov', String(-Math.min(0.5, 0.22 + Math.max(0, me.hand.length - 5) * 0.07)));
  el.hand.setAttribute('aria-label', `Your hand, ${me.hand.length} card${me.hand.length === 1 ? '' : 's'}`);
  state.prevHandIds = handIds;
}

function turnPillText(view) {
  switch (view.phase) {
    case 'counter': return 'Counter?';
    case 'resolve_four': return `Discard ${view.discardCount || 2}`;
    case 'resolve_five_discard': return 'Discard 1';
    case 'resolve_three': return 'Pick from scrap';
    case 'resolve_seven':
    case 'resolve_seven_choose': return 'Play the Seven';
    case 'royal_response': return 'Block?';
    default: return 'Your turn';
  }
}

/** The prompt line: what the table is waiting for, in plain words. */
function promptFor(view) {
  if (state.gameOver) return 'Game over.';
  if (state.mode === 'online' && state.connectionLost) return 'Disconnected from the server.';
  if (!view.me) return 'You are watching this game.';
  if (canAct(view)) {
    const canDraw = view.turnActions.includes('draw');
    switch (view.phase) {
      case 'counter': return `${describePending(view)} Counter with a 2, or let it resolve.`;
      case 'resolve_three': return 'Your Three: choose a card from the scrap pile.';
      case 'resolve_four': {
        const n = view.discardCount || 2;
        return `Discard ${n} card${n === 1 ? '' : 's'} from your hand.`;
      }
      case 'resolve_five_discard': return 'Your Five: discard 1 card, then you draw 3.';
      case 'resolve_seven':
        return view.turnActions.includes('scrap_seven')
          ? 'Your Seven drew a card you can’t play. Scrap it.'
          : 'Your Seven drew this card. Choose how to play it.';
      case 'resolve_seven_choose': return 'Your Seven: pick one of the two cards and play it.';
      case 'royal_response': {
        const r = view.pendingRoyal;
        return r ? `${seatLabel(r.player)} plays ${cardShort(r.card)}. Block it with a 9, or let it through.` : 'Block the royal with a 9, or let it through.';
      }
      default:
        if (!canDraw && view.turnActions.includes('pass')) return 'The deck is empty. Play a card or pass.';
        if (!canDraw) return 'Your hand is full. Play a card.';
        return 'Your turn. Pick a card to play, or draw.';
    }
  }
  if (state.mode === 'online' && state.pendingSend) return 'Sending…';
  const a = view.acting;
  if (a === null || a === undefined) return 'Waiting…';
  if (a === state.playerIndex) return 'Your move is next…';
  const who = seatLabel(a);
  switch (view.phase) {
    case 'counter': return `Waiting for ${who} to counter or let it resolve.`;
    case 'resolve_four': return `${who} is discarding.`;
    case 'royal_response': return 'Waiting to see if anyone blocks the royal.';
    default: return `${who}'s move.`;
  }
}

function setStatus(prompt, event = state.lastEvent) {
  state.prompt = prompt;
  if (el.statusEvent.textContent !== event) el.statusEvent.textContent = event;
  if (el.statusPrompt.textContent !== prompt) el.statusPrompt.textContent = prompt;
  el.statusEvent.hidden = !event;
}

function makeButton(text, { action, cls = 'btn btn-action', onClick, disabled = false, hint } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  if (action) b.dataset.action = action;
  if (hint) {
    const k = document.createElement('kbd');
    k.setAttribute('aria-hidden', 'true');
    k.textContent = hint;
    b.append(k);
    b.setAttribute('aria-keyshortcuts', hint);
  }
  if (onClick) b.addEventListener('click', onClick);
  b.disabled = disabled;
  return b;
}

function renderActionBar(view) {
  setStatus(promptFor(view));
  const box = el.actions;
  box.innerHTML = '';
  const live = canAct(view);

  if (state.gameOver) {
    el.selectedInfo.hidden = true;
    box.append(makeButton('See results', { cls: 'btn btn-primary', onClick: () => openGameOver() }));
    return;
  }
  if (state.mode === 'online' && state.connectionLost) {
    el.selectedInfo.hidden = true;
    box.append(makeButton('Back to menu', { cls: 'btn btn-primary', onClick: () => leaveToStart() }));
    return;
  }

  // A card is picked: show its moves.
  if (live && state.selectedId !== null) {
    const card = view.cards.get(state.selectedId)?.card;
    const moves = selectedActions(view);
    if (card) {
      el.selectedInfo.hidden = false;
      el.selectedCard.textContent = cardShort(card);
      el.selectedCard.className = `selected-card ${isRed(card) ? 'red' : 'black'}`;
      el.selectedDesc.textContent = getCardInfo(card).desc;
    }
    const cardTargets = moves.some((a) => targetOf(a) !== null);
    const seatTargets = moves.some((a) => targetSeatOf(a) !== null);
    if ((cardTargets || seatTargets) && state.targetFilter === null) {
      const note = document.createElement('span');
      note.className = 'actions-note';
      note.textContent = cardTargets ? 'Tap a glowing card, or pick:' : 'Tap a glowing player, or pick:';
      box.append(note);
    }
    for (const a of moves) {
      box.append(makeButton(actionLabel(a, view), { action: a, cls: 'btn btn-action btn-move' }));
    }
    box.append(makeButton(state.targetFilter !== null ? 'Back' : 'Cancel', {
      cls: 'btn btn-ghost',
      hint: 'Esc',
      onClick: () => (state.targetFilter !== null ? clearTarget() : clearSelection()),
    }));
    return;
  }

  el.selectedInfo.hidden = true;
  if (!view.me) return;

  // Nothing picked: the moves that don't need a card.
  if (live && view.phase === 'play') {
    const canDraw = view.turnActions.includes('draw');
    if (view.deckSize > 0) {
      box.append(makeButton(canDraw ? 'Draw' : 'Hand full', {
        action: canDraw ? 'draw' : undefined, cls: 'btn btn-primary', disabled: !canDraw, hint: canDraw ? 'D' : undefined,
      }));
    }
    if (view.turnActions.includes('pass')) box.append(makeButton('Pass', { action: 'pass', cls: 'btn btn-secondary', hint: 'P' }));
  } else if (live && (view.phase === 'counter' || view.phase === 'royal_response')) {
    // The answer cards (2s or 9s) right in the bar, next to letting it go.
    const answers = view.turnActions.filter((a) => a.startsWith('counter:') || a.startsWith('nine_response:'));
    for (const a of answers) box.append(makeButton(actionLabel(a, view), { action: a, cls: 'btn btn-action btn-move' }));
    box.append(makeButton(view.phase === 'counter' ? 'Let it resolve' : 'Let it through', {
      action: 'pass', cls: answers.length ? 'btn btn-secondary' : 'btn btn-primary', hint: 'P',
    }));
  } else if (live && view.phase === 'resolve_three') {
    box.append(makeButton('Open the scrap pile', { cls: 'btn btn-primary', hint: 'S', onClick: () => openScrap() }));
  } else if (live && view.phase === 'resolve_seven' && view.turnActions.includes('scrap_seven')) {
    box.append(makeButton('Scrap it', { action: 'scrap_seven', cls: 'btn btn-primary' }));
  }
}

/** Mark board cards and seats the selected card can hit. */
function applyTargets(view) {
  el.table.classList.remove('is-targeting');
  const moves = canAct(view) && state.selectedId !== null ? actionsForCard(view, state.selectedId) : [];
  const ids = new Set();
  const seats = new Set();
  for (const a of moves) {
    const t = targetOf(a);
    if (t !== null) ids.add(t);
    const s = targetSeatOf(a);
    if (s !== null) seats.add(s);
  }
  if (!ids.size && !seats.size) return;
  el.table.classList.add('is-targeting');
  const picked = state.targetFilter;
  for (const id of ids) {
    el.table.querySelectorAll(`#seats [data-card-id="${id}"], #my-area .field [data-card-id="${id}"]`).forEach((node) => {
      node.classList.add('is-target');
      if (picked?.type === 'card' && picked.id === id) node.classList.add('is-picked');
      node.setAttribute('tabindex', '0');
      node.setAttribute('role', 'button');
      node.setAttribute('aria-label', `Target: ${node.getAttribute('aria-label')}`);
    });
  }
  for (const s of seats) {
    const node = el.seats.querySelector(`[data-seat="${s}"]`);
    if (!node) continue;
    node.classList.add('is-target-seat');
    node.setAttribute('tabindex', '0');
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', `Target ${seatLabel(s)}`);
  }
}

// --- Focus survival across re-renders --------------------------------------
function snapshotFocus() {
  const a = document.activeElement;
  if (!a || a === document.body || !el.app.contains(a)) return null;
  return {
    cardId: a.dataset?.cardId,
    zone: a.closest('#hand') ? 'hand' : a.closest('#seven-cards') ? 'seven' : a.closest('#seats, .field') ? 'board' : null,
    action: a.dataset?.action,
    seat: a.dataset?.seat,
    inActions: !!a.closest('#actions'),
    id: a.id,
  };
}

function restoreFocus(snap) {
  if (!snap) return;
  const a = document.activeElement;
  if (a && a !== document.body && el.app.contains(a) && a.isConnected) return;
  let target = null;
  if (snap.id) target = document.getElementById(snap.id);
  if (!target && snap.cardId && snap.zone === 'hand') target = el.hand.querySelector(`[data-card-id="${snap.cardId}"]`);
  if (!target && snap.cardId && snap.zone === 'seven') target = el.sevenCards.querySelector(`[data-card-id="${snap.cardId}"]`);
  if (!target && snap.cardId && snap.zone === 'board') target = el.table.querySelector(`.is-target[data-card-id="${snap.cardId}"]`);
  if (!target && snap.action) target = el.app.querySelector(`[data-action="${CSS.escape(snap.action)}"]`);
  if (!target && snap.seat) target = el.seats.querySelector(`[data-seat="${snap.seat}"][tabindex]`);
  if (!target) target = el.actions.querySelector('button:not(:disabled)') || el.hand.querySelector('.card') || el.deck;
  target?.focus({ preventScroll: true });
}

// ============================================================================
// Selection and input
// ============================================================================
function clearSelection(rerender = true) {
  state.selectedId = null;
  state.targetFilter = null;
  hidePreview();
  if (rerender) render();
}

function clearTarget() {
  state.targetFilter = null;
  render();
}

function notYourMove() {
  const view = state.view;
  if (!view) return;
  if (state.gameOver) return;
  setStatus(view.me ? `Not yet. ${promptFor(view)}` : promptFor(view));
}

function onPickCard(cardId) {
  const view = state.view;
  if (!view) return;
  if (!canAct(view)) { notYourMove(); return; }
  if (state.selectedId === cardId) { clearSelection(); return; }
  const moves = actionsForCard(view, cardId);
  if (!moves.length) {
    const card = view.cards.get(cardId)?.card;
    const frozen = view.frozenIds.includes(cardId);
    setStatus(frozen
      ? `${cardShort(card)} came back to your hand this turn and can't be played yet.`
      : `${cardShort(card)} has no legal move right now.`);
    return;
  }
  state.selectedId = cardId;
  state.targetFilter = null;
  render();
}

function onPickTarget(type, id) {
  const view = state.view;
  if (!view || state.selectedId === null) return;
  const moves = actionsForCard(view, state.selectedId).filter((a) => (type === 'card' ? targetOf(a) === id : targetSeatOf(a) === id));
  if (moves.length === 1) { perform(moves[0]); return; }
  if (moves.length > 1) {
    state.targetFilter = { type, id };
    render();
    el.actions.querySelector('.btn-move')?.focus({ preventScroll: true });
  }
}

function tryDraw() {
  const view = state.view;
  if (!view) return;
  if (canAct(view) && view.turnActions.includes('draw')) { perform('draw'); return; }
  if (!canAct(view)) { notYourMove(); return; }
  setStatus(view.deckSize === 0 ? 'The deck is empty.' : view.phase === 'play' ? 'Your hand is full. Play a card instead.' : promptFor(view));
}

function tryPass() {
  const view = state.view;
  if (view && canAct(view) && view.turnActions.includes('pass')) perform('pass');
}

/** Run a move for the human, locally or through the server. */
function perform(action) {
  const view = state.view;
  if (!view) return;
  const isPeek = action.startsWith('peek:');
  if (!isPeek && !canAct(view)) { notYourMove(); return; }
  if (!view.actions.includes(action)) { setStatus('That move isn’t available any more.'); render(); return; }
  hidePreview();
  if (!isPeek) hideBanner();
  if (state.mode === 'online') { sendAction(action); return; }
  performLocal(action);
}

// ============================================================================
// Card preview (pointer devices)
// ============================================================================
let previewX = 0;
let previewY = 0;
let previewFor = null;

function showPreview(node, x, y) {
  const card = node._card;
  if (!card) return;
  previewX = x;
  previewY = y;
  if (previewFor !== node) {
    previewFor = node;
    el.previewCard.innerHTML = '';
    const big = createCard(card);
    big.removeAttribute('role');
    big.setAttribute('aria-hidden', 'true');
    el.previewCard.append(big);
    const info = getCardInfo(card);
    el.previewName.textContent = cardName(card);
    el.previewType.textContent = info.type;
    el.previewDesc.textContent = info.desc;
  }
  el.preview.classList.add('is-visible');
  positionPreview();
}

function positionPreview() {
  const pad = 16;
  const rect = el.preview.getBoundingClientRect();
  let x = previewX + pad;
  let y = previewY - rect.height / 2;
  if (x + rect.width > window.innerWidth - pad) x = previewX - rect.width - pad;
  y = Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad));
  el.preview.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

function hidePreview() {
  previewFor = null;
  el.preview.classList.remove('is-visible');
}
// ============================================================================
// AI Heuristics - Strategic Action Selection
// ============================================================================

/**
 * Get the point value of a card rank
 */
function getCardPointValue(rank) {
  if (rank === 'A') return 1;
  if (['J', 'Q', 'K'].includes(rank)) return 0;
  return parseInt(rank) || 0;
}

/**
 * Find a card by ID in the observation data (for AI scoring)
 */
function findCardInObservation(cardId, obs) {
  // Check hand
  let card = obs.myHand.find(c => c.id === cardId);
  if (card) return card;

  // Check seven revealed/drawn cards
  if (obs.sevenDrawnCard && obs.sevenDrawnCard.id === cardId) return obs.sevenDrawnCard;
  if (obs.sevenRevealedCards) {
    card = obs.sevenRevealedCards.find(c => c.id === cardId);
    if (card) return card;
  }

  // Check scrap
  card = obs.scrap.find(c => c.id === cardId);
  if (card) return card;

  return null;
}

/**
 * Calculate threat level from opponents (0-1 scale)
 * Higher = more urgent to act defensively
 */
function calculateThreatLevel(obs) {
  let maxThreat = 0;

  // Check all opponents
  for (const opp of obs.opponents) {
    const progress = opp.points / opp.goal;
    maxThreat = Math.max(maxThreat, progress);
  }

  return maxThreat;
}

/**
 * Check if an opponent has a Queen (protects from one-offs targeting their stuff)
 */
function opponentHasQueen(obs, opponentIndex) {
  const opp = obs.opponents.find(o => o.playerIndex === opponentIndex);
  if (!opp) return false;
  return opp.permanents.some(p => p.type === 'queen');
}

/**
 * Get the total point value an opponent has on the board
 */
function getOpponentBoardValue(obs, opponentIndex) {
  const opp = obs.opponents.find(o => o.playerIndex === opponentIndex);
  if (!opp) return 0;

  let value = 0;
  for (const pc of opp.pointCards) {
    // Only count cards they control
    if (pc.controller === opponentIndex) {
      value += getCardPointValue(pc.card.rank);
    }
  }
  return value;
}

/**
 * Score an action for the AI
 * Higher score = better action
 */
function scoreAction(action, obs, gameState) {
  const parts = action.split(':');
  const actionType = parts[0];
  const cardId = parts[1] ? parseInt(parts[1]) : null;
  const targetId = parts[2] ? parseInt(parts[2]) : null;

  const card = cardId ? findCardInObservation(cardId, obs) : null;
  const threatLevel = calculateThreatLevel(obs);
  const pointsToWin = obs.myGoal - obs.myPoints;

  // Base scores by action type
  let score = 0;

  // =========================================================================
  // WINNING MOVES - Highest priority
  // =========================================================================

  if (actionType === 'point' && card) {
    const pointValue = getCardPointValue(card.rank);
    if (pointValue >= pointsToWin) {
      return 10000; // Instant win!
    }
    // Score based on how close this gets us to winning
    score = 100 + pointValue * 10;
    // Bonus if we're close to winning
    if (obs.myPoints + pointValue >= obs.myGoal * 0.7) {
      score += 50;
    }
  }

  // =========================================================================
  // SCUTTLING - Deny opponent points
  // =========================================================================

  if (actionType === 'scuttle' && card) {
    // Find target card value
    let targetValue = 0;
    for (const opp of obs.opponents) {
      for (const pc of opp.pointCards) {
        if (pc.card.id === targetId) {
          targetValue = getCardPointValue(pc.card.rank);
          break;
        }
      }
    }

    // Base score for scuttling
    score = 80 + targetValue * 8;

    // Higher priority if opponent is close to winning
    if (threatLevel > 0.6) {
      score += 100 * threatLevel;
    }

    // Prefer scuttling high-value targets
    if (targetValue >= 8) score += 30;
  }

  // =========================================================================
  // ONE-OFFS - Tactical plays
  // =========================================================================

  if (actionType === 'oneoff' && card) {
    const rank = card.rank;

    switch (rank) {
      case 'A': // Destroy all point cards
        // Great if opponent has many points
        let totalOppPoints = 0;
        for (const opp of obs.opponents) {
          totalOppPoints += opp.points;
        }
        if (totalOppPoints > obs.myPoints + 5) {
          score = 200 + totalOppPoints * 5;
        } else if (totalOppPoints > 10) {
          score = 100 + totalOppPoints * 3;
        } else {
          score = 20; // Not worth it if opponent has few points
        }
        break;

      case '2': // Destroy target permanent (when used as one-off)
        score = 60;
        // Prioritize destroying Kings (reduces their goal) and Queens (protection)
        // Target info would be in parts[2] if specified
        break;

      case '3': // Retrieve from scrap
        score = 40;
        // Better if there are good cards in scrap
        if (obs.scrap.some(c => ['K', 'Q', 'A'].includes(c.rank))) {
          score = 70;
        }
        break;

      case '4': // Force opponent to discard 2
        score = 55;
        // Better against opponent with many cards
        const targetOpp = obs.opponents[0]; // Primary opponent
        if (targetOpp && targetOpp.handSize >= 5) {
          score = 85;
        }
        break;

      case '5': // Discard 1, draw 3
        score = 50;
        // Better if we have low hand size
        if (obs.myHand.length <= 3) {
          score = 75;
        }
        break;

      case '6': // Destroy all permanents
        let totalPermValue = 0;
        for (const opp of obs.opponents) {
          totalPermValue += opp.permanents.length * 15;
          // Extra value for destroying Kings
          totalPermValue += opp.permanents.filter(p => p.type === 'king').length * 20;
        }
        // Subtract value of our own permanents
        totalPermValue -= obs.myPermanents.length * 10;
        score = Math.max(10, 50 + totalPermValue);
        break;

      case '7': // Draw and play from deck
        score = 65;
        break;

      case '9': // Return permanent to hand
        score = 70;
        // Prioritize bouncing Kings
        break;
    }

    // Boost one-offs when opponent is threatening
    if (threatLevel > 0.7 && ['A', '6', '9'].includes(rank)) {
      score += 80;
    }
  }

  // =========================================================================
  // PERMANENTS - Long-term advantage
  // =========================================================================

  if (actionType === 'permanent' && card) {
    const rank = card.rank;

    switch (rank) {
      case 'K': // King reduces goal
        // Very valuable! Each King makes winning easier
        const currentKings = obs.myPermanents.filter(p => p.type === 'king').length;
        score = 180 - currentKings * 30; // Less valuable if we already have Kings
        // Even more valuable if we're behind
        if (obs.myPoints < obs.opponents[0]?.points) {
          score += 40;
        }
        break;

      case 'Q': // Queen protects from targeting
        score = 90;
        // More valuable if opponent has targeting cards (we can't always know)
        if (!obs.myPermanents.some(p => p.type === 'queen')) {
          score += 20; // First Queen is most valuable
        }
        break;

      case '8': // Glasses - see opponent's hand
        score = 45;
        break;
    }
  }

  // =========================================================================
  // JACK - Steal point cards
  // =========================================================================

  if (actionType === 'permanent' && card && card.rank === 'J') {
    // Jack targets a point card to steal
    let targetValue = 0;
    for (const opp of obs.opponents) {
      for (const pc of opp.pointCards) {
        if (pc.card.id === targetId) {
          targetValue = getCardPointValue(pc.card.rank);
          break;
        }
      }
    }
    score = 120 + targetValue * 10;

    // Check if this would win the game
    if (obs.myPoints + targetValue >= obs.myGoal) {
      return 9500; // Almost as good as direct win
    }
  }

  // =========================================================================
  // COUNTER DECISIONS
  // =========================================================================

  if (actionType === 'counter') {
    const pending = gameState.pendingOneOff;
    if (pending) {
      const oneOffRank = pending.card.rank;

      // Always counter Aces and 6s if they hurt us significantly
      if (oneOffRank === 'A' && obs.myPoints > 10) {
        score = 300; // Counter the Ace!
      } else if (oneOffRank === '6' && obs.myPermanents.length >= 2) {
        score = 250; // Protect our permanents
      } else if (oneOffRank === '4') {
        score = 150; // Counter discard
      } else if (oneOffRank === '9' && obs.myPermanents.some(p => p.type === 'king')) {
        score = 200; // Protect our King
      } else {
        score = 50; // Generic counter value
      }
    }
  }

  if (actionType === 'pass') {
    // Passing is usually low priority, but sometimes correct
    if (gameState.phase === 'counter') {
      // In counter phase, passing is often fine if the one-off isn't too scary
      score = 30;
    } else {
      score = 5;
    }
  }

  // =========================================================================
  // DRAWING - Default action when nothing better
  // =========================================================================

  if (actionType === 'draw') {
    score = 25;
    // Drawing is better with low hand size
    if (obs.myHand.length <= 2) {
      score = 45;
    }
    // Drawing is worse when close to winning (should be playing cards)
    if (pointsToWin <= 5) {
      score = 10;
    }
  }

  // =========================================================================
  // DISCARD DECISIONS (for 4 and 5 effects)
  // =========================================================================

  if (actionType === 'discard' || actionType === 'five_discard') {
    if (card) {
      // Prefer discarding low-value cards
      const pointValue = getCardPointValue(card.rank);
      // Invert: lower point value = higher score for discarding
      score = 100 - pointValue * 8;
      // Never want to discard Kings or Queens
      if (['K', 'Q'].includes(card.rank)) {
        score = 5;
      }
    }
  }

  // =========================================================================
  // CHOOSE FROM SCRAP (for 3 effect)
  // =========================================================================

  if (actionType === 'choose') {
    if (card) {
      // Prefer retrieving high-value cards
      if (card.rank === 'K') score = 150;
      else if (card.rank === 'Q') score = 120;
      else if (card.rank === 'A') score = 100;
      else if (['2', '9'].includes(card.rank)) score = 80;
      else score = 30 + getCardPointValue(card.rank) * 5;
    }
  }

  // =========================================================================
  // SEVEN ACTIONS - Play from revealed cards
  // =========================================================================

  if (actionType.startsWith('seven_')) {
    // Strip 'seven_' prefix and score the underlying action
    const subAction = action.replace('seven_', '');
    score = scoreAction(subAction, obs, gameState);
    // Slight bonus since we're forced to play something
    score += 5;
  }

  if (actionType === 'scrap_seven') {
    // Scrapping is usually bad, only do if card is truly useless
    score = 15;
  }

  // =========================================================================
  // JOKER (Cutthroat/Team variants)
  // =========================================================================

  if (actionType === 'joker') {
    // Stealing a royal is powerful
    score = 200;
  }

  // =========================================================================
  // THREAT-BASED ADJUSTMENTS
  // =========================================================================

  // If opponent is very close to winning, boost aggressive/defensive actions
  if (threatLevel > 0.8) {
    if (['scuttle', 'oneoff', 'counter'].includes(actionType)) {
      score *= 1.5;
    }
  }

  // Add small random factor to break ties (1-5 points)
  score += Math.random() * 5;

  return score;
}

/**
 * Select the best action from a list using heuristic scoring
 */
function selectBestAction(actions, obs, gameState) {
  if (actions.length === 0) return null;
  if (actions.length === 1) return actions[0];

  let bestAction = actions[0];
  let bestScore = -Infinity;

  for (const action of actions) {
    const score = scoreAction(action, obs, gameState);
    if (score > bestScore) {
      bestScore = score;
      bestAction = action;
    }
  }

  return bestAction;
}

// ============================================================================
// End AI Heuristics
// ============================================================================

// ============================================================================
// Local play: human moves and the AI loop
// ============================================================================

/**
 * Mirror of the room server's public move log: moves that would reveal a
 * hidden card (a Seven's draw or reveal resolving on a pass) are described
 * without the cards. Every move goes through here before it is shown.
 */
function publicMessage(playerIndex, action, message, phaseAfter, currentAfter) {
  const verb = action.split(':')[0];
  if (verb === 'peek') return `Player ${playerIndex} looks through their Glasses`;
  if (verb === 'pass') {
    if (phaseAfter === 'resolve_seven_choose') return `Player ${currentAfter} looks at two cards from the deck and chooses one to play`;
    if (phaseAfter === 'resolve_seven') return `Player ${currentAfter} draws a card to play`;
    if (phaseAfter === 'royal_response') return 'Waiting for a Royal response';
    return message;
  }
  if ([
    'draw', 'point', 'oneoff', 'permanent', 'scuttle', 'counter', 'choose',
    'discard', 'five_discard', 'scrap_seven', 'seven_point', 'seven_oneoff',
    'seven_permanent', 'seven_scuttle', 'joker', 'seven_joker', 'nine_response',
  ].includes(verb)) return message;
  return `Player ${playerIndex} acts`;
}

/** Apply one move to the local engine and log it. */
function applyLocal(playerIndex, action) {
  const result = state.game.action(playerIndex, action);
  if (!result.success) return result;
  const obs = state.game.getObservation(state.playerIndex);
  addHistory(publicMessage(playerIndex, action, result.message || '', obs.phase, obs.currentPlayer), playerIndex);
  return result;
}

async function performLocal(action) {
  if (action.startsWith('peek:')) {
    // Glasses peeks are free actions, allowed while others take their turns.
    if (applyLocal(state.playerIndex, action).success) render();
    return;
  }
  if (state.aiRunning) return;
  const result = applyLocal(state.playerIndex, action);
  if (!result.success) {
    setStatus('That move isn’t allowed.');
    render();
    return;
  }
  state.lastEvent = '';
  state.selectedId = null;
  state.targetFilter = null;
  if (el.scrapDialog.open) closeDialog(el.scrapDialog);
  render();
  if (action.startsWith('peek:')) return;
  if (checkGameEnd()) return;
  await runAITurn();
}

function getAIThinkTime() {
  return AI_THINK_MIN + Math.random() * (AI_THINK_MAX - AI_THINK_MIN);
}

/** Which AI must act now, honoring the phase machine. */
function nextAIActor(gameState) {
  const ai = getAIPlayers();
  const n = getNumPlayers();
  switch (gameState.phase) {
    case 'play':
      return ai.includes(gameState.currentPlayer) ? gameState.currentPlayer : null;
    case 'counter':
      if (!gameState.pendingOneOff) return null;
      for (const p of ai) {
        if (state.game.getValidActions(p).some((a) => !a.startsWith('peek:'))) return p;
      }
      return null;
    case 'royal_response':
      if (!gameState.pendingRoyal) return null;
      for (const p of ai) {
        if (gameState.pendingRoyal.respondersRemaining.includes(p)) return p;
      }
      return null;
    case 'resolve_four': {
      const d = gameState.discardingPlayer ?? ((gameState.currentPlayer + 1) % n);
      return ai.includes(d) ? d : null;
    }
    default:
      return ai.includes(gameState.currentPlayer) ? gameState.currentPlayer : null;
  }
}

async function runAITurn() {
  if (state.aiRunning || state.mode !== 'local') return;
  const token = state.gameToken;
  state.aiRunning = true;
  render();
  try {
    for (let i = 0; i < 200; i++) {
      if (token !== state.gameToken || state.mode !== 'local') return;
      if (checkGameEnd()) return;

      // The AI reads the engine's phase machine; nothing here is rendered.
      const gameState = state.game.getState();
      const actor = nextAIActor(gameState);

      if (actor === null) {
        // The human's decision. Skip pointless prompts.
        const mine = state.game.getValidActions(state.playerIndex).filter((a) => !a.startsWith('peek:'));
        const noCounter = gameState.phase === 'counter' && mine.includes('pass') && !mine.some((a) => a.startsWith('counter:'));
        const noBlock = gameState.phase === 'royal_response' && mine.includes('pass') && !mine.some((a) => a.startsWith('nine_response:'));
        if (noCounter || noBlock) {
          render();
          setStatus(noCounter ? 'You have no 2 to counter with, so it resolves.' : 'You have no 9 to block with.');
          await delay(AUTO_PASS_DELAY);
          if (token !== state.gameToken) return;
          applyLocal(state.playerIndex, 'pass');
          render();
          continue;
        }
        break;
      }

      state.thinkingSeat = actor;
      render();
      await delay(getAIThinkTime());
      if (token !== state.gameToken) return;

      const actions = state.game.getValidActions(actor).filter((a) => !a.startsWith('peek:'));
      state.thinkingSeat = null;
      if (actions.length === 0) break;
      const obs = state.game.getObservation(actor);
      const action = selectBestAction(actions, obs, gameState);
      const result = applyLocal(actor, action);
      if (!result.success) break;
      // Hand control straight back when the human is up next.
      if (checkGameEnd()) return;
      if (nextAIActor(state.game.getState()) === null) continue;
      render();
      await delay(/oneoff|scuttle|counter|joker/.test(action) ? RESOLUTION_PAUSE : 280);
    }
  } finally {
    if (token === state.gameToken) {
      state.aiRunning = false;
      state.thinkingSeat = null;
      if (state.mode === 'local' && state.game && !checkGameEnd()) {
        render();
        if (state.view?.phase === 'resolve_three' && canAct(state.view)) openScrap();
      }
    }
  }
}

function checkGameEnd() {
  if (state.mode !== 'local' || !state.game) return false;
  if (state.gameOver) return true;
  const obs = state.game.getObservation(state.playerIndex);
  if (obs.winner === null || obs.winner === undefined) {
    if (!obs.isDraw) return false;
  }
  finishGame({ winner: obs.isDraw ? null : obs.winner, isDraw: !!obs.isDraw });
  return true;
}

// ============================================================================
// Game over
// ============================================================================
function finishGame({ winner, isDraw }) {
  state.gameOver = true;
  state.selectedId = null;
  state.targetFilter = null;
  stopTimer();
  render();

  const elapsed = formatTime(state.gameStartTime);
  const me = state.playerIndex;
  const team = state.variant === 'team';
  let title;
  let kicker = 'Game over';
  let message;
  let outcome;
  if (isDraw) {
    title = 'It’s a draw';
    message = 'Three passes in a row with an empty deck.';
    outcome = 'draw';
  } else if (winner === me || (team && me >= 0 && winner % 2 === me % 2)) {
    title = team ? 'Your team wins' : 'You win';
    kicker = 'Victory';
    message = team && winner !== me ? 'Your partner reached the goal.' : 'You reached the goal.';
    outcome = 'win';
  } else {
    title = team ? 'Your team lost' : (me < 0 ? `${seatLabel(winner)} wins` : 'You lost');
    kicker = 'Defeat';
    message = `${seatLabel(winner)} reached the goal${team ? ' for the other team' : ''}.`;
    outcome = 'loss';
  }
  el.gameOverDialog.dataset.outcome = outcome;
  el.gameOverKicker.textContent = kicker;
  el.gameOverTitle.textContent = title;
  el.gameOverMessage.textContent = `${message} Time: ${elapsed}.`;
  state.lastEvent = '';
  setStatus(`${title}. ${message}`);

  // Final scores, you first
  el.gameOverScores.innerHTML = '';
  const view = state.view;
  if (view) {
    const order = me >= 0 ? [me, ...seatOrder()] : seatOrder();
    for (const i of order) {
      const p = view.players[i];
      if (!p) continue;
      const li = document.createElement('li');
      if (!isDraw && (i === winner)) li.classList.add('is-winner');
      const name = document.createElement('span');
      name.textContent = seatLabel(i);
      const pts = document.createElement('b');
      pts.textContent = `${p.points}/${p.goal}`;
      li.append(name, pts);
      el.gameOverScores.append(li);
    }
  }
  populateGameOverChronicle();
  updatePlayAgain();
  openGameOver();
}

function openGameOver() {
  if (!el.gameOverDialog.open) openDialog(el.gameOverDialog, { focus: el.playAgain });
}

function updatePlayAgain() {
  if (state.mode === 'online') {
    el.leaveGame.textContent = 'Leave room';
    updateReadyStatus();
  } else {
    el.leaveGame.textContent = 'Change variant';
    el.playAgain.textContent = 'Play again';
    el.playAgain.disabled = false;
  }
}

function populateGameOverChronicle() {
  el.gameOverHistory.innerHTML = '';
  for (const entry of state.history) {
    el.gameOverHistory.append(chronicleItem(entry, formatChronicleEntry(entry)));
  }
}

// ============================================================================
// Chronicle
// ============================================================================
const CARD_CODE = /\b(10|[2-9AJQK])([HDCS])\b/g;
const SUIT_FROM_CODE = { H: '♥', D: '♦', C: '♣', S: '♠' };

/** Normalize an engine/server message: card codes to symbols, seats to names. */
function normalizeMessage(raw) {
  let text = String(raw || '').trim();
  let subjectIndex = null;
  // "Player N does X": N is the subject. It isn't always the player who
  // acted (a pass can resolve someone else's Seven), so keep it separately.
  const lead = text.match(/^Player (\d+) /);
  if (lead) {
    subjectIndex = parseInt(lead[1], 10);
    text = text.slice(lead[0].length);
  }
  text = text
    .replace(CARD_CODE, (_, r, s) => `${r}${SUIT_FROM_CODE[s]}`)
    .replace(/Player (\d+)'s/g, (_, n) => seatPossessive(parseInt(n, 10)))
    .replace(/Player (\d+)/g, (_, n) => seatRef(parseInt(n, 10)));
  return { text, subjectIndex };
}

function addHistory(raw, playerIndex) {
  const { text, subjectIndex } = normalizeMessage(raw);
  const entry = { text, subject: subjectIndex !== null, playerIndex: subjectIndex ?? playerIndex };
  state.history.push(entry);
  if (state.history.length > MAX_HISTORY) {
    state.history.shift();
    el.chronicleList.querySelector('li')?.remove();
  }
  state.chronicleQueue.push(entry);
  processChronicleQueue();
  if (entry.playerIndex !== state.playerIndex) state.lastEvent = plainEvent(entry);
}

const PLAIN_PHRASES = [
  [/ as Royal - opponents may respond$/, ' as a royal'],
  [/ on point card$/, ' on a point card'],
  [/^retrieves card from scrap$/, 'takes a card from the scrap'],
  [/^passes on responding to Royal$/, 'doesn’t block'],
  [/^Waiting for a Royal response$/, 'Waiting to see if anyone blocks'],
  [/ - Royal returned to (.+)$/, ', sending the royal back to $1'],
  [/^No response - (\S+) takes effect$/, 'No one blocks; $1 takes effect'],
  [/^acts$/, 'makes a move'],
  [/^(.+) one-off from 7$/, '$1 one-off from their Seven'],
  [/ from 7$/, ' from their Seven'],
];

/** One plain sentence for the status line. */
function plainEvent(entry) {
  let text = entry.text;
  for (const [re, to] of PLAIN_PHRASES) text = text.replace(re, to);
  if (!entry.subject) return capitalize(text);
  return `${seatLabel(entry.playerIndex)} ${text}.`;
}

function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? '' : '.') : '';
}

function chronicleItem(entry, text) {
  const li = document.createElement('li');
  const me = entry.playerIndex === state.playerIndex;
  // Results with no subject ("One-off was countered") belong to the table.
  li.className = `entry ${!entry.subject ? 'is-table' : me ? 'is-me' : isPartner(entry.playerIndex) ? 'is-partner' : 'is-foe'}`;
  const who = document.createElement('span');
  who.className = 'entry-who';
  who.textContent = entry.subject ? seatLabel(entry.playerIndex) : 'Table';
  const body = document.createElement('span');
  body.className = 'entry-text';
  body.textContent = text;
  li.append(who, body);
  return li;
}

async function processChronicleQueue() {
  if (state.isTyping) return;
  const token = state.gameToken;
  while (state.chronicleQueue.length) {
    const entry = state.chronicleQueue.shift();
    const text = formatChronicleEntry(entry);
    el.chronicleList.querySelector('.is-latest')?.classList.remove('is-latest');
    const li = chronicleItem(entry, reduceMotion.matches ? text : '');
    li.classList.add('is-latest');
    el.chronicleList.append(li);
    el.chronicleList.scrollTop = el.chronicleList.scrollHeight;
    if (reduceMotion.matches) continue;
    state.isTyping = true;
    const body = li.querySelector('.entry-text');
    body.classList.add('is-typing');
    // Speed up when entries pile up so the log never lags far behind play.
    const speed = state.chronicleQueue.length > 2 ? 4 : TYPEWRITER_SPEED;
    for (let i = 0; i < text.length; i++) {
      if (token !== state.gameToken) break;
      body.textContent += text[i];
      if (i % 6 === 0) el.chronicleList.scrollTop = el.chronicleList.scrollHeight;
      await delay(speed);
    }
    body.textContent = text;
    body.classList.remove('is-typing');
    el.chronicleList.scrollTop = el.chronicleList.scrollHeight;
    state.isTyping = false;
    if (token !== state.gameToken) return;
    await delay(120);
  }
}

function resetChronicle() {
  state.gameToken++;
  state.history = [];
  state.chronicleQueue = [];
  state.isTyping = false;
  state.lastEvent = '';
  el.chronicleList.innerHTML = '';
}

/** Dramatic chronicle prose from a normalized engine or server message. */
function formatChronicleEntry(entry) {
  const pIndex = entry.playerIndex;
  const isHero = pIndex === state.playerIndex;
  const actor = isHero ? 'Hero' : seatLabel(pIndex);
  const actorPossessive = `${actor}'s`;
  const t = entry.text;
  let m;

  if (!entry.subject) {
    if (t === 'One-off was countered') return '🛡️ The one-off is COUNTERED!';
    if (t === 'All point cards moved to scrap') return '💀 ALL point cards crumble to dust!';
    if (t === 'All permanents moved to scrap') return '💥 The battlefield trembles! ALL PERMANENTS are swept away!';
    if (t === 'Permanent destroyed') return '💥 A permanent is DESTROYED!';
    if (t.startsWith('Permanent returned to hand')) return '🌀 A permanent is banished back to hand!';
    if (t === 'Choose a card from scrap') return '🌟 The scrap pile stirs…';
    if (t === 'No cards to choose from') return '🌟 The scrap pile is empty. Nothing stirs.';
    if (t.startsWith('Card scrapped')) return '🗑️ The Seven’s card can’t be played. Into the scrap it goes.';
    if ((m = t.match(/^No response - (\S+) takes effect/))) return `👑 No one blocks. ${m[1]} takes effect!`;
    if (t === 'Waiting for a Royal response') return `⏳ ${actor} lets the royal pass…`;
    if (t.includes('consecutive passes')) return '🤝 Three passes in a row. The battle ends in a draw!';
    if (t === 'Deck is empty') return '🫙 The deck is empty!';
    if ((m = t.match(/^(.+) must discard (\d+) cards/))) return `💨 ${capitalize(m[1]).replace(/\.$/, '')} must surrender ${m[2]} cards!`;
    if ((m = t.match(/^(.+) has no cards to discard/))) return `💨 ${capitalize(m[1]).replace(/\.$/, '')} has nothing left to surrender!`;
    return `⚔️ ${capitalize(t)}`;
  }

  if (t === 'draws a card') {
    return isHero ? '🎴 Hero draws from the mystical deck!' : `🎴 ${actor} reaches for a card…`;
  }
  if ((m = t.match(/^draws (\d+) cards/))) {
    return isHero ? `🎴 Hero draws ${m[1]} cards from the deck!` : `🎴 ${actor} draws ${m[1]} cards…`;
  }
  if (t === 'draws a card to play') return `✨ ${actor} draws a card and must play it…`;
  if (t.startsWith('looks at two cards')) return `✨ ${actor} peers at the top two cards of the deck…`;
  if (t === 'looks through their Glasses') return `👓 ${actor} peers through the Glasses…`;
  if (t === 'must discard a card, then draws 3') {
    return isHero ? '🔮 Hero channels the Five! Sacrifice 1, draw 3!' : `🔮 ${actor} invokes the Five! Cards shift and flow…`;
  }

  if ((m = t.match(/^plays (\S+) for (\d+) points?/))) {
    return isHero ? `💎 Hero claims ${m[1]} for ${m[2]} points!` : `💎 ${actor} hoards ${m[1]} worth ${m[2]} points!`;
  }
  if ((m = t.match(/^plays (\S+) as permanent/))) {
    const rank = m[1].replace(/[♥♦♣♠]/g, '');
    if (rank === '8') return isHero ? `👓 Hero equips ${m[1]}! The Spectacles of Truth reveal all!` : `👓 ${actor} dons ${m[1]}! Your hand is exposed!`;
    if (rank === 'Q') return isHero ? `👑 Hero summons ${m[1]}! Royal protection surrounds the realm!` : `👑 ${actor} deploys ${m[1]}! A protective aura forms…`;
    if (rank === 'K') return isHero ? `🏰 Hero crowns ${m[1]}! The goal draws closer!` : `🏰 ${actor} plays ${m[1]}! The goal shifts in their favor…`;
    return `🎪 ${actor} establishes ${m[1]}!`;
  }
  if ((m = t.match(/^plays (\S+) as Royal/))) return `👑 ${actor} raises ${m[1]}! Will anyone answer with a Nine?`;
  if ((m = t.match(/^plays (\S+) on point card/))) {
    return isHero ? `🎭 Hero plays ${m[1]}! A point card is STOLEN!` : `🎭 ${actor} plays ${m[1]}! A point card is snatched away!`;
  }
  if ((m = t.match(/^plays (\S+) to transfer point card to (.+)$/))) return `🎭 ${actor} plays ${m[1]}! A point card passes to ${m[2]}!`;

  if ((m = t.match(/^plays (\S+) as one-off( from 7)?/))) {
    const card = m[1];
    const rank = card.replace(/[♥♦♣♠]/g, '');
    const prefix = m[2] ? '✨ [From the Seven] ' : '';
    const effects = {
      A: { hero: `⚡ Hero plays ${card}! ALL point cards are OBLITERATED!`, foe: `⚡ ${actor} plays ${card}! Points crumble to dust!` },
      2: { hero: `🔥 Hero unleashes ${card}!`, foe: `🔥 ${actor} attacks with ${card}!` },
      3: { hero: `🌟 Hero invokes ${card}! A card rises from the scrap!`, foe: `🌟 ${actor} channels ${card}! Something stirs in the scrap pile…` },
      4: { hero: `💨 Hero casts ${card}! A foe must discard 2 cards!`, foe: `💨 ${actor} plays ${card}! Cards must be surrendered!` },
      5: { hero: `🔮 Hero channels ${card}!`, foe: `🔮 ${actor} invokes ${card}! Cards shift and flow…` },
      6: { hero: `💥 Hero summons ${card}! ALL permanents are ANNIHILATED!`, foe: `💥 ${actor} unleashes ${card}! Permanents shatter!` },
      7: { hero: `✨ Hero reveals ${card}! Fate shows its cards…`, foe: `✨ ${actor} plays ${card}! The deck’s secrets stir!` },
      9: { hero: `🌀 Hero casts ${card}! A permanent is BANISHED!`, foe: `🌀 ${actor} invokes ${card}! A permanent returns to hand!` },
    };
    const line = effects[rank] ? (isHero ? effects[rank].hero : effects[rank].foe) : `⚡ ${actor} plays ${card} as a one-off!`;
    return prefix ? prefix + line.replace(/^\S+ /, '') : line;
  }
  if ((m = t.match(/^plays (\S+) from 7/))) return `✨ [From the Seven] ${actor} plays ${m[1]}!`;

  if ((m = t.match(/^scuttles with (\S+)/))) {
    return isHero ? `⚔️ Hero’s ${m[1]} SCUTTLES an enemy point card!` : `⚔️ ${actorPossessive} ${m[1]} SCUTTLES a point card!`;
  }
  if ((m = t.match(/^counters with (\S+)/))) {
    return isHero ? `🛡️ Hero counters with ${m[1]}! The spell is BLOCKED!` : `🛡️ ${actor} counters with ${m[1]}! The magic is disrupted!`;
  }
  if ((m = t.match(/^discards (\S+), draws (\d+) cards/))) {
    return `🔮 ${actor} sacrifices ${m[1]} and draws ${m[2]} cards!`;
  }
  if ((m = t.match(/^discards (\S+)/))) {
    return isHero ? `📤 Hero reluctantly discards ${m[1]}…` : `📤 ${actor} discards ${m[1]}…`;
  }
  if (t === 'finishes discarding') return `📤 ${actor} finishes discarding.`;
  if (t === 'retrieves card from scrap') {
    return isHero ? '🌟 Hero retrieves a card from the fallen!' : `🌟 ${actor} reclaims a card from the scrap!`;
  }
  if ((m = t.match(/^uses Joker( from 7)? to steal (\S+) from (.+)$/))) {
    return isHero ? `🃏 Hero unleashes the JOKER! ${m[2]} is stolen from ${m[3]}!` : `🃏 ${actor} plays the dreaded JOKER! ${m[2]} is taken from ${m[3]}!`;
  }
  if ((m = t.match(/^uses Joker( from 7)? to transfer (\S+) from (.+) to (.+)$/))) {
    return `🃏 ${actor} plays the JOKER! ${m[2]} passes from ${m[3]} to ${m[4]}!`;
  }
  if (t.startsWith('plays Joker')) return `🃏 ${actor} plays a Joker… but it finds no target.`;
  if ((m = t.match(/^responds with (\S+)/))) return `🌀 ${actor} answers with ${m[1]}! The royal is sent back to hand!`;
  if (t === 'passes on responding to Royal') return `⏳ ${actor} lets the royal pass…`;
  if (t === 'passes') return isHero ? '⏳ Hero watches and waits…' : `⏳ ${actor} hesitates…`;
  if (t === 'acts') return `… ${actor} makes a quiet move.`;
  if ((m = t.match(/^reveals .* - choose one to play$/))) return `✨ ${actor} looks at the top two cards…`;
  if (t.includes('and must play it')) return `✨ ${actor} draws a card and must play it…`;

  return `⚔️ ${actor}: ${t}`;
}

// ============================================================================
// Phase banner
// ============================================================================
let bannerTimer = null;

function showBanner(text) {
  el.bannerText.textContent = text;
  el.banner.classList.remove('is-on');
  void el.banner.offsetWidth;
  el.banner.classList.add('is-on');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.banner.classList.remove('is-on'), reduceMotion.matches ? BANNER_MS * 0.8 : BANNER_MS);
}

function hideBanner() {
  clearTimeout(bannerTimer);
  el.banner.classList.remove('is-on');
}

/**
 * Sweep "Your turn" across the table when a normal turn comes round. Special
 * phases (counter, discard, the Seven) don't get it: the zone in the middle
 * and the pill are the cue, and the banner would cover them.
 */
function maybeBanner(view) {
  if (state.gameOver) return;
  const mine = canAct(view) && view.phase === 'play';
  if (!mine) { state.bannerKey = null; return; }
  if (state.bannerKey) return;
  state.bannerKey = 'play';
  if (state.history.length) showBanner('Your turn');
}

// ============================================================================
// Timer
// ============================================================================
function formatTime(startTime) {
  if (!startTime) return '0:00';
  const elapsed = Math.floor((Date.now() - startTime) / 1000);
  return `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
}

function startTimer() {
  stopTimer();
  state.gameStartTime = Date.now();
  el.timerValue.textContent = '0:00';
  state.timerId = setInterval(() => { el.timerValue.textContent = formatTime(state.gameStartTime); }, 1000);
}

function stopTimer() {
  if (state.timerId) clearInterval(state.timerId);
  state.timerId = null;
}

// ============================================================================
// Dialogs
// ============================================================================
function openDialog(dialog, { focus } = {}) {
  if (dialog.open) return;
  const active = document.activeElement;
  dialog._returnFocus = active && active !== document.body ? active : null;
  hidePreview();
  dialog.showModal();
  const visible = (n) => (n.checkVisibility ? n.checkVisibility() : n.offsetParent !== null);
  const target = focus || [...dialog.querySelectorAll('button:not(:disabled), input:not([type="hidden"]), [tabindex="0"]')].find(visible);
  target?.focus();
}

function closeDialog(dialog) {
  if (dialog.open) dialog.close();
}

function anyDialogOpen() {
  return [el.startDialog, el.lobbyDialog, el.rulesDialog, el.scrapDialog, el.menuDialog, el.gameOverDialog].some((d) => d.open);
}

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('close', () => {
    const back = dialog._returnFocus;
    dialog._returnFocus = null;
    if (anyDialogOpen()) return;
    if (back && back.isConnected && !back.closest('dialog:not([open])')) {
      back.focus({ preventScroll: true });
    } else if (state.mode) {
      (el.actions.querySelector('button:not(:disabled)') || el.hand.querySelector('.card') || el.deck).focus({ preventScroll: true });
    }
  });
  // Click on the backdrop closes dismissable sheets.
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog || dialog.dataset.sticky !== undefined) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      dialog.dispatchEvent(new Event('cancel', { cancelable: true })) && closeDialog(dialog);
    }
  });
}

// The start screen can't be dismissed; the lobby's Escape means Back.
el.startDialog.dataset.sticky = '';
el.startDialog.addEventListener('cancel', (e) => e.preventDefault());
el.startDialog.addEventListener('close', () => {
  if (!state.mode && !el.lobbyDialog.open) setTimeout(() => { if (!state.mode && !anyDialogOpen()) openDialog(el.startDialog); }, 0);
});
el.lobbyDialog.dataset.sticky = '';
el.lobbyDialog.addEventListener('cancel', (e) => { e.preventDefault(); lobbyBack(); });
el.gameOverDialog.dataset.sticky = '';

// --- Start screen -----------------------------------------------------------
function selectedVariant() {
  return document.querySelector('input[name="variant"]:checked')?.value || 'classic';
}

function syncVariantLabels() {
  const name = variantName(selectedVariant());
  el.startRulesVariant.textContent = name;
  el.createRoomVariant.textContent = name;
}

document.querySelectorAll('input[name="variant"]').forEach((input) => input.addEventListener('change', syncVariantLabels));

function showStart() {
  stopTimer();
  state.mode = null;
  state.game = null;
  state.gameOver = false;
  el.app.dataset.mode = '';
  closeChronicle();
  for (const d of [el.lobbyDialog, el.rulesDialog, el.scrapDialog, el.menuDialog, el.gameOverDialog]) closeDialog(d);
  const room = new URLSearchParams(window.location.search).get('room');
  el.invite.hidden = !room;
  if (room) el.inviteCode.textContent = room.toUpperCase().slice(0, 12);
  setStatus('Pick a variant to start.', '');
  el.actions.innerHTML = '';
  el.selectedInfo.hidden = true;
  // Land on the screen itself: Tab reaches the variants first, then Play.
  openDialog(el.startDialog, { focus: room ? $('invite-join') : $('start-inner') });
}

function resetTableState() {
  resetChronicle();
  state.selectedId = null;
  state.targetFilter = null;
  state.prevHandIds = null;
  state.prevFieldIds = null;
  state.bannerKey = null;
  state.gameOver = false;
  state.aiRunning = false;
  state.thinkingSeat = null;
  hidePreview();
}

function startGame() {
  state.variant = selectedVariant();
  resetTableState();
  state.mode = 'local';
  state.playerIndex = 1;
  state.game = new CuttleGame({ variant: state.variant });
  el.variantChip.textContent = variantName();
  closeDialog(el.startDialog);
  closeDialog(el.gameOverDialog);
  startTimer();
  render();
  showBanner('Battle begins');
  runAITurn();
}

function leaveToStart() {
  if (state.mode === 'online') disconnectFromServer();
  state.gameToken++;
  showStart();
}

// --- Rules ------------------------------------------------------------------
function openRules(variant) {
  el.rulesTitle.textContent = `How to play ${variantName(variant)}`;
  el.rulesText.innerHTML = getRulesHTML(variant);
  openDialog(el.rulesDialog, { focus: $('close-rules') });
  el.rulesText.scrollTop = 0;
}

// --- Scrap ------------------------------------------------------------------
function openScrap() {
  const view = state.view;
  if (!view) return;
  const picking = canAct(view) && view.phase === 'resolve_three';
  el.scrapCards.innerHTML = '';
  if (!view.scrap.length) {
    const p = document.createElement('p');
    p.className = 'empty-note';
    p.textContent = 'Nothing has been scrapped yet.';
    el.scrapCards.append(p);
  }
  for (const card of view.scrap) {
    if (picking) {
      const b = createCard(card, { button: true, label: `Take the ${cardName(card)}` });
      b.addEventListener('click', () => {
        closeDialog(el.scrapDialog);
        perform(`choose:${card.id}`);
      });
      el.scrapCards.append(b);
    } else {
      el.scrapCards.append(createCard(card));
    }
  }
  el.scrapDialog.classList.toggle('is-picking', picking);
  el.scrapInstruction.textContent = picking
    ? 'Your Three: choose a card to take into your hand.'
    : `${view.scrap.length} card${view.scrap.length === 1 ? '' : 's'}, oldest first.`;
  $('close-scrap').textContent = picking ? 'Not yet' : 'Close';
  openDialog(el.scrapDialog, { focus: picking ? el.scrapCards.querySelector('button') : $('close-scrap') });
}

// --- Menu -------------------------------------------------------------------
function openMenu() {
  if (!state.mode) return;
  const me = state.view?.me;
  const parts = [variantName(), formatTime(state.gameStartTime)];
  if (me) parts.push(`${me.points}/${me.goal} points`);
  if (state.mode === 'online' && state.roomCode) parts.push(`Room ${state.roomCode}`);
  el.menuInfo.textContent = parts.join(' · ');
  el.newGame.textContent = state.mode === 'online' ? 'Leave this game' : 'New game';
  $('menu-title').textContent = state.mode === 'online' ? 'Menu' : 'Paused';
  openDialog(el.menuDialog, { focus: $('resume-game') });
}

// --- Chronicle sheet (phones) ------------------------------------------------
function chronicleIsSheet() {
  return !wideLayout.matches;
}

function openChronicle() {
  if (!chronicleIsSheet()) { el.chronicleTitle.focus(); return; }
  el.chronicle.classList.add('is-open');
  el.logToggle.setAttribute('aria-expanded', 'true');
  el.chronicleList.scrollTop = el.chronicleList.scrollHeight;
  el.chronicleTitle.focus({ preventScroll: true });
}

function closeChronicle(returnFocus = false) {
  if (!el.chronicle.classList.contains('is-open')) return;
  el.chronicle.classList.remove('is-open');
  el.logToggle.setAttribute('aria-expanded', 'false');
  if (returnFocus) el.logToggle.focus({ preventScroll: true });
}

function toggleChronicle() {
  if (el.chronicle.classList.contains('is-open')) closeChronicle(true);
  else openChronicle();
}

wideLayout.addEventListener('change', () => closeChronicle());

// ============================================================================
// Online play
// ============================================================================
function connectToServer(url) {
  if (state.socket) {
    state.socket.close();
    state.socket = null;
  }
  state.connectionLost = false;
  showLobbyState('connecting');
  let socket;
  try {
    socket = new WebSocket(url);
  } catch {
    showLobbyState('error', 'That server address doesn’t look right.');
    return;
  }
  state.socket = socket;

  socket.addEventListener('open', () => {
    if (state.socket !== socket) return;
    sendToServer({ cmd: 'describe' });
  });
  socket.addEventListener('message', (event) => {
    if (state.socket !== socket) return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    handleServerMessage(msg);
  });
  socket.addEventListener('close', () => {
    if (state.socket !== socket) return;
    state.socket = null;
    if (state.mode === 'online') {
      state.connectionLost = true;
      state.lastEvent = '';
      render();
    } else if (el.lobbyDialog.open) {
      showLobbyState('error', 'Lost the connection to the game server.');
    }
  });
  socket.addEventListener('error', () => {
    if (state.socket !== socket) return;
    if (!state.mode) showLobbyState('error', 'Couldn’t reach the game server. Is it running?');
  });
}

function sendToServer(msg) {
  if (state.socket && state.socket.readyState === WebSocket.OPEN) {
    state.socket.send(JSON.stringify(msg));
    return true;
  }
  return false;
}

function sendAction(action) {
  if (state.pendingSend && !action.startsWith('peek:')) return;
  const ok = sendToServer({ cmd: 'dispatch', type: 'cuttle:action', payload: { action } });
  if (!ok) { setStatus('Not connected to the server.'); return; }
  if (!action.startsWith('peek:')) {
    state.pendingSend = true;
    // Don't lock the table forever if a reply never comes.
    clearTimeout(state.pendingTimer);
    state.pendingTimer = setTimeout(() => {
      if (!state.pendingSend) return;
      state.pendingSend = false;
      render();
    }, 6000);
  }
  state.lastEvent = '';
  state.selectedId = null;
  state.targetFilter = null;
  if (el.scrapDialog.open) closeDialog(el.scrapDialog);
  render();
}

function setRoomInUrl(code) {
  const url = new URL(window.location);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  window.history.replaceState({}, '', url);
}

function handleServerMessage(msg) {
  switch (msg.cmd) {
    case 'welcome':
      if (msg.state?.inRoom === false) {
        showLobbyState('room-select');
        const roomCode = new URLSearchParams(window.location.search).get('room');
        if (roomCode) joinRoom(roomCode);
      } else if (msg.state) {
        // Already in a room (legacy single-room server)
        state.serverState = msg.state;
        updateLobbyPlayers();
        showLobbyState('waiting');
      }
      break;

    case 'room:created':
    case 'room:joined':
      state.roomCode = msg.roomCode;
      state.playerIndex = msg.state?.playerIndex ?? msg.playerIndex ?? -1;
      if (msg.state) state.serverState = msg.state;
      showRoomCode(msg.roomCode);
      updateLobbyPlayers();
      showLobbyState('waiting');
      setRoomInUrl(msg.roomCode);
      break;

    case 'room:left':
      state.roomCode = null;
      state.playerIndex = -1;
      state.serverState = null;
      showLobbyState('room-select');
      setRoomInUrl(null);
      break;

    case 'room:error':
      showLobbyState('error', msg.message || 'Room request failed.');
      if (/not found/i.test(msg.message || '')) setRoomInUrl(null);
      break;

    case 'state': {
      if (!msg.state?._gameState || msg.roomCode !== state.roomCode) break;
      const prevHistory = state.serverState?._gameState?.history?.length ?? 0;
      state.serverState = msg.state;
      state.playerIndex = msg.state.playerIndex;
      state.numPlayers = msg.state._gameState.numPlayers || 2;
      state.variant = msg.state._gameState.variant || 'classic';
      state.pendingSend = false;

      const gs = msg.state._gameState;
      const started = gs.gameStarted;
      const history = gs.history || [];
      const restarted = state.mode === 'online' && started && history.length < prevHistory;

      if (started && (el.lobbyDialog.open || restarted || (state.mode !== 'online' && !el.startDialog.open))) {
        startOnlineGame();
      } else if (state.mode === 'online' && started) {
        onlineTick();
      } else if (state.mode === 'online' && !started) {
        // Someone left after the game: back to the waiting room.
        stopTimer();
        state.mode = null;
        state.gameOver = false;
        closeDialog(el.gameOverDialog);
        closeDialog(el.menuDialog);
        closeDialog(el.scrapDialog);
        resetTableState();
        state.lastSyncedHistory = 0;
        openDialog(el.lobbyDialog);
        showRoomCode(state.roomCode);
        showLobbyState('waiting');
      }
      updateLobbyPlayers();
      updateReadyStatus();
      break;
    }

    case 'error':
      state.pendingSend = false;
      if (state.mode === 'online') {
        setStatus(`The server said: ${String(msg.message || 'error').slice(0, 140)}`);
        render();
      } else if (el.lobbyDialog.open) {
        showLobbyState('error', String(msg.message || 'Something went wrong.').slice(0, 140));
      }
      break;
  }
}

function startOnlineGame() {
  resetTableState();
  state.mode = 'online';
  state.connectionLost = false;
  state.lastSyncedHistory = 0;
  state.autoPassKey = null;
  el.variantChip.textContent = variantName();
  for (const d of [el.lobbyDialog, el.startDialog, el.gameOverDialog]) closeDialog(d);
  el.playAgain.disabled = false;
  startTimer();
  syncChronicleFromServer();
  state.lastEvent = '';
  render();
  showBanner('Battle begins');
}

/** Everything that happens after a server snapshot during a game. */
function onlineTick() {
  syncChronicleFromServer();
  render();
  const gd = state.serverState._gameState.game;
  if (!state.gameOver && (gd.winner !== null && gd.winner !== undefined || gd.isDraw)) {
    finishGame({ winner: gd.isDraw ? null : gd.winner, isDraw: !!gd.isDraw });
    return;
  }
  maybeAutoPassOnline();
  // Same as local play: open the scrap pile once when your Three resolves.
  const view = state.view;
  const key = `three:${state.serverState._gameState.history?.length ?? 0}`;
  if (view && canAct(view) && view.phase === 'resolve_three' && state.autoScrapKey !== key && !anyDialogOpen()) {
    state.autoScrapKey = key;
    openScrap();
  }
}

/** Same convenience as local play: skip a counter/block prompt you can't use. */
function maybeAutoPassOnline() {
  const view = state.view;
  if (!view || !canAct(view)) return;
  const acts = view.turnActions;
  const noCounter = view.phase === 'counter' && acts.includes('pass') && !acts.some((a) => a.startsWith('counter:'));
  const noBlock = view.phase === 'royal_response' && acts.includes('pass') && !acts.some((a) => a.startsWith('nine_response:'));
  if (!noCounter && !noBlock) return;
  const key = `${view.phase}:${state.serverState._gameState.history?.length ?? 0}`;
  if (state.autoPassKey === key) return;
  state.autoPassKey = key;
  setStatus(noCounter ? 'You have no 2 to counter with, so it resolves.' : 'You have no 9 to block with.');
  setTimeout(() => {
    if (state.autoPassKey !== key || state.mode !== 'online') return;
    const now = state.view;
    if (now && canAct(now) && now.turnActions.includes('pass') && `${now.phase}:${state.serverState._gameState.history?.length ?? 0}` === key) {
      sendAction('pass');
    }
  }, onlineAutoPassDelay());
}

/**
 * Online auto-pass waits a random, human-like time. Passing instantly would
 * tell the other players you hold no 2 (or 9).
 */
function onlineAutoPassDelay() {
  return ONLINE_AUTO_PASS_MIN_MS + Math.random() * (ONLINE_AUTO_PASS_MAX_MS - ONLINE_AUTO_PASS_MIN_MS);
}

/** Replay the server's public move log into the chronicle. */
function syncChronicleFromServer() {
  const history = state.serverState?._gameState?.history || [];
  for (let i = state.lastSyncedHistory; i < history.length; i++) {
    const entry = history[i];
    addHistory(entry.message, entry.playerIndex);
  }
  state.lastSyncedHistory = history.length;
}

function updateReadyStatus() {
  if (state.mode !== 'online') return;
  const gs = state.serverState?._gameState;
  if (!gs) return;
  const ready = gs.readyForNextGame || {};
  const players = gs.players || {};
  const me = state.playerIndex;
  if (me < 0) { el.playAgain.disabled = true; el.playAgain.textContent = 'Watching'; return; }
  let othersReady = 0;
  for (let i = 0; i < (gs.numPlayers || 2); i++) {
    if (i !== me && players[i] && ready[i]) othersReady++;
  }
  if (ready[me]) {
    el.playAgain.textContent = 'Waiting for the others…';
    el.playAgain.disabled = true;
  } else {
    el.playAgain.textContent = othersReady ? 'They’re ready — play again' : 'Play again';
    el.playAgain.disabled = false;
  }
}

function disconnectFromServer() {
  const socket = state.socket;
  state.socket = null;
  if (socket) socket.close();
  state.serverState = null;
  state.roomCode = null;
  state.lastSyncedHistory = 0;
  state.pendingSend = false;
  state.connectionLost = false;
  setRoomInUrl(null);
}

// --- Lobby UI ---------------------------------------------------------------
function showLobbyState(which, errorMsg) {
  el.lobbyConnecting.hidden = which !== 'connecting';
  el.lobbySelect.hidden = which !== 'room-select';
  el.lobbyRoom.hidden = which !== 'waiting';
  el.lobbyError.hidden = which !== 'error';
  el.lobbyStatusText.setAttribute('role', which === 'waiting' ? 'status' : 'none');
  if (which === 'error') el.lobbyErrorText.textContent = errorMsg || 'Couldn’t connect.';
  $('lobby-cancel').textContent = which === 'waiting' ? 'Leave room' : 'Back';
  if (el.lobbyDialog.open) {
    const focusTarget = {
      'room-select': $('create-room-btn'),
      waiting: $('copy-room-code'),
      error: $('lobby-retry'),
    }[which];
    if (focusTarget && !el.lobbyDialog.contains(document.activeElement)) focusTarget.focus();
    else if (focusTarget && document.activeElement?.closest('[hidden]')) focusTarget.focus();
  }
}

function showRoomCode(code) {
  if (!code) return;
  el.roomCodeText.textContent = code;
  const url = new URL(window.location);
  url.searchParams.set('room', code);
  el.roomLink.value = url.toString();
}

function updateLobbyPlayers() {
  const gs = state.serverState?._gameState;
  if (!gs) return;
  const n = gs.numPlayers || 2;
  const players = gs.players || {};
  el.lobbyPlayers.innerHTML = '';
  let joined = 0;
  for (let i = 0; i < n; i++) {
    const li = document.createElement('li');
    const taken = !!players[i];
    if (taken) joined++;
    li.className = `lobby-seat ${taken ? 'is-taken' : 'is-open'}${i === state.playerIndex ? ' is-me' : ''}`;
    const seat = document.createElement('span');
    seat.textContent = `Seat ${i + 1}`;
    const who = document.createElement('b');
    who.textContent = i === state.playerIndex ? 'You' : taken ? 'Joined' : 'Open';
    li.append(seat, who);
    el.lobbyPlayers.append(li);
  }
  const variant = variantName(gs.variant);
  el.lobbyStatusText.textContent = joined < n
    ? `${variant} room · waiting for players (${joined} of ${n})`
    : `${variant} room · starting…`;
}

function createRoom() {
  sendToServer({ cmd: 'room:create', variant: selectedVariant() });
}

function joinRoom(roomCode) {
  const code = String(roomCode).toUpperCase().trim();
  if (!code) return;
  sendToServer({ cmd: 'room:join', roomCode: code });
}

function openLobby() {
  closeDialog(el.startDialog);
  syncVariantLabels();
  openDialog(el.lobbyDialog);
  connectToServer(el.serverUrl.value || getDefaultServerUrl());
}

function lobbyBack() {
  disconnectFromServer();
  closeDialog(el.lobbyDialog);
  showStart();
}

async function copyText(text, button, input) {
  const original = button.textContent;
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    if (input) {
      input.select();
      ok = document.execCommand?.('copy') ?? false;
    }
  }
  button.textContent = ok ? 'Copied' : 'Select and copy';
  setTimeout(() => { button.textContent = original; }, 1600);
}

// ============================================================================
// Event wiring
// ============================================================================
el.table.addEventListener('click', (e) => {
  const target = e.target.closest('.is-target');
  if (target) { onPickTarget('card', parseInt(target.dataset.cardId, 10)); return; }
  const seat = e.target.closest('.is-target-seat');
  if (seat && !e.target.closest('button')) { onPickTarget('seat', parseInt(seat.dataset.seat, 10)); return; }
  const peek = e.target.closest('.peek-btn');
  if (peek) { perform(peek.dataset.action); return; }
  const card = e.target.closest('#hand .card, #seven-cards .card');
  if (card) { onPickCard(parseInt(card.dataset.cardId, 10)); }
});

el.table.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const target = e.target.closest('.is-target, .is-target-seat');
  if (!target || target.tagName === 'BUTTON') return;
  e.preventDefault();
  if (target.classList.contains('is-target')) onPickTarget('card', parseInt(target.dataset.cardId, 10));
  else onPickTarget('seat', parseInt(target.dataset.seat, 10));
});

el.actions.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-action]');
  if (b && !b.disabled) perform(b.dataset.action);
});

// Hovering or focusing a move lights up the card it would hit.
function hotTarget(e, on) {
  const b = e.target.closest?.('button[data-action]');
  if (!b) return;
  const id = targetOf(b.dataset.action);
  if (id === null) return;
  el.table.querySelectorAll(`.is-target[data-card-id="${id}"]`).forEach((n) => n.classList.toggle('is-hot', on));
}
el.actions.addEventListener('pointerover', (e) => hotTarget(e, true));
el.actions.addEventListener('pointerout', (e) => hotTarget(e, false));
el.actions.addEventListener('focusin', (e) => hotTarget(e, true));
el.actions.addEventListener('focusout', (e) => hotTarget(e, false));

el.deck.addEventListener('click', () => tryDraw());
el.scrap.addEventListener('click', () => openScrap());
el.menuBtn.addEventListener('click', () => openMenu());
el.variantChip.addEventListener('click', () => openRules(state.mode ? state.variant : selectedVariant()));
el.logToggle.addEventListener('click', () => toggleChronicle());
el.chronicleClose.addEventListener('click', () => closeChronicle(true));

// Preview on hover, pointer devices only
document.addEventListener('pointerover', (e) => {
  if (!finePointer.matches || e.pointerType !== 'mouse') return;
  const node = e.target.closest?.('.card.face');
  if (node && node._card && !node.closest('#card-preview, dialog')) showPreview(node, e.clientX, e.clientY);
  else if (previewFor) hidePreview();
});
document.addEventListener('pointermove', (e) => {
  if (!previewFor) return;
  previewX = e.clientX;
  previewY = e.clientY;
  positionPreview();
}, { passive: true });
document.addEventListener('pointerdown', () => hidePreview());

// Start screen
$('start-game').addEventListener('click', startGame);
$('start-online').addEventListener('click', openLobby);
$('invite-join').addEventListener('click', openLobby);
$('start-rules').addEventListener('click', () => openRules(selectedVariant()));

// Lobby
$('create-room-btn').addEventListener('click', createRoom);
$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = el.roomCodeInput.value.trim();
  if (code) joinRoom(code);
  else el.roomCodeInput.focus();
});
el.roomCodeInput.addEventListener('input', () => {
  const pos = el.roomCodeInput.selectionStart;
  el.roomCodeInput.value = el.roomCodeInput.value.toUpperCase();
  el.roomCodeInput.setSelectionRange(pos, pos);
});
$('copy-room-code').addEventListener('click', (e) => copyText(state.roomCode || '', e.currentTarget));
$('copy-room-link').addEventListener('click', (e) => copyText(el.roomLink.value, e.currentTarget, el.roomLink));
$('lobby-retry').addEventListener('click', () => connectToServer(el.serverUrl.value || getDefaultServerUrl()));
$('lobby-cancel').addEventListener('click', lobbyBack);

// Rules, scrap, menu
$('close-rules').addEventListener('click', () => closeDialog(el.rulesDialog));
$('close-scrap').addEventListener('click', () => closeDialog(el.scrapDialog));
$('resume-game').addEventListener('click', () => closeDialog(el.menuDialog));
$('menu-rules').addEventListener('click', () => openRules(state.variant));
el.newGame.addEventListener('click', () => {
  closeDialog(el.menuDialog);
  leaveToStart();
});

// Game over
el.playAgain.addEventListener('click', () => {
  if (state.mode === 'online') {
    sendToServer({ cmd: 'dispatch', type: 'cuttle:ready', payload: {} });
    el.playAgain.textContent = 'Waiting for the others…';
    el.playAgain.disabled = true;
    return;
  }
  // Same variant, fresh deal.
  const radio = document.querySelector(`input[name="variant"][value="${state.variant}"]`);
  if (radio) radio.checked = true;
  closeDialog(el.gameOverDialog);
  startGame();
});
el.leaveGame.addEventListener('click', () => {
  closeDialog(el.gameOverDialog);
  leaveToStart();
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
  if (anyDialogOpen()) return;
  if (e.key === 'Escape' && el.chronicle.classList.contains('is-open')) { closeChronicle(true); return; }
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (!state.mode || !state.view) return;
  const key = e.key;

  if (key === 'Escape') {
    if (state.targetFilter !== null) clearTarget();
    else if (state.selectedId !== null) clearSelection();
    return;
  }
  if (key === 'd' || key === 'D') { tryDraw(); return; }
  if (key === ' ' && (e.target === document.body || e.target === el.table)) { e.preventDefault(); tryDraw(); return; }
  if (key === 'p' || key === 'P') { tryPass(); return; }
  if (key === 's' || key === 'S') { openScrap(); return; }
  if (key === 'l' || key === 'L') { toggleChronicle(); return; }
  if (/^[1-9]$/.test(key)) {
    const hand = state.view.me?.hand || [];
    const card = hand[parseInt(key, 10) - 1];
    if (!card) return;
    onPickCard(card.id);
    el.hand.querySelector(`[data-card-id="${card.id}"]`)?.focus({ preventScroll: true });
  }
});

// ============================================================================
// Rules text
// ============================================================================
function getRulesHTML(variant) {
  const modern = variant === 'standard' || variant === 'team';
  const cut = variant === 'cutthroat';
  const goal = cut ? 14 : 21;
  const kings = cut ? '14 → 9 → 5 → 0 (three Kings win outright)'
    : modern ? '21 → 14 → 10 → 5 → 0 (four Kings win outright)'
      : '21 → 14 → 10 → 7 → 5';
  const five = modern || cut ? 'Discard 1 card, then draw 3' : 'Draw 2 cards';
  const seven = modern || cut ? 'Look at the top 2 cards and play one' : 'Draw a card and play it right away';
  const nine = variant === 'classic'
    ? 'Return a permanent to its owner’s hand'
    : cut ? 'Return a permanent; its owner skips their next turn'
      : 'Return a permanent; it can’t be played again next turn';
  const setup = cut
    ? '<p>Three players, each for themselves. The deck has 54 cards (two Jokers). Hand limit 7.</p>'
    : variant === 'team'
      ? '<p>Four players in two teams; partners sit across from each other. The deck has two Jokers. Royals can be answered with a Nine before they land.</p>'
      : '<p>Two players. Whoever doesn’t deal goes first.</p>';
  return `
    <section>
      <h3>Goal</h3>
      <p>Be the first to have <b>${goal} points</b> of point cards in front of you. Kings lower your goal.</p>
      ${setup}
    </section>
    <section>
      <h3>On your turn, do one thing</h3>
      <ul>
        <li><b>Draw</b> a card.</li>
        <li><b>Play for points:</b> Ace to 10 are worth their rank (Ace = 1).</li>
        <li><b>Scuttle:</b> use a higher point card from your hand to scrap an opponent’s point card. Ties go by suit: ♣ &lt; ♦ &lt; ♥ &lt; ♠.</li>
        <li><b>One-off:</b> play a card for its effect, then it goes to the scrap.</li>
        <li><b>Permanent:</b> play an 8, Jack, Queen or King to stay on the table.</li>
      </ul>
    </section>
    <section>
      <h3>One-offs</h3>
      <dl class="rules-cards">
        <div><dt>A</dt><dd>Scrap every point card on the table</dd></div>
        <div><dt>2</dt><dd>Destroy a permanent, or counter a one-off</dd></div>
        <div><dt>3</dt><dd>Take any card from the scrap pile</dd></div>
        <div><dt>4</dt><dd>${cut ? 'One opponent discards 2 cards' : 'Your opponent discards 2 cards'}</dd></div>
        <div><dt>5</dt><dd>${five}</dd></div>
        <div><dt>6</dt><dd>Scrap every permanent on the table</dd></div>
        <div><dt>7</dt><dd>${seven}</dd></div>
        <div><dt>9</dt><dd>${nine}</dd></div>
      </dl>
      <p>Any one-off can be countered with a 2, and that 2 can be countered with another 2.</p>
    </section>
    <section>
      <h3>Permanents</h3>
      <dl class="rules-cards">
        <div><dt>8</dt><dd>Glasses: ${cut ? 'look at one opponent’s hand at any time' : 'your opponent plays with their hand shown to you'}</dd></div>
        <div><dt>J</dt><dd>Attach to a point card to take control of it</dd></div>
        <div><dt>Q</dt><dd>Your other cards can’t be targeted</dd></div>
        <div><dt>K</dt><dd>Lowers your goal: ${kings}</dd></div>
        ${cut || variant === 'team' ? '<div><dt>★</dt><dd>Joker: steal a Jack, Queen or King from an opponent</dd></div>' : ''}
      </dl>
    </section>
    <section>
      <h3>Playing here</h3>
      <p>Pick a card in your hand to see its moves in the bar at the bottom. Moves that hit a card make it glow: tap the glowing card, or pick the move by name.</p>
    </section>
  `;
}

// ============================================================================
// Boot
// ============================================================================
syncVariantLabels();
showStart();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js').catch(() => {});
  });
}

/*
 * Copyright 2026 The Carpocratian Church of Commonality and Equality, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Ouster web app: one person against 1 to 5 computer players on this device.
// Ouster is the player-facing name; the engine underneath is examples/coup
// (CoupGame, CoupBot), and the 7-coin "Oust" move is the engine's coup:<n>.
//
// Hidden information: the table is drawn only from game.getObservation(me)
// (deep-copied). Bots get their own copied observation plus the public log of
// {player, action} moves, minus exchange keeps and lose-a-card choices. The
// feed is written here from that same log and from what everyone can see
// change (coins, revealed cards). Raw engine messages are never shown.

// ============================================================================
// Constants
// ============================================================================
const ROLES = ['duke', 'assassin', 'captain', 'ambassador', 'contessa'];
const ROLE = {
  duke: { name: 'Duke', does: 'Tax: take 3 coins', blocks: 'Blocks foreign aid' },
  assassin: { name: 'Assassin', does: 'Pay 3 to assassinate', blocks: 'Blocks nothing' },
  captain: { name: 'Captain', does: 'Steal 2 coins', blocks: 'Blocks stealing' },
  ambassador: { name: 'Ambassador', does: 'Swap cards with the deck', blocks: 'Blocks stealing' },
  contessa: { name: 'Contessa', does: 'No action of her own', blocks: 'Blocks assassination' },
};
const GLYPH = {
  duke: '<path d="M3.5 18.5h17"/><path d="M4 15.5 5.5 6l4.5 4.5L12 4l2 6.5L18.5 6 20 15.5z"/>',
  assassin: '<path d="M19.5 3 21 4.5 10.5 15 9 13.5z"/><path d="M6 11.5l6.5 6.5"/><path d="M8.2 15.8 3.5 20.5"/>',
  captain: '<circle cx="12" cy="5" r="2"/><path d="M12 7v13.5"/><path d="M7.5 10.5h9"/><path d="M4 13.5c.5 4 4 7 8 7s7.5-3 8-7"/>',
  ambassador: '<path d="M4 8.5h15"/><path d="M15 4.5l4 4-4 4"/><path d="M20 15.5H5"/><path d="M9 11.5l-4 4 4 4"/>',
  contessa: '<path d="M12 3l7.5 3v5.5c0 4.7-3.2 8-7.5 9.5-4.3-1.5-7.5-4.8-7.5-9.5V6z"/><path d="M12 7.5v9"/>',
};
const SHAPE = {
  circle: '<circle cx="12" cy="12" r="10.5"/>',
  square: '<rect x="2" y="2" width="20" height="20"/>',
  triangle: '<path d="M12 1.5 23 21.5H1z"/>',
  diamond: '<path d="M12 .8 23.2 12 12 23.2.8 12z"/>',
  hexagon: '<path d="M6.5 2h11l5.5 10-5.5 10h-11L1 12z"/>',
  star: '<path d="M12 .8l3.3 7.2 7.9.8-5.9 5.3 1.7 7.8L12 17.9l-7 4 1.7-7.8L.8 8.8l7.9-.8z"/>',
};
const RIVALS = [
  { name: 'Rook', shape: 'circle', style: 'bold' },
  { name: 'Vesper', shape: 'square', style: 'cautious' },
  { name: 'Marlow', shape: 'triangle', style: 'balanced' },
  { name: 'Ilse', shape: 'diamond', style: 'bold' },
  { name: 'Corvin', shape: 'hexagon', style: 'cautious' },
];
const STYLES = {
  cautious: { label: 'Cautious', blurb: 'Rarely bluffs or challenges' },
  balanced: { label: 'Balanced', blurb: 'Bluffs now and then' },
  bold: { label: 'Bold', blurb: 'Bluffs and challenges a lot' },
};
const ACTION_ROLE = { tax: 'duke', assassinate: 'assassin', steal: 'captain', exchange: 'ambassador' };
const STORE_KEY = 'coup:setup';
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
// ?pace=0.1 speeds the computer up for automated checks; normal play ignores it.
const PACE = Math.min(1, Math.max(0.01, Number(new URLSearchParams(location.search).get('pace')) || 1));

// ============================================================================
// DOM
// ============================================================================
const $ = (id) => document.getElementById(id);
const el = {
  app: $('app'), table: $('table'), seats: $('seats'), stage: $('stage'), stageCard: $('stage-card'),
  stageKicker: $('stage-kicker'), stageBody: $('stage-body'), courtList: $('court-list'),
  me: $('me'), meBadge: $('me-badge'), meName: $('me-name'), meTurn: $('me-turn'), meCards: $('me-cards'),
  meCoins: $('me-coins'), meClaims: $('me-claims'),
  turnChip: $('turn-chip'), turnNum: $('turn-num'), logToggle: $('log-toggle'), menuBtn: $('menu-btn'),
  dispatches: $('dispatches'), dispatchesTitle: $('dispatches-title'), dispatchesClose: $('dispatches-close'),
  dispatchList: $('dispatch-list'),
  statusEvent: $('status-event'), statusPrompt: $('status-prompt'), actions: $('actions'),
  setupDialog: $('setup-dialog'), setupForm: $('setup-form'), countRow: $('count-row'), rivalList: $('rival-list'),
  setupError: $('setup-error'), startGame: $('start-game'), setupRules: $('setup-rules'), posterFan: $('poster-fan'),
  exchangeDialog: $('exchange-dialog'), exchangeTitle: $('exchange-title'), exchangeCards: $('exchange-cards'),
  exchangeConfirm: $('exchange-confirm'),
  rulesDialog: $('rules-dialog'), rulesText: $('rules-text'), closeRules: $('close-rules'),
  menuDialog: $('menu-dialog'), menuInfo: $('menu-info'), resumeGame: $('resume-game'), menuRules: $('menu-rules'),
  fastToggle: $('fast-toggle'), newGame: $('new-game'),
  overDialog: $('over-dialog'), overKicker: $('over-kicker'), overTitle: $('over-title'), overMessage: $('over-message'),
  overStandings: $('over-standings'), overHistory: $('over-history'), watchGame: $('watch-game'),
  changeSetup: $('change-setup'), playAgain: $('play-again'),
};

// ============================================================================
// State
// ============================================================================
const setup = loadSetup();
const S = {
  mod: null,
  game: null,
  n: 0,
  me: 0,
  players: [],      // { name, shape, style, human, bot }
  token: 0,
  log: [],          // public { player, action } moves (no keep:/lose:)
  feed: [],         // { kind: 'turn'|'event', text, seat }
  claims: [],       // per player: { role: { n, status: null|'proven'|'caught' } }
  tags: new Map(),  // seat -> { text, kind } (short-lived: "lets it go")
  fx: [],           // pending seat effects: { seat, kind, text }
  thinking: null,
  ask: null,        // { kind, valid, resolve }
  aim: null,        // 'steal' | 'assassinate' | 'coup' while picking a target
  exSel: new Set(),
  event: '',
  out: [],
  turn: 0,
  over: false,
  watching: false,
  paused: false,
  resumers: [],
  stageKey: '',
  stats: { challenges: 0, challengesWon: 0, blocks: 0, bluffsCaught: 0 },
};

function loadSetup() {
  const fallback = { count: 3, styles: RIVALS.map((r) => r.style), fast: false };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!saved) return fallback;
    const count = Math.min(5, Math.max(1, Number(saved.count) || 3));
    const styles = RIVALS.map((r, i) => (STYLES[saved.styles?.[i]] ? saved.styles[i] : r.style));
    return { count, styles, fast: !!saved.fast };
  } catch {
    return fallback;
  }
}

function saveSetup() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(setup)); } catch { /* private mode */ }
}

// ============================================================================
// Engine loading (the bundle + Automerge's WASM)
// ============================================================================
let enginePromise = null;
function loadEngine() {
  if (!enginePromise) {
    enginePromise = (async () => {
      const [mod, res] = await Promise.all([import('./coup.bundle.min.js'), fetch('./automerge.wasm')]);
      if (!res.ok) throw new Error(`automerge.wasm: ${res.status}`);
      const type = res.headers.get('content-type') || '';
      await mod.initAutomerge(type.includes('application/wasm') ? res : await res.arrayBuffer());
      return mod;
    })();
    enginePromise.catch(() => { enginePromise = null; });
  }
  return enginePromise;
}

// ============================================================================
// Small helpers
// ============================================================================
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const live = (token) => token === S.token;
const roleName = (r) => ROLE[r]?.name ?? r;
const glyph = (role, cls = 'glyph') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${GLYPH[role]}</svg>`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function who(i) { return i === S.me ? 'You' : S.players[i].name; }
function whom(i) { return i === S.me ? 'you' : S.players[i].name; }
function poss(i) { return i === S.me ? 'your' : `${S.players[i].name}'s`; }
function Poss(i) { return i === S.me ? 'Your' : `${S.players[i].name}'s`; }
function vb(i, you, them) { return i === S.me ? you : them; }

function badge(i, cls = '') {
  const p = S.players[i];
  const mono = p.human ? '' : `<span class="badge-mono">${esc(p.name[0])}</span>`;
  return `<span class="badge badge-${p.shape} ${p.human ? 'badge-you' : ''} ${cls}" aria-hidden="true"><svg viewBox="0 0 24 24">${SHAPE[p.shape]}</svg>${mono}</span>`;
}

/** Seats clockwise from you, in turn order. */
function seatOrder() {
  const out = [];
  for (let k = 1; k < S.n; k++) out.push((S.me + k) % S.n);
  return out;
}

function obsOf(i) {
  return JSON.parse(JSON.stringify(S.game.getObservation(i)));
}

/** Everything the human may see, as plain data. */
function view() {
  const o = obsOf(S.me);
  const seats = [];
  for (let i = 0; i < S.n; i++) {
    if (i === S.me) {
      const hidden = o.myCards.filter((c) => !c.revealed).length;
      seats.push({ coins: o.myCoins, hidden, revealed: o.myCards.filter((c) => c.revealed).map((c) => c.role), alive: hidden > 0 });
    } else {
      const p = o.otherPlayers.find((x) => x.playerIndex === i);
      seats.push({ coins: p.coins, hidden: p.cardCount, revealed: [...p.revealedCards], alive: p.alive });
    }
  }
  return { o, seats };
}

// ============================================================================
// Plain-language descriptions
// ============================================================================
function actionWhat(pa) {
  switch (pa.type) {
    case 'tax': return 'to take 3 coins';
    case 'steal': return `to steal 2 coins from ${whom(pa.target)}`;
    case 'assassinate': return `to assassinate ${whom(pa.target)}`;
    case 'exchange': return 'to swap cards with the deck';
    default: return '';
  }
}

function actionNoun(pa) {
  return { foreign_aid: 'foreign aid', steal: 'steal', assassinate: 'assassination', tax: 'tax', exchange: 'exchange' }[pa.type] || 'move';
}

function claimSentence(pa) {
  if (pa.type === 'foreign_aid') return `${who(pa.player)} ${vb(pa.player, 'ask', 'asks')} for foreign aid (2 coins).`;
  return `${who(pa.player)} ${vb(pa.player, 'claim', 'claims')} ${roleName(pa.claimedRole)} ${actionWhat(pa)}.`;
}

function blockSentence(pa, pb) {
  return `${who(pb.player)} ${vb(pb.player, 'claim', 'claims')} ${roleName(pb.claimedRole)} to block ${poss(pa.player)} ${actionNoun(pa)}.`;
}

function describeMove(p, verb, t) {
  switch (verb) {
    case 'income': return `${who(p)} ${vb(p, 'take', 'takes')} income: 1 coin.`;
    case 'foreign_aid': return `${who(p)} ${vb(p, 'ask', 'asks')} for foreign aid: 2 coins.`;
    case 'coup': return `${who(p)} ${vb(p, 'pay', 'pays')} 7 coins to oust ${whom(t)}.`;
    case 'tax': return `${who(p)} ${vb(p, 'claim', 'claims')} Duke to take 3 coins.`;
    case 'steal': return `${who(p)} ${vb(p, 'claim', 'claims')} Captain to steal 2 coins from ${whom(t)}.`;
    case 'assassinate': return `${who(p)} ${vb(p, 'claim', 'claims')} Assassin and ${vb(p, 'pay', 'pays')} 3 coins to assassinate ${whom(t)}.`;
    case 'exchange': return `${who(p)} ${vb(p, 'claim', 'claims')} Ambassador to swap cards with the deck.`;
    default: return `${who(p)} ${vb(p, 'move', 'moves')}.`;
  }
}

function markClaim(p, role, status) {
  if (!role) return;
  const c = S.claims[p];
  if (!c[role]) c[role] = { n: 0, status: null };
  if (status) c[role].status = status;
  else c[role].n += 1;
}

// ============================================================================
// Game flow
// ============================================================================
async function startGame() {
  el.startGame.disabled = true;
  el.setupError.hidden = true;
  const label = el.startGame.textContent;
  el.startGame.textContent = 'Setting the table…';
  let mod;
  try {
    mod = S.mod || await loadEngine();
  } catch {
    el.setupError.textContent = "Couldn't load the game. Check your connection and try again.";
    el.setupError.hidden = false;
    el.startGame.disabled = false;
    el.startGame.textContent = label;
    return;
  }
  S.mod = mod;
  el.startGame.disabled = false;
  el.startGame.textContent = label;

  // Cancel any game still running.
  S.token += 1;
  const token = S.token;
  if (S.ask) { const a = S.ask; S.ask = null; a.resolve(null); }
  releasePause();

  const n = setup.count + 1;
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const game = new mod.CoupGame(new mod.Engine(), { numPlayers: n, seed });
  await game.ready;
  if (!live(token)) return;

  S.game = game;
  S.n = n;
  S.me = Math.floor(Math.random() * n);
  S.players = [];
  for (let i = 0; i < n; i++) S.players.push(null);
  S.players[S.me] = { name: 'You', shape: 'star', style: null, human: true, bot: null };
  seatOrder().forEach((seat, k) => {
    const r = RIVALS[k];
    const style = setup.styles[k];
    S.players[seat] = { name: r.name, shape: r.shape, style, human: false, bot: mod.createCoupBot({ style, seed: (seed + 7919 * (k + 1)) >>> 0 }) };
  });
  S.log = [];
  S.feed = [];
  S.claims = S.players.map(() => ({}));
  S.tags.clear();
  S.fx = [];
  S.thinking = null;
  S.aim = null;
  S.event = '';
  S.out = [];
  S.turn = 0;
  S.over = false;
  S.watching = false;
  S.stageKey = '';
  S.stats = { challenges: 0, challengesWon: 0, blocks: 0, bluffsCaught: 0 };
  el.dispatchList.innerHTML = '';

  for (const d of [el.setupDialog, el.overDialog, el.menuDialog, el.exchangeDialog]) closeDialog(d);
  const first = S.players[0];
  S.event = S.me === 0 ? 'You go first.' : `${first.name} goes first.`;
  render();
  play(token);
}

async function play(token) {
  let guard = 0;
  while (live(token)) {
    const { o } = view();
    if (o.winner !== null && o.winner !== undefined) { finish(o.winner); return; }
    let moved;
    switch (o.phase) {
      case 'action': moved = await actionTurn(token, o); break;
      case 'challenge': case 'block': case 'block_challenge': moved = await responseWindow(token, o); break;
      case 'lose_influence': moved = await solo(token, o.mustLoseInfluence, 'lose'); break;
      case 'exchange': moved = await solo(token, o.currentPlayer, 'exchange'); break;
      default: return;
    }
    // A move the engine refused would loop forever; stop after a few.
    guard = moved === false ? guard + 1 : 0;
    if (guard > 3) {
      S.event = 'Something went wrong with this game. Start a new one from the menu.';
      render();
      return;
    }
  }
}

async function actionTurn(token, o) {
  const p = o.currentPlayer;
  S.turn += 1;
  addFeed({ kind: 'turn', text: `Turn ${S.turn} · ${p === S.me ? 'You' : S.players[p].name}`, seat: p });
  if (p === S.me) {
    const choice = await askHuman('action');
    if (!live(token) || !choice) return null;
    return submit(token, p, choice);
  }
  await think(token, p, 'action');
  if (!live(token)) return null;
  return submit(token, p, botChoose(p));
}

function respondersFor(o) {
  const actor = o.phase === 'block_challenge' ? o.pendingBlock?.player : o.pendingAction?.player;
  const order = [];
  for (let k = 1; k < S.n; k++) {
    const i = (actor + k) % S.n;
    if (S.game.getValidActions(i).length) order.push(i);
  }
  return order;
}

async function responseWindow(token, o) {
  const order = respondersFor(o);
  if (!order.length) return false;
  S.tags.clear();
  const passTag = o.phase === 'block' ? (o.pendingAction?.type === 'foreign_aid' ? "Doesn't block" : 'Lets it happen') : 'Lets it go';
  if (order.includes(S.me)) {
    const choice = await askHuman(o.phase);
    if (!live(token) || !choice) return null;
    if (choice !== 'pass') return submit(token, S.me, choice);
    S.tags.set(S.me, { text: passTag, kind: 'pass' });
  }
  for (const b of order) {
    if (b === S.me) continue;
    await think(token, b, 'respond');
    if (!live(token)) return null;
    const choice = botChoose(b);
    if (choice !== 'pass') return submit(token, b, choice);
    S.tags.set(b, { text: passTag, kind: 'pass' });
    render();
  }
  return submit(token, order.includes(S.me) ? S.me : order[0], 'pass', { allPassed: true });
}

async function solo(token, p, kind) {
  if (p === null || p === undefined) return false;
  if (p === S.me) {
    const choice = await askHuman(kind);
    if (!live(token) || !choice) return null;
    return submit(token, p, choice);
  }
  await think(token, p, kind === 'exchange' ? 'action' : 'respond');
  if (!live(token)) return null;
  return submit(token, p, botChoose(p));
}

function askHuman(kind) {
  return new Promise((resolve) => {
    S.thinking = null;
    S.aim = null;
    S.exSel = new Set();
    S.ask = { kind, valid: S.game.getValidActions(S.me), resolve };
    const { o } = view();
    // Forced oust at 10+ coins: go straight to picking a target.
    if (kind === 'action' && o.myCoins >= 10) S.aim = 'coup';
    render();
    if (kind === 'exchange') openExchange();
    else focusActions();
  });
}

function answer(action) {
  const a = S.ask;
  if (!a || !a.valid.includes(action)) return;
  S.ask = null;
  S.aim = null;
  closeDialog(el.exchangeDialog);
  a.resolve(action);
}

function botChoose(p) {
  const valid = S.game.getValidActions(p);
  let choice = null;
  try {
    choice = S.players[p].bot.chooseAction(obsOf(p), valid, S.log.map((e) => ({ ...e })), p);
  } catch {
    choice = null;
  }
  if (!valid.includes(choice)) choice = valid.includes('pass') ? 'pass' : valid[0];
  return choice;
}

function pace() { return PACE * (S.watching ? 0.4 : setup.fast ? 0.45 : 1); }

async function think(token, p, kind) {
  S.thinking = p;
  render();
  const ms = kind === 'action' ? rand(950, 1600) : rand(600, 1000);
  await sleep(ms * pace());
  await pauseGate();
  if (live(token)) S.thinking = null;
}

async function beat() {
  await sleep(650 * pace());
  await pauseGate();
}

function pauseGate() {
  if (!S.paused) return Promise.resolve();
  return new Promise((r) => S.resumers.push(r));
}

function setPaused(on) {
  S.paused = on;
  if (!on) releasePause();
}

function releasePause() {
  S.paused = false;
  const rs = S.resumers.splice(0);
  rs.forEach((r) => r());
}

async function submit(token, p, action, opts = {}) {
  const before = view();
  const res = await S.game.action(p, action);
  if (!live(token)) return null;
  if (!res.success) return false;
  if (!/^(keep|lose):/.test(action)) S.log.push({ player: p, action });
  const after = view();
  narrate(p, action, before, after, opts);
  S.tags.clear();
  render();

  const meWasIn = before.seats[S.me].alive;
  if (meWasIn && !after.seats[S.me].alive && after.o.winner === null) {
    await knockedOut();
    if (!live(token)) return null;
  } else {
    await beat();
  }
  return true;
}

// ============================================================================
// Narration: one feed entry per move, built from public changes only
// ============================================================================
function narrate(p, action, before, after, opts) {
  const [verb, arg] = action.split(':');
  const t = arg !== undefined && /^\d+$/.test(arg) ? Number(arg) : null;
  const bo = before.o;
  const ao = after.o;
  const pa = bo.pendingAction;
  const pb = bo.pendingBlock;
  const lines = [];
  let saidLose = false;
  let refund = false;

  switch (bo.phase) {
    case 'action':
      lines.push(describeMove(p, verb, t));
      markClaim(p, ACTION_ROLE[verb]);
      break;
    case 'challenge':
      if (verb === 'challenge') {
        const claimant = pa.player;
        const role = roleName(pa.claimedRole);
        lines.push(`${who(p)} ${vb(p, 'challenge', 'challenges')} ${poss(claimant)} ${role}.`);
        if (p === S.me) S.stats.challenges += 1;
        if (ao.mustLoseInfluence === p) {
          markClaim(claimant, pa.claimedRole, 'proven');
          lines.push(`${who(claimant)} really ${vb(claimant, 'have', 'has')} the ${role}! ${claimant === S.me ? 'You shuffle it into the deck and draw a new card.' : 'It goes back into the deck and they draw a new card.'} ${who(p)} must lose a card.`);
          S.fx.push({ seat: claimant, kind: 'proven', text: 'Proven' });
        } else {
          markClaim(claimant, pa.claimedRole, 'caught');
          if (p === S.me) { S.stats.challengesWon += 1; S.stats.bluffsCaught += 1; }
          lines.push(`${who(claimant)} ${vb(claimant, 'were', 'was')} bluffing! ${who(claimant)} must lose a card.`);
          S.fx.push({ seat: claimant, kind: 'bluff', text: 'Bluff' });
          refund = pa.type === 'assassinate';
        }
        saidLose = true;
      } else {
        lines.push(`Nobody challenges ${whom(pa.player)}.`);
      }
      break;
    case 'block':
      if (verb === 'block') {
        lines.push(blockSentence(pa, { player: p, claimedRole: arg }));
        markClaim(p, arg);
        if (p === S.me) S.stats.blocks += 1;
      } else if (pa.type === 'foreign_aid') {
        lines.push('Nobody blocks the foreign aid.');
      } else {
        lines.push(`${who(p)} ${vb(p, "don't", "doesn't")} block.`);
      }
      break;
    case 'block_challenge':
      if (verb === 'challenge') {
        const role = roleName(pb.claimedRole);
        lines.push(`${who(p)} ${vb(p, 'challenge', 'challenges')} ${poss(pb.player)} ${role}.`);
        if (p === S.me) S.stats.challenges += 1;
        if (ao.mustLoseInfluence === p) {
          markClaim(pb.player, pb.claimedRole, 'proven');
          lines.push(`${who(pb.player)} really ${vb(pb.player, 'have', 'has')} the ${role}! ${who(p)} must lose a card, and the block stands.`);
          S.fx.push({ seat: pb.player, kind: 'proven', text: 'Proven' });
        } else {
          markClaim(pb.player, pb.claimedRole, 'caught');
          if (p === S.me) { S.stats.challengesWon += 1; S.stats.bluffsCaught += 1; }
          lines.push(`${who(pb.player)} ${vb(pb.player, 'were', 'was')} bluffing! ${who(pb.player)} must lose a card, and the ${actionNoun(pa)} goes ahead.`);
          S.fx.push({ seat: pb.player, kind: 'bluff', text: 'Bluff' });
        }
        saidLose = true;
      } else {
        lines.push(`Nobody challenges the block. ${Poss(pa.player)} ${actionNoun(pa)} is blocked.`);
        S.fx.push({ seat: pb.player, kind: 'block', text: 'Blocked' });
      }
      break;
    case 'exchange':
      lines.push(`${who(p)} ${vb(p, 'finish', 'finishes')} swapping cards.`);
      break;
    default:
      break;
  }

  // Revealed cards and eliminations.
  for (let i = 0; i < S.n; i++) {
    const was = before.seats[i];
    const now = after.seats[i];
    const fresh = now.revealed.slice(was.revealed.length);
    for (const r of fresh) {
      lines.push(`${who(i)} ${vb(i, 'reveal', 'reveals')} ${/^[aeiou]/i.test(r) ? 'an' : 'a'} ${roleName(r)} and ${vb(i, 'lose', 'loses')} that influence.`);
    }
    if (was.alive && !now.alive) {
      lines.push(i === S.me ? "You're out of the game." : `${S.players[i].name} is out of the game.`);
      S.out.push(i);
      S.fx.push({ seat: i, kind: 'out', text: 'Out' });
    }
  }

  // Coins.
  const deltas = after.seats.map((s, i) => s.coins - before.seats[i].coins);
  if (bo.phase === 'action' && (verb === 'coup' || verb === 'assassinate')) deltas[p] = 0; // already said
  const gains = deltas.map((d, i) => [i, d]).filter(([, d]) => d > 0);
  const losses = deltas.map((d, i) => [i, d]).filter(([, d]) => d < 0);
  if (gains.length === 1 && losses.length === 1 && gains[0][1] === -losses[0][1]) {
    const [g, n] = gains[0];
    const [l] = losses[0];
    lines.push(`${who(g)} ${vb(g, 'take', 'takes')} ${plural(n, 'coin')} from ${whom(l)}.`);
  } else {
    for (const [i, d] of gains) {
      if (refund && pa && i === pa.player && d === 3) lines.push(`${who(i)} ${vb(i, 'get', 'gets')} the 3 coins back.`);
      else if (!(bo.phase === 'action' && (verb === 'income' || verb === 'foreign_aid') && i === p)) lines.push(`${who(i)} ${vb(i, 'take', 'takes')} ${plural(d, 'coin')}.`);
    }
    for (const [i, d] of losses) lines.push(`${who(i)} ${vb(i, 'pay', 'pays')} ${plural(-d, 'coin')}.`);
  }
  for (const [i, d] of gains) S.fx.push({ seat: i, kind: 'coin', text: `+${d}` });
  for (const [i, d] of losses) S.fx.push({ seat: i, kind: 'coin-loss', text: `${d}` });

  // What happens next, when it's somebody's forced step.
  if (ao.phase === 'lose_influence' && !saidLose && ao.winner === null) {
    lines.push(`${who(ao.mustLoseInfluence)} must lose a card.`);
  }
  if (ao.phase === 'exchange' && bo.phase !== 'exchange') {
    lines.push(`${who(ao.currentPlayer)} ${vb(ao.currentPlayer, 'draw', 'draws')} two cards from the deck.`);
  }

  const text = lines.join(' ');
  addFeed({ kind: 'event', text, seat: p });
  S.event = text;
  // A fresh claim that others now answer: the prompt will restate it.
  S.eventClaim = lines.length === 1 && bo.phase === 'action' && ao.pendingAction ? claimSentence(ao.pendingAction) : '';
  if (lines.length === 1 && bo.phase === 'block' && ao.phase === 'block_challenge' && ao.pendingBlock) S.eventClaim = blockSentence(ao.pendingAction, ao.pendingBlock);
}

function addFeed(entry) {
  S.feed.push(entry);
  const li = document.createElement('li');
  li.className = `dispatch dispatch-${entry.kind}`;
  if (entry.kind === 'turn') {
    li.innerHTML = `${badge(entry.seat, 'badge-xs')}<span>${esc(entry.text)}</span>`;
  } else {
    li.textContent = entry.text;
  }
  el.dispatchList.append(li);
  el.dispatchList.scrollTop = el.dispatchList.scrollHeight;
}

// ============================================================================
// Rendering
// ============================================================================
function render() {
  if (!S.game) return;
  const snap = snapshotFocus();
  const v = view();
  renderSeats(v);
  renderStage(v);
  renderCourt(v);
  renderMe(v);
  renderBar(v);
  el.turnChip.hidden = S.turn < 1;
  el.turnNum.textContent = String(Math.max(1, S.turn));
  playFx();
  restoreFocus(snap);
}

function targetVerbs() {
  if (!S.ask || S.ask.kind !== 'action' || !S.aim) return new Map();
  const map = new Map();
  for (const a of S.ask.valid) {
    const [verb, arg] = a.split(':');
    if (verb === S.aim) map.set(Number(arg), a);
  }
  return map;
}

function claimChips(i) {
  const c = S.claims[i];
  const roles = ROLES.filter((r) => c[r] && (c[r].n || c[r].status));
  if (!roles.length) return '';
  return roles.map((r) => {
    const { n, status } = c[r];
    const mark = status === 'proven' ? '<span class="chip-mark" aria-hidden="true">✓</span>' : status === 'caught' ? '<span class="chip-mark" aria-hidden="true">✗</span>' : '';
    const sr = status === 'proven' ? ', proven' : status === 'caught' ? ', caught bluffing' : '';
    const count = n > 1 ? `<span class="chip-n">×${n}</span>` : '';
    return `<li class="claim-chip role-${r} ${status ? `is-${status}` : ''}">${glyph(r, 'glyph-xs')}<span>${roleName(r)}</span>${count}${mark}<span class="sr-only">${n > 1 ? `, ${n} times` : ''}${sr}</span></li>`;
  }).join('');
}

function miniCards(seat) {
  let html = '';
  for (let k = 0; k < seat.hidden; k++) html += '<span class="mini mini-back"></span>';
  for (const r of seat.revealed) html += `<span class="mini mini-lost role-${r}" title="${roleName(r)} (lost)">${glyph(r, 'glyph-xs')}</span>`;
  return html;
}

function renderSeats(v) {
  const targets = targetVerbs();
  const o = v.o;
  const acting = actingPlayers(o);
  const html = seatOrder().map((i, k) => {
    const p = S.players[i];
    const seat = v.seats[i];
    const tag = S.thinking === i ? { text: 'Thinking', kind: 'thinking' } : !seat.alive ? { text: 'Out', kind: 'out' } : S.tags.get(i);
    const target = targets.get(i);
    const cls = [
      'seat',
      seat.alive ? '' : 'is-out',
      o.currentPlayer === i && o.phase !== 'complete' ? 'is-turn' : '',
      acting.has(i) ? 'is-acting' : '',
      target ? 'is-target' : '',
      S.thinking === i ? 'is-thinking' : '',
    ].join(' ');
    const label = `${p.name}, ${STYLES[p.style].label}. ${plural(seat.coins, 'coin')}, ${seat.alive ? `${plural(seat.hidden, 'hidden card')}` : 'out of the game'}${seat.revealed.length ? `, lost ${seat.revealed.map(roleName).join(' and ')}` : ''}.`;
    const hit = target ? `<button class="seat-hit" type="button" data-act="${target}" data-seat="${i}" data-key="${k + 1}" aria-label="${esc(targetLabel(S.aim, i, seat))}"></button>` : '';
    const chips = claimChips(i);
    return `<li class="${cls}" data-seat="${i}" style="--i:${k}">
      ${hit}
      <div class="seat-head">${badge(i)}<span class="seat-id"><span class="seat-name">${esc(p.name)}</span><span class="seat-style">${STYLES[p.style].label}</span></span></div>
      <p class="sr-only">${esc(label)}</p>
      <div class="seat-body" aria-hidden="true">
        <span class="purse"><span class="coin"></span><b>${seat.coins}</b></span>
        <span class="minis">${miniCards(seat)}</span>
      </div>
      ${chips ? `<ul class="claim-chips" aria-label="${esc(p.name)} has claimed">${chips}</ul>` : '<p class="claim-none" aria-hidden="true">No claims yet</p>'}
      ${tag ? `<span class="seat-tag tag-${tag.kind}">${tag.kind === 'thinking' ? '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>' : ''}${esc(tag.text)}</span>` : ''}
    </li>`;
  }).join('');
  el.seats.innerHTML = html;
  el.seats.dataset.count = String(S.n - 1);
}

function actingPlayers(o) {
  const set = new Set();
  if (S.thinking !== null) set.add(S.thinking);
  if (S.ask) set.add(S.me);
  if (o.phase === 'lose_influence' && o.mustLoseInfluence !== null) set.add(o.mustLoseInfluence);
  return set;
}

function targetLabel(aim, i, seat) {
  const name = S.players[i].name;
  if (aim === 'steal') return `Steal from ${name} (${plural(seat.coins, 'coin')})`;
  if (aim === 'assassinate') return `Assassinate ${name}`;
  return `Oust ${name}`;
}

function claimBlock(player, role, text, dim) {
  return `<div class="claim role-${role} ${dim ? 'is-dim' : ''}">
    <span class="claim-role">${glyph(role, 'glyph-lg')}<span>${roleName(role)}</span></span>
    <p class="claim-text">${badge(player, 'badge-sm')}<span>${esc(text)}</span></p>
  </div>`;
}

function plainBlock(player, text, dim) {
  return `<div class="claim claim-plain ${dim ? 'is-dim' : ''}">
    <span class="claim-role"><span class="coin coin-lg" aria-hidden="true"></span><span>No role</span></span>
    <p class="claim-text">${badge(player, 'badge-sm')}<span>${esc(text)}</span></p>
  </div>`;
}

function pendingBlockHtml(pa, dim) {
  return pa.type === 'foreign_aid'
    ? plainBlock(pa.player, claimSentence(pa), dim)
    : claimBlock(pa.player, pa.claimedRole, claimSentence(pa), dim);
}

function renderStage(v) {
  const o = v.o;
  const pa = o.pendingAction;
  const pb = o.pendingBlock;
  let kicker = '';
  let body = '';
  let tone = '';
  switch (o.phase) {
    case 'action': {
      const p = o.currentPlayer;
      if (p === S.me) {
        kicker = 'Your move';
        tone = 'is-you';
        body = o.myCoins >= 10
          ? `<p class="stage-lede">You have ${o.myCoins} coins, so you must oust someone.</p><p class="stage-note">Tap the player you want to knock a card from.</p>`
          : S.aim
            ? `<p class="stage-lede">${esc(aimPrompt(S.aim))}</p><p class="stage-note">Tap a highlighted player, or pick them in the bar below.</p>`
            : '<p class="stage-lede">Take coins, make a claim, or strike.</p><p class="stage-note">Role moves are claims. You don\'t need the card, but anyone can challenge you.</p>';
      } else {
        kicker = `${S.players[p].name}'s move`;
        body = `<p class="stage-lede">${badge(p, 'badge-sm')} ${esc(S.players[p].name)} is deciding…</p>`;
      }
      break;
    }
    case 'challenge':
      kicker = 'Challenge?';
      tone = 'is-claim';
      body = pendingBlockHtml(pa) + `<p class="stage-note">${esc(windowNote(o))}</p>`;
      break;
    case 'block':
      kicker = 'Block?';
      tone = 'is-claim';
      body = pendingBlockHtml(pa, true) + `<p class="stage-note">${esc(blockNote(pa))}</p>`;
      break;
    case 'block_challenge':
      kicker = 'Challenge the block?';
      tone = 'is-claim';
      body = pendingBlockHtml(pa, true) + claimBlock(pb.player, pb.claimedRole, blockSentence(pa, pb)) + `<p class="stage-note">${esc(windowNote(o))}</p>`;
      break;
    case 'lose_influence': {
      const m = o.mustLoseInfluence;
      kicker = 'A card falls';
      tone = 'is-loss';
      body = `<p class="stage-lede">${badge(m, 'badge-sm')} ${esc(who(m))} must give up a card.</p><p class="stage-note">${m === S.me ? 'Pick which of your cards to reveal.' : 'They choose which card to reveal.'}</p>`;
      break;
    }
    case 'exchange': {
      const p = o.currentPlayer;
      kicker = 'Exchange';
      body = `<p class="stage-lede">${badge(p, 'badge-sm')} ${esc(who(p))} ${vb(p, 'are', 'is')} choosing which cards to keep.</p>`;
      break;
    }
    case 'complete':
      kicker = 'Game over';
      body = `<p class="stage-lede">${badge(o.winner, 'badge-sm')} ${esc(o.winner === S.me ? 'You hold the city.' : `${S.players[o.winner].name} holds the city.`)}</p>`;
      break;
    default:
      break;
  }
  el.stageKicker.textContent = kicker;
  el.stageBody.innerHTML = body;
  el.stageCard.className = `stage-card ${tone}`;
  const key = `${o.phase}|${JSON.stringify(pa)}|${JSON.stringify(pb)}|${o.currentPlayer}`;
  if (key !== S.stageKey) {
    S.stageKey = key;
    if (!reduceMotion.matches) {
      el.stageCard.classList.remove('slam');
      void el.stageCard.offsetWidth;
      el.stageCard.classList.add('slam');
    }
  }
}

function windowNote(o) {
  const eligible = respondersFor(o);
  if (o.phase === 'challenge' && o.pendingAction.player === S.me) return 'Waiting to see if anyone challenges you.';
  if (eligible.includes(S.me)) return 'If the claim is a lie, the liar loses a card. If it\'s true, you do.';
  return 'Waiting to see if anyone challenges.';
}

function blockNote(pa) {
  if (pa.type === 'foreign_aid') return 'Anyone can block foreign aid by claiming Duke.';
  const roles = pa.type === 'steal' ? 'Captain or Ambassador' : 'Contessa';
  return `${who(pa.target)} can block by claiming ${roles}.`;
}

function aimPrompt(aim) {
  return { steal: 'Steal from whom?', assassinate: 'Assassinate whom?', coup: 'Oust whom?' }[aim];
}

function renderCourt(v) {
  const o = v.o;
  const html = ROLES.map((r) => {
    const out = v.seats.reduce((n, s) => n + s.revealed.filter((x) => x === r).length, 0);
    const mine = o.myCards.filter((c) => !c.revealed && c.role === r).length;
    const unknown = Math.max(0, 3 - out - mine);
    const pips = [
      ...Array(out).fill('<i class="pip pip-out"></i>'),
      ...Array(mine).fill('<i class="pip pip-mine"></i>'),
      ...Array(unknown).fill('<i class="pip"></i>'),
    ].join('');
    const parts = [out && `${out} revealed`, mine && `${mine} in your hand`, unknown && `${unknown} unaccounted for`].filter(Boolean).join(', ');
    return `<li class="court-role role-${r}">${glyph(r, 'glyph-xs')}<span class="court-name">${roleName(r)}</span><span class="pips" aria-hidden="true">${pips}</span><span class="sr-only">: ${parts}</span></li>`;
  }).join('');
  el.courtList.innerHTML = html;
}

function cardFace(role, extra = '') {
  return `<span class="card-band" aria-hidden="true"></span>${glyph(role, 'card-glyph')}<span class="card-name">${roleName(role)}</span><span class="card-does">${ROLE[role].does}</span><span class="card-blocks">${ROLE[role].blocks}</span>${extra}`;
}

function renderMe(v) {
  const o = v.o;
  const me = v.seats[S.me];
  const losing = S.ask?.kind === 'lose';
  el.me.classList.toggle('is-turn', o.currentPlayer === S.me && o.phase === 'action');
  el.me.classList.toggle('is-out', !me.alive);
  el.me.classList.toggle('is-acting', !!S.ask);
  el.meTurn.hidden = !(S.ask && S.ask.kind === 'action');
  el.meName.textContent = me.alive ? 'You' : 'You (out)';
  el.meCoins.textContent = String(o.myCoins);
  el.meCards.innerHTML = o.myCards.map((c, idx) => {
    if (c.revealed) {
      return `<div class="card role-${c.role} is-lost" role="img" aria-label="${roleName(c.role)}, lost">${cardFace(c.role, '<span class="card-stamp" aria-hidden="true">Lost</span>')}</div>`;
    }
    if (losing) {
      return `<button class="card role-${c.role} is-pickable" type="button" data-act="lose:${idx}" aria-label="Reveal your ${roleName(c.role)} and lose it">${cardFace(c.role)}</button>`;
    }
    return `<div class="card role-${c.role}" role="img" aria-label="${roleName(c.role)}: ${ROLE[c.role].does}. ${ROLE[c.role].blocks}.">${cardFace(c.role)}</div>`;
  }).join('');
  const chips = claimChips(S.me);
  el.meClaims.innerHTML = chips ? `<span class="me-claims-label">You've claimed</span><ul class="claim-chips">${chips}</ul>` : '';
}

function moveButton({ act, name, sub, role, disabled, held, key, primary }) {
  const tag = role ? (held ? '<span class="tag tag-true">Yours</span>' : '<span class="tag tag-bluff">Bluff</span>') : '';
  return `<button class="move ${role ? `role-${role} has-role` : ''} ${primary ? 'move-primary' : ''}" type="button" ${act ? `data-act="${esc(act)}"` : ''} ${key ? `data-key="${key}"` : ''} ${disabled ? 'disabled' : ''}>
    ${role ? glyph(role, 'glyph-sm') : ''}<span class="move-name">${esc(name)}</span><span class="move-sub">${esc(sub)}</span>${tag}
  </button>`;
}

function renderBar(v) {
  const o = v.o;
  const a = S.ask;
  let prompt = '';
  let html = '';
  if (S.over) {
    prompt = o.winner === S.me ? 'You win.' : `${S.players[o.winner]?.name ?? 'Someone'} wins.`;
    html = `<button class="move move-primary" type="button" data-ui="again"><span class="move-name">Play again</span><span class="move-sub">Same players</span></button>
      <button class="move" type="button" data-ui="setup"><span class="move-name">Change setup</span><span class="move-sub">Players and styles</span></button>`;
  } else if (!a) {
    if (S.thinking !== null) prompt = `${S.players[S.thinking].name} is thinking…`;
    else if (S.watching || !v.seats[S.me].alive) prompt = "You're out. Watching the rest.";
    else prompt = 'Waiting…';
  } else if (a.kind === 'action') {
    ({ prompt, html } = actionBar(o, a));
  } else if (a.kind === 'challenge' || a.kind === 'block_challenge') {
    const claim = a.kind === 'challenge' ? claimSentence(o.pendingAction) : blockSentence(o.pendingAction, o.pendingBlock);
    prompt = `${claim} Challenge?`;
    const role = a.kind === 'challenge' ? o.pendingAction.claimedRole : o.pendingBlock.claimedRole;
    html = `<button class="move move-danger" type="button" data-act="challenge" data-key="c"><span class="move-name">Challenge</span><span class="move-sub">"You don't have the ${roleName(role)}"</span></button>
      <button class="move" type="button" data-act="pass" data-key="p"><span class="move-name">Let it go</span><span class="move-sub">Believe them</span></button>`;
  } else if (a.kind === 'block') {
    const pa = o.pendingAction;
    prompt = pa.type === 'foreign_aid'
      ? `${claimSentence(pa)} Block it by claiming Duke?`
      : `${claimSentence(pa)} Block?`;
    const blocks = a.valid.filter((x) => x.startsWith('block:'));
    html = blocks.map((b) => {
      const role = b.split(':')[1];
      const held = o.myCards.some((c) => !c.revealed && c.role === role);
      return moveButton({ act: b, name: `Block as ${roleName(role)}`, sub: ROLE[role].blocks, role, held });
    }).join('') + `<button class="move" type="button" data-act="pass" data-key="p"><span class="move-name">${pa.type === 'foreign_aid' ? 'Let it through' : 'Let it happen'}</span><span class="move-sub">${esc(passSub(pa))}</span></button>`;
  } else if (a.kind === 'lose') {
    const hidden = o.myCards.map((c, i) => ({ c, i })).filter((x) => !x.c.revealed);
    prompt = hidden.length === 1 ? 'Reveal your last card. You will be out.' : 'Pick a card to reveal. You lose its influence.';
    html = hidden.map(({ c, i }) => `<button class="move role-${c.role} has-role" type="button" data-act="lose:${i}">${glyph(c.role, 'glyph-sm')}<span class="move-name">Reveal ${roleName(c.role)}</span><span class="move-sub">${hidden.length === 1 ? 'Your last card' : `Keep the other`}</span></button>`).join('');
  } else if (a.kind === 'exchange') {
    const keep = o.myCards.filter((c) => !c.revealed).length;
    prompt = `Pick ${keep} ${keep === 1 ? 'card' : 'cards'} to keep.`;
    html = '<button class="move move-primary" type="button" data-ui="exchange"><span class="move-name">Choose cards</span><span class="move-sub">Open the exchange</span></button>';
  }
  // Don't say the same claim twice when the prompt already restates it.
  const event = S.event && S.eventClaim && prompt.startsWith(S.eventClaim) ? '' : S.event;
  el.actions.innerHTML = html;
  el.actions.dataset.kind = a ? (a.kind === 'action' && S.aim ? 'aim' : a.kind) : 'idle';
  setText(el.statusEvent, event);
  setText(el.statusPrompt, prompt);
}

function passSub(pa) {
  if (pa.type === 'steal') return 'Lose up to 2 coins';
  if (pa.type === 'assassinate') return 'Lose a card';
  return `${who(pa.player)} ${vb(pa.player, 'get', 'gets')} 2 coins`;
}

function actionBar(o, a) {
  const valid = a.valid;
  const coins = o.myCoins;
  const hand = o.myCards.filter((c) => !c.revealed).map((c) => c.role);
  const has = (r) => hand.includes(r);
  const targetsFor = (verb) => valid.filter((x) => x.startsWith(`${verb}:`));

  if (S.aim) {
    const forced = coins >= 10;
    const order = seatOrder();
    const list = targetsFor(S.aim).sort((x, y) => order.indexOf(Number(x.split(':')[1])) - order.indexOf(Number(y.split(':')[1])));
    const v = view();
    const html = list.map((act) => {
      const t = Number(act.split(':')[1]);
      const k = order.indexOf(t) + 1;
      return `<button class="move move-target" type="button" data-act="${act}" data-key="${k}">${badge(t, 'badge-sm')}<span class="move-name">${esc(S.players[t].name)}</span><span class="move-sub">${plural(v.seats[t].coins, 'coin')} · ${plural(v.seats[t].hidden, 'card')}</span></button>`;
    }).join('') + (forced ? '' : '<button class="move move-cancel" type="button" data-ui="cancel"><span class="move-name">Back</span><span class="move-sub">Pick another move</span></button>');
    const prompt = forced
      ? `You have ${coins} coins, so you must oust someone. Tap a player.`
      : `${aimPrompt(S.aim)} Tap a player.`;
    return { prompt, html };
  }

  const one = (verb) => {
    const list = targetsFor(verb);
    return list.length === 1 ? list[0] : null;
  };
  const targetName = (act) => S.players[Number(act.split(':')[1])].name;
  const steal = targetsFor('steal');
  const assn = targetsFor('assassinate');
  const coup = targetsFor('coup');
  const moves = [
    { act: 'income', name: 'Income', sub: '+1 coin, safe' },
    { act: 'foreign_aid', name: 'Foreign aid', sub: '+2 · Duke can block' },
    { act: 'tax', name: 'Tax', sub: '+3 coins', role: 'duke', held: has('duke') },
    { act: 'exchange', name: 'Exchange', sub: 'Swap with the deck', role: 'ambassador', held: has('ambassador') },
    {
      act: one('steal') || (steal.length ? 'aim:steal' : null), name: one('steal') ? `Steal from ${targetName(one('steal'))}` : 'Steal',
      sub: steal.length ? 'Take 2 coins' : 'Nobody has coins', role: 'captain', held: has('captain'), disabled: !steal.length,
    },
    {
      act: one('assassinate') || (assn.length ? 'aim:assassinate' : null), name: one('assassinate') ? `Assassinate ${targetName(one('assassinate'))}` : 'Assassi\u00ADnate',
      sub: coins >= 3 ? 'Pay 3 · Contessa blocks' : 'Needs 3 coins', role: 'assassin', held: has('assassin'), disabled: !assn.length,
    },
    {
      act: one('coup') || (coup.length ? 'aim:coup' : null), name: one('coup') ? `Oust ${targetName(one('coup'))}` : 'Oust',
      sub: coins >= 7 ? 'Pay 7 · can\'t be stopped' : 'Needs 7 coins', disabled: !coup.length, primary: coup.length > 0,
    },
  ];
  const html = moves.map((m) => moveButton({ ...m, act: m.act ?? '' })).join('');
  return { prompt: 'Your move. Pick one below.', html };
}

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

// --- Effects ---------------------------------------------------------------
function playFx() {
  const list = S.fx.splice(0);
  if (reduceMotion.matches) return;
  for (const fx of list) {
    const host = fx.seat === S.me ? el.me : el.seats.querySelector(`.seat[data-seat="${fx.seat}"]`);
    if (!host) continue;
    const span = document.createElement('span');
    span.className = `fx fx-${fx.kind}`;
    span.textContent = fx.text;
    span.setAttribute('aria-hidden', 'true');
    host.append(span);
    setTimeout(() => span.remove(), 1800);
  }
}

// --- Focus survival across re-renders --------------------------------------
function snapshotFocus() {
  const a = document.activeElement;
  if (!a || a === document.body || !el.app.contains(a)) return null;
  return { act: a.dataset?.act, ui: a.dataset?.ui, id: a.id, inBar: !!a.closest('#actions'), inMe: !!a.closest('#me-cards'), inSeats: !!a.closest('#seats') };
}

function restoreFocus(snap) {
  if (!snap) return;
  const a = document.activeElement;
  if (a && a !== document.body && el.app.contains(a) && a.isConnected) return;
  let target = null;
  if (snap.id) target = document.getElementById(snap.id);
  if (!target && snap.act) target = el.app.querySelector(`[data-act="${CSS.escape(snap.act)}"]`);
  if (!target && snap.ui) target = el.app.querySelector(`[data-ui="${CSS.escape(snap.ui)}"]`);
  if (!target && (snap.inBar || snap.inMe || snap.inSeats)) target = el.actions.querySelector('button:not(:disabled)');
  target?.focus({ preventScroll: true });
}

function focusActions() {
  if (anyDialogOpen()) return;
  const a = document.activeElement;
  const idle = !a || a === document.body || el.actions.contains(a) || el.table.contains(a) || !a.isConnected;
  if (!idle) return;
  const btn = el.actions.querySelector('button:not(:disabled)');
  btn?.focus({ preventScroll: true });
}

// ============================================================================
// Input
// ============================================================================
function handleAct(act) {
  if (act.startsWith('aim:')) {
    S.aim = act.slice(4);
    render();
    focusActions();
    return;
  }
  answer(act);
}

el.app.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  if (btn.dataset.act) { handleAct(btn.dataset.act); return; }
  switch (btn.dataset.ui) {
    case 'cancel': S.aim = null; render(); focusActions(); break;
    case 'exchange': openExchange(); break;
    case 'again': startGame(); break;
    case 'setup': showSetup(); break;
    default: break;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
  if (anyDialogOpen()) return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  const k = e.key.toLowerCase();
  if (k === 'escape') {
    if (S.aim && S.ask && view().o.myCoins < 10) { S.aim = null; render(); focusActions(); e.preventDefault(); }
    else if (el.dispatches.classList.contains('is-open')) toggleLog(false);
    return;
  }
  if (k === 'l') { toggleLog(); e.preventDefault(); return; }
  if (['c', 'p', '1', '2', '3', '4', '5'].includes(k)) {
    const btn = el.actions.querySelector(`[data-key="${k}"]:not(:disabled)`) || el.seats.querySelector(`[data-key="${k}"]`);
    if (btn) { btn.click(); e.preventDefault(); }
  }
});

// --- Log --------------------------------------------------------------------
function toggleLog(force) {
  const open = force ?? !el.dispatches.classList.contains('is-open');
  el.dispatches.classList.toggle('is-open', open);
  el.logToggle.setAttribute('aria-expanded', String(open));
  if (open) {
    el.dispatchList.scrollTop = el.dispatchList.scrollHeight;
    if (!wideLayout.matches) el.dispatchesTitle.focus({ preventScroll: true });
  } else if (el.dispatches.contains(document.activeElement)) {
    el.logToggle.focus({ preventScroll: true });
  }
}
const wideLayout = window.matchMedia('(min-width: 1100px)');
el.logToggle.addEventListener('click', () => toggleLog());
el.dispatchesClose.addEventListener('click', () => toggleLog(false));

// ============================================================================
// Exchange
// ============================================================================
function openExchange() {
  if (!S.ask || S.ask.kind !== 'exchange') return;
  const o = view().o;
  const options = o.exchangeOptions || [];
  const keep = o.myCards.filter((c) => !c.revealed).length;
  el.exchangeTitle.textContent = `Pick ${keep} ${keep === 1 ? 'card' : 'cards'} to keep`;
  el.exchangeCards.innerHTML = options.map((r, i) => {
    const from = i < keep ? 'In your hand' : 'From the deck';
    return `<button class="card role-${r} ex-card" type="button" data-ex="${i}" aria-pressed="false" aria-label="${roleName(r)}, ${from.toLowerCase()}">${cardFace(r, `<span class="card-from">${from}</span><span class="card-check" aria-hidden="true">Keep</span>`)}</button>`;
  }).join('');
  S.exSel = new Set();
  syncExchange(keep);
  openDialog(el.exchangeDialog, { focus: el.exchangeCards.querySelector('button') });
}

function syncExchange(keep) {
  for (const b of el.exchangeCards.querySelectorAll('[data-ex]')) {
    const on = S.exSel.has(Number(b.dataset.ex));
    b.setAttribute('aria-pressed', String(on));
    b.classList.toggle('is-kept', on);
  }
  const n = S.exSel.size;
  el.exchangeConfirm.disabled = n !== keep;
  el.exchangeConfirm.textContent = n === keep ? 'Keep these' : `Pick ${keep - n} more`;
  if (n > keep) el.exchangeConfirm.textContent = `Too many: drop ${n - keep}`;
}

el.exchangeCards.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ex]');
  if (!b) return;
  const i = Number(b.dataset.ex);
  const keep = view().o.myCards.filter((c) => !c.revealed).length;
  if (S.exSel.has(i)) S.exSel.delete(i);
  else {
    if (keep === 1) S.exSel.clear();
    S.exSel.add(i);
  }
  syncExchange(keep);
});

el.exchangeConfirm.addEventListener('click', () => {
  const act = `keep:${[...S.exSel].sort((x, y) => x - y).join(',')}`;
  if (S.ask?.valid.includes(act)) answer(act);
});

// ============================================================================
// Knocked out / game over
// ============================================================================
function knockedOut() {
  return new Promise((resolve) => {
    const v = view();
    const left = seatOrder().filter((i) => v.seats[i].alive).map((i) => S.players[i].name);
    el.overKicker.textContent = 'Knocked out';
    el.overTitle.textContent = "You're out";
    el.overMessage.textContent = `${listJoin(left)} ${left.length === 1 ? 'is' : 'are'} still fighting for the city.`;
    fillStandings(null);
    fillHistory();
    el.watchGame.hidden = false;
    S.onWatch = () => { S.watching = true; resolve(); };
    openDialog(el.overDialog, { focus: el.watchGame });
  });
}

function finish(winner) {
  if (S.over) return;
  S.over = true;
  S.ask = null;
  S.thinking = null;
  render();
  const youWon = winner === S.me;
  el.overKicker.textContent = 'Game over';
  el.overTitle.textContent = youWon ? 'You hold the city' : `${S.players[winner].name} takes power`;
  const st = S.stats;
  const challenges = st.challenges ? ` You won ${st.challengesWon} of ${plural(st.challenges, 'challenge')}.` : '';
  el.overMessage.textContent = (youWon
    ? `Everyone else is out of influence after ${plural(S.turn, 'turn')}.`
    : `${S.players[winner].name} outlasted everyone after ${plural(S.turn, 'turn')}.`) + challenges;
  fillStandings(winner);
  fillHistory();
  el.watchGame.hidden = true;
  S.onWatch = null;
  closeDialog(el.overDialog);
  setTimeout(() => openDialog(el.overDialog, { focus: el.playAgain }), reduceMotion.matches ? 0 : 900);
}

function listJoin(names) {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function fillStandings(winner) {
  const order = [];
  if (winner !== null && winner !== undefined) order.push(winner);
  const v = view();
  if (winner === null) for (const i of [S.me, ...seatOrder()]) if (v.seats[i].alive) order.push(i);
  for (const i of [...S.out].reverse()) if (!order.includes(i)) order.push(i);
  el.overStandings.innerHTML = order.map((i, rank) => {
    const alive = v.seats[i].alive;
    const status = winner === i ? 'Wins' : alive ? 'Still in' : 'Out';
    return `<li class="standing ${i === S.me ? 'is-you' : ''} ${winner === i ? 'is-winner' : ''}">
      <span class="standing-rank">${winner === null && alive ? '·' : rank + 1}</span>${badge(i, 'badge-sm')}
      <span class="standing-name">${esc(S.players[i].name)}</span>
      <span class="standing-status">${status}</span>
    </li>`;
  }).join('');
}

function fillHistory() {
  el.overHistory.innerHTML = el.dispatchList.innerHTML;
}

el.watchGame.addEventListener('click', () => {
  const go = S.onWatch;
  S.onWatch = null;
  closeDialog(el.overDialog);
  go?.();
});
el.playAgain.addEventListener('click', () => { closeDialog(el.overDialog); startGame(); });
el.changeSetup.addEventListener('click', () => { closeDialog(el.overDialog); showSetup(); });

// ============================================================================
// Dialogs
// ============================================================================
function openDialog(dialog, { focus } = {}) {
  if (dialog.open) return;
  const active = document.activeElement;
  dialog._returnFocus = active && active !== document.body ? active : null;
  dialog.showModal();
  if (dialog === el.menuDialog || dialog === el.rulesDialog) setPaused(true);
  const visible = (n) => (n.checkVisibility ? n.checkVisibility() : n.offsetParent !== null);
  const target = focus || [...dialog.querySelectorAll('button:not(:disabled), input, select, [tabindex="0"]')].find(visible);
  target?.focus({ preventScroll: true });
  dialog.scrollTop = 0;
}

function closeDialog(dialog) {
  if (dialog.open) dialog.close();
}

function anyDialogOpen() {
  return [...document.querySelectorAll('dialog')].some((d) => d.open);
}

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('cancel', (e) => {
    if (dialog === el.setupDialog && !S.game) e.preventDefault();
    if (dialog === el.exchangeDialog) e.preventDefault();
    if (dialog === el.overDialog && S.onWatch) { e.preventDefault(); el.watchGame.click(); }
  });
  dialog.addEventListener('close', () => {
    if (!el.menuDialog.open && !el.rulesDialog.open) setPaused(false);
    const back = dialog._returnFocus;
    dialog._returnFocus = null;
    if (anyDialogOpen()) return;
    if (back && back.isConnected && !back.closest('dialog:not([open])')) back.focus({ preventScroll: true });
    else el.actions.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  });
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog || dialog.dataset.sticky !== undefined) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) closeDialog(dialog);
    }
  });
}

// --- Menu ----------------------------------------------------------------------
el.menuBtn.addEventListener('click', () => {
  if (!S.game) { showSetup(); return; }
  const alive = S.game ? view().seats.filter((s) => s.alive).length : 0;
  el.menuInfo.textContent = S.over ? 'This game is over.' : `Turn ${Math.max(1, S.turn)} · ${alive} players still in. The computer waits while this is open.`;
  el.fastToggle.checked = setup.fast;
  openDialog(el.menuDialog);
});
el.resumeGame.addEventListener('click', () => closeDialog(el.menuDialog));
el.menuRules.addEventListener('click', () => openDialog(el.rulesDialog));
el.newGame.addEventListener('click', () => { closeDialog(el.menuDialog); showSetup(); });
el.fastToggle.addEventListener('change', () => { setup.fast = el.fastToggle.checked; saveSetup(); });
el.closeRules.addEventListener('click', () => closeDialog(el.rulesDialog));
el.setupRules.addEventListener('click', () => openDialog(el.rulesDialog));

// ============================================================================
// Setup
// ============================================================================
function renderSetup() {
  el.countRow.innerHTML = [1, 2, 3, 4, 5].map((n) => `
    <label class="count-opt">
      <input type="radio" name="count" value="${n}" ${n === setup.count ? 'checked' : ''}>
      <span class="count-num">${n}</span>
      <span class="sr-only">${n === 1 ? 'opponent' : 'opponents'}, ${n + 1} players</span>
    </label>`).join('');
  el.rivalList.innerHTML = RIVALS.map((r, i) => `
    <li class="rival ${i < setup.count ? '' : 'is-off'}" ${i < setup.count ? '' : 'hidden'}>
      <span class="badge badge-${r.shape}" aria-hidden="true"><svg viewBox="0 0 24 24">${SHAPE[r.shape]}</svg><span class="badge-mono">${r.name[0]}</span></span>
      <label class="rival-name" for="style-${i}">${r.name}</label>
      <select id="style-${i}" class="rival-style" data-rival="${i}">
        ${Object.entries(STYLES).map(([k, s]) => `<option value="${k}" ${setup.styles[i] === k ? 'selected' : ''}>${s.label}</option>`).join('')}
      </select>
      <span class="rival-blurb">${STYLES[setup.styles[i]].blurb}</span>
    </li>`).join('');
}

el.countRow.addEventListener('change', (e) => {
  if (e.target.name !== 'count') return;
  setup.count = Number(e.target.value);
  saveSetup();
  el.rivalList.querySelectorAll('.rival').forEach((li, i) => {
    li.hidden = i >= setup.count;
    li.classList.toggle('is-off', i >= setup.count);
  });
});

el.rivalList.addEventListener('change', (e) => {
  const i = Number(e.target.dataset.rival);
  if (Number.isNaN(i)) return;
  setup.styles[i] = e.target.value;
  saveSetup();
  e.target.closest('.rival').querySelector('.rival-blurb').textContent = STYLES[setup.styles[i]].blurb;
});

el.setupForm.addEventListener('submit', (e) => {
  e.preventDefault();
  startGame();
});

function showSetup() {
  renderSetup();
  for (const d of [el.menuDialog, el.overDialog, el.rulesDialog]) closeDialog(d);
  if (S.game) delete el.setupDialog.dataset.sticky; else el.setupDialog.dataset.sticky = '';
  openDialog(el.setupDialog, { focus: el.startGame });
  loadEngine().catch(() => {});
}

el.posterFan.innerHTML = ROLES.map((r, i) => `<span class="card role-${r} poster-card" style="--k:${i};--lift:${Math.abs(i - 2)}">${cardFace(r)}</span>`).join('');

// ============================================================================
// Rules
// ============================================================================
el.rulesText.innerHTML = `
  <section>
    <h3>The goal</h3>
    <p>Everyone starts with 2 coins and 2 face-down cards. Your cards are your influence. Lose both and you're out. Be the last one with influence.</p>
  </section>
  <section>
    <h3>On your turn, pick one</h3>
    <ul class="rules-moves">
      <li><b>Income</b>: take 1 coin. Nobody can stop it.</li>
      <li><b>Foreign aid</b>: take 2 coins. Anyone can block it by claiming Duke.</li>
      <li><b>Oust</b>: pay 7 coins. The player you pick loses a card. Nobody can stop it. With 10 or more coins you must oust.</li>
      <li class="role-duke">${glyph('duke', 'glyph-xs')}<b>Tax</b>, claiming Duke: take 3 coins.</li>
      <li class="role-captain">${glyph('captain', 'glyph-xs')}<b>Steal</b>, claiming Captain: take 2 coins from someone.</li>
      <li class="role-assassin">${glyph('assassin', 'glyph-xs')}<b>Assassinate</b>, claiming Assassin: pay 3 coins, and the player you pick loses a card.</li>
      <li class="role-ambassador">${glyph('ambassador', 'glyph-xs')}<b>Exchange</b>, claiming Ambassador: draw 2 cards from the deck, keep the ones you want, put the rest back.</li>
    </ul>
  </section>
  <section>
    <h3>Claims and challenges</h3>
    <p>You can claim any role, whether you hold it or not. Anyone can challenge a claim. If the claim was a lie, the liar loses a card and the move fails. If it was true, the challenger loses a card. The truth-teller shuffles the card they showed into the deck and draws a new one.</p>
    <p>An assassin caught bluffing gets their 3 coins back. If the assassination is blocked instead, the 3 coins stay spent.</p>
  </section>
  <section>
    <h3>Blocks</h3>
    <p>Some moves can be blocked by claiming a role: <span class="role-duke">Duke</span> blocks foreign aid, <span class="role-captain">Captain</span> or <span class="role-ambassador">Ambassador</span> block a steal, <span class="role-contessa">Contessa</span> blocks an assassination. A block is a claim too, so it can be challenged.</p>
  </section>
  <section>
    <h3>Playing here</h3>
    <p>Moves sit in the bar at the bottom. <b>Bluff</b> on a move means you don't hold that card; <b>Yours</b> means you do. For steal, assassinate and oust, tap the player you want. Each player's past claims show under their name. "Known cards" counts the cards you can account for, out of 3 of each role.</p>
    <p>When someone makes a claim you get to answer first, then the computer players decide in turn.</p>
  </section>
`;

// ============================================================================
// Boot
// ============================================================================
el.meBadge.innerHTML = `<svg viewBox="0 0 24 24">${SHAPE.star}</svg>`;
renderSetup();
showSetup();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js').catch(() => {});
  });
}

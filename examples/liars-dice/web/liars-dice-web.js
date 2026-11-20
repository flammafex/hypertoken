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

/**
 * Liar's Dice: one person against 1 to 5 computer players on one device.
 *
 * Hidden information: everything on screen comes from
 * buildPlayerView(game, me). Each bot is given only its own
 * buildPlayerView(game, seat) and game.getValidActions(seat). Other players'
 * dice are drawn only from view.lastReveal, and only while a call is being
 * revealed; between reveals the seats hold a closed cup and a dice count.
 * The bid history is written from public moves (bids and calls) plus the
 * public reveal. Raw engine messages (lastAction) are never shown.
 */

const BUNDLE_URL = './liars-dice.bundle.min.js';
const WASM_URL = './automerge.wasm';
const STORE_KEY = 'liars-dice:setup';
const OPTS_KEY = 'liars-dice:opts';
const HISTORY_LIMIT = 40;

const RIVALS = [
  { name: 'Mara', motif: 'zigzag', color: '#e24a86', style: 'bold', tagline: 'Grins at every bid', call: 'Liar!', end: '!' },
  { name: 'Teo', motif: 'step', color: '#f4b740', style: 'cautious', tagline: 'Counts twice, speaks once', call: 'Dudo.', end: '.' },
  { name: 'Inés', motif: 'diamond', color: '#38c1ad', style: 'balanced', tagline: 'Hard to read', call: "Don't buy it.", end: '.' },
  { name: 'Bram', motif: 'cross', color: '#f07a45', style: 'bold', tagline: 'Loud bids, louder doubts', call: 'Prove it!', end: '!' },
  { name: 'Lupe', motif: 'sun', color: '#a9b8ff', style: 'cautious', tagline: 'Waits for a sure thing', call: 'Show me.', end: '…' },
];
const STYLES = {
  cautious: { label: 'Cautious', blurb: 'Bids close to what it can see; slow to call liar.' },
  balanced: { label: 'Balanced', blurb: 'Bluffs now and then; calls when the odds look bad.' },
  bold: { label: 'Bold', blurb: 'Pushes bids high and calls liar often.' },
};
const DICE_CHOICES = [3, 4, 5, 6];

const params = new URLSearchParams(location.search);
// ?pace=0.05 speeds everything up for automated checks; ?seed=N makes a game
// reproducible (you sit in seat 0, so you open round 1).
const PACE = Math.min(5, Math.max(0.01, Number(params.get('pace')) || 1));
const FIXED_SEED = params.has('seed') ? (Number(params.get('seed')) >>> 0) : null;

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const PIPS = {
  1: [[12, 12]],
  2: [[7, 7], [17, 17]],
  3: [[6.5, 6.5], [12, 12], [17.5, 17.5]],
  4: [[7, 7], [17, 7], [7, 17], [17, 17]],
  5: [[6.5, 6.5], [17.5, 6.5], [12, 12], [6.5, 17.5], [17.5, 17.5]],
  6: [[7, 6], [17, 6], [7, 12], [17, 12], [7, 18], [17, 18]],
};

// ---------------------------------------------------------------------------
// DOM

const $ = (id) => document.getElementById(id);
const el = {
  app: $('app'), meta: $('meta'), table: $('table'), rivals: $('rivals'),
  plaque: $('plaque'), plaqueKicker: $('plaque-kicker'), plaqueMain: $('plaque-main'), plaqueWords: $('plaque-words'),
  stamp: $('stamp'),
  me: $('me'), meSub: $('me-sub'), meSay: $('me-say'), meCup: $('me-cup'), meDice: $('me-dice'),
  history: $('history'), historyBtn: $('history-btn'), historyClose: $('history-close'),
  historyList: $('history-list'), historyEmpty: $('history-empty'), historyTitle: $('history-title'),
  status: $('status'), actions: $('actions'),
  setup: $('setup'), setupForm: $('setup-form'), setupCancel: $('setup-cancel'), setupGo: $('setup-go'),
  setupError: $('setup-error'), setupHint: $('setup-hint'), rivalList: $('rival-list'), heroDice: $('hero-dice'),
  menu: $('menu'), menuBtn: $('menu-btn'), menuNew: $('menu-new'), menuRules: $('menu-rules'), optFast: $('opt-fast'),
  rules: $('rules'), rulesBtn: $('rules-btn'),
  out: $('out'), outLede: $('out-lede'), outWatch: $('out-watch'), outAgain: $('out-again'), outSetup: $('out-setup'),
  over: $('over'), overKicker: $('over-kicker'), overTitle: $('over-title'), overLede: $('over-lede'),
  overStandings: $('over-standings'), overStats: $('over-stats'), overAgain: $('over-again'), overSetup: $('over-setup'),
};
const DIALOGS = [el.setup, el.menu, el.rules, el.out, el.over];

// ---------------------------------------------------------------------------
// State

const S = {
  setup: loadSetup(),
  opts: loadOpts(),
  mod: null,
  game: null,
  n: 0,
  me: 0,
  start: 5,
  players: [], // { name, motif, color, style, call, end, tagline, human, bot }
  token: 0,
  /** idle | deal | human | bot | reveal | next | over */
  mode: 'idle',
  thinking: null,
  waitHuman: null,
  waitNext: null,
  confirmLiar: false,
  pick: { q: 1, f: 2, userQ: 1 },
  valid: new Set(),
  round: null, // { n, dice, opener, items: [] }
  rounds: [],
  reveal: null, // { lr, phase: 'call'|'lift'|'count'|'verdict', counted, eliminated }
  says: new Map(),
  event: '',
  eventKind: '',
  out: [], // elimination order
  watching: false,
  stats: null,
  resumers: [],
};

function loadSetup() {
  const fallback = { count: 3, dice: 5, styles: RIVALS.map((r) => r.style) };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!saved) return fallback;
    return {
      count: Math.min(5, Math.max(1, Number(saved.count) || 3)),
      dice: DICE_CHOICES.includes(Number(saved.dice)) ? Number(saved.dice) : 5,
      styles: RIVALS.map((r, i) => (STYLES[saved.styles?.[i]] ? saved.styles[i] : r.style)),
    };
  } catch {
    return fallback;
  }
}
function saveSetup() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(S.setup)); } catch { /* private mode */ }
}
function loadOpts() {
  try {
    const saved = JSON.parse(localStorage.getItem(OPTS_KEY) || 'null');
    if (saved) return { fast: !!saved.fast };
  } catch { /* ignore */ }
  return { fast: false };
}
function saveOpts() {
  try { localStorage.setItem(OPTS_KEY, JSON.stringify(S.opts)); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Engine loading (the bundle + Automerge's WASM)

let enginePromise = null;
function loadEngine() {
  if (!enginePromise) {
    enginePromise = (async () => {
      const [mod, res] = await Promise.all([import(BUNDLE_URL), fetch(WASM_URL)]);
      if (!res.ok) throw new Error(`automerge.wasm: ${res.status}`);
      const type = res.headers.get('content-type') || '';
      await mod.initAutomerge(type.includes('application/wasm') ? res : await res.arrayBuffer());
      return mod;
    })();
    enginePromise.catch(() => { enginePromise = null; });
  }
  return enginePromise;
}

// ---------------------------------------------------------------------------
// Small helpers

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const rand = (a, b) => a + Math.random() * (b - a);
const live = (token) => token === S.token;
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const num = (n) => (n >= 0 && n < WORDS.length ? WORDS[n] : String(n));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const diceWord = (n) => `${n} ${n === 1 ? 'die' : 'dice'}`;
/** "six 4s", "one 5" */
const bidWords = (q, f) => `${num(q)} ${f}${q === 1 ? '' : 's'}`;

function who(i) { return i === S.me ? 'You' : S.players[i].name; }
function whom(i) { return i === S.me ? 'you' : S.players[i].name; }
function poss(i) { return i === S.me ? 'your' : `${S.players[i].name}'s`; }
function vb(i, you, them) { return i === S.me ? you : them; }

function delay(ms) {
  const scale = PACE * (S.opts.fast ? 0.45 : 1) * (S.watching ? 0.4 : 1);
  return new Promise((resolve) => setTimeout(resolve, Math.round(ms * scale)));
}

function randomSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

function modalOpen() {
  return DIALOGS.some((d) => d.open);
}
/** Waits while a dialog is open, so the computer doesn't play unseen. */
function pauseGate() {
  if (!modalOpen()) return Promise.resolve();
  return new Promise((resolve) => S.resumers.push(resolve));
}
function releasePause() {
  if (modalOpen()) return;
  S.resumers.splice(0).forEach((fn) => fn());
}

function view() {
  return S.mod.buildPlayerView(S.game, S.me);
}

/** Seats after you, in turn order (they sit left to right across the table). */
function seatOrder() {
  const out = [];
  for (let k = 1; k < S.n; k++) out.push((S.me + k) % S.n);
  return out;
}

// ---------------------------------------------------------------------------
// Dice

function dieSVG(v) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><rect class="die-body" x="1" y="1" width="22" height="22" rx="5.2"/>`
    + `<rect class="die-edge" x="1" y="1" width="22" height="22" rx="5.2"/>`
    + PIPS[v].map(([x, y]) => `<circle class="pip" cx="${x}" cy="${y}" r="${v === 1 ? 3.4 : 2.25}"/>`).join('')
    + '</svg>';
}
function dieHTML(v, cls = '', i = 0) {
  return `<span class="die d${v} ${cls}" role="img" aria-label="${v === 1 ? '1, wild' : v}" data-v="${v}" style="--i:${i}">${dieSVG(v)}</span>`;
}
/** Decorative die face (no value attributes): bid plaque, buttons, history. */
function faceIcon(f, cls = 'face-icon') {
  return `<span class="${cls} d${f}" aria-hidden="true">${dieSVG(f)}</span>`;
}
/** Wilds first, then low to high, so it's easy to count. */
function sortDice(dice) {
  return [...dice].sort((a, b) => a - b);
}
function matches(d, f) {
  return d === f || d === 1;
}

// ---------------------------------------------------------------------------
// Seats

function buildSeats() {
  const order = seatOrder();
  const m = order.length;
  el.rivals.dataset.count = String(m);
  el.rivals.innerHTML = order.map((i, k) => {
    const p = S.players[i];
    // Seats in the middle of the arc sit further away (higher).
    const arc = m > 1 ? Math.sin(Math.PI * (k + 0.5) / m) : 1;
    return `<li class="seat" data-seat="${i}" style="--c:${p.color};--arc:${arc.toFixed(3)}">
      <p class="sr-only seat-sr"></p>
      <div class="seat-vis" aria-hidden="true">
        <div class="cup-wrap">
          <div class="dice"></div>
          <div class="cup"><svg><use href="#cup"/></svg></div>
          <span class="seat-stamp"></span>
        </div>
        <div class="seat-plate">
          <span class="avatar"><svg><use href="#m-${p.motif}"/></svg></span>
          <span class="seat-id"><span class="seat-name">${esc(p.name)}</span><span class="seat-sub"></span></span>
        </div>
        <span class="count"></span>
        <p class="say"></p>
      </div>
    </li>`;
  }).join('');
}

function seatNode(i) {
  return el.rivals.querySelector(`.seat[data-seat="${i}"]`);
}

function countHTML(n, alive) {
  if (!alive) return '';
  const lost = Math.max(0, S.start - n);
  return `${'<i></i>'.repeat(n)}${'<i class="gone"></i>'.repeat(lost)}`;
}

function renderSeats(v) {
  const r = S.reveal;
  for (const i of seatOrder()) {
    const node = seatNode(i);
    if (!node) continue;
    const p = S.players[i];
    const seat = v.players[i];
    const thinking = S.thinking === i;
    const lifted = !!(r && r.phase !== 'call' && r.lr.diceByPlayer[i]?.length);
    node.classList.toggle('is-turn', thinking);
    node.classList.toggle('is-out', !seat.alive && !lifted);
    node.classList.toggle('is-bidder', !r && v.lastBidder === i && !!v.currentBid);
    node.classList.toggle('lifted', lifted);

    const sub = node.querySelector('.seat-sub');
    const subHTML = thinking
      ? '<span class="thinking">Thinking<i></i><i></i><i></i></span>'
      : !seat.alive && !lifted ? 'Out' : esc(STYLES[p.style].label);
    if (sub.dataset.html !== subHTML) { sub.dataset.html = subHTML; sub.innerHTML = subHTML; }

    const count = node.querySelector('.count');
    const cHTML = countHTML(seat.diceCount, seat.alive);
    if (count.dataset.html !== cHTML) { count.dataset.html = cHTML; count.innerHTML = cHTML; }

    // Other players' dice exist in the page only while a call is revealed.
    const diceBox = node.querySelector('.dice');
    const key = lifted ? `${r.lr.roundNumber}` : '';
    if (diceBox.dataset.key !== key) {
      diceBox.dataset.key = key;
      diceBox.innerHTML = lifted ? sortDice(r.lr.diceByPlayer[i]).map((d, k) => dieHTML(d, '', k)).join('') : '';
    }

    const say = S.says.get(i);
    const sayNode = node.querySelector('.say');
    const sayKey = say ? `${say.id}` : '';
    if (sayNode.dataset.key !== sayKey) {
      sayNode.dataset.key = sayKey;
      sayNode.className = `say ${say ? `show tone-${say.tone}` : ''}`;
      sayNode.textContent = say ? say.text : '';
    }

    const parts = [`${p.name}, ${STYLES[p.style].label.toLowerCase()}.`];
    if (lifted) parts.push(`Showed ${sortDice(r.lr.diceByPlayer[i]).join(', ')}.`);
    else if (!seat.alive) parts.push('Out of the game.');
    else parts.push(`${diceWord(seat.diceCount)} under the cup.`);
    if (thinking) parts.push('Thinking.');
    if (!r && v.lastBidder === i && v.currentBid) parts.push(`Bid ${bidWords(v.currentBid.quantity, v.currentBid.face)}.`);
    node.querySelector('.seat-sr').textContent = parts.join(' ');
  }
}

// ---------------------------------------------------------------------------
// Plaque (current bid, then the count during a reveal)

function setPlaque(kicker, main, words, tone = '') {
  const key = `${kicker}|${main}|${words}|${tone}`;
  if (el.plaque.dataset.key === key) return;
  const mainChanged = el.plaqueMain.dataset.html !== main;
  el.plaque.dataset.key = key;
  el.plaque.dataset.tone = tone;
  el.plaqueKicker.textContent = kicker;
  if (mainChanged) {
    el.plaqueMain.dataset.html = main;
    el.plaqueMain.innerHTML = main;
    if (!reduceMotion() && main) {
      el.plaqueMain.classList.remove('slam');
      void el.plaqueMain.offsetWidth;
      el.plaqueMain.classList.add('slam');
    }
  }
  el.plaqueWords.innerHTML = words;
}

function renderPlaque(v) {
  const r = S.reveal;
  if (r && r.phase !== 'call') {
    const { bid } = r.lr;
    const counted = r.phase === 'verdict' ? r.lr.actualCount : r.counted;
    const main = `<b class="q">${counted}</b>${faceIcon(bid.face, 'plaque-die')}<span class="vs"><small>bid</small>${bid.quantity}</span>`;
    if (r.phase === 'verdict') {
      const lie = r.lr.reason === 'bid-false';
      setPlaque(lie ? 'The bid was a lie' : 'The bid was true',
        main,
        `${esc(who(r.lr.loser))} ${vb(r.lr.loser, 'lose', 'loses')} a die${r.eliminated ? ` and ${vb(r.lr.loser, 'are', 'is')} out` : ''}`,
        lie ? 'lie' : 'true');
    } else {
      setPlaque(`Counting ${bid.face}s and wilds`, main, r.phase === 'lift' ? 'Cups up…' : `Bid: ${esc(bidWords(bid.quantity, bid.face))}`, 'count');
    }
    return;
  }
  if (r && r.phase === 'call') {
    const { bid, bidder } = r.lr;
    setPlaque(`${who(bidder)} bid`, `<b class="q">${bid.quantity}</b><span class="x">×</span>${faceIcon(bid.face, 'plaque-die')}`,
      esc(bidWords(bid.quantity, bid.face)), 'called');
    return;
  }
  if (!S.game || v.winner !== null && v.winner !== undefined) {
    if (S.game && v.winner !== null) setPlaque('Game over', `<span class="open">${esc(who(v.winner))} ${vb(v.winner, 'win', 'wins')}</span>`, '', 'true');
    else setPlaque('Liar’s Dice', '', '');
    return;
  }
  if (!v.currentBid) {
    const opener = v.currentPlayer;
    setPlaque(`Round ${v.roundNumber}`, '<span class="open">No bid yet</span>',
      opener === null ? '' : `${esc(who(opener))} ${vb(opener, 'open', 'opens')} the bidding`);
    return;
  }
  const b = v.currentBid;
  setPlaque(`${who(v.lastBidder)} ${vb(v.lastBidder, 'bid', 'bids')}`,
    `<b class="q">${b.quantity}</b><span class="x">×</span>${faceIcon(b.face, 'plaque-die')}`,
    `${esc(bidWords(b.quantity, b.face))} <span class="of-total">of ${v.totalDiceInPlay} dice</span>`);
}

// ---------------------------------------------------------------------------
// Your seat

function renderMe(v) {
  const r = S.reveal;
  const mine = v.players[S.me];
  const myTurn = S.mode === 'human';
  el.me.classList.toggle('is-turn', myTurn);
  el.me.classList.toggle('is-out', !mine.alive && !(r && r.lr.diceByPlayer[S.me]?.length));
  el.meSub.textContent = myTurn ? 'Your turn'
    : !mine.alive ? (S.watching ? 'Out · watching' : 'Out')
      : diceWord(mine.diceCount);
  el.meSub.classList.toggle('turn-flag', myTurn);

  // During a reveal your tray shows the dice that were called on, not the
  // fresh roll for the next round.
  let dice;
  let key;
  if (r) {
    dice = sortDice(r.lr.diceByPlayer[S.me] || []);
    key = `rev:${r.lr.roundNumber}`;
  } else {
    dice = mine.alive ? sortDice(v.myDice) : [];
    key = `${v.roundNumber}:${dice.join('')}`;
  }
  if (el.meDice.dataset.key !== key) {
    el.meDice.dataset.key = key;
    el.meDice.innerHTML = dice.map((d, k) => dieHTML(d, '', k)).join('');
    el.meDice.setAttribute('aria-label', dice.length ? `Your dice: ${dice.map((d) => (d === 1 ? '1 (wild)' : d)).join(', ')}` : 'You have no dice');
  }
  // While you're choosing a bid, light up the dice that would count for it.
  const lit = myTurn && !S.confirmLiar ? S.pick.f : myTurn && S.confirmLiar && v.currentBid ? v.currentBid.face : 0;
  if (!r) {
    el.meDice.querySelectorAll('.die').forEach((n) => {
      const d = Number(n.dataset.v);
      n.classList.toggle('match', !!lit && d === lit);
      n.classList.toggle('match-wild', !!lit && d === 1);
    });
  }
  const say = S.says.get(S.me);
  const sayKey = say ? `${say.id}` : '';
  if (el.meSay.dataset.key !== sayKey) {
    el.meSay.dataset.key = sayKey;
    el.meSay.className = `say say-me ${say ? `show tone-${say.tone}` : ''}`;
    el.meSay.textContent = say ? say.text : '';
  }
}

function renderMeta(v) {
  if (!S.game) { el.meta.hidden = true; return; }
  el.meta.hidden = false;
  const r = S.reveal;
  const round = r ? r.lr.roundNumber : v.roundNumber;
  const dice = r ? r.lr.diceByPlayer.flat().length : v.totalDiceInPlay;
  el.meta.innerHTML = `Round <b>${round}</b> · <b>${dice}</b> dice in play`;
}

function render() {
  if (!S.game) { renderActions(null); return; }
  const v = view();
  renderMeta(v);
  renderSeats(v);
  renderPlaque(v);
  renderMe(v);
  renderActions(v);
}

// ---------------------------------------------------------------------------
// Bid picker

/** Smallest legal quantity for a face, or Infinity if none fits. */
function minQFor(v, f) {
  const b = v.currentBid;
  let q = !b ? 1 : f > b.face ? b.quantity : b.quantity + 1;
  while (q <= v.totalDiceInPlay && !S.valid.has(S.mod.formatBidAction(q, f))) q++;
  return q <= v.totalDiceInPlay ? q : Infinity;
}
function legal(q, f) {
  return S.valid.has(S.mod.formatBidAction(q, f));
}
function myCount(v, f) {
  return v.myDice.filter((d) => matches(d, f)).length;
}
function expected(v, f) {
  const unseen = v.totalDiceInPlay - v.myDice.length;
  return myCount(v, f) + unseen / 3;
}
const faces = () => {
  const R = S.mod.LIARS_DICE_RULES;
  const out = [];
  for (let f = R.minBidFace; f <= R.maxBidFace; f++) out.push(f);
  return out;
};

/** The cheapest legal raise. Opening, it's one die of the number you hold most of. */
function suggest(v) {
  const fs = faces().filter((f) => minQFor(v, f) !== Infinity);
  if (!fs.length) return null;
  if (!v.currentBid) {
    const best = [...fs].sort((a, b) => myCount(v, b) - myCount(v, a) || b - a)[0];
    return { q: 1, f: best };
  }
  return fs.map((f) => ({ q: minQFor(v, f), f })).sort((a, b) => a.q - b.q || a.f - b.f)[0];
}

function setPick(q, f, user) {
  S.pick.q = q;
  S.pick.f = f;
  if (user) S.pick.userQ = q;
}

function pickFace(f) {
  const v = view();
  const min = minQFor(v, f);
  if (min === Infinity) return;
  setPick(Math.max(min, S.pick.userQ), f, false);
  render();
}
function stepQty(d) {
  const v = view();
  const q = S.pick.q + d;
  if (q < 1 || q > v.totalDiceInPlay || !legal(q, S.pick.f)) return;
  setPick(q, S.pick.f, true);
  render();
}

function pickerHTML(v) {
  const b = v.currentBid;
  const bidder = v.lastBidder;
  if (S.confirmLiar && b) {
    const mine = myCount(v, b.face);
    const exp = expected(v, b.face);
    return `<div class="confirm">
      <p class="confirm-q"><b>${esc(who(bidder))} bid ${esc(bidWords(b.quantity, b.face))}.</b> Call liar?</p>
      <p class="confirm-help">You win the call if there are fewer than ${num(b.quantity)} ${b.face}s, counting 1s. You hold ${mine}; about ${fmtExp(exp)} expected.</p>
      <div class="confirm-row">
        <button class="act act-liar" type="button" data-slot="confirm" data-do="confirm" aria-keyshortcuts="L">Call liar<span class="key" aria-hidden="true">L</span></button>
        <button class="act act-ghost" type="button" data-slot="back" data-do="back" aria-keyshortcuts="Escape">Keep bidding<span class="key" aria-hidden="true">Esc</span></button>
      </div>
    </div>`;
  }
  const { q, f } = S.pick;
  const canBid = legal(q, f);
  const anyBid = faces().some((x) => minQFor(v, x) !== Infinity);
  const faceBtns = faces().map((x) => {
    const ok = minQFor(v, x) !== Infinity;
    const on = x === f && anyBid;
    return `<button class="face" type="button" data-slot="face-${x}" data-face="${x}" aria-pressed="${on}" aria-keyshortcuts="${x}"`
      + ` aria-label="${x}s${ok ? '' : ', no legal bid'}" ${ok ? '' : 'disabled'}>${faceIcon(x, 'face-die')}<span class="face-n" aria-hidden="true">${x}s</span></button>`;
  }).join('');
  const less = q - 1 >= 1 && legal(q - 1, f);
  const more = q + 1 <= v.totalDiceInPlay && legal(q + 1, f);
  const hint = anyBid
    ? `You hold <b>${myCount(v, f)}</b> that count as ${f}s · about <b>${fmtExp(expected(v, f))}</b> expected of ${v.totalDiceInPlay}`
    : 'No higher bid is possible. Call liar.';
  return `<div class="picker ${b ? 'has-bid' : 'opening'}">
    <p class="pk-hint">${hint}</p>
    <div class="faces" role="group" aria-label="Number to bid on">${faceBtns}</div>
    <div class="qty" role="group" aria-label="How many dice">
      <button class="step" type="button" data-slot="less" data-do="less" aria-label="One fewer" aria-keyshortcuts="ArrowDown" ${less && anyBid ? '' : 'disabled'}>−</button>
      <output class="qty-n" aria-label="Quantity">${anyBid ? q : '–'}</output>
      <button class="step" type="button" data-slot="more" data-do="more" aria-label="One more" aria-keyshortcuts="ArrowUp" ${more && anyBid ? '' : 'disabled'}>+</button>
    </div>
    <button class="act act-bid" type="button" data-slot="bid" data-do="bid" aria-keyshortcuts="B" ${canBid && anyBid ? '' : 'disabled'}
      aria-label="${anyBid ? `Bid ${esc(bidWords(q, f))}` : 'Bid, not possible'}"><span class="act-k">Bid</span><b>${anyBid ? esc(bidWords(q, f)) : '–'}</b><span class="key" aria-hidden="true">B</span></button>
    ${b ? `<button class="act act-liar" type="button" data-slot="liar" data-do="liar" aria-keyshortcuts="L" aria-label="Call liar on ${esc(who(bidder))}'s ${esc(bidWords(b.quantity, b.face))}"><span class="act-k">Call</span><b>Liar!</b><span class="key" aria-hidden="true">L</span></button>` : ''}
  </div>`;
}

function fmtExp(x) {
  const r = Math.round(x * 2) / 2;
  return Number.isInteger(r) ? String(r) : `${Math.floor(r)}½`;
}

function snapshotFocus() {
  const a = document.activeElement;
  if (a && el.actions.contains(a)) return a.dataset.slot || 'any';
  if (!a || a === document.body) return 'body';
  return null;
}

function renderActions(v) {
  const focus = snapshotFocus();
  let html;
  let kind;
  if (S.mode === 'human' && v) {
    kind = 'picker';
    html = pickerHTML(v);
  } else if (S.mode === 'next') {
    kind = 'single';
    html = `<button class="act act-next" type="button" data-slot="next" data-do="next" aria-keyshortcuts="N">Next round<span class="key" aria-hidden="true">N</span></button>`;
  } else if (S.mode === 'over') {
    kind = 'single';
    html = `<button class="act act-next" type="button" data-slot="next" data-do="again" aria-keyshortcuts="N">Play again<span class="key" aria-hidden="true">N</span></button>`;
  } else if (S.mode === 'idle') {
    kind = 'single';
    html = `<button class="act act-next" type="button" data-slot="next" data-do="setup">Start a game</button>`;
  } else {
    kind = 'single';
    const wait = S.mode === 'bot' && S.thinking !== null ? `${esc(S.players[S.thinking].name)} is thinking…`
      : S.mode === 'reveal' ? 'Lifting the cups…' : S.mode === 'beat' ? 'Your turn…' : 'Rolling…';
    html = `<button class="act act-wait" type="button" data-slot="wait" disabled>${wait}</button>`;
  }
  if (el.actions.dataset.html !== html) {
    el.actions.dataset.html = html;
    el.actions.innerHTML = html;
  }
  el.actions.dataset.kind = kind;
  restoreFocus(focus);
}

function restoreFocus(snap) {
  if (snap === null || modalOpen()) return;
  if (el.history.classList.contains('open') && el.history.contains(document.activeElement)) return;
  if (!['human', 'next', 'over', 'idle'].includes(S.mode)) return;
  let target = snap && snap !== 'body' && snap !== 'any'
    ? el.actions.querySelector(`[data-slot="${snap}"]:not(:disabled)`) : null;
  if (!target) {
    target = el.actions.querySelector('[data-slot="confirm"]')
      || el.actions.querySelector('[data-slot="bid"]:not(:disabled)')
      || el.actions.querySelector('[data-slot="liar"]')
      || el.actions.querySelector('[data-slot="next"]')
      || el.actions.querySelector('button:not(:disabled)');
  }
  if (target && document.activeElement !== target) target.focus({ preventScroll: true });
}

el.actions.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  const act = btn.dataset.do;
  if (btn.dataset.face) return pickFace(Number(btn.dataset.face));
  switch (act) {
    case 'less': return stepQty(-1);
    case 'more': return stepQty(1);
    case 'bid': return humanChoose(S.mod.formatBidAction(S.pick.q, S.pick.f));
    case 'liar': return askLiar();
    case 'confirm': return humanChoose('liar');
    case 'back': return cancelLiar();
    case 'next': return continueRound();
    case 'again': return startGame();
    case 'setup': return openSetup();
    default:
  }
});

function askLiar() {
  if (S.mode !== 'human' || !S.valid.has('liar')) return;
  S.confirmLiar = true;
  render();
  restoreFocus('confirm');
}
function cancelLiar() {
  if (!S.confirmLiar) return;
  S.confirmLiar = false;
  render();
  restoreFocus('liar');
}

function humanChoose(action) {
  if (S.mode !== 'human' || !S.waitHuman || !S.valid.has(action)) return;
  const resolve = S.waitHuman;
  S.waitHuman = null;
  S.confirmLiar = false;
  resolve(action);
}

function continueRound() {
  if (S.mode !== 'next' || !S.waitNext) return;
  const resolve = S.waitNext;
  S.waitNext = null;
  resolve();
}

// ---------------------------------------------------------------------------
// Status line (the only live region), speech bubbles, stamps

function setStatus(html) {
  if (el.status.innerHTML !== html) el.status.innerHTML = html;
}

let sayId = 0;
function say(seat, text, tone) {
  sayId += 1;
  S.says.set(seat, { text, tone, id: sayId });
}

function stamp(text, tone) {
  el.stamp.textContent = text;
  el.stamp.className = `stamp show tone-${tone}`;
}
function clearStamp() {
  el.stamp.className = 'stamp';
  el.stamp.textContent = '';
}

function seatStamp(i, text, tone) {
  const node = i === S.me ? null : seatNode(i);
  if (!node) return;
  const s = node.querySelector('.seat-stamp');
  s.textContent = text;
  s.className = `seat-stamp show tone-${tone}`;
}
function clearSeatStamps() {
  el.rivals.querySelectorAll('.seat-stamp').forEach((s) => { s.className = 'seat-stamp'; s.textContent = ''; });
  el.me.classList.remove('lost-die', 'won-call');
}

// ---------------------------------------------------------------------------
// History (public moves only)

function hist(item) {
  if (!S.round) return;
  S.round.items.push(item);
  renderHistory();
}

function renderHistory() {
  el.historyEmpty.hidden = S.rounds.length > 0;
  el.historyList.innerHTML = S.rounds.map((r, idx) => {
    const items = r.items.map((it) => `<li class="${it.cls || ''}">${it.html}</li>`).join('')
      || '<li class="meta">No bids yet</li>';
    return `<li class="rd ${idx === 0 ? 'current' : ''}"><h3 class="rd-title">Round ${r.n}<span>${diceWord(r.dice)} in play</span></h3><ol>${items}</ol></li>`;
  }).join('');
  // Keep the newest move of the current round in view.
  const last = el.historyList.querySelector('.rd.current li:last-child');
  if (last) {
    const list = el.historyList;
    const bottom = last.offsetTop - list.offsetTop + last.offsetHeight + 12;
    if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }
}
const whoTag = (i) => `<span class="who" style="--c:${i === S.me ? 'var(--turq)' : S.players[i].color}">${esc(who(i))}</span>`;
const bidTag = (q, f) => `<span class="hb">${q}${faceIcon(f, 'hb-die')}</span><span class="sr-only">${esc(bidWords(q, f))}</span>`;

// ---------------------------------------------------------------------------
// Game flow

async function startGame() {
  el.setupGo.disabled = true;
  el.setupError.hidden = true;
  const label = el.setupGo.textContent;
  el.setupGo.textContent = 'Setting the table…';
  let mod;
  try {
    mod = S.mod || await loadEngine();
  } catch {
    el.setupError.textContent = "Couldn't load the game. Check your connection and try again.";
    el.setupError.hidden = false;
    el.setupGo.disabled = false;
    el.setupGo.textContent = label;
    if (!el.setup.open) openSetup();
    return;
  }
  S.mod = mod;
  el.setupGo.disabled = false;
  el.setupGo.textContent = label;

  S.token += 1;
  const token = S.token;
  S.waitHuman = null;
  S.waitNext = null;

  const n = S.setup.count + 1;
  const seed = FIXED_SEED !== null ? FIXED_SEED : randomSeed();
  const game = new mod.LiarsDiceGame(new mod.Engine(), { numPlayers: n, startingDice: S.setup.dice, seed });
  await game.ready;
  if (!live(token)) return;

  S.game = game;
  S.n = n;
  S.start = S.setup.dice;
  S.me = FIXED_SEED !== null ? 0 : Math.floor(Math.random() * n);
  S.players = new Array(n).fill(null);
  S.players[S.me] = { name: 'You', human: true, color: 'var(--turq)' };
  seatOrder().forEach((seat, k) => {
    const r = RIVALS[k];
    const style = S.setup.styles[k];
    S.players[seat] = { ...r, style, human: false, bot: mod.createLiarsDiceBot({ style, seed: (seed + 7919 * (k + 1)) >>> 0 }) };
  });
  S.mode = 'deal';
  S.thinking = null;
  S.confirmLiar = false;
  S.round = null;
  S.rounds = [];
  S.reveal = null;
  S.says.clear();
  S.event = '';
  S.out = [];
  S.watching = false;
  S.stats = { calls: 0, callsRight: 0, called: 0, calledSurvived: 0, bids: 0, rounds: 0, lost: 0 };
  clearStamp();
  for (const d of DIALOGS) closeDialog(d);
  buildSeats();
  renderHistory();
  play(token);
}

async function play(token) {
  let v = view();
  await startRound(token, v, null);
  let refused = 0;
  while (live(token)) {
    await pauseGate();
    if (!live(token)) return;
    v = view();
    if (v.winner !== null && v.winner !== undefined) { await finish(token, v); return; }
    const p = v.currentPlayer;
    if (p === null || p === undefined) return;
    const action = p === S.me ? await humanTurn(v) : await botTurn(token, p);
    if (!live(token) || action == null) return;
    const ok = await submit(token, p, action);
    if (!live(token)) return;
    refused = ok === false ? refused + 1 : 0;
    if (refused > 3) {
      S.mode = 'over';
      setStatus('Something went wrong with this game: a move was refused. Start a new one from the menu.');
      render();
      return;
    }
  }
}

async function startRound(token, v, prevLoser) {
  S.reveal = null;
  S.says.clear();
  S.thinking = null;
  clearStamp();
  clearSeatStamps();
  S.round = { n: v.roundNumber, dice: v.totalDiceInPlay, opener: v.currentPlayer, items: [] };
  S.rounds.unshift(S.round);
  if (S.rounds.length > HISTORY_LIMIT) S.rounds.length = HISTORY_LIMIT;
  S.stats.rounds += 1;
  renderHistory();

  const opener = v.currentPlayer;
  let line = `Round ${v.roundNumber}. `;
  if (prevLoser === null) line += opener === S.me ? 'You open the bidding.' : `${who(opener)} opens the bidding.`;
  else if (prevLoser === opener) line += opener === S.me ? 'You lost a die, so you open.' : `${who(opener)} lost a die, so ${who(opener)} opens.`;
  else line += `${who(prevLoser)} ${vb(prevLoser, 'are', 'is')} out, so ${who(opener)} ${vb(opener, 'open', 'opens')}.`;
  S.event = line;
  S.mode = 'deal';
  setStatus(esc(line));
  // Everyone shakes; your cup lifts on the new roll.
  el.table.classList.remove('rolling');
  if (!reduceMotion()) { void el.table.offsetWidth; el.table.classList.add('rolling'); }
  render();
  await delay(900);
  el.table.classList.remove('rolling');
}

function humanTurn(v) {
  S.mode = 'human';
  S.valid = new Set(S.game.getValidActions(S.me));
  S.confirmLiar = false;
  const s = suggest(v);
  if (s) setPick(s.q, s.f, true);
  const b = v.currentBid;
  // The prompt restates the last bid, so don't repeat it as the event too.
  const lead = S.event && !(b && S.eventKind === 'bid') ? `${esc(S.event)} ` : '';
  const prompt = b
    ? `<b>${esc(who(v.lastBidder))} bid ${esc(bidWords(b.quantity, b.face))}.</b> Raise it, or call liar?`
    : lead ? '<b>Make the first bid.</b>' : '<b>Your turn.</b> Make the first bid.';
  setStatus(`${lead}${prompt}`);
  S.event = '';
  S.eventKind = '';
  render();
  return new Promise((resolve) => { S.waitHuman = resolve; });
}

async function botTurn(token, p) {
  S.mode = 'bot';
  S.thinking = p;
  render();
  await delay(rand(750, 1400));
  await pauseGate();
  if (!live(token)) return null;
  const botView = S.mod.buildPlayerView(S.game, p);
  const valid = S.game.getValidActions(p);
  let action = null;
  try { action = S.players[p].bot.chooseAction(botView, valid); } catch { action = null; }
  if (!valid.includes(action)) {
    // A bot answer the engine wouldn't take. Fall back to the cheapest move.
    action = valid.find((a) => a !== 'liar') || valid[0] || null;
  }
  S.thinking = null;
  return action;
}

async function submit(token, p, action) {
  const before = view();
  const res = await S.game.action(action);
  if (!live(token)) return null;
  if (!res || !res.success) return false;
  const parsed = S.mod.parseLiarsDiceAction(action);
  if (parsed && parsed.type === 'bid') {
    const { quantity: q, face: f } = parsed;
    const first = !before.currentBid;
    const persona = S.players[p];
    say(p, `${cap(bidWords(q, f))}${p === S.me ? '' : persona.end === '…' ? '…' : persona.end === '!' ? '!' : ''}`, 'bid');
    hist({ html: `${whoTag(p)} ${first ? vb(p, 'open', 'opens') : vb(p, 'bid', 'bids')} ${bidTag(q, f)}` });
    if (p === S.me) S.stats.bids += 1;
    S.event = `${who(p)} ${first ? vb(p, 'open with', 'opens with') : vb(p, 'bid', 'bids')} ${bidWords(q, f)}.`;
    S.eventKind = 'bid';
    setStatus(esc(S.event));
    const next = view().currentPlayer;
    S.mode = next === S.me ? 'beat' : 'bot';
    S.thinking = next === S.me ? null : next;
    render();
    await delay(p === S.me ? 300 : 450);
    return true;
  }
  S.event = '';
  await reveal(token, p);
  return true;
}

async function reveal(token, challenger) {
  const v = view();
  const lr = v.lastReveal;
  if (!lr) return;
  const { bid, bidder, loser } = lr;
  const lie = lr.reason === 'bid-false';
  S.mode = 'reveal';
  S.reveal = { lr, phase: 'call', counted: 0, eliminated: false };
  S.says.clear();
  say(challenger, challenger === S.me ? 'Liar!' : S.players[challenger].call, 'liar');
  stamp('Liar!', 'liar');
  hist({ html: `${whoTag(challenger)} ${vb(challenger, 'call', 'calls')} liar`, cls: 'call' });
  setStatus(`<b>${esc(who(challenger))} ${vb(challenger, 'call', 'calls')} liar</b> on ${esc(poss(bidder))} ${esc(bidWords(bid.quantity, bid.face))}.`);
  render();
  await delay(1050);
  if (!live(token)) return;

  // Cups up.
  clearStamp();
  S.reveal.phase = 'lift';
  el.table.classList.add('revealing');
  render();
  await delay(800);
  if (!live(token)) return;

  // Count matching dice one at a time, wilds included.
  S.reveal.phase = 'count';
  render();
  const nodes = [...el.rivals.querySelectorAll('.seat.lifted .die'), ...el.meDice.querySelectorAll('.die')];
  const hits = [];
  nodes.forEach((n) => {
    const d = Number(n.dataset.v);
    if (matches(d, bid.face)) hits.push(n);
    else n.classList.add('dim');
  });
  const step = Math.max(70, Math.min(230, 1500 / Math.max(1, hits.length)));
  for (const n of hits) {
    n.classList.add('hit');
    if (Number(n.dataset.v) === 1) n.classList.add('wild');
    S.reveal.counted += 1;
    renderPlaque(v);
    await delay(step);
    if (!live(token)) return;
  }
  if (!hits.length) await delay(450);

  // Verdict.
  const after = view();
  const eliminated = !after.players[loser].alive;
  S.reveal.phase = 'verdict';
  S.reveal.eliminated = eliminated;
  S.says.clear(); // the stamps take over
  const wilds = lr.diceByPlayer.flat().filter((d) => d === 1).length;
  const counted = lr.actualCount;
  const countText = counted === 0
    ? `Not a single ${bid.face} or wild`
    : `${lie ? 'Only ' : ''}${bidWords(counted, bid.face)}${wilds ? `, counting ${plural(wilds, 'wild')}` : ''}`;
  let because;
  if (lie) {
    because = bidder === S.me
      ? 'Your bid was a lie, so you lose a die.'
      : `${who(bidder)}'s bid was a lie, so ${who(bidder)} loses a die.`;
  } else {
    because = challenger === S.me
      ? `The bid was true, so you lose a die for calling.`
      : `The bid was true, so ${who(challenger)} loses a die for calling.`;
  }
  const outText = eliminated ? (loser === S.me ? ' That was your last die.' : ` ${who(loser)} is out.`) : '';
  setStatus(`<b>${esc(cap(countText))}.</b> ${esc(because)}${esc(outText)}`);
  hist({ html: `${esc(cap(countText))}. ${whoTag(loser)} ${vb(loser, 'lose', 'loses')} a die${eliminated ? ` and ${vb(loser, 'are', 'is')} out` : ''}.`, cls: `outcome ${loser === S.me ? 'bad' : ''}` });
  S.event = '';

  // Stamps and the lost die.
  if (loser === S.me) el.me.classList.add('lost-die');
  seatStamp(loser, eliminated ? 'Out' : '−1', 'lose');
  if (lie) seatStamp(bidder, eliminated ? 'Out' : 'Caught', 'lose');
  else seatStamp(challenger, eliminated ? 'Out' : 'Wrong', 'lose');
  if (lie && challenger !== S.me) seatStamp(challenger, 'Right', 'win');
  if (!lie && bidder !== S.me) seatStamp(bidder, 'True', 'win');
  if ((lie && challenger === S.me) || (!lie && bidder === S.me)) el.me.classList.add('won-call');
  const loserBox = loser === S.me ? el.meDice : seatNode(loser)?.querySelector('.dice');
  const gone = loserBox ? [...loserBox.querySelectorAll('.die')].pop() : null;
  if (gone) gone.classList.add('lost');

  // Stats.
  if (challenger === S.me) { S.stats.calls += 1; if (lie) S.stats.callsRight += 1; }
  if (bidder === S.me) { S.stats.called += 1; if (!lie) S.stats.calledSurvived += 1; }
  if (loser === S.me) S.stats.lost += 1;
  if (eliminated) S.out.push(loser);

  render();
  await delay(1100);
  if (!live(token)) return;

  if (after.winner !== null && after.winner !== undefined) return; // finish() takes over
  if (eliminated && loser === S.me) {
    showOut(after);
    await pauseGate();
    if (!live(token)) return;
  }
  if (!S.watching && after.players[S.me].alive) {
    S.mode = 'next';
    render();
    await new Promise((resolve) => { S.waitNext = resolve; });
  } else {
    await delay(1800);
  }
  if (!live(token)) return;
  el.table.classList.remove('revealing');
  await startRound(token, view(), loser);
}

async function finish(token, v) {
  const w = v.winner;
  S.mode = 'over';
  S.thinking = null;
  render();
  await delay(1200);
  if (!live(token)) return;
  // The final reveal stays on the table behind the dialog.
  say(w, w === S.me ? 'Yes!' : S.players[w].end === '!' ? 'Ha!' : 'Good game.', 'win');
  setStatus(`<b>${w === S.me ? 'You win' : `${esc(who(w))} wins`}.</b> ${w === S.me ? 'Last player with dice.' : `${esc(who(w))} is the last player with dice.`}`);
  render();
  showOver(v);
}

// ---------------------------------------------------------------------------
// Dialog content

function standings(v) {
  const order = [v.winner, ...[...S.out].reverse()];
  for (let i = 0; i < S.n; i++) if (!order.includes(i)) order.push(i);
  return order;
}

function showOut(v) {
  const alive = v.players.filter((p) => p.alive);
  const lead = v.players.map((p, i) => ({ i, d: p.diceCount })).filter((x) => x.d > 0).sort((a, b) => b.d - a.d)[0];
  el.outLede.textContent = `${alive.length} players still have dice. ${who(lead.i)} has the most, with ${diceWord(lead.d)}.`;
  openDialog(el.out, el.outWatch);
}

function showOver(v) {
  const youWon = v.winner === S.me;
  const place = standings(v).indexOf(S.me) + 1;
  el.overKicker.textContent = `Game over · ${plural(S.stats.rounds, 'round')}`;
  el.overTitle.innerHTML = youWon ? 'You <i>win</i>' : `${esc(who(v.winner))} <i>wins</i>`;
  el.overLede.textContent = youWon
    ? `Last cup on the table, with ${diceWord(v.players[S.me].diceCount)} left.`
    : `You finished ${['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth'][place]} of ${S.n}. ${who(v.winner)} plays ${STYLES[S.players[v.winner].style].label.toLowerCase()}.`;
  el.overStandings.innerHTML = standings(v).map((i, k) => {
    const p = S.players[i];
    return `<li class="${i === S.me ? 'you' : ''}"><span class="st-place">${k + 1}</span>`
      + `<span class="st-name" style="--c:${i === S.me ? 'var(--turq)' : p.color}">${esc(who(i))}</span>`
      + `<span class="st-note">${k === 0 ? `${diceWord(v.players[i].diceCount)} left` : 'Out'}</span></li>`;
  }).join('');
  const stats = [
    ['Your liar calls', S.stats.calls ? `${S.stats.callsRight} of ${S.stats.calls} right` : 'None'],
    ['Your bids called', S.stats.called ? `${S.stats.calledSurvived} of ${S.stats.called} held up` : 'None'],
    ['Bids you made', String(S.stats.bids)],
    ['Dice you lost', String(S.stats.lost)],
  ];
  el.overStats.innerHTML = stats.map(([k, val]) => `<div><dt>${k}</dt><dd>${esc(val)}</dd></div>`).join('');
  openDialog(el.over, el.overAgain);
}

// ---------------------------------------------------------------------------
// Dialogs

let lastOpener = null;
function openDialog(dlg, focusTarget) {
  if (dlg.open) return;
  if (!modalOpen()) lastOpener = document.activeElement;
  dlg.showModal();
  if (focusTarget) focusTarget.focus();
}
function closeDialog(dlg) {
  if (dlg.open) dlg.close();
}
DIALOGS.forEach((dlg) => {
  dlg.addEventListener('close', () => {
    releasePause();
    if (!modalOpen()) {
      if (lastOpener && document.contains(lastOpener) && !lastOpener.disabled && lastOpener !== document.body) lastOpener.focus();
      else if (S.game) restoreFocus('body');
      lastOpener = null;
      render();
    }
  });
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) dlg.close();
    else if (e.target === dlg && (dlg === el.menu || dlg === el.rules)) dlg.close(); // backdrop
  });
});
el.setup.addEventListener('cancel', (e) => { if (!S.game) e.preventDefault(); });
el.over.addEventListener('cancel', (e) => e.preventDefault());
el.out.addEventListener('cancel', (e) => { e.preventDefault(); watch(); });

function watch() {
  S.watching = true;
  lastOpener = null;
  closeDialog(el.out);
}

// ---------------------------------------------------------------------------
// Setup

function openSetup() {
  closeDialog(el.menu);
  closeDialog(el.over);
  closeDialog(el.out);
  const f = el.setupForm;
  f.elements.count.value = String(S.setup.count);
  f.elements.dice.value = String(S.setup.dice);
  el.setupCancel.hidden = !S.game || S.mode === 'over';
  renderRivalList();
  syncHint();
  openDialog(el.setup, el.setupGo);
}

function renderRivalList() {
  const count = Number(el.setupForm.elements.count.value) || S.setup.count;
  el.rivalList.innerHTML = RIVALS.map((r, i) => `<li class="rival" style="--c:${r.color}" ${i < count ? '' : 'hidden'}>
      <span class="avatar" aria-hidden="true"><svg><use href="#m-${r.motif}"/></svg></span>
      <span class="rival-text"><b>${esc(r.name)}</b><small>${esc(r.tagline)}</small></span>
      <label class="rival-style"><span class="sr-only">${esc(r.name)}'s style</span>
        <select name="style-${i}" data-i="${i}">
          ${Object.entries(STYLES).map(([k, s]) => `<option value="${k}" ${S.setup.styles[i] === k ? 'selected' : ''}>${s.label}</option>`).join('')}
        </select>
      </label>
      <span class="rival-blurb">${esc(STYLES[S.setup.styles[i]].blurb)}</span>
    </li>`).join('');
}

function syncHint() {
  const f = el.setupForm;
  const count = Number(f.elements.count.value);
  const dice = Number(f.elements.dice.value);
  el.setupHint.textContent = `${count + 1} players, ${(count + 1) * dice} dice on the table.`;
  [...el.rivalList.children].forEach((li, i) => { li.hidden = i >= count; });
}

el.setupForm.addEventListener('change', (e) => {
  const sel = e.target.closest('select[data-i]');
  if (sel) {
    const i = Number(sel.dataset.i);
    S.setup.styles[i] = sel.value;
    sel.closest('.rival').querySelector('.rival-blurb').textContent = STYLES[sel.value].blurb;
  }
  syncHint();
});

el.setupForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = el.setupForm;
  S.setup.count = Number(f.elements.count.value);
  S.setup.dice = Number(f.elements.dice.value);
  saveSetup();
  lastOpener = null;
  startGame();
});
el.setupCancel.addEventListener('click', () => el.setup.close());

el.menuBtn.addEventListener('click', () => openDialog(el.menu, el.menuNew));
el.menuNew.addEventListener('click', () => { lastOpener = null; openSetup(); });
el.menuRules.addEventListener('click', () => { closeDialog(el.menu); openDialog(el.rules, el.rules.querySelector('[data-close]')); });
el.rulesBtn.addEventListener('click', () => openDialog(el.rules, el.rules.querySelector('[data-close]')));
el.optFast.addEventListener('change', () => { S.opts.fast = el.optFast.checked; saveOpts(); });
el.overAgain.addEventListener('click', () => { lastOpener = null; startGame(); });
el.overSetup.addEventListener('click', () => { lastOpener = null; openSetup(); });
el.outWatch.addEventListener('click', watch);
el.outAgain.addEventListener('click', () => { lastOpener = null; startGame(); });
el.outSetup.addEventListener('click', () => { lastOpener = null; openSetup(); });

// History sheet (narrow screens)
function setHistory(open) {
  el.history.classList.toggle('open', open);
  el.historyBtn.setAttribute('aria-expanded', String(open));
  if (open) el.historyTitle.focus();
  else if (el.history.contains(document.activeElement)) el.historyBtn.focus();
}
el.historyBtn.addEventListener('click', () => setHistory(!el.history.classList.contains('open')));
el.historyClose.addEventListener('click', () => setHistory(false));
const wide = window.matchMedia('(min-width: 1100px)');
wide.addEventListener('change', () => { if (wide.matches) setHistory(false); });

// ---------------------------------------------------------------------------
// Keyboard

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape' && el.history.classList.contains('open')) { setHistory(false); return; }
  if (modalOpen()) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  if (e.key === 'Escape' && S.confirmLiar) { e.preventDefault(); cancelLiar(); return; }
  if (e.key === 'Escape' && wide.matches && el.history.contains(document.activeElement)) {
    document.activeElement.blur();
    restoreFocus('body');
    return;
  }
  const key = e.key.toLowerCase();
  if (key === 'h') {
    if (!wide.matches) setHistory(!el.history.classList.contains('open'));
    else el.historyTitle.focus();
    e.preventDefault();
    return;
  }
  if (key === 'n') {
    if (S.mode === 'next') { e.preventDefault(); continueRound(); } else if (S.mode === 'over' && S.game) { e.preventDefault(); startGame(); }
    return;
  }
  if (S.mode !== 'human') return;
  if (S.confirmLiar) {
    if (key === 'l' || key === 'y') { e.preventDefault(); humanChoose('liar'); }
    return;
  }
  if (/^[2-6]$/.test(key)) { e.preventDefault(); pickFace(Number(key)); restoreFocus(`face-${key}`); return; }
  if (key === 'arrowup' || key === '+' || key === '=') { e.preventDefault(); stepQty(1); return; }
  if (key === 'arrowdown' || key === '-' || key === '_') { e.preventDefault(); stepQty(-1); return; }
  if (key === 'b') { e.preventDefault(); humanChoose(S.mod.formatBidAction(S.pick.q, S.pick.f)); return; }
  if (key === 'l') { e.preventDefault(); askLiar(); }
});

// ---------------------------------------------------------------------------
// Boot

function heroDice() {
  // Decorative only: a fixed spill of dice for the setup poster.
  el.heroDice.innerHTML = [1, 4, 4, 6, 2].map((d, i) => faceIcon(d, `hero-die hd${i}`)).join('');
}

el.optFast.checked = S.opts.fast;
heroDice();
renderHistory();
renderActions(null);
setStatus('Pick your opponents to start.');
openSetup();
loadEngine().then((mod) => { S.mod = mod; }).catch(() => {
  setStatus('The game files failed to load. Check your connection and reload.');
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js').catch(() => {});
  });
}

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
 * Heads Up: heads-up no-limit Texas Hold'em, one person against the computer.
 *
 * Hidden information: everything on screen comes from
 * buildPlayerView(game, "You"). The bot is given only
 * buildPlayerView(game, botName) and game.getValidActions(). The opponent's
 * hole cards are drawn only when the view includes them (a contested
 * showdown). The hand history is written from public events: blinds,
 * announced actions, dealt board cards, showdown reveals and payouts.
 */

const BUNDLE_URL = './poker.bundle.min.js';
const ME = 'You';
const BOTS = {
  tight: { name: 'Vera', label: 'Tight' },
  balanced: { name: 'Sal', label: 'Balanced' },
  loose: { name: 'Lou', label: 'Loose' },
};
const STACKS = [50, 100, 200, 500];
const BLINDS = ['1/2', '2/4', '5/10', '10/20'];
const MIN_DEPTH = 20; // big blinds
const HISTORY_LIMIT = 60;

const params = new URLSearchParams(location.search);
const PACE = Math.min(5, Math.max(0.01, Number(params.get('pace')) || 1));
const FIXED_SEED = params.has('seed') ? (Number(params.get('seed')) >>> 0) : null;

const SUIT_NAME = { spades: 'spades', hearts: 'hearts', diamonds: 'diamonds', clubs: 'clubs' };
const RANK_VALUE = { 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, J: 11, Q: 12, K: 13, A: 14 };
const RANK_WORD = { 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten', 11: 'jack', 12: 'queen', 13: 'king', 14: 'ace' };
const RANK_PLURAL = { 2: 'twos', 3: 'threes', 4: 'fours', 5: 'fives', 6: 'sixes', 7: 'sevens', 8: 'eights', 9: 'nines', 10: 'tens', 11: 'jacks', 12: 'queens', 13: 'kings', 14: 'aces' };

const $ = (id) => document.getElementById(id);
const el = {
  app: $('app'),
  handMeta: $('hand-meta'),
  table: $('table'),
  opp: $('opp'), oppAvatar: $('opp-avatar'), oppName: $('opp-name'), oppStyle: $('opp-style'),
  oppStack: $('opp-stack'), oppPos: $('opp-pos'), oppCards: $('opp-cards'), oppSay: $('opp-say'), oppHand: $('opp-hand'),
  oppBet: $('opp-bet'),
  streets: $('streets'), board: $('board'), potWrap: $('pot-wrap'), pot: $('pot'), result: $('result'),
  meBet: $('me-bet'),
  me: $('me'), meSay: $('me-say'), meCards: $('me-cards'), meHand: $('me-hand'), meTurn: $('me-turn'),
  meStack: $('me-stack'), mePos: $('me-pos'),
  history: $('history'), historyBtn: $('history-btn'), historyClose: $('history-close'),
  historyList: $('history-list'), historyEmpty: $('history-empty'), historyTitle: $('history-title'),
  status: $('status'), figCall: $('fig-call'), figPot: $('fig-pot'), figStack: $('fig-stack'),
  actions: $('actions'),
  setup: $('setup'), setupForm: $('setup-form'), setupCancel: $('setup-cancel'), depth: $('depth'),
  menu: $('menu'), menuBtn: $('menu-btn'), menuNew: $('menu-new'), menuRankings: $('menu-rankings'),
  optFour: $('opt-four'), optFast: $('opt-fast'),
  rankings: $('rankings'), rankBtn: $('rank-btn'), rankingsList: $('rankings-list'),
  over: $('over'), overKicker: $('over-kicker'), overTitle: $('over-title'), overLede: $('over-lede'),
  overStats: $('over-stats'), overAgain: $('over-again'), overSetup: $('over-setup'),
};

/** @type {any} */
let P = null; // the bundle module
const bundleReady = import(BUNDLE_URL).then((mod) => { P = mod; return mod; });

const S = {
  setup: loadSetup(),
  opts: loadOpts(),
  game: null,
  bot: null,
  botName: 'Sal',
  style: 'balanced',
  token: 0,
  /** idle | deal | human | bot | runout | between | over */
  mode: 'idle',
  waitHuman: null,
  hand: null,
  boardShown: 0,
  oppShown: false,
  history: [],
  stats: null,
  handsDealt: 0,
  resumers: [],
  lastEvent: '',
};

// ---------------------------------------------------------------------------
// Settings

function loadSetup() {
  try {
    const saved = JSON.parse(localStorage.getItem('poker:setup') || 'null');
    if (saved && BOTS[saved.style] && STACKS.includes(saved.stack) && BLINDS.includes(saved.blinds)) return saved;
  } catch { /* ignore */ }
  return { style: 'balanced', stack: 100, blinds: '1/2' };
}
function saveSetup() {
  try { localStorage.setItem('poker:setup', JSON.stringify(S.setup)); } catch { /* ignore */ }
}
function loadOpts() {
  try {
    const saved = JSON.parse(localStorage.getItem('poker:opts') || 'null');
    if (saved) return { four: !!saved.four, fast: !!saved.fast };
  } catch { /* ignore */ }
  return { four: false, fast: false };
}
function saveOpts() {
  try { localStorage.setItem('poker:opts', JSON.stringify(S.opts)); } catch { /* ignore */ }
}
function applyOpts() {
  document.documentElement.classList.toggle('four-colour', S.opts.four);
  el.optFour.checked = S.opts.four;
  el.optFast.checked = S.opts.fast;
}

// ---------------------------------------------------------------------------
// Small helpers

function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const fmt = (n) => Number(n).toLocaleString('en-US');

function delay(ms) {
  const scale = PACE * (S.opts.fast ? 0.45 : 1);
  return new Promise((resolve) => setTimeout(resolve, Math.round(ms * scale)));
}

const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function randomSeed() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0];
}
function nextDeckSeed() {
  S.handsDealt += 1;
  // ?seed=N (for testing): hand k uses deck seed N + (k - 1) * 7919, the bot
  // is seeded with N, and you're always first in the seat order.
  if (FIXED_SEED !== null) return (FIXED_SEED + (S.handsDealt - 1) * 7919) >>> 0;
  return randomSeed();
}

function modalOpen() {
  return [el.setup, el.menu, el.rankings, el.over].some((d) => d.open);
}
/** Waits while a modal dialog is open, so the computer doesn't act unseen. */
function pauseGate() {
  if (!modalOpen()) return Promise.resolve();
  return new Promise((resolve) => S.resumers.push(resolve));
}
function releasePause() {
  if (modalOpen()) return;
  const list = S.resumers.splice(0);
  list.forEach((fn) => fn());
}

function view() {
  return P.buildPlayerView(S.game, ME);
}

// ---------------------------------------------------------------------------
// Cards and hand names

function cardName(c) {
  const v = RANK_VALUE[c.rank];
  return `${cap(RANK_WORD[v])} of ${SUIT_NAME[c.suit]}`;
}
function cardId(c) { return `${c.rank}${c.suit[0]}`; }

function cardHTML(c) {
  return `<span class="ix"><span class="rk${c.rank === '10' ? ' ten' : ''}">${c.rank}</span><svg aria-hidden="true"><use href="#suit-${c.suit}"/></svg></span>`
    + `<svg class="pip" aria-hidden="true"><use href="#suit-${c.suit}"/></svg>`;
}

function makeCard(c, i = 0, anim = '') {
  const node = document.createElement('div');
  node.setAttribute('role', 'img');
  if (c) {
    const v = RANK_VALUE[c.rank];
    node.className = `card s-${c.suit}${v >= 11 && v <= 13 ? ' court' : ''}${v === 14 ? ' ace' : ''}`;
    node.setAttribute('aria-label', cardName(c));
    node.dataset.id = cardId(c);
    node.innerHTML = cardHTML(c);
  } else {
    node.className = 'card back';
    node.setAttribute('aria-label', 'Face-down card');
    node.dataset.id = 'back';
  }
  if (anim && !reduceMotion()) {
    node.classList.add(anim);
    node.style.setProperty('--i', String(i));
    node.addEventListener('animationend', () => node.classList.remove(anim), { once: true });
  }
  return node;
}

function miniCards(cards) {
  const spoken = cards.map(cardName).join(', ');
  return `<span class="sr-only">${esc(spoken)}</span><span class="mini-cards" aria-hidden="true">${cards.map((c) =>
    `<span class="mc s-${c.suit}">${c.rank}<svg><use href="#suit-${c.suit}"/></svg></span>`).join('')}</span>`;
}

function describeHand(cards) {
  if (!cards || cards.length < 2) return '';
  if (cards.length < 5) {
    const [a, b] = cards.map((c) => RANK_VALUE[c.rank]).sort((x, y) => y - x);
    if (a === b) return `Pocket ${RANK_PLURAL[a]}`;
    const suited = cards[0].suit === cards[1].suit ? 'suited' : 'offsuit';
    return `${cap(RANK_WORD[a])}-${RANK_WORD[b]} ${suited}`;
  }
  return nameOf(P.evaluateHand(cards));
}

function nameOf(hand) {
  const t = hand.tiebreakers;
  switch (hand.rank) {
    case 0: return `${cap(RANK_WORD[t[0]])} high`;
    case 1: return `Pair of ${RANK_PLURAL[t[0]]}`;
    case 2: return `Two pair, ${RANK_PLURAL[t[0]]} and ${RANK_PLURAL[t[1]]}`;
    case 3: return `Three of a kind, ${RANK_PLURAL[t[0]]}`;
    case 4: return `Straight, ${RANK_WORD[t[0]]} high`;
    case 5: return `Flush, ${RANK_WORD[t[0]]} high`;
    case 6: return `Full house, ${RANK_PLURAL[t[0]]} full of ${RANK_PLURAL[t[1]]}`;
    case 7: return `Four of a kind, ${RANK_PLURAL[t[0]]}`;
    case 8: return `Straight flush, ${RANK_WORD[t[0]]} high`;
    case 9: return 'Royal flush';
    default: return hand.name || '';
  }
}

/** The five cards that make the best hand (for highlighting). */
function bestFive(cards) {
  if (cards.length < 5) return [];
  const best = P.evaluateHand(cards);
  const n = cards.length;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++)
    for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
      const five = [cards[a], cards[b], cards[c], cards[d], cards[e]];
      if (P.compareHands(P.evaluateHand(five), best) === 0) return five.map(cardId);
    }
  return [];
}

// ---------------------------------------------------------------------------
// Rendering

function renderSeatPlates(v) {
  const meDealer = v.dealer === ME;
  el.oppName.textContent = S.botName;
  el.oppAvatar.textContent = S.botName.charAt(0);
  el.oppStack.textContent = fmt(v.opponent.chips);
  el.meStack.textContent = fmt(v.player.chips);
  el.oppStack.parentElement.classList.toggle('is-out', v.opponent.chips === 0 && v.opponent.allIn === false && v.phase === 'complete');
  el.meStack.parentElement.classList.toggle('is-out', v.player.chips === 0 && v.phase === 'complete');

  const dealt = v.holeCards.length === 2;
  const posHTML = (dealer) => dealer
    ? `<span class="dealer" aria-hidden="true">D</span><span>SB</span><span class="sr-only">: button and small blind</span>`
    : `<span>BB</span><span class="sr-only">: big blind</span>`;
  el.mePos.hidden = el.oppPos.hidden = !dealt;
  if (dealt) {
    el.mePos.innerHTML = posHTML(meDealer);
    el.oppPos.innerHTML = posHTML(!meDealer);
    el.mePos.style.paddingLeft = meDealer ? '' : '8px';
    el.oppPos.style.paddingLeft = meDealer ? '8px' : '';
  }

  const thinking = S.mode === 'bot';
  el.oppStyle.innerHTML = thinking
    ? `<span class="think-wrap"><span class="ghost" aria-hidden="true">${esc(BOTS[S.style].label)}</span><span class="thinking"><span class="sr-only">Thinking</span><i></i><i></i><i></i></span></span>`
    : esc(BOTS[S.style].label);
  el.opp.classList.toggle('is-turn', thinking);
  const myTurn = S.mode === 'human';
  el.me.classList.toggle('is-turn', myTurn);
  el.meTurn.hidden = !myTurn;
  el.opp.classList.toggle('is-folded', v.opponent.folded);
  el.me.classList.toggle('is-folded', v.player.folded);
}

function renderHole(container, cards, key, anim, extraClass = '') {
  if (container.dataset.key === key) return;
  container.dataset.key = key;
  container.replaceChildren(...cards.map((c, i) => {
    const node = makeCard(c, i, anim);
    if (extraClass) node.classList.add(extraClass);
    return node;
  }));
}

function renderCards(v) {
  const hand = v.handNumber;
  // Mine
  if (v.holeCards.length === 2) {
    renderHole(el.meCards, v.holeCards, `${hand}:${v.holeCards.map(cardId).join()}`, 'deal');
  } else {
    renderHole(el.meCards, [], 'none', '');
  }
  // Opponent's: face-down unless the view shows them at a showdown.
  if (v.holeCards.length !== 2) {
    renderHole(el.oppCards, [], 'none', '');
  } else if (S.oppShown && v.opponentHoleCards) {
    renderHole(el.oppCards, v.opponentHoleCards, `${hand}:up`, 'flip');
  } else if (v.opponent.folded) {
    const key = `${hand}:muck`;
    if (el.oppCards.dataset.key !== key) {
      el.oppCards.dataset.key = key;
      el.oppCards.querySelectorAll('.card').forEach((c) => c.classList.add('mucked'));
    }
  } else {
    renderHole(el.oppCards, [null, null], `${hand}:down`, 'deal');
  }

  // Board: S.boardShown cards, then empty slots.
  const shown = v.communityCards.slice(0, S.boardShown);
  const existing = [...el.board.children];
  const nodes = [];
  for (let i = 0; i < 5; i++) {
    const c = shown[i];
    const cur = existing[i];
    if (c) {
      if (cur && cur.dataset.id === cardId(c)) nodes.push(cur);
      else nodes.push(makeCard(c, i - (S.boardShown > 3 ? S.boardShown - 1 : 0), 'flip'));
    } else if (cur && cur.classList.contains('slot')) {
      nodes.push(cur);
    } else {
      const slot = document.createElement('div');
      slot.className = 'slot';
      slot.setAttribute('aria-hidden', 'true');
      nodes.push(slot);
    }
  }
  if (nodes.some((n, i) => n !== existing[i]) || existing.length !== 5) el.board.replaceChildren(...nodes);
  el.board.setAttribute('aria-label', shown.length
    ? `Community cards: ${shown.map(cardName).join(', ')}`
    : 'Community cards: none yet');
}

function renderBet(node, amount, chipClass) {
  const prev = Number(node.dataset.amount || 0);
  if (prev === amount) return;
  node.dataset.amount = String(amount);
  node.classList.remove('sweep-up', 'sweep-down');
  if (!amount) { node.innerHTML = ''; return; }
  const n = Math.min(5, 1 + Math.floor(Math.log2(1 + amount / 4)));
  node.innerHTML = `<span class="chips">${Array.from({ length: n }, (_, i) =>
    `<i class="chip ${i % 2 ? chipClass : ''}"></i>`).join('')}</span><span class="amt">${fmt(amount)}</span>`;
  if (amount > prev) {
    node.classList.remove('pop');
    void node.offsetWidth;
    node.classList.add('pop');
  }
}

function renderStreets(v) {
  const order = ['preflop', 'flop', 'turn', 'river'];
  const shownStreet = S.boardShown >= 5 ? 3 : S.boardShown === 4 ? 2 : S.boardShown === 3 ? 1 : 0;
  const live = v.holeCards.length === 2;
  el.streets.querySelectorAll('li').forEach((li) => {
    const i = order.indexOf(li.dataset.street);
    li.classList.toggle('now', live && i === shownStreet);
    li.classList.toggle('done', live && i < shownStreet);
    if (live && i === shownStreet) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
  });
}

function renderHandNames(v) {
  if (v.holeCards.length !== 2) { el.meHand.innerHTML = ''; el.oppHand.hidden = true; return; }
  const board = v.communityCards.slice(0, S.boardShown);
  const mine = describeHand([...v.holeCards, ...board]);
  el.meHand.innerHTML = mine ? `<span class="hn-label">${v.player.folded ? 'Folded' : 'You have'}</span>${esc(mine)}` : '';
  if (S.oppShown && v.opponentHoleCards) {
    el.oppHand.hidden = false;
    el.oppHand.innerHTML = `<span class="hn-label">Shows</span>${esc(describeHand([...v.opponentHoleCards, ...board]))}`;
  } else {
    el.oppHand.hidden = true;
  }
}

function renderFigures(v) {
  const myTurn = S.mode === 'human';
  const toCall = myTurn ? v.toCall : 0;
  el.figCall.textContent = myTurn ? fmt(Math.min(toCall, v.player.chips)) : '–';
  el.figCall.parentElement.classList.toggle('hot', myTurn && toCall > 0);
  el.figPot.textContent = fmt(v.pot);
  el.figStack.textContent = fmt(v.player.chips);
  const potPrev = Number(el.pot.dataset.amount || 0);
  el.pot.textContent = fmt(v.pot);
  el.pot.dataset.amount = String(v.pot);
  if (v.pot > potPrev && !reduceMotion()) {
    el.potWrap.classList.remove('bump');
    void el.potWrap.offsetWidth;
    el.potWrap.classList.add('bump');
  }
}

function renderMeta(v) {
  if (!S.game || !v.handNumber) { el.handMeta.hidden = true; return; }
  el.handMeta.hidden = false;
  el.handMeta.innerHTML = `Hand <b>${v.handNumber}</b> · Blinds <b>${fmt(v.smallBlind)}/${fmt(v.bigBlind)}</b>`;
}

function render() {
  if (!S.game) return;
  const v = view();
  renderMeta(v);
  renderSeatPlates(v);
  renderCards(v);
  renderStreets(v);
  renderHandNames(v);
  const betsLive = v.phase !== 'complete';
  renderBet(el.oppBet, betsLive ? v.opponent.currentBet : 0, 'c-coral');
  renderBet(el.meBet, betsLive ? v.player.currentBet : 0, 'c-teal');
  renderFigures(v);
  renderActions(v);
}

// ---------------------------------------------------------------------------
// Action bar

function slotsFor(v) {
  const by = (kind) => v.actions.filter((a) => a.kind === kind);
  const fold = by('fold')[0];
  const check = by('check')[0];
  const call = by('call')[0];
  const allIn = by('allIn')[0];
  const raises = by('raise');
  const ok = (a) => !!a && !!v.validMask[a.index];
  const betting = v.currentBet === 0;
  const shortCall = v.toCall > 0 && v.player.chips <= v.toCall && ok(allIn);

  const slots = [];
  slots.push({ slot: 'fold', key: 'F', cls: 'act-fold', label: 'Fold', sub: '', action: fold, enabled: ok(fold) && v.toCall > 0 });
  if (ok(check)) {
    slots.push({ slot: 'call', key: 'C', cls: 'act-call', label: 'Check', sub: '', action: check, enabled: true });
  } else if (shortCall) {
    slots.push({ slot: 'call', key: 'C', cls: 'act-call', label: 'Call all-in', sub: fmt(allIn.amount), action: allIn, enabled: true });
  } else {
    slots.push({ slot: 'call', key: 'C', cls: 'act-call', label: 'Call', sub: call ? fmt(call.amount) : '', action: call, enabled: ok(call) });
  }
  raises.slice(0, 2).forEach((r, i) => {
    const frac = /½/.test(r.label) ? '½ pot' : /pot/i.test(r.label) ? 'Pot' : r.label.replace(/^Raise\s*/i, '');
    const to = v.player.currentBet + r.amount;
    slots.push({
      slot: `raise${i + 1}`, key: String(i + 1), cls: 'act-raise',
      label: ok(r) ? (betting ? `Bet ${fmt(r.amount)}` : `Raise to ${fmt(to)}`) : (betting ? 'Bet' : 'Raise'),
      sub: frac,
      action: r, enabled: ok(r),
    });
  });
  slots.push({
    slot: 'allin', key: 'A', cls: 'act-allin', label: 'All in',
    sub: ok(allIn) && !shortCall ? fmt(allIn.amount) : '–',
    action: allIn, enabled: ok(allIn) && !shortCall,
  });
  return slots;
}

function snapshotFocus() {
  const a = document.activeElement;
  if (a && el.actions.contains(a)) return a.dataset.slot || 'any';
  if (!a || a === document.body) return 'body';
  return null;
}

function renderActions(v) {
  const focus = snapshotFocus();
  let html = '';
  let single = false;
  if (S.mode === 'between') {
    single = true;
    html = `<button class="act act-next" type="button" data-slot="next" data-do="next">Deal next hand<span class="key" aria-hidden="true">N</span></button>`;
  } else if (S.mode === 'over') {
    single = true;
    html = `<button class="act act-next" type="button" data-slot="next" data-do="rematch">Rematch<span class="key" aria-hidden="true">N</span></button>`;
  } else if (S.mode === 'idle') {
    single = true;
    html = `<button class="act act-next" type="button" data-slot="next" data-do="setup">Start a match</button>`;
  } else if (S.mode !== 'human') {
    single = true;
    const wait = S.mode === 'bot' ? `${esc(S.botName)} is thinking…`
      : S.mode === 'runout' ? 'Showdown…' : 'Dealing…';
    html = `<button class="act act-wait" type="button" data-slot="wait" disabled>${wait}</button>`;
  } else {
    html = slotsFor(v).map((s) => {
      const enabled = s.enabled;
      const label = s.slot === 'call' && s.sub ? `${s.label} ${s.sub}`
        : s.slot.startsWith('raise') ? `${s.label}, ${s.sub === 'Pot' ? 'pot' : s.sub}${s.enabled ? '' : ', not available'}`
        : s.sub && s.sub !== '–' ? `${s.label} ${s.sub}` : s.label;
      return `<button class="act ${s.cls}" type="button" data-slot="${s.slot}" ${s.action ? `data-index="${s.action.index}"` : ''}`
        + ` aria-keyshortcuts="${s.key}" aria-label="${esc(label)}" ${enabled ? '' : 'disabled'}>`
        + `<span>${esc(s.label)}</span>${s.sub ? `<span class="sub">${esc(s.sub)}</span>` : ''}`
        + `<span class="key" aria-hidden="true">${s.key}</span></button>`;
    }).join('');
  }
  if (el.actions.dataset.html !== html) {
    el.actions.dataset.html = html;
    el.actions.innerHTML = html;
  }
  el.actions.classList.toggle('single', single);
  restoreFocus(focus);
}

function restoreFocus(snap) {
  if (snap === null || modalOpen()) return;
  if (el.history.classList.contains('open') && el.history.contains(document.activeElement)) return;
  const want = S.mode === 'human' || S.mode === 'between' || S.mode === 'over' || S.mode === 'idle';
  if (!want) return;
  let target = snap && snap !== 'body' && snap !== 'any'
    ? el.actions.querySelector(`[data-slot="${snap}"]:not(:disabled)`) : null;
  if (!target) {
    target = el.actions.querySelector('[data-slot="call"]:not(:disabled)')
      || el.actions.querySelector('[data-slot="next"]')
      || el.actions.querySelector('button:not(:disabled)');
  }
  if (target && document.activeElement !== target) target.focus({ preventScroll: true });
}

el.actions.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  if (btn.dataset.do === 'next') return nextHand();
  if (btn.dataset.do === 'rematch') return startMatch();
  if (btn.dataset.do === 'setup') return openSetup();
  if (btn.dataset.index != null) chooseHuman(Number(btn.dataset.index));
});

function chooseHuman(index) {
  if (S.mode !== 'human' || !S.waitHuman) return;
  const v = view();
  if (!v.validMask[index]) return;
  const resolve = S.waitHuman;
  S.waitHuman = null;
  resolve(index);
}

// ---------------------------------------------------------------------------
// Status line (the only live region) and speech bubbles

function setStatus(html) {
  el.status.innerHTML = html;
}

function say(who, text, tone) {
  const node = who === ME ? el.meSay : el.oppSay;
  node.textContent = text;
  node.className = `say tone-${tone}`;
  void node.offsetWidth;
  node.classList.add('show');
}
function clearSays() {
  el.meSay.classList.remove('show');
  el.oppSay.classList.remove('show');
}

// ---------------------------------------------------------------------------
// History (public events only)

function historyStart(v) {
  const entry = { n: v.handNumber, items: [], net: null };
  S.history.unshift(entry);
  if (S.history.length > HISTORY_LIMIT) S.history.length = HISTORY_LIMIT;
  S.hand.entry = entry;
  return entry;
}
function log(item) {
  if (!S.hand?.entry) return;
  S.hand.entry.items.push(item);
  renderHistory();
}
function renderHistory() {
  el.historyEmpty.hidden = S.history.length > 0;
  el.historyList.innerHTML = S.history.map((h) => {
    const net = h.net === null ? '' : `<span class="hh-net ${h.net > 0 ? 'up' : h.net < 0 ? 'down' : ''}">${h.net > 0 ? '+' : h.net < 0 ? '−' : '±'}${fmt(Math.abs(h.net))}<span class="sr-only"> for you</span></span>`;
    const items = h.items.map((it) => `<li class="${it.cls || ''}">${it.html}</li>`).join('');
    return `<li class="hh"><h3 class="hh-title">Hand ${h.n}${net}</h3><ol>${items}</ol></li>`;
  }).join('');
}
const who = (name) => `<span class="who">${esc(name)}</span>`;

// ---------------------------------------------------------------------------
// Match flow

function botLabel() { return BOTS[S.style]; }

async function startMatch() {
  await bundleReady;
  closeDialog(el.over);
  S.token += 1;
  const token = S.token;
  if (S.waitHuman) { S.waitHuman = null; }
  const [sb, bb] = S.setup.blinds.split('/').map(Number);
  S.style = S.setup.style;
  S.botName = botLabel().name;
  const order = FIXED_SEED !== null ? [ME, S.botName] : (Math.random() < 0.5 ? [ME, S.botName] : [S.botName, ME]);
  S.game = new P.PokerGame({ playerNames: order, startingChips: S.setup.stack, smallBlind: sb, bigBlind: bb });
  S.bot = P.createPokerBot({ style: S.style, seed: FIXED_SEED !== null ? FIXED_SEED : randomSeed() });
  S.handsDealt = 0;
  S.history = [];
  S.stats = { hands: 0, won: 0, biggest: 0, showdowns: 0, showdownsWon: 0, start: S.setup.stack };
  renderHistory();
  el.result.hidden = true;
  playHand(token);
}

function nextHand() {
  if (S.mode !== 'between') return;
  playHand(S.token);
}

async function playHand(token) {
  S.mode = 'deal';
  S.game.reset(nextDeckSeed());
  let v = view();
  S.hand = {
    start: { [ME]: v.player.chips + v.player.committed, [S.botName]: v.opponent.chips + v.opponent.committed },
    entry: null,
    lastAction: '',
  };
  S.boardShown = 0;
  S.oppShown = false;
  el.result.hidden = true;
  el.table.classList.remove('showdown');
  el.potWrap.classList.remove('to-me', 'to-opp', 'to-both');
  el.me.classList.remove('is-winner');
  el.opp.classList.remove('is-winner');
  clearSays();
  historyStart(v);

  const sbName = v.smallBlindPlayer;
  const bbName = v.bigBlindPlayer;
  const seatOf = (name) => (name === ME ? v.player : v.opponent);
  const blindLine = (name, label) => {
    const s = seatOf(name);
    return `${who(name)} ${name === ME ? 'post' : 'posts'} ${label} ${fmt(s.committed)}${s.allIn ? ' (all in)' : ''}`;
  };
  log({ html: `${who(v.dealer)} ${v.dealer === ME ? 'have' : 'has'} the button. Blinds ${fmt(v.smallBlind)}/${fmt(v.bigBlind)}.`, cls: 'meta' });
  log({ html: blindLine(sbName, 'the small blind') });
  log({ html: blindLine(bbName, 'the big blind') });

  const meButton = v.dealer === ME;
  setStatus(`Hand ${v.handNumber}. ${meButton ? 'You have the button and post the small blind' : `${esc(S.botName)} has the button. You post the big blind`}.`);
  render();
  await delay(650);

  while (token === S.token) {
    await pauseGate();
    if (token !== S.token) return;
    v = view();
    if (v.phase === 'complete') break;
    if (v.communityCards.length > S.boardShown) {
      await revealBoard(v, token, false);
      if (token !== S.token) return;
      continue;
    }
    let index;
    let actor;
    if (v.currentPlayer === ME) {
      actor = ME;
      index = await humanTurn(v);
    } else if (v.currentPlayer === S.botName) {
      actor = S.botName;
      index = await botTurn(token);
    } else {
      // Nobody can act but the hand isn't over: an engine problem. Say so
      // rather than guessing a move for someone.
      S.mode = 'between';
      setStatus('This hand is stuck: neither player can act. Deal the next hand to carry on.');
      log({ html: 'Hand stopped: no legal actions for either player.', cls: 'outcome' });
      render();
      return;
    }
    if (token !== S.token || index == null) return;
    applyAction(actor, index);
    render();
    await delay(actor === ME ? 260 : 420);
  }
  if (token !== S.token) return;
  await finishHand(token);
}

function humanTurn(v) {
  S.mode = 'human';
  const facing = v.toCall > 0;
  const prompt = facing
    ? (v.player.chips <= v.toCall
      ? `Your turn. Calling takes all <b>${fmt(v.player.chips)}</b> of your chips.`
      : `Your turn. <b>${fmt(v.toCall)}</b> to call.`)
    : `Your turn. Check or ${v.currentBet === 0 ? 'bet' : 'raise'}.`;
  setStatus(`${S.lastEvent ? `${esc(S.lastEvent)} ` : ''}${prompt}`);
  S.lastEvent = '';
  render();
  return new Promise((resolve) => { S.waitHuman = resolve; });
}

async function botTurn(token) {
  S.mode = 'bot';
  render();
  await delay(650 + Math.random() * 650);
  await pauseGate();
  if (token !== S.token) return null;
  const botView = P.buildPlayerView(S.game, S.botName);
  const mask = S.game.getValidActions();
  return S.bot.chooseAction(botView, mask);
}

/** Apply an action and narrate it from the actor's own (pre-action) view. */
function applyAction(actor, index) {
  const actorView = P.buildPlayerView(S.game, actor);
  const opt = actorView.actions[index];
  S.game.action(index);

  const isMe = actor === ME;
  const verb = (you, them) => (isMe ? you : them);
  const to = actorView.player.currentBet + opt.amount;
  const opening = actorView.currentBet === 0;
  let text;
  let short;
  let tone = opt.kind;
  switch (opt.kind) {
    case 'fold': text = verb('fold', 'folds'); short = 'Fold'; break;
    case 'check': text = verb('check', 'checks'); short = 'Check'; break;
    case 'call': {
      const allInCall = opt.amount === actorView.player.chips;
      text = `${verb('call', 'calls')} ${fmt(opt.amount)}${allInCall ? ' and is all in' : ''}`;
      if (allInCall && isMe) text = `call ${fmt(opt.amount)} and are all in`;
      short = `Call ${fmt(opt.amount)}`;
      tone = allInCall ? 'allin' : 'call';
      break;
    }
    case 'raise':
      text = opening ? `${verb('bet', 'bets')} ${fmt(opt.amount)}` : `${verb('raise', 'raises')} to ${fmt(to)}`;
      short = opening ? `Bet ${fmt(opt.amount)}` : `Raise to ${fmt(to)}`;
      break;
    case 'allIn':
      tone = 'allin';
      if (opt.amount <= actorView.toCall) {
        text = `${verb('call', 'calls')} all in for ${fmt(opt.amount)}`;
        short = `All in ${fmt(opt.amount)}`;
      } else if (opening) {
        text = `${verb('go', 'goes')} all in for ${fmt(opt.amount)}`;
        short = `All in ${fmt(opt.amount)}`;
      } else {
        text = `${verb('go', 'goes')} all in, raising to ${fmt(to)}`;
        short = `All in, to ${fmt(to)}`;
      }
      break;
    default: text = opt.label; short = opt.label;
  }
  say(actor, short, tone === 'raise' ? 'raise' : tone);
  log({ html: `${who(actor)} ${esc(text)}` });
  const sentence = `${actor} ${text}.`;
  S.lastEvent = isMe ? '' : sentence;
  if (!isMe) setStatus(esc(sentence));
}

const STREET_NAMES = { 3: 'Flop', 4: 'Turn', 5: 'River' };

/** Show newly public board cards one street at a time. */
async function revealBoard(v, token, runout) {
  const target = v.communityCards.length;
  while (S.boardShown < target && token === S.token) {
    const next = S.boardShown < 3 ? 3 : S.boardShown + 1;
    const cards = v.communityCards.slice(S.boardShown, next);
    S.boardShown = next;
    clearSays();
    if (!runout) S.mode = 'deal';
    const name = STREET_NAMES[next];
    log({ html: `${name} ${miniCards(cards)}`, cls: 'street' });
    setStatus(`${S.lastEvent ? `${esc(S.lastEvent)} ` : ''}${name}: ${miniCards(cards)}.`);
    S.lastEvent = '';
    render();
    await delay(runout ? 1100 : 750);
    await pauseGate();
  }
}

async function finishHand(token) {
  let v = view();
  const contested = !!v.opponentHoleCards;
  S.mode = 'runout';
  clearSays();

  if (contested) {
    S.oppShown = true;
    const board = v.communityCards;
    log({ html: `${who(S.botName)} shows ${miniCards(v.opponentHoleCards)}` });
    log({ html: `${who(ME)} show ${miniCards(v.holeCards)}` });
    if (S.boardShown < board.length) {
      setStatus(`${S.lastEvent ? `${esc(S.lastEvent)} ` : ''}All in. ${esc(S.botName)} shows ${miniCards(v.opponentHoleCards)}. Running out the board.`);
      S.lastEvent = '';
      render();
      await delay(1300);
      if (token !== S.token) return;
      await revealBoard(v, token, true);
      if (token !== S.token) return;
    } else {
      render();
      await delay(700);
    }
  } else {
    render();
    await delay(300);
  }
  if (token !== S.token) return;
  v = view();

  // Outcome (payouts/refunds from the view; diff stacks as a fallback).
  const winners = Array.isArray(v.winners) ? v.winners : (v.winner ? [v.winner] : []);
  const isSplit = v.isSplit ?? winners.length > 1;
  const refunds = v.refunds || {};
  const payouts = v.payouts || null;
  const net = v.player.chips - S.hand.start[ME];
  const won = (name) => (payouts && payouts[name] != null ? payouts[name] : (winners.includes(name) ? v.pot : 0));

  const board = v.communityCards;
  const myDesc = contested ? describeHand([...v.holeCards, ...board]) : '';
  const oppDesc = contested ? describeHand([...v.opponentHoleCards, ...board]) : '';

  for (const [name, amount] of Object.entries(refunds)) {
    if (amount > 0) log({ html: `Uncalled ${fmt(amount)} returned to ${who(name)}` });
  }

  let headline;
  let detail = '';
  let cls = '';
  if (!contested) {
    const folder = v.player.folded ? ME : S.botName;
    const winner = winners[0] || (folder === ME ? S.botName : ME);
    const amount = won(winner);
    headline = winner === ME ? `You win ${fmt(amount)}` : `${S.botName} wins ${fmt(amount)}`;
    detail = folder === ME ? 'You folded.' : `${S.botName} folded. Cards stay hidden.`;
    cls = winner === ME ? 'win' : '';
    log({ html: `${who(winner)} ${winner === ME ? 'win' : 'wins'} ${fmt(amount)}`, cls: 'outcome' });
  } else if (isSplit) {
    const each = winners.map((n) => `${n === ME ? 'You' : n} ${fmt(won(n))}`).join(', ');
    headline = 'Split pot';
    detail = `Both have ${lowerFirst(myDesc)}. ${each}.`;
    cls = 'split';
    log({ html: `Split pot, ${esc(lowerFirst(myDesc))}: ${esc(each)}`, cls: 'outcome' });
  } else {
    const winner = winners[0];
    const amount = won(winner);
    if (winner === ME) {
      headline = `You win ${fmt(amount)}`;
      detail = `${myDesc} beats ${lowerFirst(oppDesc)}.`;
      cls = 'win';
    } else {
      headline = `${S.botName} wins ${fmt(amount)}`;
      detail = `${oppDesc} beats ${lowerFirst(myDesc)}.`;
    }
    log({ html: `${who(winner)} ${winner === ME ? 'win' : 'wins'} ${fmt(amount)} with ${esc(lowerFirst(winner === ME ? myDesc : oppDesc))}`, cls: 'outcome' });
  }

  // Highlight the winning five at a showdown.
  if (contested) {
    el.table.classList.add('showdown');
    const best = new Set();
    for (const name of winners) {
      const hole = name === ME ? v.holeCards : v.opponentHoleCards;
      bestFive([...hole, ...board]).forEach((id) => best.add(`${name}:${id}`));
    }
    const mark = (container, owner) => container.querySelectorAll('.card').forEach((c) => {
      const isBest = best.has(`${owner}:${c.dataset.id}`);
      c.classList.toggle('is-best', isBest);
      c.classList.toggle('is-dim', !isBest);
    });
    mark(el.meCards, ME);
    mark(el.oppCards, S.botName);
    el.board.querySelectorAll('.card').forEach((c) => {
      const isBest = winners.some((n) => best.has(`${n}:${c.dataset.id}`));
      c.classList.toggle('is-best', isBest);
      c.classList.toggle('is-dim', !isBest);
    });
    if (myDesc && winners.includes(ME)) el.meHand.classList.add('is-best');
  }
  el.me.classList.toggle('is-winner', winners.includes(ME));
  el.opp.classList.toggle('is-winner', winners.includes(S.botName));
  el.potWrap.classList.add(isSplit ? 'to-both' : winners.includes(ME) ? 'to-me' : 'to-opp');

  el.result.className = `result ${cls}`;
  el.result.innerHTML = `${esc(headline)}<small>${esc(detail)}</small>`;
  el.result.hidden = false;

  // Stats
  S.stats.hands += 1;
  if (winners.includes(ME) && !isSplit) {
    S.stats.won += 1;
    S.stats.biggest = Math.max(S.stats.biggest, won(ME));
  }
  if (contested) {
    S.stats.showdowns += 1;
    if (winners.includes(ME) && !isSplit) S.stats.showdownsWon += 1;
  }
  S.hand.entry.net = net;
  renderHistory();

  const over = v.player.chips === 0 || v.opponent.chips === 0;
  S.mode = over ? 'runout' : 'between';
  const netText = net > 0 ? ` You're up ${fmt(net)} this hand.` : net < 0 ? ` You're down ${fmt(-net)} this hand.` : '';
  setStatus(`${esc(S.lastEvent ? `${S.lastEvent} ` : '')}<b>${esc(headline)}.</b> ${esc(detail)}${esc(netText)}`);
  S.lastEvent = '';
  render();
  el.meHand.classList.toggle('is-best', contested && winners.includes(ME));

  if (over) {
    await delay(1600);
    if (token !== S.token) return;
    S.mode = 'over';
    render();
    showOver(v);
  }
}

function lowerFirst(s) {
  if (!s) return s;
  // Keep proper rank words lower-case mid-sentence ("pair of nines").
  return s.charAt(0).toLowerCase() + s.slice(1);
}

function showOver(v) {
  const youWon = v.player.chips > 0;
  el.overKicker.textContent = `Match over · ${S.stats.hands} ${S.stats.hands === 1 ? 'hand' : 'hands'}`;
  el.overTitle.innerHTML = youWon
    ? `<i>You</i> broke ${esc(S.botName)}`
    : `${esc(S.botName)} took <i>every chip</i>`;
  el.overLede.textContent = youWon
    ? `All ${fmt(v.player.chips)} chips are yours.`
    : `You started with ${fmt(S.stats.start)}. ${S.botName} plays ${botLabel().label.toLowerCase()}; try another style or deeper stacks.`;
  const stats = [
    ['Hands played', fmt(S.stats.hands)],
    ['Hands won', fmt(S.stats.won)],
    ['Biggest pot won', fmt(S.stats.biggest)],
    ['Showdowns won', `${S.stats.showdownsWon} of ${S.stats.showdowns}`],
  ];
  el.overStats.innerHTML = stats.map(([k, val]) => `<div><dt>${k}</dt><dd>${esc(val)}</dd></div>`).join('');
  openDialog(el.over, el.overAgain);
}

// ---------------------------------------------------------------------------
// Dialogs

let lastOpener = null;
function openDialog(dlg, focusTarget) {
  if (dlg.open) return;
  lastOpener = document.activeElement;
  dlg.showModal();
  if (focusTarget) focusTarget.focus();
}
function closeDialog(dlg) {
  if (dlg.open) dlg.close();
}
[el.setup, el.menu, el.rankings, el.over].forEach((dlg) => {
  dlg.addEventListener('close', () => {
    releasePause();
    if (!modalOpen()) {
      if (lastOpener && document.contains(lastOpener) && !lastOpener.disabled) lastOpener.focus();
      else if (S.game) restoreFocus('body');
      lastOpener = null;
    }
  });
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) dlg.close();
    else if (e.target === dlg && dlg !== el.setup && dlg !== el.over) dlg.close(); // backdrop
  });
});
// Setup can't be dismissed before the first match; game over needs a choice.
el.setup.addEventListener('cancel', (e) => { if (!S.game) e.preventDefault(); });
el.over.addEventListener('cancel', (e) => e.preventDefault());

function openSetup() {
  closeDialog(el.menu);
  closeDialog(el.over);
  const f = el.setupForm;
  f.elements.style.value = S.setup.style;
  f.elements.stack.value = String(S.setup.stack);
  f.elements.blinds.value = S.setup.blinds;
  el.setupCancel.hidden = !S.game || S.mode === 'over';
  syncDepth();
  openDialog(el.setup, f.querySelector('input[name="style"]:checked'));
}

function syncDepth() {
  const f = el.setupForm;
  const stack = Number(f.elements.stack.value);
  let chosen = f.elements.blinds.value;
  const inputs = [...f.querySelectorAll('input[name="blinds"]')];
  inputs.forEach((input) => {
    const bb = Number(input.value.split('/')[1]);
    input.disabled = stack / bb < MIN_DEPTH;
  });
  if (inputs.find((i) => i.value === chosen)?.disabled) {
    const ok = inputs.filter((i) => !i.disabled);
    chosen = ok[ok.length - 1].value;
    f.elements.blinds.value = chosen;
  }
  const bb = Number(chosen.split('/')[1]);
  el.depth.textContent = `${fmt(stack)} chips is ${fmt(stack / bb)} big blinds each.`;
}
el.setupForm.addEventListener('change', syncDepth);

el.setupForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = el.setupForm;
  S.setup = { style: f.elements.style.value, stack: Number(f.elements.stack.value), blinds: f.elements.blinds.value };
  saveSetup();
  lastOpener = null;
  el.setup.close();
  startMatch();
});
el.setupCancel.addEventListener('click', () => el.setup.close());

el.menuBtn.addEventListener('click', () => openDialog(el.menu, el.menuNew));
el.menuNew.addEventListener('click', () => { lastOpener = null; openSetup(); });
el.menuRankings.addEventListener('click', () => { closeDialog(el.menu); openDialog(el.rankings, el.rankings.querySelector('[data-close]')); });
el.rankBtn.addEventListener('click', () => openDialog(el.rankings, el.rankings.querySelector('[data-close]')));
el.overAgain.addEventListener('click', () => { lastOpener = null; startMatch(); });
el.overSetup.addEventListener('click', () => { lastOpener = null; openSetup(); });
el.optFour.addEventListener('change', () => { S.opts.four = el.optFour.checked; saveOpts(); applyOpts(); });
el.optFast.addEventListener('change', () => { S.opts.fast = el.optFast.checked; saveOpts(); });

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
  if (e.key === 'Escape' && wide.matches && el.history.contains(document.activeElement)) {
    document.activeElement.blur();
    restoreFocus('body');
    return;
  }
  if (modalOpen()) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  const key = e.key.toLowerCase();
  if (key === 'h') {
    if (!wide.matches) setHistory(!el.history.classList.contains('open'));
    else el.historyTitle.focus();
    e.preventDefault();
    return;
  }
  if (key === 'n') {
    if (S.mode === 'between') { nextHand(); e.preventDefault(); }
    else if (S.mode === 'over') { startMatch(); e.preventDefault(); }
    return;
  }
  if (S.mode !== 'human') return;
  const slot = { f: 'fold', c: 'call', k: 'call', 1: 'raise1', 2: 'raise2', a: 'allin' }[key];
  if (!slot) return;
  const btn = el.actions.querySelector(`[data-slot="${slot}"]`);
  if (btn && !btn.disabled) {
    e.preventDefault();
    btn.focus({ preventScroll: true });
    btn.click();
  }
});

// ---------------------------------------------------------------------------
// Rankings reference

function buildRankings() {
  const c = (r, s) => ({ rank: r, suit: s });
  const rows = [
    ['Royal flush', 'A K Q J 10, same suit', [c('A', 'spades'), c('K', 'spades'), c('Q', 'spades'), c('J', 'spades'), c('10', 'spades')]],
    ['Straight flush', 'Five in a row, same suit', [c('9', 'hearts'), c('8', 'hearts'), c('7', 'hearts'), c('6', 'hearts'), c('5', 'hearts')]],
    ['Four of a kind', 'Four of one rank', [c('8', 'clubs'), c('8', 'diamonds'), c('8', 'hearts'), c('8', 'spades'), c('K', 'clubs')]],
    ['Full house', 'Three of one rank, two of another', [c('K', 'hearts'), c('K', 'clubs'), c('K', 'spades'), c('7', 'diamonds'), c('7', 'hearts')]],
    ['Flush', 'Five of the same suit', [c('A', 'diamonds'), c('J', 'diamonds'), c('8', 'diamonds'), c('4', 'diamonds'), c('2', 'diamonds')]],
    ['Straight', 'Five in a row; ace can be low', [c('10', 'clubs'), c('9', 'hearts'), c('8', 'spades'), c('7', 'diamonds'), c('6', 'clubs')]],
    ['Three of a kind', 'Three of one rank', [c('Q', 'spades'), c('Q', 'hearts'), c('Q', 'diamonds'), c('9', 'clubs'), c('3', 'spades')]],
    ['Two pair', 'Two different pairs', [c('K', 'spades'), c('K', 'diamonds'), c('7', 'clubs'), c('7', 'hearts'), c('2', 'spades')]],
    ['One pair', 'Two of one rank', [c('J', 'hearts'), c('J', 'clubs'), c('A', 'spades'), c('8', 'diamonds'), c('4', 'clubs')]],
    ['High card', 'None of the above', [c('A', 'clubs'), c('Q', 'diamonds'), c('9', 'spades'), c('6', 'hearts'), c('3', 'clubs')]],
  ];
  el.rankingsList.innerHTML = rows.map(([name, note, cards]) =>
    `<li><span><b>${name}</b><small>${note}</small></span>${miniCards(cards)}</li>`).join('');
}

// ---------------------------------------------------------------------------
// Boot

applyOpts();
buildRankings();
renderHistory();
renderActions({});
setStatus('Choose an opponent and the stakes to start.');
bundleReady.catch(() => {
  setStatus('The game files failed to load. Check your connection and reload.');
});
openSetup();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js').catch(() => {});
  });
}

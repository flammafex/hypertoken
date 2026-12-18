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

import {
  openTable, handTotal, rank, suit, sideBetCatalog, bettingStrategy, CHIP_DENOMINATIONS,
} from './BlackjackGame.bundle.min.js';

// ============================================================================
// State Management
// ============================================================================

class GameState {
  table = null;
  menu = null;
  busy = false;
  variant = 'american';
  initialBankroll = 1000;
  currentBet = 5;
  betChips = [5];
  minBet = 5;
  maxBet = 500;
  numDecks = 6;
  phase = 'start';
  isSplit = false;
  seed = null; // Optional seed for deterministic play
  // Betting strategy
  strategy = null;
  lastResult = null; // Track last result for strategy calculations
  // Side bets
  sideBetChips = {
    perfectPairs: [],
    twentyOnePlus3: [],
    luckyLadies: [],
    busterBlackjack: []
  };
  selectedBetTarget = 'main';
  selectedDenomination = 5;
  configuredSideBetIds = [];
  // House rules
  dealerHitsSoft17 = false;
  allowEarlySurrender = false;
  allowLateSurrender = false;
  resplitAces = true;
  // Tools
  showCardCount = false;
  countingSystem = 'hilo'; // hilo | ko | redseven | wonghalves
  // Animation state
  animateDealing = false;
  animateDealerFlip = false;
  lastHitCardId = null;
}

// Game mode: 'single' or 'multiplayer'
let gameMode = 'single';


const systemPrefersReducedMotion = typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
let motionMode = systemPrefersReducedMotion ? 'reduced' : 'full';

function applyMotionMode(mode) {
  motionMode = mode;
  document.documentElement.classList.remove('motion-full', 'motion-reduced', 'motion-off');
  if (mode === 'full') document.documentElement.classList.add('motion-full');
  if (mode === 'reduced') document.documentElement.classList.add('motion-reduced');
  if (mode === 'off') document.documentElement.classList.add('motion-off');
}

applyMotionMode(motionMode);

// ============================================================================
// Display helpers
// ============================================================================

const RANK_NAMES = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' };

function cardName(card) {
  const rank = card?.meta?.rank;
  return `${RANK_NAMES[rank] || rank} of ${card?.meta?.suit}`;
}

function formatMoney(amount) {
  const abs = Math.abs(Number(amount) || 0);
  const hasCents = Math.round(abs * 100) % 100 !== 0;
  return `$${abs.toLocaleString('en-US', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2
  })}`;
}

function formatSigned(amount) {
  if (amount > 0) return `+${formatMoney(amount)}`;
  if (amount < 0) return `\u2212${formatMoney(amount)}`;
  return formatMoney(0);
}

function motionAllowed() {
  return motionMode === 'full';
}

// ============================================================================
// Sound Effects System (Web Audio API)
// ============================================================================

class SoundManager {
  constructor() {
    this.enabled = true;
    this.volume = 0.3;
    this.audioContext = null;
  }

  init() {
    try {
      this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) {
      console.warn('Web Audio API not supported');
      this.enabled = false;
    }
  }

  ensureContext() {
    if (!this.audioContext) {
      this.init();
    }
    // Chrome requires resume() to be called from a user gesture
    if (this.audioContext && this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }
    return this.audioContext && this.audioContext.state === 'running';
  }

  // Call this on first user interaction to unlock audio
  unlock() {
    this.ensureContext();
    // Play a silent sound to fully unlock the context
    if (this.audioContext && this.audioContext.state === 'running') {
      const oscillator = this.audioContext.createOscillator();
      const gain = this.audioContext.createGain();
      gain.gain.value = 0;
      oscillator.connect(gain);
      gain.connect(this.audioContext.destination);
      oscillator.start();
      oscillator.stop(this.audioContext.currentTime + 0.001);
    }
  }

  // Generate a simple tone
  playTone(frequency, duration, type = 'sine', volumeMultiplier = 1) {
    if (!this.enabled) return;
    if (!this.ensureContext()) return;

    const oscillator = this.audioContext.createOscillator();
    const gainNode = this.audioContext.createGain();

    oscillator.connect(gainNode);
    gainNode.connect(this.audioContext.destination);

    oscillator.frequency.value = frequency;
    oscillator.type = type;

    const now = this.audioContext.currentTime;
    gainNode.gain.setValueAtTime(this.volume * volumeMultiplier, now);
    gainNode.gain.exponentialRampToValueAtTime(0.001, now + duration);

    oscillator.start(now);
    oscillator.stop(now + duration);
  }

  // Generate noise burst (for card sounds)
  playNoise(duration, volumeMultiplier = 1) {
    if (!this.enabled) return;
    if (!this.ensureContext()) return;

    const bufferSize = this.audioContext.sampleRate * duration;
    const buffer = this.audioContext.createBuffer(1, bufferSize, this.audioContext.sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufferSize, 3);
    }

    const source = this.audioContext.createBufferSource();
    const gainNode = this.audioContext.createGain();
    const filter = this.audioContext.createBiquadFilter();

    source.buffer = buffer;
    filter.type = 'highpass';
    filter.frequency.value = 1000;

    source.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.audioContext.destination);

    gainNode.gain.value = this.volume * volumeMultiplier * 0.5;
    source.start();
  }

  // Sound effect methods
  cardDeal() {
    this.playNoise(0.08, 0.8);
  }

  cardFlip() {
    this.playNoise(0.1, 0.6);
    setTimeout(() => this.playTone(800, 0.05, 'sine', 0.3), 50);
  }

  chipClick() {
    this.playTone(1200, 0.05, 'sine', 0.4);
    this.playTone(1800, 0.03, 'sine', 0.2);
  }

  win() {
    // Ascending happy tones
    this.playTone(523, 0.15, 'sine', 0.5); // C5
    setTimeout(() => this.playTone(659, 0.15, 'sine', 0.5), 100); // E5
    setTimeout(() => this.playTone(784, 0.2, 'sine', 0.5), 200); // G5
    setTimeout(() => this.playTone(1047, 0.3, 'sine', 0.6), 300); // C6
  }

  blackjack() {
    // Exciting fanfare
    this.playTone(523, 0.1, 'sine', 0.5);
    setTimeout(() => this.playTone(659, 0.1, 'sine', 0.5), 80);
    setTimeout(() => this.playTone(784, 0.1, 'sine', 0.5), 160);
    setTimeout(() => this.playTone(1047, 0.15, 'sine', 0.6), 240);
    setTimeout(() => this.playTone(1319, 0.2, 'sine', 0.6), 320);
    setTimeout(() => this.playTone(1568, 0.3, 'sine', 0.7), 400);
  }

  lose() {
    // Descending sad tones
    this.playTone(400, 0.2, 'sine', 0.4);
    setTimeout(() => this.playTone(350, 0.2, 'sine', 0.4), 150);
    setTimeout(() => this.playTone(300, 0.3, 'sine', 0.3), 300);
  }

  bust() {
    // Harsh buzz
    this.playTone(150, 0.15, 'sawtooth', 0.3);
    this.playTone(155, 0.15, 'sawtooth', 0.3);
    setTimeout(() => this.playTone(100, 0.2, 'sawtooth', 0.2), 100);
  }

  push() {
    // Neutral tone
    this.playTone(440, 0.15, 'sine', 0.3);
    setTimeout(() => this.playTone(440, 0.15, 'sine', 0.3), 200);
  }

  buttonClick() {
    this.playTone(600, 0.03, 'sine', 0.2);
  }

  burn() {
    // Quick card slide/burn sound
    this.playNoise(0.12, 0.7);
    setTimeout(() => this.playTone(200, 0.08, 'sine', 0.2), 80);
  }

  shuffle() {
    // Longer shuffling sound - multiple card riffles
    for (let i = 0; i < 4; i++) {
      setTimeout(() => this.playNoise(0.15, 0.5), i * 180);
    }
    // Add a satisfying final "thunk"
    setTimeout(() => this.playTone(150, 0.1, 'sine', 0.3), 750);
  }

  toggle() {
    this.enabled = !this.enabled;
    return this.enabled;
  }
}

const sounds = new SoundManager();

// Session statistics tracking
class SessionStats {
  constructor() {
    this.reset();
  }

  reset() {
    this.handsPlayed = 0;
    this.handsWon = 0;
    this.handsLost = 0;
    this.handsPushed = 0;
    this.blackjacks = 0;
    this.splits = 0;
    this.doubles = 0;
    this.insurancesTaken = 0;
    this.insurancesWon = 0;
    this.totalWagered = 0;
    this.totalWon = 0;
    this.totalLost = 0;
    this.biggestWin = 0;
    this.biggestLoss = 0;
    this.maxBankroll = 0;
    this.minBankroll = Infinity;
    this.initialBankroll = 0;
    this.sideBetsWon = 0;
  }

  startSession(bankroll) {
    this.reset();
    this.initialBankroll = bankroll;
    this.maxBankroll = bankroll;
    this.minBankroll = bankroll;
  }

  getWinRate() {
    if (this.handsPlayed === 0) return 0;
    return ((this.handsWon / this.handsPlayed) * 100).toFixed(1);
  }

  getNetProfit() {
    return this.totalWon - this.totalLost;
  }

  record(view) {
    const { hands, insurance, opening, bankroll, sideResults, openingBet } = view.me;
    const net = bankroll - opening;
    this.splits += hands.length - 1;
    this.totalWagered += insurance;
    if (insurance) {
      this.insurancesTaken++;
      if (handTotal(view.dealer).blackjack) this.insurancesWon++;
    }
    for (const hand of hands) {
      this.handsPlayed++;
      this.totalWagered += hand.bet;
      if (hand.bet > openingBet) this.doubles++;
      if (hand.result === 'agent-blackjack') this.blackjacks++;
      if (hand.returned > hand.bet) this.handsWon++;
      else if (hand.returned < hand.bet) this.handsLost++;
      else this.handsPushed++;
    }
    for (const result of Object.values(sideResults)) {
      this.totalWagered += result.stake;
      if (result.won) this.sideBetsWon++;
    }
    this.totalWon += Math.max(0, net);
    this.totalLost += Math.max(0, -net);
    this.biggestWin = Math.max(this.biggestWin, net);
    this.biggestLoss = Math.max(this.biggestLoss, -net);
    this.maxBankroll = Math.max(this.maxBankroll, bankroll);
    this.minBankroll = Math.min(this.minBankroll, bankroll);
  }

  getInsuranceWinRate() {
    if (this.insurancesTaken === 0) return 0;
    return ((this.insurancesWon / this.insurancesTaken) * 100).toFixed(1);
  }
}
const state = new GameState();
const stats = new SessionStats();
const SIDE_BET_CONFIG = {
  perfectPairs: { ...sideBetCatalog.perfectPairs, stackId: 'perfect-pairs-stack', amountId: 'pp-amount' },
  twentyOnePlus3: { ...sideBetCatalog.twentyOnePlus3, stackId: 'twentyone-plus3-stack', amountId: 'tp-amount' },
  luckyLadies: { ...sideBetCatalog.luckyLadies, stackId: 'lucky-ladies-stack', amountId: 'll-amount' },
  busterBlackjack: { ...sideBetCatalog.busterBlackjack, stackId: 'buster-blackjack-stack', amountId: 'bb-amount' },
};

function getChipStackForAmount(amount) {
  let remaining = amount;
  const stack = [];
  for (const denomination of [...CHIP_DENOMINATIONS].reverse()) {
    while (remaining >= denomination) {
      stack.push(denomination);
      remaining -= denomination;
    }
  }
  return remaining === 0 ? stack.reverse() : [];
}

function resetSideBetStacks() {
  for (const key of Object.keys(SIDE_BET_CONFIG)) {
    state.sideBetChips[key] = [];
  }
}

// ============================================================================
// DOM Elements
// ============================================================================

const elements = {
  // Header
  bankrollDisplay: document.getElementById('bankroll-display'),
  bankrollDelta: document.getElementById('bankroll-delta'),
  betDisplay: document.getElementById('bet-display'),
  rulesBtn: document.getElementById('rules-btn'),

  // Table
  gameArea: document.getElementById('game-area'),
  actionArea: document.getElementById('action-area'),
  feltLine1: document.getElementById('felt-line-1'),
  feltLine2: document.getElementById('felt-line-2'),

  // Dealer
  dealerHand: document.getElementById('dealer-hand'),
  dealerValue: document.getElementById('dealer-value'),

  // Player
  playerHand: document.getElementById('player-hand'),
  playerValue: document.getElementById('player-value'),
  splitHandsContainer: document.getElementById('split-hands-container'),
  splitHands: document.getElementById('split-hands'),

  // Center
  resultBanner: document.getElementById('result-banner'),

  // Controls
  bettingControls: document.getElementById('betting-controls'),
  playingControls: document.getElementById('playing-controls'),
  earlySurrenderControls: document.getElementById('early-surrender-controls'),
  insuranceControls: document.getElementById('insurance-controls'),
  resultControls: document.getElementById('result-controls'),

  // Betting
  betAmount: document.getElementById('bet-amount'),
  wagerStack: document.getElementById('wager-stack'),
  wagerHelp: document.getElementById('wager-help'),
  wagerChips: document.querySelectorAll('.wager-chip'),
  mainBetTarget: document.getElementById('main-bet-target'),
  undoChip: document.getElementById('undo-chip'),
  clearBet: document.getElementById('clear-bet'),
  dealBtn: document.getElementById('deal-btn'),

  // Playing
  hitBtn: document.getElementById('hit-btn'),
  standBtn: document.getElementById('stand-btn'),
  doubleBtn: document.getElementById('double-btn'),
  splitBtn: document.getElementById('split-btn'),
  surrenderBtn: document.getElementById('surrender-btn'),

  // Early Surrender
  earlySurrenderYes: document.getElementById('early-surrender-yes'),
  earlySurrenderNo: document.getElementById('early-surrender-no'),

  // Insurance
  insuranceYes: document.getElementById('insurance-yes'),
  insuranceNo: document.getElementById('insurance-no'),

  // Result
  newHandBtn: document.getElementById('new-hand-btn'),

  // Status
  message: document.getElementById('message'),

  // Modals
  startScreen: document.getElementById('start-screen'),
  rulesModal: document.getElementById('rules-modal'),
  gameOverModal: document.getElementById('game-over-modal'),

  // Start screen
  startError: document.getElementById('start-error'),
  tableRulesGroup: document.getElementById('table-rules-group'),
  minBetInput: document.getElementById('min-bet-input'),
  maxBetInput: document.getElementById('max-bet-input'),
  betLimitError: document.getElementById('bet-limit-error'),
  sideBetPreset: document.getElementById('side-bet-preset'),
  sideBetChooser: document.getElementById('side-bet-config-chooser'),
  sideBetConfigSummary: document.getElementById('side-bet-config-summary'),
  sideBetConfigChecks: document.querySelectorAll('[data-config-side-bet]'),
  variantSelect: document.getElementById('variant-select'),
  numDecksSelect: document.getElementById('num-decks'),
  strategySelect: document.getElementById('strategy-select'),
  seedInput: document.getElementById('seed-input'),
  hitSoft17Check: document.getElementById('hit-soft-17'),
  allowEarlySurrenderCheck: document.getElementById('allow-early-surrender'),
  allowLateSurrenderCheck: document.getElementById('allow-late-surrender'),
  resplitAcesCheck: document.getElementById('resplit-aces'),
  startGame: document.getElementById('start-game'),
  showRules: document.getElementById('show-rules'),
  closeRules: document.getElementById('close-rules'),
  motionEffects: document.getElementById('motion-effects'),
  aiPacing: document.getElementById('ai-pacing'),

  // Bet limits
  betLimits: document.getElementById('bet-limits'),

  // Game over
  gameOverMessage: document.getElementById('game-over-message'),
  finalStats: document.getElementById('final-stats'),
  restartGame: document.getElementById('restart-game'),

  // Sound toggle
  soundBtn: document.getElementById('sound-btn'),

  // Stats modal
  statsModal: document.getElementById('stats-modal'),
  statsBtn: document.getElementById('stats-btn'),
  closeStats: document.getElementById('close-stats'),
  statHandsPlayed: document.getElementById('stat-hands-played'),
  statHandsWon: document.getElementById('stat-hands-won'),
  statHandsLost: document.getElementById('stat-hands-lost'),
  statPushes: document.getElementById('stat-pushes'),
  statWinRate: document.getElementById('stat-win-rate'),
  statBlackjacks: document.getElementById('stat-blackjacks'),
  statDoubles: document.getElementById('stat-doubles'),
  statSplits: document.getElementById('stat-splits'),
  statInsurances: document.getElementById('stat-insurances'),
  statSideBets: document.getElementById('stat-side-bets'),
  statTotalWagered: document.getElementById('stat-total-wagered'),
  statTotalWon: document.getElementById('stat-total-won'),
  statTotalLost: document.getElementById('stat-total-lost'),
  statNetProfit: document.getElementById('stat-net-profit'),
  statBiggestWin: document.getElementById('stat-biggest-win'),
  statBiggestLoss: document.getElementById('stat-biggest-loss'),
  statMaxBankroll: document.getElementById('stat-max-bankroll'),
  statMinBankroll: document.getElementById('stat-min-bankroll'),

  // Side bets (single-player only; multiplayer hides this shared panel)
  sideBetsWrapper: document.getElementById('side-bets-wrapper'),
  sideBetsToggle: document.getElementById('side-bets-toggle'),
  sideBetsCount: document.getElementById('side-bets-count'),
  sideBetsOfferSummary: document.getElementById('side-bets-offer-summary'),
  sideBetTargets: document.querySelectorAll('.side-bet-target'),
  sideBetStacks: document.querySelectorAll('.side-bet-stack'),
  sideBetUndos: document.querySelectorAll('.side-bet-undo'),
  sideBetClears: document.querySelectorAll('.side-bet-clear'),
  ppAmount: document.getElementById('pp-amount'),
  tpAmount: document.getElementById('tp-amount'),
  llAmount: document.getElementById('ll-amount'),
  bbAmount: document.getElementById('bb-amount'),

  // Side bet results
  sidebetResults: document.getElementById('sidebet-results'),
  perfectPairsResult: document.getElementById('perfect-pairs-result'),
  twentyOnePlus3Result: document.getElementById('twentyone-plus3-result'),
  luckyLadiesResult: document.getElementById('lucky-ladies-result'),
  busterBlackjackResult: document.getElementById('buster-blackjack-result'),

  // Deck count in dealer area
  deckCountLabel: document.getElementById('deck-count-label'),

  // Card counting display
  cardCountDisplay: document.getElementById('card-count-display'),
  runningCount: document.getElementById('running-count'),
  trueCount: document.getElementById('true-count'),
  showCardCountCheck: document.getElementById('show-card-count'),
  countingSystemRow: document.getElementById('counting-system-row'),
  countingSystemSelect: document.getElementById('counting-system'),

  // Multiplayer elements
  gameModeRadios: document.querySelectorAll('input[name="game-mode"]'),
  multiplayerOptions: document.getElementById('multiplayer-options'),
  phaseBanner: document.getElementById('phase-banner'),
  phaseText: document.getElementById('phase-text'),
  seatsContainer: document.getElementById('seats-container'),
  playerSeats: document.querySelectorAll('.player-seat'),
  playerSection: document.getElementById('player-section'),
};

function getRadioValue(name, fallback) {
  const checked = document.querySelector(`input[name="${name}"]:checked`);
  return checked ? checked.value : fallback;
}

function isAnyModalOpen() {
  return [elements.startScreen, elements.rulesModal, elements.statsModal, elements.gameOverModal]
    .some(modal => modal && !modal.classList.contains('hidden'));
}

/**
 * Keeps keyboard focus on a usable control as the dock swaps between betting,
 * playing, and result controls. Focus is only moved when it would otherwise be
 * lost (on the page body, or on a control that just disappeared or was disabled).
 */
function focusPrimaryAction() {
  requestAnimationFrame(() => {
    if (isAnyModalOpen()) return;
    const active = document.activeElement;
    const activeUsable = active && active !== document.body &&
      active.getClientRects().length > 0 && !active.disabled;
    if (activeUsable) return;
    const group = [...elements.actionArea.querySelectorAll('.action-controls')]
      .find(g => !g.classList.contains('hidden'));
    if (!group) return;
    const target = group.querySelector('[data-primary]:not(:disabled)') ||
      [...group.querySelectorAll('button:not(:disabled)')].find(b => b.getClientRects().length > 0);
    if (target) target.focus({ preventScroll: true });
  });
}

// ---- Bankroll display (counts toward the new value) ----
let displayedBankroll = null;
let bankrollAnimation = null;

function displayBankroll(value) {
  const target = Number(value) || 0;
  const el = elements.bankrollDisplay;
  if (displayedBankroll === null || !motionAllowed() || Math.abs(target - displayedBankroll) < 1) {
    if (bankrollAnimation) cancelAnimationFrame(bankrollAnimation);
    bankrollAnimation = null;
    displayedBankroll = target;
    el.textContent = formatMoney(target);
    el.classList.remove('counting');
    return;
  }
  if (bankrollAnimation && el.dataset.target === String(target)) return;
  if (bankrollAnimation) cancelAnimationFrame(bankrollAnimation);
  const from = displayedBankroll;
  const start = performance.now();
  const duration = Math.min(900, 350 + Math.abs(target - from) * 2);
  el.dataset.target = String(target);
  el.classList.add('counting');
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const current = from + (target - from) * eased;
    displayedBankroll = t < 1 ? current : target;
    el.textContent = formatMoney(t < 1 ? Math.round(current) : target);
    if (t < 1) {
      bankrollAnimation = requestAnimationFrame(step);
    } else {
      bankrollAnimation = null;
      el.classList.remove('counting');
    }
  };
  bankrollAnimation = requestAnimationFrame(step);
}

function flashBankrollDelta(net) {
  const el = elements.bankrollDelta;
  if (!el) return;
  el.textContent = net === 0 ? 'Even' : formatSigned(net);
  el.className = `bankroll-delta ${net > 0 ? 'win' : net < 0 ? 'lose' : 'push'}`;
  void el.offsetWidth; // restart the animation
  el.classList.add('show');
}

/** Prints the table rules on the felt for the current game settings. */
function updateFeltPrint() {
  if (!elements.feltLine1 || !elements.feltLine2) return;
  elements.feltLine1.textContent = 'BLACKJACK PAYS 3 TO 2';
  const dealerRule = state.dealerHitsSoft17 ? 'Dealer hits soft 17' : 'Dealer stands on all 17s';
  const insurance = state.variant === 'american' ? ' \u00b7 Insurance pays 2 to 1' : '';
  elements.feltLine2.textContent = `${dealerRule}${insurance}`;
}

function setOutcome(target, outcome) {
  if (!target) return;
  target.classList.remove('outcome-win', 'outcome-lose', 'outcome-push', 'outcome-blackjack');
  if (outcome) target.classList.add(`outcome-${outcome}`);
}

/** Fills the result plaque with a title, the net amount, and an optional detail. */
function setResultBanner(kind, title, net = null, detail = '') {
  const banner = elements.resultBanner;
  banner.replaceChildren();
  const titleEl = document.createElement('span');
  titleEl.className = 'result-title';
  titleEl.textContent = title;
  banner.appendChild(titleEl);
  if (net !== null) {
    const amountEl = document.createElement('span');
    amountEl.className = 'result-amount';
    amountEl.textContent = net === 0 ? 'Bet returned' : formatSigned(net);
    banner.appendChild(amountEl);
  }
  if (detail) {
    const detailEl = document.createElement('span');
    detailEl.className = 'result-detail';
    detailEl.textContent = detail;
    banner.appendChild(detailEl);
  }
  banner.className = `result-banner ${kind}`;
}

const modalState = new Map();
const focusableSelector = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusFirstInModal(modal) {
  const first = modal?.querySelector(focusableSelector);
  if (first) first.focus();
}

function openModal(modal, returnTarget = document.activeElement) {
  if (!modal) return;
  modalState.set(modal, returnTarget instanceof HTMLElement ? returnTarget : null);
  modal.classList.remove('hidden');
  requestAnimationFrame(() => focusFirstInModal(modal));
}

function closeModal(modal) {
  if (!modal || modal.classList.contains('hidden')) return;
  modal.classList.add('hidden');
  const returnTarget = modalState.get(modal);
  modalState.delete(modal);
  if (returnTarget instanceof HTMLElement && document.contains(returnTarget)) {
    returnTarget.focus();
  }
}

function trapModalFocus(event) {
  const openModalElement = [elements.startScreen, elements.rulesModal, elements.statsModal, elements.gameOverModal]
    .find(modal => modal && !modal.classList.contains('hidden'));
  if (!openModalElement || event.key !== 'Tab') return;

  const focusable = [...openModalElement.querySelectorAll(focusableSelector)];
  if (focusable.length === 0) {
    event.preventDefault();
    openModalElement.focus();
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

// ============================================================================
// Card Rendering
// ============================================================================

const rankToSprite = {
  'A': 'ace',
  '2': '2',
  '3': '3',
  '4': '4',
  '5': '5',
  '6': '6',
  '7': '7',
  '8': '8',
  '9': '9',
  '10': '10',
  'J': 'jack',
  'Q': 'queen',
  'K': 'king'
};

function createCardElement(card, options = {}) {
  const div = document.createElement('div');
  div.className = 'card card-sprite';
  div.dataset.cardId = card.id;

  if (options.faceDown) {
    div.classList.add('sprite-back');
    div.classList.remove('card-sprite');
    div.classList.add('card-back');
  } else {
    const rank = rankToSprite[card.meta.rank] || card.meta.rank.toLowerCase();
    const suit = card.meta.suit;
    div.classList.add(`sprite-${rank}-${suit}`);
  }

  if (options.animate) {
    div.classList.add(options.animate);
  }
  if (options.order !== undefined) div.style.setProperty('--deal-order', String(options.order));
  if (options.drawIndex !== undefined) div.style.setProperty('--draw-i', String(options.drawIndex));
  if (options.zIndex !== undefined) div.style.zIndex = String(options.zIndex);

  // Accessibility
  div.setAttribute('role', 'listitem');
  div.setAttribute('aria-label', options.faceDown ? 'Face-down card' : cardName(card));

  return div;
}

/**
 * Renders cards into a container, animating only the cards that are new since
 * the last render. Used by multiplayer seats and the multiplayer dealer.
 */
function renderCardsInto(container, cards, { mini = false } = {}) {
  const previous = Number(container.dataset.cardCount || 0);
  const animateNew = cards.length > previous;
  container.replaceChildren();
  cards.forEach((card, i) => {
    const options = {};
    if (animateNew && i >= previous) {
      options.animate = 'card-in';
      options.order = i - previous;
    }
    const cardEl = createCardElement(card, options);
    if (mini) cardEl.classList.add('mini-card');
    container.appendChild(cardEl);
  });
  container.dataset.cardCount = String(cards.length);
}

// ============================================================================
// Rendering Functions
// ============================================================================

/**
 * Updates the side bets toggle button to show count of active bets
 */
function updateSideBetsCount() {
  const count = Object.values(state.sideBetChips).filter(stack => stack.length).length;

  const countEl = elements.sideBetsCount;
  if (countEl) {
    if (count > 0) {
      countEl.textContent = count;
      countEl.style.display = 'inline';
    } else {
      countEl.style.display = 'none';
    }
  }
}

function displayHand(cards = [], active = false) {
  return {
    ...handTotal(cards), active,
    cards: cards.map((card, i) => ({ id: `${card}-${i}`, meta: { rank: rank(card), suit: suit(card) }, faceUp: true })),
  };
}

function renderSeat(player, index, view) {
  const seat = elements.playerSeats[index];
  const human = index === state.humanPlayerIndex;
  const active = view?.turn === index;
  seat.classList.toggle('active', active);
  seat.classList.toggle('human', human);
  seat.querySelector('.seat-name').textContent = player.name;
  const badge = seat.querySelector('.seat-badge');
  badge.classList.toggle('you', human);
  badge.textContent = human ? 'YOU' : 'AI';
  seat.querySelector('.seat-bankroll').textContent = human ? formatMoney(state.bankroll) : '';
  const wager = player.hands.reduce((sum, h) => sum + h.bet, 0);
  seat.querySelector('.seat-bet').textContent = wager ? `Bet ${formatMoney(wager)}` : view ? 'Sitting out' : 'No bet yet';
  const cards = seat.querySelector('.seat-hand');
  const value = seat.querySelector('.seat-value');
  const hands = player.hands.map((hand, i) => displayHand(hand.cards, active && i === player.current));
  if (hands.length > 1) {
    cards.replaceChildren();
    value.textContent = '';
    for (const hand of hands) {
      const box = document.createElement('div');
      box.className = `seat-split-hand${hand.active ? ' active' : ''}${hand.busted ? ' busted' : ''}`;
      const row = document.createElement('div');
      row.className = 'seat-split-cards';
      renderCardsInto(row, hand.cards, { mini: true });
      const total = document.createElement('span');
      total.className = 'seat-split-value';
      total.textContent = hand.busted ? 'Bust' : hand.value;
      box.append(row, total);
      cards.appendChild(box);
    }
  } else {
    const [hand] = hands;
    renderCardsInto(cards, hand?.cards ?? [], { mini: true });
    value.textContent = hand ? `${hand.soft ? 'Soft ' : ''}${hand.value}` : '';
  }
  const status = seat.querySelector('.seat-status');
  const last = hands[player.current];
  const finished = view?.phase === 'finished' && hands.length;
  const change = player.hands.reduce((sum, h) => sum + h.returned - h.bet, 0);
  const kind = change > 0 ? 'win' : change < 0 ? 'lose' : 'push';
  setOutcome(seat, finished ? kind : null);
  status.className = 'seat-status';
  if (finished) status.classList.add(change > 0 ? 'won' : change < 0 ? 'lost' : 'push');
  status.textContent = finished ? (change ? formatSigned(change) : 'Push')
    : active ? (human ? 'Your turn' : 'Thinking…')
    : last?.busted ? 'Bust' : last?.blackjack ? 'Blackjack' : player.hands[player.current]?.stood ? 'Stands' : '';
}

function render() {
  const view = state.menu?.view;
  const me = view?.me;
  const splitHands = me?.hands.map((hand, i) => displayHand(hand.cards, view.turn === view.seat && i === me.current)) ?? [];
  const playerHand = splitHands[0] ?? displayHand();
  const dealerHand = displayHand(view?.dealer);
  dealerHand.visibleCards = [...dealerHand.cards];
  dealerHand.visibleValue = dealerHand.value;
  if (view && !view.revealed && state.variant === 'american') {
    dealerHand.cards.unshift({ id: 'hidden', faceUp: false });
  }
  const frame = { playerHand, splitHands, dealerHand, revealed: view?.revealed };
  state.isSplit = splitHands.length > 1;
  displayBankroll(state.bankroll);
  elements.betDisplay.textContent = formatMoney(me?.hands[me.current].bet ?? state.currentBet);
  elements.deckCountLabel.textContent = view?.remaining ?? state.remaining;
  updateCardCountDisplay({ countInfo: {
    runningCount: view?.runningCount ?? state.count, trueCount: Number((view?.trueCount ?? state.trueCount).toFixed(1)),
  } });
  if (gameMode === 'multiplayer') {
    const seats = view?.players ?? state.names.map(name => ({ name, hands: [] }));
    seats.forEach((p, i) => renderSeat(p, i, view));
  } else {
    elements.playerSection.classList.toggle('is-split', state.isSplit);
    if (state.isSplit) renderSplitHands(frame);
    else renderPlayerHand(frame);
  }
  renderDealerHand(frame);
  updateHandValues(frame);
  const groups = {
    betting: elements.bettingControls, play: elements.playingControls, insurance: elements.insuranceControls,
    early: elements.earlySurrenderControls, finished: elements.resultControls,
  };
  for (const [phase, controls] of Object.entries(groups)) controls.classList.toggle('hidden', phase !== state.phase);
  if (state.phase === 'betting') {
    updateSideBetUI();
    updateBettingControls();
  }
  for (const type of ['hit', 'stand', 'double', 'split', 'surrender']) {
    elements[`${type}Btn`].disabled = !state.menu?.choices.some(c => c.move.type === type);
  }
  elements.surrenderBtn.style.display = state.allowLateSurrender ? '' : 'none';
  explainDisabledActions();
  const results = me?.sideResults ?? {};
  elements.sidebetResults.classList.toggle('hidden', !Object.keys(results).length);
  for (const id of Object.keys(SIDE_BET_CONFIG)) {
    const el = elements[`${id}Result`];
    const result = results[id];
    el.textContent = result ? `${sideBetCatalog[id].label}: ${formatSigned(result.totalReturn - result.stake)}` : '';
    el.className = `sidebet-result ${result?.won ? 'win' : 'lose'}`;
  }
  if (gameMode === 'multiplayer' && view?.turn >= 0) {
    showPhaseBanner(view.seat === view.turn ? 'Your turn' : `${view.players[view.turn].name} is playing`);
  } else hidePhaseBanner();
  if (view && view.turn === view.seat) {
    const hand = splitHands[me.current];
    elements.message.textContent = view.phase === 'early' ? 'Surrender before the dealer checks?'
      : view.phase === 'insurance' ? `Insurance costs ${formatMoney(me.openingBet / 2)}.`
      : `${state.isSplit ? `Hand ${me.current + 1}` : 'You have'} ${hand.soft ? 'soft ' : ''}${hand.value}. ${dealerShowsText(dealerHand.visibleCards, dealerHand.value)}.`;
  }
  focusPrimaryAction();
}

function renderPlayerHand(gameState) {
  elements.playerHand.innerHTML = '';
  elements.splitHandsContainer.classList.add('hidden');

  const cards = gameState.playerHand.cards;
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const options = {};

    // Add deal animation if this is a fresh deal (player, dealer, player, dealer)
    if (state.animateDealing) {
      options.animate = 'deal-animation';
      options.order = i * 2;
    }
    // Add hit animation for the last card if it was just hit
    else if (state.lastHitCardId && card.id === state.lastHitCardId && i === cards.length - 1) {
      options.animate = 'hit-animation';
    }

    const cardEl = createCardElement(card, options);
    elements.playerHand.appendChild(cardEl);
  }
}

function renderSplitHands(gameState) {
  elements.playerHand.innerHTML = '';
  elements.splitHandsContainer.classList.remove('hidden');
  elements.splitHands.innerHTML = '';

  for (let i = 0; i < gameState.splitHands.length; i++) {
    const hand = gameState.splitHands[i];

    const handDiv = document.createElement('div');
    handDiv.className = 'split-hand';
    if (hand.active) {
      handDiv.classList.add('active');
    }

    const header = document.createElement('div');
    header.className = 'hand-header';

    const label = document.createElement('span');
    label.className = 'hand-label';
    label.textContent = `Hand ${i + 1}`;

    const value = document.createElement('span');
    value.className = 'hand-value';
    if (hand.busted) {
      value.textContent = 'Bust';
      value.classList.add('busted');
    } else if (hand.blackjack) {
      value.textContent = '21';
      value.classList.add('blackjack');
    } else {
      const totals = hand;
      value.textContent = totals.soft ? `Soft ${hand.value}` : hand.value;
    }
    if (hand.active) {
      const tag = document.createElement('span');
      tag.className = 'turn-tag';
      tag.textContent = ' · your turn';
      label.appendChild(tag);
    }

    header.appendChild(label);
    header.appendChild(value);

    const cardsDiv = document.createElement('div');
    cardsDiv.className = 'split-hand-cards';
    cardsDiv.setAttribute('role', 'list');
    cardsDiv.setAttribute('aria-label', `Hand ${i + 1} cards`);

    const previousCount = state.splitCardCounts?.[i] ?? hand.cards.length;
    hand.cards.forEach((card, ci) => {
      const options = {};
      if (ci >= previousCount) {
        options.animate = 'hit-animation';
        options.order = ci - previousCount;
      }
      cardsDiv.appendChild(createCardElement(card, options));
    });

    handDiv.appendChild(header);
    handDiv.appendChild(cardsDiv);
    elements.splitHands.appendChild(handDiv);
  }
  state.splitCardCounts = gameState.splitHands.map(hand => hand.cards.length);
}

function renderDealerHand(gameState) {
  elements.dealerHand.innerHTML = '';

  const dealerCards = gameState.dealerHand.cards;
  const showAll = gameState.revealed;

  const isAmerican = state.variant === 'american';
  const initialDealerCards = isAmerican ? 2 : 1;
  for (let i = 0; i < dealerCards.length; i++) {
    const card = dealerCards[i];
    const isFaceDown = !showAll && i === 0 && isAmerican && !card.faceUp;
    // Later cards overlap earlier ones from the left; keep earlier cards on top.
    const options = { faceDown: isFaceDown, zIndex: dealerCards.length - i };

    // Add deal animation if this is a fresh deal
    if (state.animateDealing) {
      options.animate = 'deal-animation';
      options.order = i * 2 + 1;
    }
    // Reveal: flip the hole card, then slide in each card the dealer draws
    else if (state.animateDealerFlip && i === 0 && isAmerican && !isFaceDown) {
      options.animate = 'flip-animation';
    } else if (state.animateDealerFlip && i >= initialDealerCards) {
      options.animate = 'dealer-draw';
      options.drawIndex = i - initialDealerCards;
    }

    const cardEl = createCardElement(card, options);
    elements.dealerHand.appendChild(cardEl);
  }
}

function updateHandValues(gameState) {
  // Player value
  if (state.isSplit) {
    elements.playerValue.textContent = '';
  } else {
    const pv = gameState.playerHand;
    if (pv.cards.length === 0) {
      elements.playerValue.textContent = '';
      elements.playerValue.classList.remove('busted', 'blackjack');
    } else if (pv.busted) {
      elements.playerValue.textContent = `Bust · ${pv.value}`;
      elements.playerValue.classList.add('busted');
      elements.playerValue.classList.remove('blackjack');
    } else if (pv.blackjack) {
      elements.playerValue.textContent = 'Blackjack';
      elements.playerValue.classList.add('blackjack');
      elements.playerValue.classList.remove('busted');
    } else {
      const totals = pv;
      elements.playerValue.textContent = totals.soft ? `Soft ${pv.value}` : pv.value;
      elements.playerValue.classList.remove('busted', 'blackjack');
    }
  }

  // Dealer value
  const dv = gameState.dealerHand;
  const showAll = gameState.revealed;

  elements.dealerValue.classList.remove('busted', 'blackjack');
  if (dv.cards.length === 0) {
    elements.dealerValue.textContent = '';
  } else if (showAll) {
    if (dv.busted) {
      elements.dealerValue.textContent = `Bust · ${dv.value}`;
      elements.dealerValue.classList.add('busted');
    } else if (dv.blackjack) {
      elements.dealerValue.textContent = 'Blackjack';
      elements.dealerValue.classList.add('blackjack');
    } else {
      const totals = dv;
      elements.dealerValue.textContent = totals.soft ? `Soft ${dv.value}` : dv.value;
    }
  } else {
    elements.dealerValue.textContent = dealerShowsText(dv.visibleCards, dv.visibleValue);
  }
}

/** "Shows 10", or "Shows A" when the dealer's only visible card is an ace. */
function dealerShowsText(visibleCards = [], visibleValue) {
  if (!visibleValue) return '';
  if (visibleCards.length === 1 && visibleCards[0]?.meta?.rank === 'A') return 'Shows A';
  return `Shows ${visibleValue}`;
}

function getBettingBankroll() {
  return state.bankroll;
}

function updateBettingControls() {
  elements.betAmount.textContent = formatMoney(state.currentBet);
  updateWagerUI();

  const bankroll = state.bankroll;
  const isAutoStrategy = !!state.strategy;

  // Chip placement is a manual wager control. Automated strategies continue
  // to own the numeric wager and simply explain why the rack is unavailable.
  if (isAutoStrategy) {
    elements.wagerHelp.textContent = 'Auto-betting sets your bet. Chips are turned off.';
  }

  // A round requires the table minimum and must fit within available funds.
  elements.dealBtn.disabled = state.currentBet < state.minBet || state.currentBet + getSideBetTotal() > bankroll;
}

function getSideBetTotal() {
  return Object.values(state.sideBetChips).reduce(
    (total, stack) => total + stack.reduce((sum, chip) => sum + chip, 0), 0);
}

function updateWagerUI() {
  if (!elements.wagerStack) return;

  elements.betAmount.textContent = formatMoney(state.currentBet);
  if (state.phase === 'betting') {
    elements.betDisplay.textContent = formatMoney(state.currentBet);
  }
  elements.wagerStack.replaceChildren();
  if (state.betChips.length > 0) {
    // Show the most recent chips; the total is printed beside the stack.
    state.betChips.slice(-12).forEach((value) => {
      const chip = document.createElement('span');
      chip.className = 'stack-chip';
      chip.dataset.value = String(value);
      chip.textContent = `$${value.toLocaleString()}`;
      elements.wagerStack.appendChild(chip);
    });
    elements.wagerStack.setAttribute('aria-label',
      `${state.betChips.length} chip${state.betChips.length === 1 ? '' : 's'} in your bet`);
  } else {
    elements.wagerStack.textContent = state.strategy ? 'Auto bet' : 'No chips yet';
    elements.wagerStack.setAttribute('aria-label', 'No chips in your bet');
  }

  const isAutoStrategy = !!state.strategy;
  const bankroll = getBettingBankroll();
  elements.wagerChips.forEach((chip) => {
    const denomination = Number(chip.dataset.denomination);
    let targetMax = state.maxBet;
    let targetAmount = state.currentBet;
    if (state.selectedBetTarget !== 'main') {
      const config = SIDE_BET_CONFIG[state.selectedBetTarget];
      targetAmount = state.sideBetChips[state.selectedBetTarget].reduce((sum, chip) => sum + chip, 0);
      targetMax = state.selectedBetTarget === 'busterBlackjack'
        ? Math.min(config.max, state.currentBet)
        : config.max;
    }
    chip.disabled = isAutoStrategy ||
      (state.selectedBetTarget !== 'main' && state.currentBet < state.minBet) ||
      targetAmount + denomination > targetMax ||
      state.currentBet + getSideBetTotal() + denomination > bankroll;
    chip.title = chip.disabled && !isAutoStrategy
      ? 'Unavailable: exceeds the table limit or available bankroll'
      : '';
  });
  elements.undoChip.disabled = isAutoStrategy || state.betChips.length === 0;
  elements.clearBet.disabled = isAutoStrategy || state.betChips.length === 0;
  const mainSelected = state.selectedBetTarget === 'main';
  elements.mainBetTarget.setAttribute('aria-pressed', String(mainSelected));
  elements.mainBetTarget.classList.toggle('selected-target', mainSelected);
  elements.mainBetTarget.textContent = mainSelected ? 'Adding here' : 'Add chips here';
  elements.mainBetTarget.disabled = isAutoStrategy;
}

const DISABLED_ACTION_REASONS = {
  hit: 'Not available right now',
  stand: 'Not available right now',
  double: 'Only on your first two cards, with enough bankroll to match your bet',
  split: 'Only with a pair, and enough bankroll to match your bet',
  surrender: 'Only on your first two cards, before you take any other action'
};

/** Gives disabled action buttons a short reason (tooltip + description). */
function explainDisabledActions() {
  for (const [action, reason] of Object.entries(DISABLED_ACTION_REASONS)) {
    const button = elements[`${action}Btn`];
    if (!button) continue;
    if (button.disabled) {
      button.title = reason;
      button.setAttribute('aria-description', reason);
    } else {
      button.removeAttribute('title');
      button.removeAttribute('aria-description');
    }
  }
}

function updateSideBetUI() {
  const offeredIds = state.configuredSideBetIds;
  const sideBetRuntimeVisible = offeredIds.length > 0 &&
    (state.phase === 'betting');
  elements.sideBetsWrapper.classList.toggle('hidden', !sideBetRuntimeVisible);
  elements.sideBetsToggle.classList.toggle('hidden', !sideBetRuntimeVisible);
  if (elements.sideBetsOfferSummary) {
    elements.sideBetsOfferSummary.textContent = offeredIds.length > 0
      ? 'Pick a side bet with "Add chips here", then tap chips below. You need a main bet first.'
      : 'No side bets at this table.';
  }
  document.querySelectorAll('.side-bet').forEach((container) => {
    const target = container.querySelector('.side-bet-target');
    container.classList.toggle('hidden', !offeredIds.includes(target?.dataset.betKey));
  });

  const bankroll = getBettingBankroll();
  const totalSideBets = getSideBetTotal();
  const totalBets = state.currentBet + totalSideBets;

  for (const [key, config] of Object.entries(SIDE_BET_CONFIG)) {
    const stack = state.sideBetChips[key];
    const amount = stack.reduce((sum, chip) => sum + chip, 0);

    const container = document.querySelector(`.side-bet-target[data-bet-key="${key}"]`)?.closest('.side-bet');
    const stackEl = document.getElementById(config.stackId);
    const amountEl = document.getElementById(config.amountId);
    if (!container || !stackEl || !amountEl) continue;

    container.classList.toggle('active', stack.length > 0);
    container.classList.toggle('selected-target', state.selectedBetTarget === key);
    stackEl.replaceChildren();
    if (stack.length === 0) {
      stackEl.textContent = 'No chips placed';
    } else {
      stack.forEach((chip) => {
        const chipEl = document.createElement('span');
        chipEl.className = 'side-stack-chip';
        chipEl.dataset.value = String(chip);
        chipEl.textContent = `$${chip.toLocaleString()}`;
        stackEl.appendChild(chipEl);
      });
    }
    amountEl.textContent = `$${amount.toLocaleString()}`;
  }

  elements.sideBetTargets.forEach((target) => {
    const key = target.dataset.betKey;
    target.setAttribute('aria-pressed', String(state.selectedBetTarget === key));
    target.textContent = state.selectedBetTarget === key ? 'Adding here' : 'Add chips here';
    const config = SIDE_BET_CONFIG[key];
    if (!config) return;
    const current = state.sideBetChips[key].reduce((sum, chip) => sum + chip, 0);
    const effectiveMax = key === 'busterBlackjack'
      ? Math.min(config.max, state.currentBet)
      : config.max;
    target.disabled = !!state.strategy || state.currentBet < state.minBet || current >= effectiveMax;
    target.title = state.strategy
      ? 'Automated strategy controls the wager'
      : state.currentBet < state.minBet
      ? `Place at least $${state.minBet} on the main bet first`
      : current >= effectiveMax ? `This side bet is at its $${effectiveMax} limit` : '';
  });

  elements.sideBetUndos.forEach((button) => {
    button.disabled = state.sideBetChips[button.dataset.betKey]?.length === 0;
  });
  elements.sideBetClears.forEach((button) => {
    button.disabled = state.sideBetChips[button.dataset.betKey]?.length === 0;
  });

  elements.dealBtn.disabled = state.currentBet < state.minBet || totalBets > bankroll;
}

function updateCardCountDisplay(gameState) {
  if (!elements.cardCountDisplay) return;

  // Only show if card counting is explicitly enabled and count info is available
  const shouldShow = state.showCardCount === true && gameState && gameState.countInfo;

  if (shouldShow) {
    elements.cardCountDisplay.classList.remove('hidden');

    const { runningCount, trueCount } = gameState.countInfo;

    // Update values
    elements.runningCount.textContent = runningCount >= 0 ? `+${runningCount}` : runningCount;
    elements.trueCount.textContent = trueCount >= 0 ? `+${trueCount}` : trueCount;

    // Color-code based on favorability
    // Positive = good for player (green), Negative = good for house (red)
    const rcClass = runningCount > 0 ? 'positive' : runningCount < 0 ? 'negative' : 'neutral';
    const tcClass = trueCount > 0 ? 'positive' : trueCount < 0 ? 'negative' : 'neutral';

    elements.runningCount.className = `count-value ${rcClass}`;
    elements.trueCount.className = `count-value ${tcClass}`;
  } else {
    elements.cardCountDisplay.classList.add('hidden');
  }
}

function updateStatsDisplay() {
  if (!elements.statHandsPlayed) return;

  elements.statHandsPlayed.textContent = stats.handsPlayed;
  elements.statHandsWon.textContent = stats.handsWon;
  elements.statHandsLost.textContent = stats.handsLost;
  elements.statPushes.textContent = stats.handsPushed;
  elements.statWinRate.textContent = `${stats.getWinRate()}%`;
  elements.statBlackjacks.textContent = stats.blackjacks;
  elements.statDoubles.textContent = stats.doubles;
  elements.statSplits.textContent = stats.splits;

  const insuranceText = stats.insurancesTaken > 0
    ? `${stats.insurancesWon}/${stats.insurancesTaken} (${stats.getInsuranceWinRate()}%)`
    : '0';
  elements.statInsurances.textContent = insuranceText;

  elements.statSideBets.textContent = stats.sideBetsWon;
  elements.statTotalWagered.textContent = formatMoney(stats.totalWagered);
  elements.statTotalWon.textContent = formatMoney(stats.totalWon);
  elements.statTotalLost.textContent = formatMoney(stats.totalLost);

  const netProfit = stats.getNetProfit();
  elements.statNetProfit.textContent = formatSigned(netProfit);
  elements.statNetProfit.classList.toggle('profit', netProfit >= 0);
  elements.statNetProfit.classList.toggle('loss', netProfit < 0);

  elements.statBiggestWin.textContent = formatMoney(stats.biggestWin);
  elements.statBiggestLoss.textContent = formatMoney(stats.biggestLoss);
  elements.statMaxBankroll.textContent = formatMoney(stats.maxBankroll);
  elements.statMinBankroll.textContent = formatMoney(stats.minBankroll);
}

function showStatsModal() {
  updateStatsDisplay();
  openModal(elements.statsModal);
}

function hideStatsModal() {
  closeModal(elements.statsModal);
}

// ============================================================================
// Result Display
// ============================================================================

/**
 * Briefly emphasizes the result plaque. The board itself never shakes.
 */
function triggerScreenShake() {
  elements.resultBanner.classList.add('settled-emphasis');
  setTimeout(() => elements.resultBanner.classList.remove('settled-emphasis'), 900);
}

/**
 * Shows a floating amount (e.g. "+$30") that rises from a hand and fades.
 * type: 'win' | 'blackjack' | 'lose' | 'push'
 */
function showFloatingPopup(text, type = 'win', anchor = elements.playerSection) {
  if (!anchor || motionMode === 'off') return;
  const popup = document.createElement('div');
  popup.className = `floating-popup ${type}`;
  popup.setAttribute('aria-hidden', 'true');
  popup.textContent = text;
  anchor.appendChild(popup);
  setTimeout(() => popup.remove(), 1800);
}

const RESULT_COPY = {
  'agent-blackjack': { kind: 'blackjack', title: 'Blackjack!' },
  agent: { kind: 'win', title: 'You win' },
  dealer: { kind: 'lose', title: 'Dealer wins' },
  push: { kind: 'push', title: 'Push' },
  surrender: { kind: 'surrender', title: 'Surrendered' }
};

function showGameOver() {
  elements.gameOverMessage.textContent = 'Thanks for playing. Start a new table to keep going.';

  // Show summary stats
  const netProfit = stats.getNetProfit();
  const profitText = formatSigned(netProfit);

  const rows = [
    ['Hands played', stats.handsPlayed],
    ['Won · lost · pushed', `${stats.handsWon} · ${stats.handsLost} · ${stats.handsPushed}`],
    ['Win rate', `${stats.getWinRate()}%`],
    ['Blackjacks', stats.blackjacks],
    ['Total wagered', formatMoney(stats.totalWagered)],
    ['Net result', profitText]
  ];
  const list = document.createElement('dl');
  list.className = 'final-stats';
  for (const [label, value] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = String(value);
    list.append(dt, dd);
  }
  elements.finalStats.replaceChildren(list);
  openModal(elements.gameOverModal);
}

// ============================================================================
// Game Actions
// ============================================================================

function newHand() {
  if (state.bankroll < state.minBet) return showGameOver();
  state.menu = null;
  state.phase = 'betting';
  state.selectedBetTarget = 'main';
  state.splitCardCounts = [];
  resetSideBetStacks();
  updateSideBetsCount();
  const { strategy } = state;
  if (!strategy) {
    state.currentBet = Math.max(state.minBet, Math.min(state.currentBet, Math.floor(state.bankroll / 5) * 5));
    state.betChips = getChipStackForAmount(state.currentBet);
    elements.wagerHelp.textContent = 'Tap a chip to add it to your bet.';
    elements.message.textContent = 'Place your bet, then press Deal.';
  } else {
    const { minBet, maxBet, bankroll, lastResult } = state;
    const amount = strategy.getBetSize(null, { minBet, maxBet, bankroll }, lastResult && { result: lastResult });
    state.currentBet = Math.max(minBet, Math.floor(Math.min(amount, maxBet, bankroll) * 2) / 2);
    state.betChips = [];
    elements.message.textContent = `Auto-betting with ${strategy.name}.`;
  }
  elements.resultBanner.classList.add('hidden');
  setOutcome(elements.playerSection, null);
  render();
}

function showResult(view) {
  stats.record(view);
  const { bankroll, opening, hands } = view.me;
  const net = bankroll - opening;
  state.lastResult = hands.length === 1 ? hands[0].result : net > 0 ? 'agent' : net < 0 ? 'dealer' : 'push';
  const { kind, title } = RESULT_COPY[state.lastResult];
  const summary = hands.length > 1 ? hands.map((h, i) => `${i + 1}: ${formatSigned(h.returned - h.bet)}`).join(' · ') : '';
  setResultBanner(kind, hands.length > 1 ? 'Split hands' : title, net, summary);
  setOutcome(elements.playerSection, kind);
  flashBankrollDelta(net);
  triggerScreenShake();
  const anchor = gameMode === 'single' ? elements.playerSection : elements.playerSeats[view.seat];
  if (net) showFloatingPopup(formatSigned(net), net > 0 ? 'win' : 'lose', anchor);
  if (kind === 'blackjack') sounds.blackjack();
  else if (net > 0) sounds.win();
  else if (net < 0) sounds.lose();
  else sounds.push();
  elements.message.textContent = `${title}. Net result: ${formatSigned(net)}.`;
  if (bankroll < state.minBet) showGameOver();
}

async function advance(type) {
  if (state.busy) return;
  const dealing = type === 'deal';
  const choice = state.menu?.choices.find(c => c.move.type === type);
  if (dealing ? state.phase !== 'betting' || elements.dealBtn.disabled : !choice) return;
  state.busy = true;
  try {
    if (dealing) {
      const sideBets = Object.fromEntries(Object.entries(state.sideBetChips)
        .filter(([, chips]) => chips.length).map(([id, chips]) => [id, chips.reduce((a, b) => a + b, 0)]));
      state.menu = await state.table.deal(state.currentBet, sideBets);
      state.animateDealing = true;
      sounds.cardDeal();
    } else {
      const index = state.menu.view.me.current;
      state.menu = await state.table.play(state.menu.menuId, choice.index);
      if (type === 'hit' || type === 'double') {
        const cards = state.menu.view.me.hands[index].cards;
        state.lastHitCardId = `${cards.at(-1)}-${cards.length - 1}`;
      }
      if (['hit', 'double', 'split'].includes(type)) sounds.cardDeal();
    }
    while (true) {
      const { view } = state.menu;
      state.bankroll = view.me.bankroll;
      state.remaining = view.remaining;
      state.count = view.runningCount;
      state.trueCount = view.trueCount;
      state.phase = view.turn === view.seat || view.phase === 'finished' ? view.phase : 'waiting';
      state.animateDealerFlip = view.revealed;
      render();
      state.lastHitCardId = null;
      state.animateDealing = state.animateDealerFlip = false;
      if (state.phase === 'finished') return showResult(view);
      if (state.phase !== 'waiting') return;
      await delay(getAIPacingDelay(640));
      state.menu = await state.table.playBot();
    }
  } catch (error) {
    elements.message.textContent = error.message;
  } finally {
    state.busy = false;
  }
}

function addWagerChip(denomination) {
  if (state.strategy) return;

  const available = getBettingBankroll() - getSideBetTotal();
  const nextBet = state.currentBet + denomination;
  if (!CHIP_DENOMINATIONS.includes(denomination) ||
      nextBet > state.maxBet || nextBet > available) {
    elements.wagerHelp.textContent = nextBet > state.maxBet
      ? `That chip would go over the table maximum of ${formatMoney(state.maxBet)}.`
      : 'That chip would go over your bankroll.';
    return;
  }

  state.betChips.push(denomination);
  state.currentBet = nextBet;
  sounds.chipClick();
  elements.wagerHelp.textContent = `Added ${formatMoney(denomination)}. Your bet is ${formatMoney(nextBet)}.`;
  updateWagerUI();
  render();
}

function selectedTargetLabel(target = state.selectedBetTarget) {
  if (target === 'main') return 'Main bet';
  return SIDE_BET_CONFIG[target]?.label || 'side bet';
}

function selectDenomination(denomination) {
  state.selectedDenomination = denomination;
  elements.wagerChips.forEach((chip) => {
    chip.setAttribute('aria-pressed', String(Number(chip.dataset.denomination) === denomination));
  });
  placeSelectedChip();
}

function selectBetTarget(target) {
  if (target !== 'main' && !SIDE_BET_CONFIG[target]) return;
  state.selectedBetTarget = target;
  elements.wagerHelp.textContent = `Chips now go on ${selectedTargetLabel()}.`;
  updateWagerUI();
  updateSideBetUI();
}

function placeSelectedChip() {
  if (state.selectedBetTarget === 'main') {
    addWagerChip(state.selectedDenomination);
    return;
  }

  const key = state.selectedBetTarget;
  const config = SIDE_BET_CONFIG[key];
  if (!config) return;
  if (state.currentBet < state.minBet) {
    elements.wagerHelp.textContent = `Place at least $${state.minBet} on the main bet before placing side bets.`;
    return;
  }

  const stack = state.sideBetChips[key];
  const current = stack.reduce((sum, chip) => sum + chip, 0);
  const max = key === 'busterBlackjack'
    ? Math.min(config.max, state.currentBet)
    : config.max;
  const combined = state.currentBet + getSideBetTotal();
  const available = getBettingBankroll();
  if (current + state.selectedDenomination > max) {
    elements.wagerHelp.textContent = `${selectedTargetLabel()} takes up to ${formatMoney(max)}. Pick a smaller chip or clear it first.`;
    return;
  }
  if (combined + state.selectedDenomination > available) {
    elements.wagerHelp.textContent = 'That chip would exceed your available bankroll across the main bet and side bets.';
    return;
  }

  stack.push(state.selectedDenomination);
  elements.wagerHelp.textContent = `Added ${formatMoney(state.selectedDenomination)} to ${selectedTargetLabel()}. It now has ${formatMoney(current + state.selectedDenomination)}.`;
  updateSideBetUI();
  updateSideBetsCount();
  render();
}

function canReduceMainBetTo(nextBet) {
  const sideTotal = getSideBetTotal();
  if (sideTotal > 0 && nextBet < state.minBet) {
    return `Keep the main bet at least $${state.minBet} while side bets are placed.`;
  }
  const buster = state.sideBetChips.busterBlackjack.reduce((sum, chip) => sum + chip, 0);
  if (buster > Math.min(50, nextBet)) {
    return `Buster Blackjack must be no more than the main bet. Clear or undo that side bet first.`;
  }
  return '';
}

function undoLastWagerChip() {
  if (state.strategy || state.betChips.length === 0) return;
  const removed = state.betChips.pop();
  const nextBet = state.currentBet - removed;
  const restriction = canReduceMainBetTo(nextBet);
  if (restriction) {
    state.betChips.push(removed);
    elements.wagerHelp.textContent = restriction;
    return;
  }
  state.currentBet = nextBet;
  elements.wagerHelp.textContent = `Removed ${formatMoney(removed)}. Your bet is ${formatMoney(nextBet)}.`;
  updateWagerUI();
  render();
}

function clearWager() {
  if (state.strategy) return;
  const restriction = canReduceMainBetTo(0);
  if (restriction) {
    elements.wagerHelp.textContent = `${restriction} Clear side bets before clearing the main bet.`;
    return;
  }
  state.betChips = [];
  state.currentBet = 0;
  elements.wagerHelp.textContent = `Bet cleared. Add at least ${formatMoney(state.minBet)} in chips.`;
  updateWagerUI();
  render();
}

function undoSideBetChip(key) {
  const stack = state.sideBetChips[key];
  if (!stack || stack.length === 0) return;
  const removed = stack.pop();
  selectBetTarget(key);
  elements.wagerHelp.textContent = `Removed ${formatMoney(removed)} from ${selectedTargetLabel(key)}.`;
  updateSideBetUI();
  updateSideBetsCount();
  render();
}

function clearSideBet(key) {
  const stack = state.sideBetChips[key];
  if (!stack || stack.length === 0) return;
  state.sideBetChips[key] = [];
  selectBetTarget(key);
  elements.wagerHelp.textContent = `${selectedTargetLabel(key)} cleared.`;
  updateSideBetUI();
  updateSideBetsCount();
  render();
}

function switchToMultiplayerUI() {
  // Hide single-player section
  elements.playerSection.classList.add('hidden');
  elements.splitHandsContainer.classList.add('hidden');

  // Show the seats (a row on desktop, a compact grid on phones)
  elements.seatsContainer.classList.remove('hidden');
  document.body.classList.add('is-mp');
  elements.playerSeats.forEach((seat) => {
    setOutcome(seat, null);
    seat.querySelectorAll('.seat-hand').forEach((hand) => { hand.dataset.cardCount = '0'; });
  });

  // Hide unused seats
  const numPlayers = state.numPlayers;
  elements.playerSeats.forEach((seat, i) => {
    if (i < numPlayers) {
      seat.style.display = '';
    } else {
      seat.style.display = 'none';
    }
  });

  elements.betDisplay.textContent = formatMoney(state.currentBet);
}

function switchToSinglePlayerUI() {
  // Show single-player section
  elements.playerSection.classList.remove('hidden');

  // Hide multiplayer elements
  elements.seatsContainer.classList.add('hidden');
  elements.phaseBanner.classList.add('hidden');
  document.body.classList.remove('is-mp');
}

/** Shows the phase pill on the felt and announces it on the status line. */
function showPhaseBanner(text, message = text) {
  elements.phaseText.textContent = text;
  elements.phaseBanner.classList.remove('hidden');
  if (message) {
    elements.message.textContent = message;
    elements.message.classList.remove('important');
  }
}

function hidePhaseBanner() {
  elements.phaseBanner.classList.add('hidden');
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getAIPacingDelay(baseMs) {
  if (state.aiPacing === 'fast') return 0;
  if (state.aiPacing === 'relaxed') return Math.round(baseMs * 1.75);
  return baseMs;
}

function readTableLimits() {
  const min = Number(elements.minBetInput.value);
  const max = Number(elements.maxBetInput.value);
  const validAmount = (value) => Number.isInteger(value) && value > 0 && value % 5 === 0;
  let error = '';

  if (!validAmount(min) || !validAmount(max)) {
    error = 'Use whole dollars in steps of $5, like 5, 10, or 25.';
  } else if (max < min) {
    error = 'The maximum can\u2019t be lower than the minimum.';
  }

  const invalid = Boolean(error);
  elements.minBetInput.classList.toggle('input-invalid', invalid && !validAmount(min));
  elements.maxBetInput.classList.toggle('input-invalid', invalid && (!validAmount(max) || max < min));
  elements.minBetInput.setAttribute('aria-invalid', String(invalid && !validAmount(min)));
  elements.maxBetInput.setAttribute('aria-invalid', String(invalid && (!validAmount(max) || max < min)));
  elements.betLimitError.textContent = error;
  return invalid ? null : { min, max };
}

const SIDE_BET_PRESETS = {
  none: [],
  popular: ['perfectPairs', 'twentyOnePlus3'],
  all: Object.keys(SIDE_BET_CONFIG)
};

function getConfiguredSideBetIds() {
  if (!elements.sideBetPreset) return [];
  if (elements.sideBetPreset.value !== 'custom') {
    return [...(SIDE_BET_PRESETS[elements.sideBetPreset.value] || [])];
  }
  return [...elements.sideBetConfigChecks]
    .filter((check) => check.checked)
    .map((check) => check.dataset.configSideBet)
    .filter((id) => Object.hasOwn(SIDE_BET_CONFIG, id));
}

function updateSideBetConfigUI() {
  if (!elements.sideBetPreset || !elements.sideBetChooser || !elements.sideBetConfigSummary) return;
  const isCustom = elements.sideBetPreset.value === 'custom';
  elements.sideBetChooser.classList.toggle('hidden', !isCustom);
  const ids = getConfiguredSideBetIds();
  elements.sideBetConfigChecks.forEach((check) => {
    if (!isCustom) check.checked = ids.includes(check.dataset.configSideBet);
  });
  elements.sideBetConfigSummary.textContent = ids.length === 0
    ? 'No side bets configured.'
    : `Configured offers: ${ids.map((id) => SIDE_BET_CONFIG[id].label).join(', ')}.`;
}

// ============================================================================
// Event Listeners
// ============================================================================

function setupEventListeners() {
  // Start screen
  elements.startGame.addEventListener('click', async () => {
    const tableLimits = readTableLimits();
    if (!tableLimits) {
      // The limits live in a collapsed group; open it so the error is visible.
      if (elements.tableRulesGroup) elements.tableRulesGroup.open = true;
      (elements.minBetInput.getAttribute('aria-invalid') === 'true'
        ? elements.minBetInput
        : elements.maxBetInput).focus();
      return;
    }
    if (elements.startError) elements.startError.textContent = '';

    // Unlock audio on first user interaction (Chrome autoplay policy)
    sounds.unlock();

    state.initialBankroll = parseInt(getRadioValue('starting-bankroll', '1000'), 10);
    state.minBet = tableLimits.min;
    state.maxBet = tableLimits.max;
    if (state.minBet > state.initialBankroll || state.maxBet > 1e12) {
      elements.startError.textContent = 'Choose a minimum within your bankroll and a maximum of up to $1 trillion.';
      return;
    }
    state.configuredSideBetIds = getConfiguredSideBetIds();
    state.variant = elements.variantSelect.value;
    state.numDecks = parseInt(elements.numDecksSelect.value);
    state.strategy = bettingStrategy(elements.strategySelect.value);
    // Parse seed - null if empty, otherwise the number
    const seedValue = elements.seedInput.value.trim();
    state.seed = seedValue ? Number(seedValue) : null;
    if (state.seed !== null && (state.seed >>> 0) !== state.seed) {
      elements.startError.textContent = 'Choose a non-negative whole shuffle number up to 4294967295.';
      return;
    }
    // House rules
    state.dealerHitsSoft17 = elements.hitSoft17Check.checked;
    state.allowEarlySurrender = elements.allowEarlySurrenderCheck.checked;
    state.allowLateSurrender = elements.allowLateSurrenderCheck.checked;
    state.resplitAces = elements.resplitAcesCheck.checked;
    applyMotionMode(elements.motionEffects?.value || motionMode);
    state.aiPacing = elements.aiPacing?.value || 'standard';

    // Tools
    state.showCardCount = elements.showCardCountCheck ? elements.showCardCountCheck.checked === true : false;
    state.countingSystem = elements.countingSystemSelect ? elements.countingSystemSelect.value : 'hilo';

    updateFeltPrint();
    modalState.delete(elements.startScreen);
    elements.startScreen.classList.add('hidden');
    displayedBankroll = null;

    gameMode = getRadioValue('game-mode', 'single');
    state.numPlayers = gameMode === 'single' ? 1 : Number(getRadioValue('num-players', '4'));
    const position = state.seed ?? crypto.getRandomValues(new Uint32Array(1))[0];
    state.humanPlayerIndex = position % state.numPlayers;
    state.names = Array.from({ length: state.numPlayers }, (_, i) => i === state.humanPlayerIndex ? 'You' : `Player ${i + 1}`);
    if (gameMode === 'single') switchToSinglePlayerUI();
    else switchToMultiplayerUI();
    await state.table?.close();
    state.table = openTable({
      names: state.names, human: 'You', seed: state.seed, bankroll: state.initialBankroll,
      rules: {
        numDecks: state.numDecks, variant: state.variant, minBet: state.minBet, maxBet: state.maxBet,
        dealerHitsSoft17: state.dealerHitsSoft17, allowEarlySurrender: state.allowEarlySurrender,
        allowLateSurrender: state.allowLateSurrender, resplitAces: state.resplitAces,
        offeredSideBets: state.configuredSideBetIds, countingSystem: state.countingSystem,
        burn: true, interleaved: gameMode === 'multiplayer',
      },
    });
    state.bankroll = state.initialBankroll;
    state.remaining = state.numDecks * 52;
    state.trueCount = state.count = 0;
    state.currentBet = state.minBet;
    state.lastResult = null;
    stats.startSession(state.bankroll);
    elements.betLimits.textContent = `Table ${formatMoney(state.minBet)}–${formatMoney(state.maxBet)}`;
    newHand();
    requestAnimationFrame(() => elements.dealBtn.focus({ preventScroll: true }));
  });

  // Game mode toggle - show/hide multiplayer options
  elements.gameModeRadios.forEach((radio) => {
    radio.addEventListener('change', () => {
      elements.multiplayerOptions?.classList.toggle('hidden', getRadioValue('game-mode', 'single') !== 'multiplayer');
    });
  });

  // Show/hide counting system selector based on checkbox
  elements.showCardCountCheck.addEventListener('change', (e) => {
    if (elements.countingSystemRow) {
      elements.countingSystemRow.style.display = e.target.checked ? 'flex' : 'none';
    }
  });

  elements.showRules.addEventListener('click', () => {
    openModal(elements.rulesModal);
  });
  elements.rulesBtn?.addEventListener('click', () => {
    openModal(elements.rulesModal);
  });

  elements.closeRules.addEventListener('click', () => {
    closeModal(elements.rulesModal);
  });

  elements.motionEffects?.addEventListener('change', (event) => {
    applyMotionMode(event.target.value);
  });

  [elements.minBetInput, elements.maxBetInput].forEach((input) => {
    input.addEventListener('input', readTableLimits);
    input.addEventListener('change', readTableLimits);
  });
  if (elements.sideBetPreset) {
    elements.sideBetPreset.addEventListener('change', updateSideBetConfigUI);
    elements.sideBetConfigChecks.forEach((check) => {
      check.addEventListener('change', () => {
        elements.sideBetPreset.value = 'custom';
        updateSideBetConfigUI();
      });
    });
  }

  // Sound toggle
  elements.soundBtn.addEventListener('click', () => {
    const enabled = sounds.toggle();
    elements.soundBtn.setAttribute('aria-pressed', String(enabled));
    elements.soundBtn.title = enabled ? 'Sound is on' : 'Sound is off';
    if (enabled) {
      sounds.buttonClick();
    }
  });

  // Stats modal
  elements.statsBtn.addEventListener('click', showStatsModal);
  elements.closeStats.addEventListener('click', hideStatsModal);

  // Shared denomination rack and explicit betting targets.
  elements.wagerChips.forEach((chip) => {
    chip.addEventListener('click', () => selectDenomination(Number(chip.dataset.denomination)));
  });
  elements.mainBetTarget.addEventListener('click', () => selectBetTarget('main'));
  elements.undoChip.addEventListener('click', undoLastWagerChip);
  elements.clearBet.addEventListener('click', clearWager);
  elements.sideBetTargets.forEach((target) => {
    target.addEventListener('click', () => selectBetTarget(target.dataset.betKey));
  });
  elements.sideBetUndos.forEach((button) => {
    button.addEventListener('click', () => undoSideBetChip(button.dataset.betKey));
  });
  elements.sideBetClears.forEach((button) => {
    button.addEventListener('click', () => clearSideBet(button.dataset.betKey));
  });
  // Side bets toggle for mobile
  elements.sideBetsToggle.addEventListener('click', () => {
    const wrapper = elements.sideBetsWrapper;
    const toggle = elements.sideBetsToggle;
    const isExpanded = wrapper.classList.contains('expanded');

    if (isExpanded) {
      wrapper.classList.remove('expanded');
      toggle.classList.remove('expanded');
      toggle.setAttribute('aria-expanded', 'false');
      elements.bettingControls.classList.remove('side-bets-open');
      // With the panel closed, chips should go back to the main bet.
      if (state.selectedBetTarget !== 'main') selectBetTarget('main');
    } else {
      wrapper.classList.add('expanded');
      toggle.classList.add('expanded');
      toggle.setAttribute('aria-expanded', 'true');
      elements.bettingControls.classList.add('side-bets-open');
    }
  });

  for (const action of ['deal', 'hit', 'stand', 'double', 'split', 'surrender']) {
    elements[`${action}Btn`].addEventListener('click', () => advance(action));
  }
  elements.insuranceYes.addEventListener('click', () => advance('insurance'));
  elements.insuranceNo.addEventListener('click', () => advance('decline'));
  elements.earlySurrenderYes.addEventListener('click', () => advance('surrender'));
  elements.earlySurrenderNo.addEventListener('click', () => advance('decline'));
  elements.newHandBtn.addEventListener('click', newHand);

  // Game over
  elements.restartGame.addEventListener('click', () => {
    closeModal(elements.gameOverModal);
    openModal(elements.startScreen, elements.restartGame);
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    trapModalFocus(e);
    if (e.key === 'Escape') {
      if (!elements.rulesModal.classList.contains('hidden')) {
        closeModal(elements.rulesModal);
        return;
      }
      if (!elements.statsModal.classList.contains('hidden')) {
        closeModal(elements.statsModal);
        return;
      }
    }

    if (isAnyModalOpen()) return;
    // Leave browser shortcuts (Cmd/Ctrl+R, etc.) alone.
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = e.target instanceof HTMLElement ? e.target.tagName : '';
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;

    const key = e.key.toLowerCase();
    // Enter/Space on a focused button or link activates that control instead.
    if ((key === 'enter' || key === ' ') && ['BUTTON', 'A', 'SUMMARY'].includes(tag)) return;
    if (e.repeat || state.busy) return;
    const commands = {
      betting: { enter: 'deal', ' ': 'deal', d: 'deal' },
      play: { h: 'hit', s: 'stand', d: 'double', p: 'split', r: 'surrender' },
      early: { y: 'surrender', n: 'decline' }, insurance: { y: 'insurance', n: 'decline' },
      finished: { n: 'new', enter: 'new', ' ': 'new' },
    };
    const action = commands[state.phase]?.[key];
    if (!action) return;
    e.preventDefault();
    if (action === 'new') newHand();
    else advance(action);
  });

}

// ============================================================================
// Initialization
// ============================================================================

function init() {
  setupEventListeners();
  updateSideBetConfigUI();

  // Show start screen
  elements.startScreen.classList.remove('hidden');
  if (elements.motionEffects) {
    elements.motionEffects.value = motionMode;
  }
  requestAnimationFrame(() => focusFirstInModal(elements.startScreen));
}

// Start the app
init();

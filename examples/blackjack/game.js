/**
 * Blackjack game implementation using the HyperToken engine.
 *
 * Blackjack owns its mutable state in `doc.blackjack`.  Engine agents remain
 * identity records only: Engine._agents is a detached snapshot and is never a
 * mutation surface for this game.
 */

import { parseTokenSetObject } from '../../core/loaders/tokenSetLoader.js';
import { Stack } from '../../core/Stack.js';
import { Engine } from '../../engine/Engine.js';
import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  getBestHandValue,
  isBusted,
  isBlackjack,
  formatHand,
  determineWinner,
  canDoubleDown,
  canSplit,
  canTakeInsurance,
} from './blackjack-utils.js';
import { SideBetManager } from './side-bets.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const clone = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

function defaultLifecycle(allowEarlySurrender) {
  return {
    dealerTurn: false,
    gameOver: false,
    agentStood: false,
    result: null,
    insuranceOffered: false,
    insuranceTaken: false,
    surrendered: false,
    earlySurrenderOffered: allowEarlySurrender,
    hasSplit: false,
    currentSplitHand: 0,
    splitHandsCount: 0,
    splitHandZones: [],
    splitHandStates: [],
    splitResults: [],
  };
}

function defaultResources(bankroll) {
  return {
    bankroll,
    currentBet: 0,
    insuranceBet: 0,
    perfectPairsBet: 0,
    twentyOnePlus3Bet: 0,
    royalMatchBet: 0,
    superSevensBet: 0,
    splitHandBets: [],
  };
}

/** Single-player Blackjack facade. */
export class BlackjackGame {
  constructor({
    numStacks = 6,
    seed = null,
    initialBankroll = null,
    minBet = 5,
    maxBet = 500,
    variant = 'american',
    allowEarlySurrender = false,
    allowLateSurrender = false,
  } = {}) {
    this.engine = new Engine();
    this.variant = variant;
    this.allowEarlySurrender = allowEarlySurrender;
    this.allowLateSurrender = allowLateSurrender;
    this.hasBetting = initialBankroll !== null;
    this.initialBankroll = initialBankroll ?? 1000;
    this.minBet = minBet;
    this.maxBet = maxBet;
    this.sideBetManager = new SideBetManager();
    this._lifecycle = defaultLifecycle(allowEarlySurrender);
    this.debug = false;

    this._ready = this._initialize({ numStacks, seed });

    this.engine.on('state:updated', (event) => {
      const source = event?.payload?.source ?? event?.source;
      // A peer id, merge source, load source, etc. all mean that the local
      // facade must reload. Only an explicitly local change is ignored.
      if (source !== undefined && source !== 'local') {
        void this.loadFromChronicle();
      }
    });
  }

  async _initialize({ numStacks, seed }) {
    const possiblePaths = [
      join(__dirname, 'token-sets', 'standard-deck.json'),
      join(__dirname, '..', '..', 'examples', 'blackjack', 'token-sets', 'standard-deck.json'),
    ];
    const deckPath = possiblePaths.find((path) => existsSync(path));
    let allTokens = [];
    if (deckPath) {
      const stackData = JSON.parse(readFileSync(deckPath, 'utf8'));
      const baseTokens = parseTokenSetObject(stackData).tokens;
      for (let i = 0; i < numStacks; i++) {
        allTokens.push(...baseTokens.map((token) => ({ ...token, id: `${token.id}-${i}` })));
      }
    }

    this.engine.stack = new Stack(this.engine.session, allTokens, { seed, autoInit: true });
    if (seed !== null) this.engine.stack.shuffle(seed);

    for (const zone of ['agent-hand', 'dealer-hand']) {
      if (!this.engine.space.zones.includes(zone)) this.engine.space.createZone(zone);
    }

    await this.engine.dispatch('agent:create', { name: 'Player' });
    await this.engine.dispatch('game:setState', {
      key: 'blackjack',
      patches: [
        { path: ['lifecycle'], value: this._lifecycle },
        { path: ['agents', 'Player', 'resources'], value: defaultResources(this.initialBankroll) },
        { path: ['agents', 'Player', 'handZone'], value: 'agent-hand' },
      ],
    });
    this.loadFromChronicle();
  }

  /** Read-only, detached Blackjack agent snapshots. */
  getAgents() {
    const state = clone(this.engine.session.state) ?? {};
    const identities = state.agents ?? {};
    const blackjackAgents = state.blackjack?.agents ?? {};
    return Object.entries(identities).map(([name, identity]) => ({
      ...clone(identity),
      name,
      ...(clone(blackjackAgents[name]) ?? {}),
      resources: clone(blackjackAgents[name]?.resources ?? {}),
    }));
  }

  getAgent(name = 'Player') {
    return this.getAgents().find((agent) => agent.name === name) ?? null;
  }

  getActiveAgent() {
    return this.getAgent('Player');
  }

  get gameState() {
    return clone(this._lifecycle);
  }

  loadFromChronicle() {
    const state = clone(this.engine.session.state) ?? {};
    if (state.blackjack?.lifecycle) this._lifecycle = state.blackjack.lifecycle;
    const resources = state.blackjack?.agents?.Player?.resources;
    if (resources) {
      if (resources.perfectPairsBet !== undefined) this.sideBetManager.perfectPairsBet = resources.perfectPairsBet;
      if (resources.twentyOnePlus3Bet !== undefined) this.sideBetManager.twentyOnePlus3Bet = resources.twentyOnePlus3Bet;
      if (resources.royalMatchBet !== undefined) this.sideBetManager.royalMatchBet = resources.royalMatchBet;
      if (resources.superSevensBet !== undefined) this.sideBetManager.superSevensBet = resources.superSevensBet;
    }
  }

  /** Commit only the lifecycle/resource fields changed by one game operation. */
  async _commit(lifecycleFields = {}, resourceChanges = []) {
    const patches = Object.entries(lifecycleFields)
      .filter(([, value]) => value !== undefined)
      .map(([field, value]) => ({ path: ['lifecycle', field], value: clone(value) }));
    for (const change of resourceChanges) {
      for (const [field, value] of Object.entries(change.fields ?? {})) {
        if (value !== undefined) {
          patches.push({ path: ['agents', change.name, 'resources', field], value: clone(value) });
        }
      }
    }
    if (patches.length === 0) return;
    await this.engine.dispatch('game:setState', { key: 'blackjack', patches });
    this.loadFromChronicle();
  }

  async syncToChronicle() {
    await this._ready;
    const agent = this.getAgent();
    if (!agent) return;
    await this._commit(
      this._lifecycle,
      [{ name: agent.name, fields: agent.resources }],
    );
  }

  async setBet(amountOrName, maybeAmount) {
    await this._ready;
    const name = typeof amountOrName === 'string'
      ? amountOrName
      : typeof maybeAmount === 'string' ? maybeAmount : 'Player';
    const amount = typeof amountOrName === 'string' ? maybeAmount : amountOrName;
    const agent = this.getAgent(name);
    if (!agent) throw new Error(`Agent "${name}" not found`);
    if (!Number.isFinite(amount) || amount < 0) throw new Error('Invalid bet amount');
    if (amount !== 0 && (amount < this.minBet || amount > this.maxBet)) {
      throw new Error(`Bet must be between ${this.minBet} and ${this.maxBet}`);
    }
    if (amount > (agent.resources.bankroll ?? 0)) throw new Error('Insufficient funds');
    await this._commit({}, [{ name, fields: { currentBet: amount } }]);
    return this.getAgent(name);
  }

  async deal() {
    await this._ready;
    this.engine.space.collectAllInto(this.engine.stack);
    const lifecycle = defaultLifecycle(this.allowEarlySurrender);
    const agent = this.getAgent();
    const resources = agent?.resources ?? defaultResources(this.initialBankroll);
    const resourceFields = {};
    if (resources.currentBet > 0 && this.hasBetting) {
      resourceFields.bankroll = resources.bankroll - resources.currentBet;
    }
    if ((resources.insuranceBet ?? 0) !== 0) resourceFields.insuranceBet = 0;

    for (let i = 0; i < 2; i++) {
      const card = this.engine.stack.draw();
      if (card) this.engine.space.place('agent-hand', card, { faceUp: true });
    }
    if (this.variant === 'european') {
      const card = this.engine.stack.draw();
      if (card) this.engine.space.place('dealer-hand', card, { faceUp: true });
    } else {
      const hidden = this.engine.stack.draw();
      const visible = this.engine.stack.draw();
      if (hidden) this.engine.space.place('dealer-hand', hidden, { faceUp: false });
      if (visible) this.engine.space.place('dealer-hand', visible, { faceUp: true });
    }

    const playerCards = this._agentCards();
    const dealerCards = this._dealerCards();
    const dealerUpCard = this.variant === 'american' ? dealerCards[1] : dealerCards[0];
    const dealerShowsNaturalCard = this.variant === 'american' &&
      ['A', '10', 'J', 'Q', 'K'].includes(dealerUpCard?.meta?.rank);
    const dealerNatural = dealerShowsNaturalCard && isBlackjack(dealerCards);
    const dealerShowsAce = dealerUpCard?.meta?.rank === 'A';

    // Initial naturals settle before any player action.  A player blackjack
    // does not start the dealer drawing loop; only a dealer natural is
    // compared against it (as a push).  An Ace up card retains the existing
    // insurance decision flow and is peeked when that flow resolves.
    if ((dealerNatural && !dealerShowsAce) || (isBlackjack(playerCards) && !dealerShowsAce)) {
      if (dealerNatural) this._revealDealer();
      lifecycle.gameOver = true;
      lifecycle.result = determineWinner(playerCards, this._dealerCards());
      lifecycle.dealerTurn = false;
      const terminal = this._terminalResourceFields(
        lifecycle.result,
        { ...resources, ...resourceFields },
        this._dealerCards(),
      );
      await this._commit(lifecycle, [{ name: 'Player', fields: { ...resourceFields, ...terminal } }]);
      return this.getGameState();
    }

    await this._commit(lifecycle, [{ name: 'Player', fields: resourceFields }]);
    return this.getGameState();
  }

  _agentCards(zone = 'agent-hand') {
    return this.engine.space.zone(zone).map((placement) => placement.tokenSnapshot);
  }

  _dealerCards() {
    return this._agentCards('dealer-hand');
  }

  /** Calculate the terminal bankroll/resource writes for one main hand. */
  _terminalResourceFields(result, resources, dealerCards = this._dealerCards()) {
    const fields = {
      currentBet: 0,
    };
    let bankroll = resources.bankroll;
    const bet = resources.currentBet ?? 0;
    if (this.hasBetting) {
      if (result === 'agent-blackjack') bankroll += bet * 2.5;
      else if (result === 'agent') bankroll += bet * 2;
      else if (result === 'push') bankroll += bet;

      const insuranceBet = resources.insuranceBet ?? 0;
      if (insuranceBet > 0 && isBlackjack(dealerCards)) bankroll += insuranceBet * 3;
      fields.bankroll = bankroll;
    }
    if ((resources.insuranceBet ?? 0) !== 0) fields.insuranceBet = 0;
    return fields;
  }

  async hit() {
    await this._ready;
    if (this._lifecycle.gameOver) throw new Error('Game is over. Start a new round.');
    if (this._lifecycle.agentStood) throw new Error('Agent has already stood.');
    const lifecycle = clone(this._lifecycle);
    lifecycle.earlySurrenderOffered = false;
    const card = this.engine.stack.draw();
    if (card) this.engine.space.place('agent-hand', card, { faceUp: true });
    const cards = this._agentCards();
    const fields = { earlySurrenderOffered: false };
    if (isBusted(cards)) {
      lifecycle.gameOver = true;
      lifecycle.result = 'dealer';
      lifecycle.dealerTurn = false;
      fields.gameOver = true;
      fields.result = 'dealer';
      fields.dealerTurn = false;
      const terminal = this._terminalResourceFields(lifecycle.result, this.getAgent().resources);
      await this._commit(fields, [{ name: 'Player', fields: terminal }]);
      return this.getGameState();
    }
    await this._commit(fields);
    return this.getGameState();
  }

  _revealDealer() {
    if (this.variant === 'european') {
      const card = this.engine.stack.draw();
      if (card) this.engine.space.place('dealer-hand', card, { faceUp: true });
      return;
    }
    const dealerHand = this.engine.space.zone('dealer-hand');
    if (dealerHand[0] && !dealerHand[0].faceUp) this.engine.space.flip('dealer-hand', dealerHand[0].id, true);
  }

  _playDealerHand(lifecycle, agentZone = 'agent-hand') {
    this._revealDealer();
    let dealerCards = this._dealerCards();

    // A natural player hand is already resolved against a non-natural dealer
    // and must not cause an unnecessary dealer draw.  Dealer blackjack still
    // reaches determineWinner for the normal push comparison.
    if (agentZone === 'agent-hand' && isBlackjack(this._agentCards(agentZone)) && !isBlackjack(dealerCards)) {
      lifecycle.dealerTurn = false;
      lifecycle.gameOver = true;
      lifecycle.result = determineWinner(this._agentCards(agentZone), dealerCards);
      return;
    }

    let dealerValue = getBestHandValue(dealerCards);
    while (dealerValue < 17) {
      const card = this.engine.stack.draw();
      if (!card) break;
      this.engine.space.place('dealer-hand', card, { faceUp: true });
      dealerCards = this._dealerCards();
      dealerValue = getBestHandValue(dealerCards);
    }
    lifecycle.dealerTurn = false;
    lifecycle.gameOver = true;
    lifecycle.result = determineWinner(this._agentCards(agentZone), dealerCards);
  }

  async stand() {
    await this._ready;
    if (this._lifecycle.gameOver) throw new Error('Game is over. Start a new round.');
    if (this._lifecycle.agentStood) throw new Error('Agent has already stood.');
    const lifecycle = clone(this._lifecycle);
    lifecycle.earlySurrenderOffered = false;
    lifecycle.agentStood = true;
    lifecycle.dealerTurn = true;
    this._playDealerHand(lifecycle);
    const resourceFields = this._terminalResourceFields(lifecycle.result, this.getAgent().resources);
    await this._commit({
      earlySurrenderOffered: lifecycle.earlySurrenderOffered,
      agentStood: lifecycle.agentStood,
      dealerTurn: lifecycle.dealerTurn,
      gameOver: lifecycle.gameOver,
      result: lifecycle.result,
      insuranceTaken: false,
      insuranceOffered: false,
    }, [{ name: 'Player', fields: resourceFields }]);
    return this.getGameState();
  }

  async doubleDown() {
    await this._ready;
    if (this._lifecycle.gameOver) throw new Error('Game is over. Start a new round.');
    if (this._lifecycle.agentStood) throw new Error('Agent has already stood.');
    const cards = this._agentCards();
    if (!canDoubleDown(cards)) throw new Error('Cannot double down - must have exactly 2 cards.');
    const agent = this.getAgent();
    const resources = agent.resources;
    const resourceFields = {};
    if (this.hasBetting && resources.currentBet > 0) {
      if (resources.bankroll < resources.currentBet) throw new Error('Insufficient funds to double down.');
      resourceFields.bankroll = resources.bankroll - resources.currentBet;
      resourceFields.currentBet = resources.currentBet * 2;
    }
    const lifecycle = clone(this._lifecycle);
    lifecycle.earlySurrenderOffered = false;
    lifecycle.agentStood = true;
    lifecycle.dealerTurn = true;
    const card = this.engine.stack.draw();
    if (card) this.engine.space.place('agent-hand', card, { faceUp: true });
    if (isBusted(this._agentCards())) {
      lifecycle.gameOver = true;
      lifecycle.result = 'dealer';
      lifecycle.dealerTurn = false;
    } else {
      this._playDealerHand(lifecycle);
    }
    const terminal = this._terminalResourceFields(lifecycle.result, { ...resources, ...resourceFields });
    await this._commit({
      earlySurrenderOffered: lifecycle.earlySurrenderOffered,
      agentStood: lifecycle.agentStood,
      dealerTurn: lifecycle.dealerTurn,
      gameOver: lifecycle.gameOver,
      result: lifecycle.result,
      insuranceTaken: false,
      insuranceOffered: false,
    }, [{ name: 'Player', fields: { ...resourceFields, ...terminal } }]);
    return this.getGameState();
  }

  async takeInsurance(amount = null) {
    await this._ready;
    if (this.variant === 'european') throw new Error('Insurance not available in European blackjack variant.');
    if (!canTakeInsurance(this._dealerCards())) throw new Error('Insurance not available - dealer must show an Ace.');
    if (this._lifecycle.insuranceTaken) throw new Error('Insurance already taken.');
    const agent = this.getAgent();
    const insuranceAmount = amount !== null ? amount : agent.resources.currentBet / 2;
    if (insuranceAmount > agent.resources.currentBet / 2) throw new Error('Insurance bet cannot exceed half of original bet');
    if (insuranceAmount > agent.resources.bankroll) throw new Error(`Insufficient funds for insurance. Bankroll: ${agent.resources.bankroll}`);
    const lifecycle = clone(this._lifecycle);
    lifecycle.earlySurrenderOffered = false;
    lifecycle.insuranceTaken = true;
    lifecycle.insuranceOffered = true;
    await this._commit({
      earlySurrenderOffered: false,
      insuranceTaken: true,
      insuranceOffered: true,
    }, [{ name: 'Player', fields: {
      bankroll: agent.resources.bankroll - insuranceAmount,
      insuranceBet: insuranceAmount,
    } }]);
    return this.getGameState();
  }

  async resolveInsurance() {
    await this._ready;
    const agent = this.getAgent();
    const insuranceBet = agent.resources.insuranceBet ?? 0;
    if (!insuranceBet) return this.getGameState();
    const dealerCards = this._dealerCards();
    if (isBlackjack(dealerCards)) {
      const dealerHand = this.engine.space.zone('dealer-hand');
      if (dealerHand[0] && !dealerHand[0].faceUp) this.engine.space.flip('dealer-hand', dealerHand[0].id, true);
      const lifecycle = clone(this._lifecycle);
      lifecycle.dealerTurn = false;
      lifecycle.gameOver = true;
      lifecycle.result = determineWinner(this._agentCards(), dealerCards);
      await this._commit({
        dealerTurn: false,
        gameOver: true,
        result: lifecycle.result,
        insuranceTaken: false,
        insuranceOffered: false,
      }, [{ name: 'Player', fields: this._terminalResourceFields(lifecycle.result, agent.resources, dealerCards) }]);
      return this.getGameState();
    }
    await this._commit({}, [{ name: 'Player', fields: { insuranceBet: 0 } }]);
    return this.getGameState();
  }

  async earlySurrender() {
    await this._ready;
    if (!this.allowEarlySurrender || !this._lifecycle.earlySurrenderOffered) {
      throw new Error('Early surrender is no longer available.');
    }
    if (this._lifecycle.gameOver) throw new Error('Game is over. Start a new round.');
    if (this._agentCards().length !== 2) throw new Error('Can only surrender with initial 2-card hand.');
    const agent = this.getAgent();
    const refund = this.hasBetting ? agent.resources.currentBet / 2 : 0;
    const terminal = {
      ...this._terminalResourceFields('surrender', agent.resources),
      ...(refund ? { bankroll: agent.resources.bankroll + refund } : {}),
    };
    await this._commit({
      surrendered: true,
      gameOver: true,
      result: 'surrender',
      earlySurrenderOffered: false,
      insuranceTaken: false,
      insuranceOffered: false,
    }, [{ name: 'Player', fields: terminal }]);
    return this.getGameState();
  }

  async surrender() {
    await this._ready;
    if (!this.allowLateSurrender && !this.allowEarlySurrender) throw new Error('Surrender is not allowed in this game.');
    if (this._lifecycle.earlySurrenderOffered && this.allowEarlySurrender) return this.earlySurrender();
    if (this._lifecycle.gameOver || this._lifecycle.agentStood) throw new Error('Cannot surrender now.');
    if (!this.allowLateSurrender) throw new Error('Late surrender is not allowed.');
    if (this._agentCards().length !== 2) throw new Error('Can only surrender with initial 2-card hand.');
    const agent = this.getAgent();
    const refund = this.hasBetting ? agent.resources.currentBet / 2 : 0;
    const terminal = {
      ...this._terminalResourceFields('surrender', agent.resources),
      ...(refund ? { bankroll: agent.resources.bankroll + refund } : {}),
    };
    await this._commit({ surrendered: true, gameOver: true, result: 'surrender', insuranceTaken: false, insuranceOffered: false },
      [{ name: 'Player', fields: terminal }]);
    return this.getGameState();
  }

  async split() {
    await this._ready;
    if (this._lifecycle.gameOver || this._lifecycle.agentStood) throw new Error('Cannot split now.');
    const cards = this._agentCards();
    if (!canSplit(cards)) throw new Error('Cannot split - must have exactly 2 cards of the same rank.');
    const agent = this.getAgent();
    if (this.hasBetting && agent.resources.bankroll < agent.resources.currentBet) throw new Error('Insufficient funds to split.');
    const splitZone = 'agent-hand-split';
    if (!this.engine.space.zones.includes(splitZone)) this.engine.space.createZone(splitZone);
    const placements = this.engine.space.zone('agent-hand');
    if (placements[1]) this.engine.space.move('agent-hand', splitZone, placements[1].id);
    const card1 = this.engine.stack.draw();
    const card2 = this.engine.stack.draw();
    if (card1) this.engine.space.place('agent-hand', card1, { faceUp: true });
    if (card2) this.engine.space.place(splitZone, card2, { faceUp: true });
    const lifecycle = clone(this._lifecycle);
    lifecycle.earlySurrenderOffered = false;
    lifecycle.hasSplit = true;
    lifecycle.currentSplitHand = 0;
    lifecycle.splitHandsCount = 2;
    lifecycle.splitHandZones = ['agent-hand', splitZone];
    lifecycle.splitHandStates = [{ stood: false, busted: false }, { stood: false, busted: false }];
    lifecycle.splitResults = [];
    const resourceFields = {
      splitHandBets: [agent.resources.currentBet, agent.resources.currentBet],
    };
    if (this.hasBetting) resourceFields.bankroll = agent.resources.bankroll - agent.resources.currentBet;
    await this._commit({
      earlySurrenderOffered: false,
      hasSplit: true,
      currentSplitHand: 0,
      splitHandsCount: 2,
      splitHandZones: lifecycle.splitHandZones,
      splitHandStates: lifecycle.splitHandStates,
      splitResults: [],
    }, [{ name: 'Player', fields: resourceFields }]);
    return this.getSplitGameState();
  }

  async reSplit(handIndex = 0) {
    await this._ready;
    if (!this._lifecycle.hasSplit || this._lifecycle.splitHandsCount >= 4) throw new Error('Cannot re-split this game.');
    const zone = this._lifecycle.splitHandZones[handIndex];
    const cards = this._agentCards(zone);
    if (!canSplit(cards)) throw new Error('Cannot re-split - hand must have exactly 2 cards of the same rank.');
    const agent = this.getAgent();
    if (this.hasBetting && agent.resources.bankroll < agent.resources.currentBet) throw new Error('Insufficient funds to re-split.');
    const newZone = `agent-hand-split-${this._lifecycle.splitHandsCount}`;
    if (!this.engine.space.zones.includes(newZone)) this.engine.space.createZone(newZone);
    const placements = this.engine.space.zone(zone);
    if (placements[1]) this.engine.space.move(zone, newZone, placements[1].id);
    const card1 = this.engine.stack.draw();
    const card2 = this.engine.stack.draw();
    if (card1) this.engine.space.place(zone, card1, { faceUp: true });
    if (card2) this.engine.space.place(newZone, card2, { faceUp: true });
    const lifecycle = clone(this._lifecycle);
    lifecycle.splitHandZones = [...lifecycle.splitHandZones, newZone];
    lifecycle.splitHandStates = [...lifecycle.splitHandStates, { stood: false, busted: false }];
    lifecycle.splitHandsCount += 1;
    const bets = [...(agent.resources.splitHandBets ?? [])];
    bets.push(agent.resources.currentBet);
    const fields = { splitHandBets: bets };
    if (this.hasBetting) fields.bankroll = agent.resources.bankroll - agent.resources.currentBet;
    await this._commit({
      splitHandZones: lifecycle.splitHandZones,
      splitHandStates: lifecycle.splitHandStates,
      splitHandsCount: lifecycle.splitHandsCount,
    }, [{ name: 'Player', fields }]);
    return this.getSplitGameState();
  }

  _resolveSplitDraft(lifecycle, resources) {
    const dealerCards = this._dealerCards();
    const results = [];
    let bankroll = resources.bankroll;
    for (let i = 0; i < lifecycle.splitHandsCount; i++) {
      const cards = this._agentCards(lifecycle.splitHandZones[i]);
      const handState = lifecycle.splitHandStates[i] ?? { stood: false, busted: false };
      const result = handState.busted ? 'dealer' : determineWinner(cards, dealerCards);
      const bet = resources.splitHandBets?.[i] ?? resources.currentBet;
      const payout = this.hasBetting
        ? result === 'agent-blackjack' ? bet * 2.5
          : result === 'agent' ? bet * 2
            : result === 'push' ? bet : 0
        : 0;
      bankroll += payout;
      results.push({ handIndex: i, result, cards, value: getBestHandValue(cards), busted: handState.busted });
    }
    lifecycle.splitResults = results;
    lifecycle.gameOver = true;
    lifecycle.dealerTurn = false;
    lifecycle.result = results[0]?.result ?? null;
    const fields = { currentBet: 0, splitHandBets: [] };
    const insuranceBet = resources.insuranceBet ?? 0;
    if (insuranceBet > 0 && isBlackjack(dealerCards)) bankroll += insuranceBet * 3;
    if (insuranceBet !== 0) fields.insuranceBet = 0;
    if (this.hasBetting) fields.bankroll = bankroll;
    return fields;
  }

  _advanceSplitDraft(lifecycle, resources) {
    const current = lifecycle.splitHandStates[lifecycle.currentSplitHand];
    if (current && !current.stood && !current.busted) return {};
    for (let i = lifecycle.currentSplitHand + 1; i < lifecycle.splitHandsCount; i++) {
      const state = lifecycle.splitHandStates[i];
      if (!state.stood && !state.busted) {
        lifecycle.currentSplitHand = i;
        return {};
      }
    }
    lifecycle.dealerTurn = true;
    this._playDealerHand(lifecycle, lifecycle.splitHandZones[0]);
    return this._resolveSplitDraft(lifecycle, resources);
  }

  /** Resolve split hands in one lifecycle/resource commit. */
  async resolveSplitHands() {
    await this._ready;
    if (!this._lifecycle.hasSplit) throw new Error('No split hands available.');
    const lifecycle = clone(this._lifecycle);
    lifecycle.dealerTurn = true;
    this._playDealerHand(lifecycle, lifecycle.splitHandZones[0]);
    const resourceFields = this._resolveSplitDraft(lifecycle, this.getAgent().resources);
    await this._commit({
      dealerTurn: lifecycle.dealerTurn,
      gameOver: lifecycle.gameOver,
      result: lifecycle.result,
      splitResults: lifecycle.splitResults,
      insuranceTaken: false,
      insuranceOffered: false,
    }, [{ name: 'Player', fields: resourceFields }]);
    return this.getSplitGameState();
  }

  getSplitGameState() {
    const lifecycle = this._lifecycle;
    const dealerHand = this._dealerCards();
    const showFullDealer = lifecycle.gameOver || lifecycle.dealerTurn;
    const zones = lifecycle.splitHandZones.length ? lifecycle.splitHandZones : ['agent-hand', 'agent-hand-split'];
    const states = lifecycle.splitHandStates.length ? lifecycle.splitHandStates : zones.map(() => ({ stood: false, busted: false }));
    const splitHands = zones.map((zone, index) => {
      const cards = this._agentCards(zone);
      const state = states[index] ?? { stood: false, busted: false };
      return {
        zone,
        cards,
        value: getBestHandValue(cards),
        busted: isBusted(cards) || state.busted,
        blackjack: isBlackjack(cards),
        display: formatHand(cards),
        canReSplit: canSplit(cards) && lifecycle.splitHandsCount < 4,
        stood: state.stood,
        active: index === lifecycle.currentSplitHand && !state.stood && !state.busted,
      };
    }).filter((hand) => hand.cards.length > 0);
    return {
      splitHands,
      dealerHand: {
        cards: dealerHand,
        value: showFullDealer ? getBestHandValue(dealerHand) : null,
        busted: showFullDealer ? isBusted(dealerHand) : null,
        blackjack: showFullDealer ? isBlackjack(dealerHand) : null,
        display: formatHand(dealerHand, !showFullDealer),
      },
      currentHand: lifecycle.currentSplitHand,
      splitHandsCount: lifecycle.splitHandsCount || 2,
      gameOver: lifecycle.gameOver,
      results: lifecycle.splitResults || [],
    };
  }

  async hitSplitHand(handIndex = null) {
    await this._ready;
    if (!this._lifecycle.hasSplit) throw new Error('No split hands available.');
    const index = handIndex === null ? this._lifecycle.currentSplitHand : handIndex;
    const zone = this._lifecycle.splitHandZones[index];
    if (!zone) throw new Error(`Invalid hand index: ${index}`);
    const lifecycle = clone(this._lifecycle);
    const handState = lifecycle.splitHandStates[index];
    if (handState.stood || handState.busted) throw new Error('Cannot hit a completed hand.');
    const card = this.engine.stack.draw();
    if (card) this.engine.space.place(zone, card, { faceUp: true });
    const cards = this._agentCards(zone);
    if (isBusted(cards)) handState.busted = true;
    const resourceFields = this._advanceSplitDraft(lifecycle, this.getAgent().resources);
    const lifecycleFields = {};
    for (const field of ['currentSplitHand', 'dealerTurn', 'gameOver', 'result', 'splitResults']) {
      if (JSON.stringify(lifecycle[field]) !== JSON.stringify(this._lifecycle[field])) lifecycleFields[field] = lifecycle[field];
    }
    if (JSON.stringify(lifecycle.splitHandStates) !== JSON.stringify(this._lifecycle.splitHandStates)) {
      lifecycleFields.splitHandStates = lifecycle.splitHandStates;
    }
    if (lifecycle.gameOver) {
      lifecycleFields.insuranceTaken = false;
      lifecycleFields.insuranceOffered = false;
    }
    await this._commit(lifecycleFields, Object.keys(resourceFields).length ? [{ name: 'Player', fields: resourceFields }] : []);
    return this.getSplitGameState();
  }

  async standSplitHand(handIndex = null) {
    await this._ready;
    if (!this._lifecycle.hasSplit) throw new Error('No split hands available.');
    const index = handIndex === null ? this._lifecycle.currentSplitHand : handIndex;
    if (index < 0 || index >= this._lifecycle.splitHandsCount) throw new Error(`Invalid hand index: ${index}`);
    const lifecycle = clone(this._lifecycle);
    lifecycle.splitHandStates[index].stood = true;
    const resourceFields = this._advanceSplitDraft(lifecycle, this.getAgent().resources);
    const lifecycleFields = {};
    for (const field of ['currentSplitHand', 'dealerTurn', 'gameOver', 'result', 'splitResults']) {
      if (JSON.stringify(lifecycle[field]) !== JSON.stringify(this._lifecycle[field])) lifecycleFields[field] = lifecycle[field];
    }
    if (JSON.stringify(lifecycle.splitHandStates) !== JSON.stringify(this._lifecycle.splitHandStates)) {
      lifecycleFields.splitHandStates = lifecycle.splitHandStates;
    }
    if (lifecycle.gameOver) {
      lifecycleFields.insuranceTaken = false;
      lifecycleFields.insuranceOffered = false;
    }
    await this._commit(lifecycleFields, Object.keys(resourceFields).length ? [{ name: 'Player', fields: resourceFields }] : []);
    return this.getSplitGameState();
  }

  async doubleDownSplitHand(handIndex = null) {
    await this._ready;
    if (!this._lifecycle.hasSplit) throw new Error('No split hands available.');
    const index = handIndex === null ? this._lifecycle.currentSplitHand : handIndex;
    const zone = this._lifecycle.splitHandZones[index];
    const cards = this._agentCards(zone);
    if (!canDoubleDown(cards)) throw new Error('Cannot double down - must have exactly 2 cards.');
    const agent = this.getAgent();
    const bet = agent.resources.splitHandBets?.[index] ?? agent.resources.currentBet;
    if (this.hasBetting && agent.resources.bankroll < bet) throw new Error('Insufficient funds to double down.');
    const lifecycle = clone(this._lifecycle);
    const bets = [...(agent.resources.splitHandBets ?? [])];
    bets[index] = bet * 2;
    lifecycle.splitHandStates[index].stood = true;
    const card = this.engine.stack.draw();
    if (card) this.engine.space.place(zone, card, { faceUp: true });
    if (isBusted(this._agentCards(zone))) lifecycle.splitHandStates[index].busted = true;
    const resources = { ...agent.resources, splitHandBets: bets };
    if (this.hasBetting) resources.bankroll -= bet;
    const resourceFields = { splitHandBets: bets };
    if (this.hasBetting) resourceFields.bankroll = resources.bankroll;
    Object.assign(resourceFields, this._advanceSplitDraft(lifecycle, resources));
    const lifecycleFields = {};
    for (const field of ['currentSplitHand', 'dealerTurn', 'gameOver', 'result', 'splitResults']) {
      if (JSON.stringify(lifecycle[field]) !== JSON.stringify(this._lifecycle[field])) lifecycleFields[field] = lifecycle[field];
    }
    if (JSON.stringify(lifecycle.splitHandStates) !== JSON.stringify(this._lifecycle.splitHandStates)) {
      lifecycleFields.splitHandStates = lifecycle.splitHandStates;
    }
    if (lifecycle.gameOver) {
      lifecycleFields.insuranceTaken = false;
      lifecycleFields.insuranceOffered = false;
    }
    await this._commit(lifecycleFields, [{ name: 'Player', fields: resourceFields }]);
    return this.getSplitGameState();
  }

  async placePerfectPairsBet(amount) { return this._placeSideBet('perfectPairsBet', amount, (value) => this.sideBetManager.placePerfectPairsBet(value)); }
  async place21Plus3Bet(amount) { return this._placeSideBet('twentyOnePlus3Bet', amount, (value) => this.sideBetManager.place21Plus3Bet(value)); }
  async placeRoyalMatchBet(amount) { return this._placeSideBet('royalMatchBet', amount, (value) => this.sideBetManager.placeRoyalMatchBet(value)); }
  async placeSuperSevensBet(amount) { return this._placeSideBet('superSevensBet', amount, (value) => this.sideBetManager.placeSuperSevensBet(value)); }

  async _placeSideBet(field, amount, place) {
    await this._ready;
    const agent = this.getAgent();
    if (!Number.isFinite(amount) || amount < 0) throw new Error('Invalid side bet amount');
    if (this.hasBetting && agent.resources.bankroll < amount) throw new Error(`Insufficient funds for ${field}`);
    place(amount);
    const fields = { [field]: amount };
    if (this.hasBetting) fields.bankroll = agent.resources.bankroll - amount;
    await this._commit({}, [{ name: 'Player', fields }]);
    return this.getAgent();
  }

  async resolveSideBets() {
    await this._ready;
    const agent = this.getAgent();
    const playerCards = this._agentCards();
    const dealerCards = this._dealerCards();
    const dealerUpCard = this.variant === 'european' ? dealerCards[0] : dealerCards[1];
    const perfectPairs = this.sideBetManager.resolvePerfectPairs(playerCards);
    const twentyOnePlus3 = this.sideBetManager.resolve21Plus3(playerCards, dealerUpCard);
    const royalMatch = this.sideBetManager.resolveRoyalMatch(playerCards);
    const superSevens = this.sideBetManager.resolveSuperSevens(playerCards, dealerUpCard);
    const payout = [perfectPairs, twentyOnePlus3, royalMatch, superSevens]
      .reduce((sum, result) => sum + (result.win ? result.payout : 0), 0);
    const fields = {
      perfectPairsBet: 0,
      twentyOnePlus3Bet: 0,
      royalMatchBet: 0,
      superSevensBet: 0,
    };
    if (this.hasBetting) fields.bankroll = agent.resources.bankroll + payout;
    await this._commit({}, [{ name: 'Player', fields }]);
    return { perfectPairs, twentyOnePlus3, royalMatch, superSevens };
  }

  getGameState() {
    const lifecycle = this._lifecycle;
    const agentHand = this._agentCards();
    const dealerHand = this._dealerCards();
    const showFullDealer = lifecycle.gameOver || lifecycle.dealerTurn;
    const canTakeActions = !lifecycle.gameOver && !lifecycle.agentStood && !isBusted(agentHand) && !isBlackjack(agentHand);
    const canEarlySurrender = this.allowEarlySurrender && lifecycle.earlySurrenderOffered && agentHand.length === 2 && !isBlackjack(agentHand) && !lifecycle.gameOver;
    const canLateSurrender = this.allowLateSurrender && !lifecycle.earlySurrenderOffered && agentHand.length === 2 && !isBlackjack(agentHand) && canTakeActions;
    return {
      agentHand: {
        cards: agentHand,
        value: getBestHandValue(agentHand),
        busted: isBusted(agentHand),
        blackjack: isBlackjack(agentHand),
        display: formatHand(agentHand),
      },
      dealerHand: {
        cards: dealerHand,
        value: showFullDealer ? getBestHandValue(dealerHand) : null,
        busted: showFullDealer ? isBusted(dealerHand) : null,
        blackjack: showFullDealer ? isBlackjack(dealerHand) : null,
        display: formatHand(dealerHand, !showFullDealer),
      },
      gameOver: lifecycle.gameOver,
      result: lifecycle.result,
      canHit: canTakeActions,
      canStand: canTakeActions,
      canDouble: canTakeActions && canDoubleDown(agentHand),
      canSplit: canTakeActions && canSplit(agentHand),
      canInsurance: this.variant === 'american' && agentHand.length === 2 && !lifecycle.insuranceOffered && canTakeInsurance(dealerHand),
      canEarlySurrender,
      canSurrender: canEarlySurrender || canLateSurrender,
      variant: this.variant,
    };
  }

  async playDealerHand() {
    await this._ready;
    const lifecycle = clone(this._lifecycle);
    lifecycle.dealerTurn = true;
    this._playDealerHand(lifecycle);
    const resourceFields = this._terminalResourceFields(lifecycle.result, this.getAgent().resources);
    await this._commit({
      dealerTurn: lifecycle.dealerTurn,
      gameOver: lifecycle.gameOver,
      result: lifecycle.result,
      insuranceTaken: false,
      insuranceOffered: false,
    }, [{ name: 'Player', fields: resourceFields }]);
    return this.getGameState();
  }

  async newRound() {
    await this._ready;
    this.engine.space.collectAllInto(this.engine.stack);
    if (this.engine.stack.size < 52) this.engine.stack.shuffle();
    return this.deal();
  }

  getResultMessage() {
    switch (this._lifecycle.result) {
      case 'agent-blackjack': return '🎉 BLACKJACK! You win 3:2!';
      case 'agent': return '🎉 You win!';
      case 'dealer': return '😞 Dealer wins.';
      case 'push': return '🤝 Push - tie game.';
      case 'surrender': return '🏳️ Surrendered - half bet returned.';
      default: return null;
    }
  }

  getStats() {
    if (!this.hasBetting) return null;
    const bankroll = this.getAgent()?.resources.bankroll ?? this.initialBankroll;
    return { handsPlayed: 0, currentBankroll: bankroll, netProfit: bankroll - this.initialBankroll, winRate: 0 };
  }

  isBroke() {
    return this.hasBetting && (this.getAgent()?.resources.bankroll ?? 0) < this.minBet;
  }
}

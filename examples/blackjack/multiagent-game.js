/*
 * Multi-agent Blackjack integration.
 *
 * Engine agents are identity records. Blackjack resources, lifecycle flags,
 * and hand zones live in doc.blackjack and are changed through one
 * game:setState patch batch per game operation.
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
  determineWinner,
  canDoubleDown,
  canSplit,
  canTakeInsurance,
} from './blackjack-utils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const clone = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

function defaultResources(bankroll) {
  return {
    bankroll,
    currentBet: 0,
    insuranceBet: 0,
    stood: 0,
    busted: 0,
    hasSplit: 0,
    splitHandZone: null,
    splitHandBet: 0,
    playingSplitHand: 0,
  };
}

export class MultiagentBlackjackGame {
  constructor(engine, {
    isHost = false,
    numAgents = 2,
    numStacks = 6,
    seed = null,
    initialBankroll = 1000,
    agentNames = null,
    variant = 'american',
  } = {}) {
    this.engine = engine;
    this.numAgents = numAgents;
    this.isHost = isHost;
    this.variant = variant;
    this.initialBankroll = initialBankroll ?? 1000;
    this.agentNames = Array.from({ length: numAgents }, (_, index) => agentNames?.[index] ?? `Agent ${index + 1}`);
    this._lifecycle = { phase: 'setup', round: 0 };
    this._ready = this._initialize({ numStacks, seed });

    this.engine.on('state:updated', (event) => {
      const source = event?.payload?.source ?? event?.source;
      if (source !== undefined && source !== 'local') void this.loadFromChronicle();
    });
  }

  async _initialize({ numStacks, seed }) {
    if (!this.engine.stack) {
      let allTokens = [];
      if (this.isHost) {
        const paths = [
          join(__dirname, 'token-sets', 'standard-deck.json'),
          join(__dirname, '..', '..', 'examples', 'blackjack', 'token-sets', 'standard-deck.json'),
        ];
        const deckPath = paths.find((path) => existsSync(path));
        if (deckPath) {
          const stackData = JSON.parse(readFileSync(deckPath, 'utf8'));
          const baseTokens = parseTokenSetObject(stackData).tokens;
          for (let i = 0; i < numStacks; i++) {
            allTokens.push(...baseTokens.map((token) => ({ ...token, id: `${token.id}-${i}` })));
          }
        }
      }
      this.engine.stack = new Stack(this.engine.session, allTokens, { seed, autoInit: this.isHost });
      if (this.isHost && seed !== null) this.engine.stack.shuffle(seed);
    }

    if (this.isHost) {
      for (const name of this.agentNames) {
        const identity = clone(this.engine.session.state.agents?.[name]);
        if (!identity) await this.engine.dispatch('agent:create', { name });
      }
      for (const zone of ['dealer-hand', 'discard-pile']) {
        if (!this.engine.space.zones.includes(zone)) this.engine.space.createZone(zone);
      }
      const patches = [
        { path: ['lifecycle'], value: this._lifecycle },
      ];
      for (let i = 0; i < this.agentNames.length; i++) {
        const name = this.agentNames[i];
        const existing = clone(this.engine.session.state.blackjack?.agents?.[name]);
        const handZone = existing?.handZone ?? `agent-${i}-hand`;
        if (!this.engine.space.zones.includes(handZone)) this.engine.space.createZone(handZone);
        if (!existing?.resources) patches.push({ path: ['agents', name, 'resources'], value: defaultResources(this.initialBankroll) });
        if (!existing?.handZone) patches.push({ path: ['agents', name, 'handZone'], value: handZone });
      }
      await this.engine.dispatch('game:setState', { key: 'blackjack', patches });
    }
    this.loadFromChronicle();
  }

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

  getAgent(name) {
    return this.getAgents().find((agent) => agent.name === name) ?? null;
  }

  getActiveAgent() {
    const agents = this.getAgents();
    const index = this.engine.loop.activeAgentIndex;
    return index >= 0 ? agents[index] ?? null : null;
  }

  loadFromChronicle() {
    const state = clone(this.engine.session.state) ?? {};
    if (state.blackjack?.lifecycle) this._lifecycle = state.blackjack.lifecycle;
  }

  /** Commit only the supplied Blackjack lifecycle/resource fields. */
  async _commit(lifecycleFields = {}, resourceChanges = []) {
    const patches = Object.entries(lifecycleFields)
      .filter(([, value]) => value !== undefined)
      .map(([field, value]) => ({ path: ['lifecycle', field], value: clone(value) }));
    for (const change of resourceChanges) {
      for (const [field, value] of Object.entries(change.fields ?? {})) {
        if (value !== undefined) patches.push({ path: ['agents', change.name, 'resources', field], value: clone(value) });
      }
    }
    if (patches.length === 0) return;
    await this.engine.dispatch('game:setState', { key: 'blackjack', patches });
    this.loadFromChronicle();
  }

  async syncToChronicle() {
    await this._ready;
    const resources = this.getAgents().map((agent) => ({ name: agent.name, fields: agent.resources }));
    await this._commit(this._lifecycle, resources);
  }

  async setBet(nameOrAmount, amountOrName) {
    await this._ready;
    const name = typeof nameOrAmount === 'string'
      ? nameOrAmount
      : amountOrName ?? this.getActiveAgent()?.name ?? this.agentNames[0];
    const amount = typeof nameOrAmount === 'string' ? amountOrName : nameOrAmount;
    const agent = this.getAgent(name);
    if (!agent) throw new Error(`Agent "${name}" not found`);
    if (!Number.isFinite(amount) || amount < 0) throw new Error('Invalid bet amount');
    if (amount > (agent.resources.bankroll ?? 0)) throw new Error('Insufficient funds');
    await this._commit({}, [{ name, fields: { currentBet: amount } }]);
    return this.getAgent(name);
  }

  _cards(zone) {
    return this.engine.space.zone(zone).map((placement) => placement.tokenSnapshot);
  }

  _handZone(agent) {
    if (agent.resources.hasSplit && agent.resources.playingSplitHand) return agent.resources.splitHandZone;
    return agent.handZone;
  }

  async deal() {
    await this._ready;
    if (!this.isHost) return this.getActiveAgent();
    const agents = this.getAgents();
    const resourceChanges = [];
    for (const agent of agents) {
      const reset = { stood: 0, busted: 0, hasSplit: 0, splitHandBet: 0, playingSplitHand: 0, splitHandZone: null };
      const fields = {};
      for (const [field, value] of Object.entries(reset)) {
        if (JSON.stringify(agent.resources[field]) !== JSON.stringify(value)) fields[field] = value;
      }
      if (agent.resources.currentBet > 0) fields.bankroll = agent.resources.bankroll - agent.resources.currentBet;
      if (agent.resources.insuranceBet !== 0) fields.insuranceBet = 0;
      if (Object.keys(fields).length > 0) resourceChanges.push({ name: agent.name, fields });
    }
    this.engine.space.collectAllInto(this.engine.stack);
    for (let i = 0; i < 2; i++) {
      for (const agent of agents) {
        if (agent.resources.currentBet > 0) {
          const card = this.engine.stack.draw();
          if (card) this.engine.space.place(agent.handZone, card, { faceUp: true });
        }
      }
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
    await this._commit({ phase: 'play', round: this._lifecycle.round + 1 }, resourceChanges);
    // Persist bankroll/bet/lifecycle fields before the loop exposes an
    // actionable active agent to local or remote callers.
    await this.engine.dispatch('game:loopStart', {});
    await this.checkTurnState();
    return this.getActiveAgent();
  }

  async nextAgent() {
    await this._ready;
    const currentIndex = this.engine.loop.activeAgentIndex;
    const agents = this.getAgents();
    const active = agents[currentIndex];
    // A split agent retains the loop turn until its current hand is terminal;
    // this also protects callers that invoke nextAgent directly.
    if (active?.resources.hasSplit && !active.resources.stood && !active.resources.busted) {
      return active;
    }
    for (let index = currentIndex + 1; index < agents.length; index++) {
      if (agents[index].resources.currentBet > 0) {
        await this.engine.dispatch('game:setActiveAgent', { index });
        return this.getActiveAgent();
      }
    }
    await this.endRound();
    return null;
  }

  async checkTurnState() {
    await this._ready;
    const active = this.getActiveAgent();
    if (!active || active.resources.currentBet === 0) return this.nextAgent();
    return active;
  }

  async endRound() {
    await this._ready;
    await this.engine.dispatch('game:loopStop', { phase: 'dealer' });
  }

  async hit() {
    await this._ready;
    const agent = this.getActiveAgent();
    if (!agent) return null;
    const zone = this._handZone(agent);
    const card = this.engine.stack.draw();
    if (!card) return agent;
    this.engine.space.place(zone, card, { faceUp: true });
    const fields = {};
    const cards = this._cards(zone);
    if (isBusted(cards)) {
      if (agent.resources.hasSplit && !agent.resources.playingSplitHand) fields.playingSplitHand = 1;
      else fields.busted = 1;
    }
    await this._commit({}, [{ name: agent.name, fields }]);
    const movedToSecondSplitHand = fields.playingSplitHand === 1;
    if (fields.busted && !movedToSecondSplitHand) await this.nextAgent();
    return this.getActiveAgent() ?? this.getAgent(agent.name);
  }

  async stand() {
    await this._ready;
    const agent = this.getActiveAgent();
    if (!agent) return null;
    const fields = agent.resources.hasSplit && !agent.resources.playingSplitHand
      ? { playingSplitHand: 1 }
      : { stood: 1 };
    await this._commit({}, [{ name: agent.name, fields }]);
    // The first split hand is terminal, but the agent still owns the turn
    // while the second hand is played.
    if (fields.stood === 1) await this.nextAgent();
    return this.getActiveAgent() ?? this.getAgent(agent.name);
  }

  async doubleDown() {
    await this._ready;
    const agent = this.getActiveAgent();
    if (!agent) return null;
    const zone = this._handZone(agent);
    const cards = this._cards(zone);
    if (!canDoubleDown(cards)) throw new Error('Cannot double down - must have exactly 2 cards');
    const bet = agent.resources.playingSplitHand ? agent.resources.splitHandBet : agent.resources.currentBet;
    if (agent.resources.bankroll < bet) throw new Error('Insufficient funds to double down');
    const fields = { bankroll: agent.resources.bankroll - bet };
    if (agent.resources.playingSplitHand) fields.splitHandBet = bet * 2;
    else fields.currentBet = bet * 2;
    const card = this.engine.stack.draw();
    if (card) this.engine.space.place(zone, card, { faceUp: true });
    if (isBusted(this._cards(zone))) fields.busted = 1;
    if (agent.resources.hasSplit && !agent.resources.playingSplitHand) fields.playingSplitHand = 1;
    else fields.stood = 1;
    await this._commit({}, [{ name: agent.name, fields }]);
    if (fields.stood === 1) await this.nextAgent();
    return this.getActiveAgent() ?? this.getAgent(agent.name);
  }

  async takeInsurance(amount = null) {
    await this._ready;
    const agent = this.getActiveAgent();
    if (!agent) return null;
    if (this.variant === 'european') throw new Error('Insurance not available in European blackjack variant');
    if (!canTakeInsurance(this._cards('dealer-hand'))) throw new Error('Insurance not available - dealer must show an Ace');
    const insuranceAmount = amount !== null ? amount : agent.resources.currentBet / 2;
    if (insuranceAmount > agent.resources.currentBet / 2) throw new Error('Insurance bet cannot exceed half of original bet');
    if (insuranceAmount > agent.resources.bankroll) throw new Error('Insufficient funds for insurance');
    await this._commit({}, [{ name: agent.name, fields: {
      bankroll: agent.resources.bankroll - insuranceAmount,
      insuranceBet: insuranceAmount,
    } }]);
    return this.getAgent(agent.name);
  }

  async checkDealerBlackjack() {
    await this._ready;
    if (this.variant === 'european' || !isBlackjack(this._cards('dealer-hand'))) return false;
    const dealerHand = this.engine.space.zone('dealer-hand');
    if (dealerHand[0] && !dealerHand[0].faceUp) this.engine.space.flip('dealer-hand', dealerHand[0].id, true);
    const changes = this._resolveBetsDraft();
    await this._commit({ phase: 'complete' }, changes);
    await this.engine.dispatch('game:loopStop', { phase: 'complete' });
    return true;
  }

  async split() {
    await this._ready;
    const agent = this.getActiveAgent();
    if (!agent) return null;
    const cards = this._cards(agent.handZone);
    if (!canSplit(cards)) throw new Error('Cannot split - must have exactly 2 cards of the same rank');
    if (agent.resources.bankroll < agent.resources.currentBet) throw new Error('Insufficient funds to split');
    const splitZone = `${agent.handZone}-split`;
    if (!this.engine.space.zones.includes(splitZone)) this.engine.space.createZone(splitZone);
    const placements = this.engine.space.zone(agent.handZone);
    if (placements[1]) this.engine.space.move(agent.handZone, splitZone, placements[1].id);
    const card1 = this.engine.stack.draw();
    const card2 = this.engine.stack.draw();
    if (card1) this.engine.space.place(agent.handZone, card1, { faceUp: true });
    if (card2) this.engine.space.place(splitZone, card2, { faceUp: true });
    await this._commit({}, [{ name: agent.name, fields: {
      bankroll: agent.resources.bankroll - agent.resources.currentBet,
      hasSplit: 1,
      splitHandZone: splitZone,
      splitHandBet: agent.resources.currentBet,
      playingSplitHand: 0,
    } }]);
    return this.getAgent(agent.name);
  }

  _dealerPlay() {
    if (this.variant === 'european') {
      const card = this.engine.stack.draw();
      if (card) this.engine.space.place('dealer-hand', card, { faceUp: true });
    } else {
      const dealerHand = this.engine.space.zone('dealer-hand');
      if (dealerHand[0] && !dealerHand[0].faceUp) this.engine.space.flip('dealer-hand', dealerHand[0].id, true);
    }
    let cards = this._cards('dealer-hand');
    let value = getBestHandValue(cards);
    while (value < 17) {
      const card = this.engine.stack.draw();
      if (!card) break;
      this.engine.space.place('dealer-hand', card, { faceUp: true });
      cards = this._cards('dealer-hand');
      value = getBestHandValue(cards);
    }
    return cards;
  }

  _payout(result, bet) {
    if (result === 'agent-blackjack') return bet * 2.5;
    if (result === 'agent') return bet * 2;
    if (result === 'push') return bet;
    return 0;
  }

  _resolveBetsDraft() {
    const dealerCards = this._cards('dealer-hand');
    const changes = [];
    for (const agent of this.getAgents()) {
      if (agent.resources.currentBet === 0) continue;
      let bankroll = agent.resources.bankroll;
      const fields = { currentBet: 0 };
      if (agent.resources.insuranceBet > 0) {
        if (isBlackjack(dealerCards)) bankroll += agent.resources.insuranceBet * 3;
        fields.insuranceBet = 0;
      }
      if (agent.resources.hasSplit) {
        const first = this._cards(agent.handZone);
        const second = this._cards(agent.resources.splitHandZone);
        if (!isBusted(first)) bankroll += this._payout(determineWinner(first, dealerCards), agent.resources.currentBet);
        if (!isBusted(second)) bankroll += this._payout(determineWinner(second, dealerCards), agent.resources.splitHandBet);
        fields.hasSplit = 0;
        fields.splitHandBet = 0;
        fields.playingSplitHand = 0;
      } else if (!agent.resources.busted) {
        bankroll += this._payout(determineWinner(this._cards(agent.handZone), dealerCards), agent.resources.currentBet);
      }
      fields.bankroll = bankroll;
      changes.push({ name: agent.name, fields });
    }
    return changes;
  }

  async playDealer() {
    await this._ready;
    if (!this.isHost) return null;
    this._dealerPlay();
    const changes = this._resolveBetsDraft();
    await this._commit({ phase: 'complete' }, changes);
    return this.getAgents();
  }

  async resolveBets() {
    await this._ready;
    const changes = this._resolveBetsDraft();
    await this._commit({}, changes);
    return this.getAgents();
  }

  calculatePayout(result, bet) {
    return this._payout(result, bet);
  }
}

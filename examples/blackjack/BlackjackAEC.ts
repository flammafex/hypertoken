/*
 * Copyright 2025 The Carpocratian Church of Commonality and Equality, Inc.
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

/*
 * examples/blackjack/BlackjackAEC.ts
 * PettingZoo AEC wrapper for Multi-agent Blackjack
 *
 * Implements the AEC (Agent Environment Cycle) interface for turn-based
 * multi-agent blackjack, where each agent acts sequentially.
 *
 * Actions:
 *   0: Hit - Take another card
 *   1: Stand - End turn with current hand
 *   2: Double Down - Double bet, take one card, then stand
 *   3: Split - Split pair into two hands (if valid)
 *   4: Insurance - Take insurance bet (if dealer shows Ace)
 */

import { AECEnvironment } from "../../ai/interface/PettingZoo.js";
import { Observation, ActionID, Space } from "../../ai/interface/Gym.js";
import { Engine } from "../../engine/Engine.js";
import { MultiagentBlackjackGame } from "./multiagent-game.js";
import {
  getBestHandValue,
  isSoftHand,
  isBusted,
  canDoubleDown,
  canSplit,
  canTakeInsurance,
} from "./blackjack-utils.js";

// Action constants
export const ACTION_HIT = 0;
export const ACTION_STAND = 1;
export const ACTION_DOUBLE = 2;
export const ACTION_SPLIT = 3;
export const ACTION_INSURANCE = 4;

export interface BlackjackAECConfig {
  numAgents?: number;
  numDecks?: number;
  initialBankroll?: number;
  defaultBet?: number;
  agentNames?: string[];
  variant?: "american" | "european";
  seed?: number | null;
}

/**
 * PettingZoo AEC Environment for Multi-agent Blackjack
 */
export class BlackjackAEC extends AECEnvironment {
  private engine: Engine;
  private game: MultiagentBlackjackGame;
  private config: Required<BlackjackAECConfig>;
  private _lastBankrolls: Record<string, number> = {};
  private _roundComplete: boolean = false;

  constructor(config: BlackjackAECConfig = {}) {
    super();

    this.config = {
      numAgents: config.numAgents ?? 2,
      numDecks: config.numDecks ?? 6,
      initialBankroll: config.initialBankroll ?? 1000,
      defaultBet: config.defaultBet ?? 10,
      agentNames: config.agentNames?.length ? [...config.agentNames] :
        Array.from({ length: config.numAgents ?? 2 }, (_, i) => `player_${i}`),
      variant: config.variant ?? "american",
      seed: config.seed ?? null,
    };

    if (this.config.agentNames.length !== this.config.numAgents ||
        new Set(this.config.agentNames).size !== this.config.numAgents) {
      throw new Error("Blackjack requires one unique name per agent");
    }
    this.resetState(this.config.agentNames);
    this.engine = new Engine();
    this.game = this.createGame(this.config.seed ?? Date.now());
  }

  private createGame(seed: number): MultiagentBlackjackGame {
    return new MultiagentBlackjackGame(this.engine, {
      isHost: true,
      numAgents: this.config.numAgents,
      numStacks: this.config.numDecks,
      seed,
      initialBankroll: this.config.initialBankroll,
      agentNames: this.config.agentNames as any,
      variant: this.config.variant,
    } as any); // JS constructor infers nullable fields from their defaults.
  }

  // === Spaces ===

  observationSpace(_agent: string): Space {
    // Observation: [handValue, dealerUpcard, isSoft, canDouble, canSplit, canInsurance, deckRatio]
    return {
      shape: [7],
      low: [0, 0, 0, 0, 0, 0, 0],
      high: [1, 1, 1, 1, 1, 1, 1],
    };
  }

  actionSpace(_agent: string): Space {
    // 5 discrete actions: Hit, Stand, Double, Split, Insurance
    return { n: 5, shape: [] };
  }

  /**
   * Returns action mask for valid actions.
   * [Hit, Stand, Double, Split, Insurance]
   */
  override actionMask(agent: string): boolean[] {
    const agentObj = this.getAgentByName(agent);
    if (!agentObj || this._roundComplete || !this.engine.loop.running || agent !== this._currentAgent) {
      return [false, false, false, false, false];
    }

    const zoneName = this.game._handZone(agentObj);
    const cards = this.engine.space.zone(zoneName).map((p) => p.tokenSnapshot);
    const dealerCards = this.engine.space.zone("dealer-hand").filter(p => p.faceUp).map(p => p.tokenSnapshot);
    const r = agentObj.resources;
    const bet = r.playingSplitHand ? r.splitHandBet : r.currentBet;
    const canHit = !!this.engine.stack?.size && !isBusted(cards);
    const canStand = true;
    const canDouble = canDoubleDown(cards) && r.bankroll >= bet;
    const canSplitHand = canSplit(cards) && r.bankroll >= bet && !r.hasSplit;
    const canInsurance = cards.length === 2 && !r.hasSplit && !r.insuranceBet &&
      r.bankroll >= bet / 2 && canTakeInsurance(dealerCards) && this.config.variant === "american";

    return [canHit, canStand, canDouble, canSplitHand, canInsurance];
  }

  // === Core Loop ===

  async reset(seed?: number): Promise<void> {
    // A reset is a new episode: the shoe order and bankroll cannot depend on prior play.
    await this.game._ready;
    this.engine = new Engine();
    this.game = this.createGame(seed ?? this.config.seed ?? Date.now());
    this.resetState(this.config.agentNames);
    this._lastBankrolls = {};
    for (const name of this._possibleAgents) {
      await this.game.setBet(name, this.config.defaultBet);
      this._lastBankrolls[name] = this.config.initialBankroll;
    }
    const activeAgent = await this.game.deal();
    this._roundComplete = false;
    this._currentAgent = activeAgent?.name ?? "";
  }

  observe(agent: string): Observation {
    const agentObj = this.getAgentByName(agent);
    if (!agentObj) return [0, 0, 0, 0, 0, 0, 0];

    const zoneName = this.game._handZone(agentObj);
    const agentCards = this.engine.space.zone(zoneName).map((p) => p.tokenSnapshot);
    const dealerHand = this.engine.space.zone("dealer-hand");
    const dealerVisible = dealerHand.filter((c) => c.faceUp).map((c) => c.tokenSnapshot);

    const agentVal = getBestHandValue(agentCards);
    const dealerVal = getBestHandValue(dealerVisible);

    const totalCards = this.config.numDecks * 52;
    const cardsRemaining = this.engine.stack?.size ?? 0;

    const mask = this.actionMask(agent);
    return [
      this.normalize(Math.min(agentVal, 30), 0, 30),
      this.normalize(Math.min(dealerVal, 11), 0, 11),
      isSoftHand(agentCards) ? 1 : 0,
      mask[ACTION_DOUBLE] ? 1 : 0,
      mask[ACTION_SPLIT] ? 1 : 0,
      mask[ACTION_INSURANCE] ? 1 : 0,
      this.normalize(cardsRemaining, 0, totalCards),
    ];
  }

  async step(action: ActionID): Promise<void> {
    if (!this.actionMask(this._currentAgent)[action]) return;
    switch (action) {
      case ACTION_HIT:
        await this.game.hit();
        break;
      case ACTION_STAND:
        await this.game.stand();
        break;
      case ACTION_DOUBLE:
        await this.game.doubleDown();
        break;
      case ACTION_SPLIT:
        await this.game.split();
        break;
      case ACTION_INSURANCE:
        await this.game.takeInsurance();
        await this.game.checkDealerBlackjack();
        break;
    }

    if (!this.engine.loop.running) {
      if (this.engine.loop.phase === "dealer") await this.game.playDealer();
      this._roundComplete = true;
      this.calculateRewards();
      for (const agent of this._possibleAgents) {
        this._terminations[agent] = true;
      }
    } else {
      this._currentAgent = this.game.getActiveAgent()?.name ?? "";
    }
  }

  // === Rendering ===

  render(): void {
    console.log("\n=== Blackjack Table ===");

    // Show dealer hand
    const dealerHand = this.engine.space.zone("dealer-hand");
    const dealerCards = dealerHand.map((p) => {
      if (p.faceUp) return p.tokenSnapshot.label;
      return "[?]";
    });
    console.log(`Dealer: ${dealerCards.join(" ")} (${getBestHandValue(dealerHand.filter((c) => c.faceUp).map((c) => c.tokenSnapshot))})`);

    // Show each agent's hand
    for (const agentName of this._possibleAgents) {
      const agentObj = this.getAgentByName(agentName);
      if (!agentObj) continue;

      const zoneName = agentObj.handZone || `agent-0-hand`;
      const cards = this.engine.space.zone(zoneName).map((p) => p.tokenSnapshot);
      const cardLabels = cards.map((c) => c.label).join(" ");
      const value = getBestHandValue(cards);
      const soft = isSoftHand(cards) ? " (soft)" : "";
      const status = agentObj.resources.busted ? " BUSTED" : agentObj.resources.stood ? " STOOD" : "";
      const isCurrent = agentName === this._currentAgent ? " <--" : "";

      console.log(`${agentName}: ${cardLabels} (${value}${soft})${status}${isCurrent}`);
      console.log(`  Bankroll: $${agentObj.resources.bankroll} | Bet: $${agentObj.resources.currentBet}`);
    }

    console.log("=======================\n");
  }

  close(): void {
    // Cleanup if needed
  }

  // === Private Helpers ===

  private getAgentByName(name: string) {
    return this.game.getAgent(name);
  }

  private calculateRewards(): void {
    for (const agentObj of this.game.getAgents()) {
      const currentBankroll = agentObj.resources.bankroll;
      const lastBankroll = this._lastBankrolls[agentObj.name] ?? this.config.initialBankroll;
      const reward = currentBankroll - lastBankroll;

      this.addReward(agentObj.name, reward);
      this._lastBankrolls[agentObj.name] = currentBankroll;

      this._infos[agentObj.name] = {
        bankroll: currentBankroll,
        handValue: this.getHandValue(agentObj.name),
        busted: !!agentObj.resources.busted,
        stood: !!agentObj.resources.stood,
      };
    }
  }

  private getHandValue(agentName: string): number {
    const agentObj = this.getAgentByName(agentName);
    if (!agentObj) return 0;

    const zoneName = agentObj.handZone || `agent-0-hand`;
    const cards = this.engine.space.zone(zoneName).map((p) => p.tokenSnapshot);
    return getBestHandValue(cards);
  }
}

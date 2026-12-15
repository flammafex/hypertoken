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

import { createRLAdapter, type PlayerAdapter, type RLPlayerFrame, type RLPlayerOptions } from "hypertoken-monorepo";
import { AECEnvironment, type ActionID, type Observation, type Space } from "hypertoken-monorepo/rl";
import {
  diceConfig, liarsDice, MAX_FACE, MIN_FACE, seatId,
  type LiarsDiceConfig, type LiarsDiceMatch, type LiarsDiceMove, type LiarsDiceMoves, type LiarsDicePlayerView,
} from "./LiarsDiceGame.js";

export interface LiarsDiceAECConfig extends LiarsDiceConfig {
  seed?: number | null;
}

const BID_FACES = MAX_FACE - MIN_FACE + 1;

/** Fixed policy slots, independent of which bids are still available. */
export function liarsDiceActionId(move: LiarsDiceMove): number {
  if (move.type === "liar") return 0;
  const { quantity, face } = move.payload;
  return 1 + (quantity - 1) * BID_FACES + (face - MIN_FACE);
}

/** Use the same policy in a single seat or a complete training environment. */
export function liarsDiceRL(config: LiarsDiceConfig): RLPlayerOptions<LiarsDicePlayerView, LiarsDiceMoves> {
  const { numPlayers, startingDice } = diceConfig(config);
  const maxDice = numPlayers * startingDice;
  return {
    actionCount: 1 + maxDice * BID_FACES,
    actionId: liarsDiceActionId,
    // Own dice, counts (self first), bid, last bidder, actor flag, total, round.
    observationSize: startingDice * MAX_FACE + numPlayers + 1 + BID_FACES + numPlayers + 3,
    encode({ view }) {
      const features: number[] = [];
      for (let i = 0; i < startingDice; i++) {
        for (let face = 1; face <= MAX_FACE; face++) {
          features.push(Number(view.myDice[i] === face));
        }
      }
      features.push(view.myDice.length / startingDice);
      for (const other of view.players) {
        if (other.playerIndex !== view.playerIndex) features.push(other.diceCount / startingDice);
      }
      features.push(view.currentBid ? view.currentBid.quantity / maxDice : 0);
      for (let face = MIN_FACE; face <= MAX_FACE; face++) {
        features.push(Number(view.currentBid?.face === face));
      }
      for (let i = 0; i < numPlayers; i++) features.push(Number(view.lastBidder === i));
      // The 0.9 terminal feature marks the final caller, even though nobody can play.
      const actor = view.currentPlayer ?? view.lastReveal?.challenger;
      features.push(Number(actor === view.playerIndex), view.totalDiceInPlay / maxDice, Math.min(view.roundNumber / 20, 1));
      return features;
    },
  };
}

/** The episode host owns the match. Policies see only their seat's numeric frame. */
export class LiarsDiceAEC extends AECEnvironment {
  private readonly config: Required<LiarsDiceConfig>;
  private readonly seed?: number;
  private readonly policy: RLPlayerOptions<LiarsDicePlayerView, LiarsDiceMoves>;
  private readonly adapters = new Map<string, PlayerAdapter<RLPlayerFrame>>();
  private match?: LiarsDiceMatch;

  constructor(config: LiarsDiceAECConfig = {}) {
    super();
    this.config = diceConfig(config);
    this.seed = config.seed ?? undefined;
    this.policy = liarsDiceRL(this.config);
    // The bridge queries spaces before the first reset.
    this._possibleAgents = Array.from({ length: this.config.numPlayers }, (_, i) => seatId(i));
  }

  observationSpace(_agent: string): Space {
    const n = this.policy.observationSize;
    return { shape: [n], low: new Array(n).fill(0), high: new Array(n).fill(1) };
  }

  actionSpace(_agent: string): Space {
    return { shape: [1], n: this.policy.actionCount };
  }

  async reset(seed = this.seed): Promise<void> {
    // The bridge accepts integer seeds. Keep the old low-word mapping at
    // this boundary; the match itself always receives a uint32 or no seed.
    if (seed !== undefined && !Number.isSafeInteger(seed)) throw new TypeError("Expected an integer seed");
    await this.close();
    this.match = await liarsDice.create(this.config, { seed: seed === undefined ? undefined : seed >>> 0 });
    this.resetState(this._possibleAgents);
    for (const agent of this._possibleAgents) {
      this.adapters.set(agent, createRLAdapter(this.match.forPlayer(agent), this.policy));
    }
  }

  private adapter(agent: string) {
    const adapter = this.adapters.get(agent);
    if (!adapter) throw new Error(`No active Liar's Dice session for ${agent}`);
    return adapter;
  }

  observe(agent: string): Observation {
    return [...this.adapter(agent).observe().observation];
  }

  actionMask(agent: string): boolean[] {
    return [...this.adapter(agent).observe().actionMask];
  }

  private current() {
    if (!this.match) throw new Error("Reset Liar's Dice before playing");
    return this.match.observe(this._currentAgent);
  }

  async step(action: ActionID): Promise<void> {
    this.clearStepRewards();
    const adapter = this.adapter(this._currentAgent);
    const frame = adapter.observe();
    if (!frame.actionMask[action]) return;
    const result = await adapter.play(frame.menuId, action);
    if (result.status !== "accepted") throw new Error(`Liar's Dice move ${result.status}`);

    const { view, status } = this.current();
    for (const agent of this._possibleAgents) {
      if (status.phase === "finished") {
        this.addReward(agent, this.adapter(agent).observe().reward);
        this._terminations[agent] = true;
      }
      this._infos[agent] = {
        lastAction: view.lastAction, roundNumber: view.roundNumber,
        phase: status.phase === "finished" ? "complete" : "bid",
      };
    }
    if (status.phase === "playing") this._currentAgent = status.activePlayers[0];
  }

  render(): void {
    const { roundNumber, players, lastAction } = this.current().view;
    console.info(`Round ${roundNumber} — dice remaining: ${players.map(p => p.diceCount).join(", ")}`, lastAction ?? "");
  }

  async close(): Promise<void> {
    const match = this.match;
    this.match = undefined;
    this.adapters.clear();
    this._agents = [];
    this._currentAgent = "";
    await match?.close();
  }

  getActionNames(): string[] {
    const names = ["Liar!"];
    for (let qty = 1; qty <= this.config.numPlayers * this.config.startingDice; qty++) {
      for (let face = MIN_FACE; face <= MAX_FACE; face++) names.push(`Bid ${qty}x${face}s`);
    }
    return names;
  }

  getRoundNumber(): number {
    return this.current().view.roundNumber;
  }

  getTotalDice(): number {
    return this.current().view.totalDiceInPlay;
  }
}

export default LiarsDiceAEC;

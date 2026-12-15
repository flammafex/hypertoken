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

import type { PlayerObservation, RLPlayerOptions } from "hypertoken-monorepo";
import { SessionAEC } from "hypertoken-monorepo/rl";
import {
  diceConfig, liarsDice, MAX_FACE, MIN_FACE, seatId,
  type LiarsDiceConfig, type LiarsDiceMove, type LiarsDiceMoves, type LiarsDicePlayerView,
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
export class LiarsDiceAEC extends SessionAEC<LiarsDicePlayerView, LiarsDiceMoves> {
  private readonly config: Required<LiarsDiceConfig>;

  constructor(config: LiarsDiceAECConfig = {}) {
    const options = diceConfig(config);
    super({
      players: Array.from({ length: options.numPlayers }, (_, i) => seatId(i)),
      seed: config.seed ?? undefined,
      policy: liarsDiceRL(options),
      createMatch: seed => liarsDice.create(options, { seed }),
    });
    this.config = options;
  }

  protected onStep({ view, status }: PlayerObservation<LiarsDicePlayerView, LiarsDiceMoves>): void {
    for (const agent of this._possibleAgents) {
      this._infos[agent] = {
        lastAction: view.lastAction, roundNumber: view.roundNumber,
        phase: status.phase === "finished" ? "complete" : "bid",
      };
    }
  }

  render(): void {
    const { roundNumber, players, lastAction } = this.current().view;
    console.info(`Round ${roundNumber} — dice remaining: ${players.map(p => p.diceCount).join(", ")}`, lastAction ?? "");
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

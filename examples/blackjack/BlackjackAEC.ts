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

import type { GameBackend } from "hypertoken-monorepo";
import { SessionAEC } from "hypertoken-monorepo/rl";
import { blackjack, type BlackjackMoves, type BlackjackView } from "./BlackjackGame.js";
import { blackjackRL } from "./BlackjackEnv.js";
import { label } from "./BlackjackCards.js";

export const ACTION_HIT = 0;
export const ACTION_STAND = 1;
export const ACTION_DOUBLE = 2;
export const ACTION_SPLIT = 3;
export const ACTION_INSURANCE = 4;

export interface BlackjackAECConfig {
  backend?: GameBackend;
  numAgents?: number;
  numDecks?: number;
  initialBankroll?: number;
  defaultBet?: number;
  agentNames?: readonly string[];
  variant?: "american" | "european";
  seed?: number | null;
}

export class BlackjackAEC extends SessionAEC<BlackjackView, BlackjackMoves> {
  constructor({
    numAgents = 2, numDecks = 6, initialBankroll = 1000, defaultBet = 10, agentNames,
    variant = "american", seed, backend = "memory",
  }: BlackjackAECConfig = {}) {
    if (!Number.isInteger(numAgents) || numAgents < 1 || numAgents > 6 || (agentNames && agentNames.length !== numAgents)) {
      throw new RangeError("Expected one to six Blackjack agents and one name per seat");
    }
    const names = agentNames ? [...agentNames] : Array.from({ length: numAgents }, (_, i) => `player_${i}`);
    super({
      players: names, seed: seed ?? undefined, policy: blackjackRL("aec"),
      createMatch: seed => blackjack.create({
        players: names.map(name => ({ name, bankroll: initialBankroll, bet: defaultBet })),
        variant, numDecks, minBet: 0.5, maxBet: Math.max(500, defaultBet),
        maxHands: 2, peek: "deferred", hitNatural: true,
      }, { seed, backend }),
    });
  }

  render() {
    const { view } = this.current();
    process.stdout.write(`Dealer: ${view.dealer.map(label).join(" ")}\n` +
      view.players.map(p => `${p.name}: ${p.hands.map(h => h.cards.map(label).join(" ")).join(" / ")}\n`).join(""));
  }
}

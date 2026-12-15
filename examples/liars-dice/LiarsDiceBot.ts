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

import type { GameRandom, PlayerObservation } from "hypertoken-monorepo";
import { MAX_FACE, WILD_FACE, type Bid, type LiarsDiceMoves, type LiarsDicePlayerView } from "./LiarsDiceGame.js";

const STYLES = {
  cautious: { challengeBelow: 0.36, raiseAtLeast: 0.65, bluffRate: 0.04 },
  balanced: { challengeBelow: 0.50, raiseAtLeast: 0.55, bluffRate: 0.10 },
  bold: { challengeBelow: 0.60, raiseAtLeast: 0.45, bluffRate: 0.20 },
};

export type LiarsDiceBotStyle = keyof typeof STYLES;
export type LiarsDiceBot = (
  observation: PlayerObservation<LiarsDicePlayerView, LiarsDiceMoves>,
  random: Pick<GameRandom, "next">,
) => number;

// A fair unknown die matches either the bid face or a wild one.
const MATCH_CHANCE = 2 / MAX_FACE;

/** tail[k] = P(at least k matches among the hidden dice). */
function binomialTails(dice: number): number[] {
  const tail = new Array<number>(dice + 1).fill(0);
  tail[0] = 1;
  for (let rolled = 1; rolled <= dice; rolled++) {
    for (let k = rolled; k >= 1; k--) {
      tail[k] = (1 - MATCH_CHANCE) * tail[k] + MATCH_CHANCE * tail[k - 1];
    }
  }
  return tail;
}

/** A simulation agent. The browser supplies its own per-seat stream for the same policy. */
export function createLiarsDiceBot(style: LiarsDiceBotStyle = "balanced"): LiarsDiceBot {
  const profile = STYLES[style];
  return ({ view, legalMoves }, random) => {
    if (!legalMoves.length) throw new RangeError("Liar's Dice bot needs at least one valid action");
    if (legalMoves.length === 1) return 0;

    const hiddenDice = view.totalDiceInPlay - view.myDice.length;
    const tail = binomialTails(hiddenDice);
    const heldCounts = new Array<number>(MAX_FACE + 1).fill(0);
    for (const die of view.myDice) heldCounts[die]++;
    const support = (face: number) => heldCounts[face] + heldCounts[WILD_FACE];
    const probability = (bid: Bid) => tail[Math.max(0, bid.quantity - support(bid.face))] ?? 0;
    const challenge = legalMoves.findIndex(move => move.type === "liar");
    const currentChance = view.currentBid ? probability(view.currentBid) : 1;
    if (challenge >= 0 && currentChance < profile.challengeBelow) return challenge;

    const raises = legalMoves.flatMap((move, index) => {
      if (move.type !== "bid") return [];
      const { quantity, face } = move.payload;
      return [{
        index, quantity, face, chance: probability(move.payload),
        expected: support(face) + hiddenDice * MATCH_CHANCE,
      }];
    });
    // Keep the quantity low, preferring the face with more support at that quantity.
    raises.sort((a, b) => a.quantity - b.quantity || b.expected - a.expected || a.face - b.face);
    const plausible = raises.find(raise => raise.chance >= profile.raiseAtLeast);
    if (plausible) {
      if (random.next() < profile.bluffRate) {
        const bluffs = raises.filter(raise =>
          !heldCounts[raise.face] && raise.quantity <= plausible.quantity + 1 &&
          raise.chance < plausible.chance && raise.chance >= 0.25);
        if (bluffs.length) return bluffs[Math.floor(random.next() * bluffs.length)].index;
      }
      return plausible.index;
    }

    // If every raise is poor, compare the best claim with the odds of a successful challenge.
    const best = raises.reduce((top, raise) => raise.chance > top.chance ? raise : top);
    return challenge >= 0 && 1 - currentChance >= best.chance ? challenge : best.index;
  };
}

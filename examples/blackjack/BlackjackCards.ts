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

// Indices in token-sets/standard-deck.json. Identical cards from different
// decks are interchangeable; the order and multiplicity in the shoe matter.
const ranks = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const suits = ["hearts", "diamonds", "clubs", "spades"];
export const rank = (card: number) => ranks[card % 13];
export const suit = (card: number) => suits[Math.floor(card / 13)];
export const label = (card: number) => rank(card) + "♥♦♣♠"[Math.floor(card / 13)];
export const points = (card: number) => Math.min(10, 1 + card % 13);

export function handTotal(cards: readonly number[]) {
  const low = cards.reduce((sum, card) => sum + points(card), 0);
  const soft = low <= 11 && cards.some(card => card % 13 === 0);
  const value = soft ? low + 10 : low;
  return { value, soft, blackjack: cards.length === 2 && value === 21, busted: value > 21 };
}

export type CountingSystem = "hilo" | "ko" | "redseven" | "wonghalves";

export function countCard(card: number, system: CountingSystem) {
  const value = points(card);
  if (system === "wonghalves") return [0, -1, 0.5, 1, 1, 1.5, 1, 0.5, 0, -0.5, -1][value];
  if (value === 7 && (system === "ko" || (system === "redseven" && card < 26))) return 1;
  return value === 1 || value === 10 ? -1 : value <= 6 ? 1 : 0;
}

export const sideBetCatalog = Object.freeze({
  perfectPairs: { label: "Perfect Pairs", max: 50, phase: "initial-deal" },
  twentyOnePlus3: { label: "21+3", max: 50, phase: "initial-deal" },
  luckyLadies: { label: "Lucky Ladies", max: 25, phase: "dealer-completion" },
  busterBlackjack: { label: "Buster Blackjack", max: 50, phase: "dealer-completion" },
  royalMatch: { label: "Royal Match", max: 50, phase: "initial-deal" },
  superSevens: { label: "Super Sevens", max: 50, phase: "initial-deal" },
} as const);
for (const offer of Object.values(sideBetCatalog)) Object.freeze(offer);

export type SideBet = keyof typeof sideBetCatalog;
export type SideBets = Partial<Record<SideBet, number>>;
export interface SideBetResult {
  stake: number;
  outcomeId: string | null;
  won: boolean;
  multiplier: number;
  totalReturn: number;
  settlementPhase: "initial-deal" | "dealer-completion";
}

function payout(id: SideBet, cards: readonly number[], up: number, dealer: readonly number[]): [string, number] | null {
  const [a, b] = cards;
  const suited = suit(a) === suit(b);
  const pair = rank(a) === rank(b);
  switch (id) {
    case "perfectPairs":
      if (!pair) return null;
      if (suited) return ["perfect", 30];
      return (a < 26) === (b < 26) ? ["colored", 10] : ["mixed", 5];
    case "twentyOnePlus3": {
      const flush = suited && suit(a) === suit(up);
      const [x, y, z] = [a % 13, b % 13, up % 13].sort((i, j) => i - j);
      if (x === z) return flush ? ["suited-three-of-kind", 100] : ["three-of-kind", 30];
      if ((x + 1 === y && y + 1 === z) || (x === 0 && y === 11 && z === 12)) {
        return flush ? ["straight-flush", 40] : ["straight", 10];
      }
      return flush ? ["flush", 5] : null;
    }
    case "luckyLadies":
      if (handTotal(cards).value !== 20) return null;
      if (a === 11 && b === 11) {
        return handTotal(dealer).blackjack ? ["queen-hearts-pair-bj", 1000] : ["queen-hearts-pair", 125];
      }
      if (suited && pair) return ["matched-20", 19];
      return suited ? ["suited-20", 9] : ["any-20", 4];
    case "busterBlackjack": {
      if (!handTotal(dealer).busted) return null;
      const n = dealer.length;
      return n >= 8 ? ["8-plus-cards", 250] : [`${n}-cards`, [2, 4, 12, 50, 100][n - 3]];
    }
    case "royalMatch":
      if (!suited) return null;
      return [rank(a), rank(b)].sort().join("") === "KQ" ? ["royal-match", 25] : ["suited", 2.5];
    case "superSevens":
      if (rank(a) !== "7" && rank(b) !== "7") return null;
      if (!pair) return ["one-seven", 3];
      if (rank(up) === "7") return a === b && b === up ? ["three-suited-sevens", 5000] : ["three-unsuited-sevens", 500];
      return suited ? ["two-suited-sevens", 100] : ["two-unsuited-sevens", 50];
  }
}

export function settleSideBet(id: SideBet, stake: number, initial: readonly number[], up: number, dealer: readonly number[]): SideBetResult {
  const win = payout(id, initial, up, dealer);
  const [outcomeId, multiplier] = win ?? [null, 0];
  return {
    stake, outcomeId, won: !!win, multiplier, totalReturn: win ? stake * (1 + multiplier) : 0,
    settlementPhase: sideBetCatalog[id].phase,
  };
}

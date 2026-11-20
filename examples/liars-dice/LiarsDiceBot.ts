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

import { mulberry32 } from "../../core/random.js";
import { MAX_FACE, MIN_FACE, WILD_FACE } from "./LiarsDiceGame.js";
import type { Bid, LiarsDiceGame, LiarsDiceRoundReveal } from "./LiarsDiceGame.js";

/** Ones count as any bid face; bids may only name faces 2–6. */
export const LIARS_DICE_RULES = { minBidFace: MIN_FACE, maxBidFace: MAX_FACE, wildFace: WILD_FACE } as const;
/** Full action strings are `liar` (challenge the previous bid) or `bid:<quantity>:<face>`. */
export const LIARS_DICE_ACTIONS = { bid: "bid", liar: "liar" } as const;

export type LiarsDiceBidFace = 2 | 3 | 4 | 5 | 6;
export type LiarsDiceBidAction = `${typeof LIARS_DICE_ACTIONS.bid}:${number}:${LiarsDiceBidFace}`;
export type LiarsDiceAction = LiarsDiceBidAction | typeof LIARS_DICE_ACTIONS.liar;
export type ParsedLiarsDiceAction =
  | { type: typeof LIARS_DICE_ACTIONS.liar }
  | { type: typeof LIARS_DICE_ACTIONS.bid; quantity: number; face: LiarsDiceBidFace };

function isBidFace(face: number): face is LiarsDiceBidFace {
  return Number.isInteger(face) && face >= MIN_FACE && face <= MAX_FACE;
}

/** Encode a bid. The game still checks the quantity ceiling and whether it raises the current bid. */
export function formatBidAction(quantity: number, face: number): LiarsDiceBidAction {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || !isBidFace(face)) {
    throw new RangeError(`Invalid Liar's Dice bid: ${quantity}x${face}`);
  }
  return `${LIARS_DICE_ACTIONS.bid}:${quantity}:${face}`;
}

/** Parse a canonical action string; return null for malformed input. */
export function parseLiarsDiceAction(action: string): ParsedLiarsDiceAction | null {
  if (action === LIARS_DICE_ACTIONS.liar) return { type: LIARS_DICE_ACTIONS.liar };
  const match = /^bid:([1-9]\d*):(\d)$/.exec(action);
  if (!match || match[0] !== action) return null;
  const quantity = Number(match[1]);
  const face = Number(match[2]);
  return Number.isSafeInteger(quantity) && isBidFace(face)
    ? { type: LIARS_DICE_ACTIONS.bid, quantity, face }
    : null;
}

export interface LiarsDicePlayerView {
  playerIndex: number;
  myDice: number[];
  players: { playerIndex: number; diceCount: number; alive: boolean }[];
  currentBid: Bid | null;
  lastBidder: number | null;
  /** Null when the game is complete. */
  currentPlayer: number | null;
  roundNumber: number;
  totalDiceInPlay: number;
  lastAction: string | null;
  /** Previous completed round, not any opponent's current roll. */
  lastReveal: LiarsDiceRoundReveal | null;
  winner: number | null;
}

/** Detached seat snapshot. Keep the raw game private: this view does not hide
 * engine state from code that already holds the game. */
export function buildPlayerView(game: LiarsDiceGame, playerIndex: number): LiarsDicePlayerView {
  if (!Number.isInteger(playerIndex) || playerIndex < 0 || playerIndex >= game.numPlayers) {
    throw new RangeError(`No Liar's Dice seat ${playerIndex}`);
  }
  const observation = game.getObservation(playerIndex);
  const players = [...observation.otherPlayers];
  players.splice(playerIndex, 0, {
    playerIndex,
    diceCount: observation.myDiceCount,
    alive: observation.myAlive,
  });
  const bid = observation.currentBid;

  return {
    playerIndex,
    myDice: observation.myDice,
    players,
    currentBid: bid ? { quantity: bid.quantity, face: bid.face } : null,
    lastBidder: observation.lastBidder,
    currentPlayer: observation.winner === null ? observation.currentPlayer : null,
    roundNumber: observation.roundNumber,
    totalDiceInPlay: observation.totalDiceInPlay,
    lastAction: observation.lastAction,
    lastReveal: observation.lastReveal,
    winner: observation.winner,
  };
}

export type LiarsDiceBotStyle = "cautious" | "balanced" | "bold";

export interface LiarsDiceBot {
  readonly style: LiarsDiceBotStyle;
  /** Pick from the supplied legal actions; throws when the list is empty. */
  chooseAction(view: LiarsDicePlayerView, validActions: string[]): string;
}

const STYLES = {
  cautious: { challengeBelow: 0.36, raiseAtLeast: 0.65, bluffRate: 0.04 },
  balanced: { challengeBelow: 0.50, raiseAtLeast: 0.55, bluffRate: 0.10 },
  bold: { challengeBelow: 0.60, raiseAtLeast: 0.45, bluffRate: 0.20 },
} as const;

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

export function createLiarsDiceBot(options?: { style?: LiarsDiceBotStyle; seed?: number }): LiarsDiceBot {
  const style = options?.style ?? "balanced";
  const profile = STYLES[style];
  const random = mulberry32((options?.seed ?? Math.random() * 0x100000000) >>> 0);

  return {
    style,
    chooseAction(view, validActions) {
      if (!validActions.length) throw new RangeError("Liar's Dice bot needs at least one valid action");
      if (validActions.length === 1) return validActions[0];

      const hiddenDice = view.totalDiceInPlay - view.myDice.length;
      const tail = binomialTails(hiddenDice);
      const heldCounts = new Array<number>(MAX_FACE + 1).fill(0);
      for (const die of view.myDice) heldCounts[die]++;
      const support = (face: number) => heldCounts[face] + heldCounts[WILD_FACE];
      const probability = (bid: Bid) => tail[Math.max(0, bid.quantity - support(bid.face))] ?? 0;
      const canChallenge = validActions.includes(LIARS_DICE_ACTIONS.liar) && view.currentBid !== null;
      const currentChance = view.currentBid ? probability(view.currentBid) : 1;
      if (canChallenge && currentChance < profile.challengeBelow) return LIARS_DICE_ACTIONS.liar;

      const raises = validActions.flatMap(action => {
        const bid = parseLiarsDiceAction(action);
        if (bid?.type !== LIARS_DICE_ACTIONS.bid) return [];
        return [{
          action,
          ...bid,
          chance: probability(bid),
          expected: support(bid.face) + hiddenDice * MATCH_CHANCE,
        }];
      });
      // Keep the quantity low, preferring the face with more support at that quantity.
      const cheapestFirst = raises.sort((a, b) =>
        a.quantity - b.quantity || b.expected - a.expected || a.face - b.face);
      const plausible = cheapestFirst.find(raise => raise.chance >= profile.raiseAtLeast);
      if (plausible) {
        if (random() < profile.bluffRate) {
          const bluffs = cheapestFirst.filter(raise =>
            !heldCounts[raise.face] && raise.quantity <= plausible.quantity + 1 &&
            raise.chance < plausible.chance && raise.chance >= 0.25);
          if (bluffs.length) return bluffs[Math.floor(random() * bluffs.length)].action;
        }
        return plausible.action;
      }

      // If every raise is poor, compare the best remaining claim with our
      // odds of a successful challenge. Sorting above breaks equal-odds ties.
      const best = cheapestFirst.reduce<(typeof cheapestFirst)[number] | undefined>((top, raise) =>
        !top || raise.chance > top.chance ? raise : top, undefined);
      if (canChallenge && (!best || 1 - currentChance >= best.chance)) return LIARS_DICE_ACTIONS.liar;
      return best?.action ?? validActions[0];
    },
  };
}

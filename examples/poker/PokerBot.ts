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

import { mulberry32 } from "../../core/random.js";
import { compareHands, evaluateHand, getRankValue, type Card } from "./HandEvaluator.js";
import type { PlayerState, PokerGame, PokerPhase } from "./PokerGame.js";

export type PokerActionMode = "basic" | "extended";
export type PokerActionKind = "fold" | "check" | "call" | "raise" | "allIn";
export type PokerActionDescription =
  | { readonly kind: Exclude<PokerActionKind, "raise">; readonly label: string }
  | { readonly kind: "raise"; readonly label: string; readonly potFraction: readonly [number, number] };

const FOLD = { kind: "fold", label: "Fold" } as const;
const CHECK = { kind: "check", label: "Check" } as const;
const CALL = { kind: "call", label: "Call" } as const;
const HALF_POT = { kind: "raise", label: "Raise ½", potFraction: [1, 2] } as const;
const POT = { kind: "raise", label: "Raise Pot", potFraction: [1, 1] } as const;
const ALL_IN = { kind: "allIn", label: "All-In" } as const;

/** Indexed exactly like PokerGame.getValidActions(). Raises add the rounded-down
 * fraction of the current pot on top of the call, subject to the minimum raise. */
export const POKER_ACTIONS = {
  basic: [FOLD, CHECK, CALL, HALF_POT, POT, ALL_IN],
  extended: [
    FOLD, CHECK, CALL,
    { kind: "raise", label: "Raise ⅓", potFraction: [1, 3] },
    HALF_POT,
    { kind: "raise", label: "Raise ⅔", potFraction: [2, 3] },
    POT,
    { kind: "raise", label: "Raise 1.5x", potFraction: [3, 2] },
    { kind: "raise", label: "Raise 2x", potFraction: [2, 1] },
    ALL_IN,
  ],
} as const satisfies Record<PokerActionMode, readonly PokerActionDescription[]>;

export interface PokerActionOption {
  index: number;
  kind: PokerActionKind;
  label: string;
  /** Chips this action would add to the pot, including any call. */
  amount: number;
}

export interface PokerSeatView {
  name: string;
  chips: number;
  currentBet: number;
  /** Total contribution over the hand, net of any uncalled-bet refund. */
  committed: number;
  folded: boolean;
  allIn: boolean;
}

export interface PokerPlayerView {
  player: PokerSeatView;
  opponent: PokerSeatView;
  holeCards: Card[];
  opponentHoleCards: Card[] | null;
  communityCards: Card[];
  /** PokerGame retains the final pot amount for display after awarding it. */
  pot: number;
  currentBet: number;
  toCall: number;
  /** Minimum raise increment above the call (not a raise-to amount). */
  minRaise: number;
  phase: PokerPhase;
  dealer: string;
  smallBlindPlayer: string;
  bigBlindPlayer: string;
  smallBlind: number;
  bigBlind: number;
  currentPlayer: string | null;
  /** One-based hand number, or 0 before the first deal. */
  handNumber: number;
  actionMode: PokerActionMode;
  validMask: boolean[];
  actions: PokerActionOption[];
  winner: string | null;
  winners: string[];
  isSplit: boolean;
  /** Pot awards by player name; uncalled bets are recorded in refunds. */
  payouts: Record<string, number>;
  refunds: Record<string, number>;
  winningHand: string | null;
}

function publicSeat(player: PlayerState): PokerSeatView {
  return {
    name: player.name,
    chips: player.chips,
    currentBet: player.currentBet,
    committed: player.totalBetThisRound,
    folded: player.folded,
    allIn: player.allIn,
  };
}

function copyCards(cards: Card[]): Card[] {
  return cards.map(({ rank, suit }) => ({ rank, suit }));
}

function raiseIncrement(pot: number, [numerator, denominator]: readonly [number, number]): number {
  return Math.floor(pot * numerator / denominator);
}

/** Returns a detached display snapshot for one seat. The game itself remains
 * private; this is not a security boundary for clients given the raw game. */
export function buildPlayerView(game: PokerGame, playerName: string): PokerPlayerView {
  const state = game.getState();
  const playerIndex = state.players.findIndex(({ name }) => name === playerName);
  if (state.players.length !== 2 || playerIndex < 0) {
    throw new RangeError(`No heads-up poker seat for ${playerName}`);
  }

  const player = state.players[playerIndex];
  const opponent = state.players[1 - playerIndex];
  const dealt = player.holeCards.length === 2;

  // Showdown resolves synchronously to "complete"; neither seat mucks in
  // PokerGame, but a fold (even on a full board) never exposes either hand.
  const showdown = (state.phase === "showdown" || (
    state.phase === "complete" && state.winners.length > 0
    && state.winningHand !== "fold" && state.winningHand !== "last player"
  )) && state.communityCards.length === 5 && !player.folded && !opponent.folded;

  const betting = dealt && state.phase !== "showdown" && state.phase !== "complete";
  const acting = state.players[state.currentPlayerIndex];
  const currentPlayer = betting && !acting.folded && !acting.allIn ? acting.name : null;
  const toCall = betting ? Math.max(0, state.currentBet - player.currentBet) : 0;
  const actionMode = game.getNumActions() === POKER_ACTIONS.extended.length ? "extended" : "basic";
  const descriptions = POKER_ACTIONS[actionMode];
  const validMask = currentPlayer === playerName
    ? game.getValidActions()
    : descriptions.map(() => false);

  return {
    player: publicSeat(player),
    opponent: publicSeat(opponent),
    holeCards: copyCards(player.holeCards),
    opponentHoleCards: showdown ? copyCards(opponent.holeCards) : null,
    communityCards: copyCards(state.communityCards),
    pot: state.pot,
    currentBet: state.currentBet,
    toCall,
    minRaise: state.lastRaiseAmount,
    phase: state.phase,
    dealer: state.players[state.dealerIndex].name,
    smallBlindPlayer: state.players[state.dealerIndex].name,
    bigBlindPlayer: state.players[1 - state.dealerIndex].name,
    smallBlind: state.smallBlind,
    bigBlind: state.bigBlind,
    currentPlayer,
    handNumber: state.handNumber,
    actionMode,
    validMask,
    actions: descriptions.map((action, index) => ({
      index,
      kind: action.kind,
      label: action.label,
      amount: !betting ? 0
        : action.kind === "call" ? Math.min(toCall, player.chips)
        : action.kind === "allIn" ? player.chips
        : action.kind === "raise" ? toCall + raiseIncrement(state.pot, action.potFraction)
        : 0,
    })),
    winner: state.winner,
    winners: [...state.winners],
    isSplit: state.winners.length > 1,
    payouts: { ...state.payouts },
    refunds: { ...state.refunds },
    winningHand: state.winningHand,
  };
}

export type PokerBotStyle = "tight" | "balanced" | "loose";

export interface PokerBot {
  readonly style: PokerBotStyle;
  /** Throws when no index is legal (e.g. a completed hand). */
  chooseAction(view: PokerPlayerView, validMask: boolean[]): number;
}

const STYLES = {
  tight: { valueThreshold: 0.68, callMargin: 0.065, bluffRate: 0.04 },
  balanced: { valueThreshold: 0.61, callMargin: 0.025, bluffRate: 0.10 },
  loose: { valueThreshold: 0.56, callMargin: -0.015, bluffRate: 0.19 },
} as const;

function startingStrength(hole: Card[]): number {
  if (hole.length !== 2) return 0;
  const [a, b] = hole.map(({ rank }) => getRankValue(rank));
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  if (high === low) return 0.52 + 0.027 * (high - 2);
  const gap = Math.min(high - low, high === 14 ? low - 1 : Infinity);
  return 0.245 + 0.23 * (high - 2) / 12 + 0.19 * (low - 2) / 12
    + (hole[0].suit === hole[1].suit ? 0.035 : 0)
    + (gap === 1 ? 0.034 : gap === 2 ? 0.018 : 0);
}

function madeStrength(hole: Card[], board: Card[]): number {
  const hand = evaluateHand([...hole, ...board]);
  const holeRanks = hole.map(({ rank }) => getRankValue(rank));
  const boardRanks = board.map(({ rank }) => getRankValue(rank));
  const highestHole = Math.max(...holeRanks);
  const highCard = 0.08 + 0.14 * (highestHole / 14) ** 2
    + (highestHole > Math.max(...boardRanks) ? 0.04 : 0);
  // Don't value-bet a straight, flush or full house that everyone already has.
  if (board.length === 5 && compareHands(hand, evaluateHand(board)) === 0) {
    return hand.rank >= 4 ? 0.42 : highCard;
  }

  const [first, second] = hand.tiebreakers;
  switch (hand.rank) {
    case 0: return highCard;
    case 1: {
      if (!holeRanks.includes(first)) return highCard + 0.04; // Pair on board.
      const higher = new Set(boardRanks.filter(rank => rank > first)).size;
      if (higher === 0) return 0.65 + 0.09 * second / 14;
      if (higher === 1) return 0.52 + 0.06 * first / 14;
      return 0.39 + 0.08 * first / 14;
    }
    case 2: {
      if (holeRanks.includes(first) && holeRanks.includes(second)) return 0.81;
      const pair = holeRanks.find(rank => rank === first || rank === second);
      return pair !== undefined ? 0.56 + 0.12 * pair / 14 : highCard + 0.06;
    }
    case 3: return holeRanks.includes(first) ? 0.87 : 0.32 + 0.08 * second / 14;
    case 4: return 0.89;
    case 5: return 0.93;
    default: return 0.98;
  }
}

/** Estimate straight/flush outs from public cards. Merge combo draw outs and
 * ignore board-only draws. An ace can play low in a wheel draw. */
function drawOuts(hole: Card[], board: Card[]): number {
  const suits = ["hearts", "diamonds", "clubs", "spades"];
  const cards = [...hole, ...board];
  const ranks = new Set(cards.map(({ rank }) => getRankValue(rank)));
  if (ranks.has(14)) ranks.add(1);
  const boardRanks = new Set(board.map(({ rank }) => getRankValue(rank)));
  if (boardRanks.has(14)) boardRanks.add(1);
  const missingRanks = new Set<number>();
  let madeStraight = false;
  for (let low = 1; low <= 10; low++) {
    const run = [low, low + 1, low + 2, low + 3, low + 4];
    const missing = run.filter(rank => !ranks.has(rank));
    if (!missing.length) madeStraight = true;
    if (missing.length === 1 && run.filter(rank => boardRanks.has(rank)).length < 4) {
      missingRanks.add(missing[0] === 1 ? 14 : missing[0]);
    }
  }
  if (madeStraight) missingRanks.clear();

  const flushSuit = suits.find(suit =>
    cards.filter(card => card.suit === suit).length === 4 && hole.some(card => card.suit === suit));
  let outs = 0;
  for (let rank = 2; rank <= 14; rank++) {
    for (const suit of suits) {
      if ((missingRanks.has(rank) || suit === flushSuit)
        && !cards.some(card => card.suit === suit && getRankValue(card.rank) === rank)) outs++;
    }
  }
  return outs;
}

export function createPokerBot(options?: { style?: PokerBotStyle; seed?: number }): PokerBot {
  const style = options?.style ?? "balanced";
  const profile = STYLES[style];
  const random = mulberry32((options?.seed ?? Math.random() * 0x100000000) >>> 0);

  return {
    style,
    chooseAction(view, validMask) {
      const fallback = validMask.findIndex(Boolean);
      if (fallback < 0) throw new RangeError("Cannot choose a poker action without a legal index");

      const descriptions: readonly PokerActionDescription[] = POKER_ACTIONS[view.actionMode];
      const check = descriptions.findIndex(action => action.kind === "check");
      const call = descriptions.findIndex(action => action.kind === "call");
      const fold = descriptions.findIndex(action => action.kind === "fold");
      const allIn = descriptions.findIndex(action => action.kind === "allIn");
      const { holeCards, communityCards, player, opponent, toCall, pot, bigBlind } = view;
      const preflop = communityCards.length === 0;
      const strength = preflop ? startingStrength(holeCards) : madeStrength(holeCards, communityCards);
      const callCost = Math.min(toCall, player.chips);
      const shortCall = validMask[allIn] && player.chips <= toCall;
      const effectivePot = Math.max(0, pot - (toCall - callCost));
      const potOdds = callCost > 0 ? callCost / (effectivePot + callCost) : 0;
      const pressure = callCost / Math.max(1, player.chips);

      const outs = communityCards.length === 3 || communityCards.length === 4
        ? drawOuts(holeCards, communityCards) : 0;
      const unseen = 52 - communityCards.length - holeCards.length;
      const nextCard = outs / unseen;
      // Discount a second card when another bet could make it costly to see.
      const runout = shortCall || opponent.allIn || callCost === player.chips ? 1 : 0.35;
      const drawChance = communityCards.length === 3
        ? nextCard + runout * (1 - nextCard) * outs / (unseen - 1)
        : nextCard;
      const equity = strength + (1 - strength) * drawChance * 0.8;

      function sizedRaise(targetFraction: number): number | undefined {
        const cover = Math.max(0, opponent.chips - (view.currentBet - opponent.currentBet));
        let best: number | undefined;
        let closest = Infinity;
        descriptions.forEach((action, index) => {
          if (action.kind !== "raise" || !validMask[index]) return;
          const increment = raiseIncrement(pot, action.potFraction);
          if (increment > cover) return;
          const distance = Math.abs(increment - targetFraction * pot);
          if (distance < closest) {
            closest = distance;
            best = index;
          }
        });
        return best;
      }

      const raiseThreshold = profile.valueThreshold + (toCall > bigBlind ? 0.10 : 0);
      if (!opponent.allIn && !shortCall && strength >= raiseThreshold) {
        const bigValue = strength >= (preflop ? 0.74 : 0.78);
        const target = bigValue ? 0.85 + random() * 0.25 : 0.45 + random() * 0.15;
        const raise = sizedRaise(target);
        if (raise !== undefined) return raise;

        // Only use a shove for value when the stack is short relative to the
        // pot and the opponent can cover the raise.
        const shove = player.chips - toCall;
        if (validMask[allIn] && bigValue && shove <= Math.max(bigBlind, pot)
          && shove <= opponent.chips - (view.currentBet - opponent.currentBet)) return allIn;
      }

      if (validMask[check]) {
        const bluffRate = profile.bluffRate * (view.dealer === player.name ? 1.25 : 1)
          * (outs >= 8 ? 1.5 : 1);
        if (!opponent.allIn && strength < raiseThreshold && random() < bluffRate) {
          const bluff = sizedRaise(0.5);
          if (bluff !== undefined) return bluff;
        }
        return check;
      }

      // Extra caution when risking a large portion of the stack or facing a
      // re-raise; equity and outs are estimates, not a solved opponent range.
      const margin = profile.callMargin + 0.12 * pressure + (toCall > bigBlind ? 0.05 : 0);
      if (equity >= potOdds + margin) {
        if (validMask[call]) return call;
        if (shortCall) return allIn;
      }
      return validMask[fold] ? fold : fallback;
    },
  };
}

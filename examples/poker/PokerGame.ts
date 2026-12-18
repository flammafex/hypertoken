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

/**
 * Heads-up no-limit Texas Hold'em with discrete bet sizes. Each match is one
 * hand: setup shuffles, posts the blinds and deals; the moves are the betting
 * decisions. A host plays a session by creating the next hand from
 * nextPokerHand(), which carries the stacks forward and moves the button.
 */

import { defineGame, type DeepReadonly, type GameInstance, type GameMove, type GameRandom, type PlayerObservation } from "hypertoken-monorepo";
import { compareHands, evaluateHand, type Card } from "./HandEvaluator.js";

export type PokerPhase = "preflop" | "flop" | "turn" | "river" | "showdown" | "complete";
export type PokerActionMode = "basic" | "extended";
export type PokerActionKind = "fold" | "check" | "call" | "raise" | "allIn";
/** A raise adds this fraction of the current pot on top of the call. */
export type PotFraction = readonly [number, number];

export type PokerMoves = {
  fold: void;
  check: void;
  call: void;
  raise: { potFraction: PotFraction };
  allIn: void;
};
export type PokerMove = GameMove<PokerMoves>;

export type PokerActionDescription =
  | { readonly kind: Exclude<PokerActionKind, "raise">; readonly label: string }
  | { readonly kind: "raise"; readonly label: string; readonly potFraction: PotFraction };

const FOLD = { kind: "fold", label: "Fold" } as const;
const CHECK = { kind: "check", label: "Check" } as const;
const CALL = { kind: "call", label: "Call" } as const;
const HALF_POT = { kind: "raise", label: "Raise ½", potFraction: [1, 2] } as const;
const POT = { kind: "raise", label: "Raise Pot", potFraction: [1, 1] } as const;
const ALL_IN = { kind: "allIn", label: "All-In" } as const;

/** The fixed action layouts. A policy's action IDs are indices into these lists. */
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

/** Basic layout indices. */
export const BASIC_ACTIONS = {
  FOLD: 0, CHECK: 1, CALL: 2, RAISE_HALF_POT: 3, RAISE_POT: 4, ALL_IN: 5,
} as const;

/** Extended layout indices. */
export const EXTENDED_ACTIONS = {
  FOLD: 0, CHECK: 1, CALL: 2, RAISE_THIRD_POT: 3, RAISE_HALF_POT: 4, RAISE_TWO_THIRDS: 5,
  RAISE_POT: 6, RAISE_1_5X_POT: 7, RAISE_2X_POT: 8, ALL_IN: 9,
} as const;

/** The chips a raise adds above the call. Whole-pot multiples are exact; fractions round down. */
export function raiseIncrement(pot: number, [numerator, denominator]: PotFraction): number {
  return denominator === 1 ? pot * numerator : Math.floor(pot * numerator / denominator);
}

/** The move for an index in the layout. */
export function pokerMove(mode: PokerActionMode, index: number): PokerMove {
  const action: PokerActionDescription | undefined = POKER_ACTIONS[mode][index];
  if (!action) throw new RangeError(`No ${mode} poker action ${index}`);
  return action.kind === "raise"
    ? { type: "raise", payload: { potFraction: action.potFraction } }
    : { type: action.kind };
}

/** The index of a move in the layout, or -1. */
export function pokerActionId(mode: PokerActionMode, move: DeepReadonly<PokerMove>): number {
  return POKER_ACTIONS[mode].findIndex((action: PokerActionDescription) => action.kind === move.type && (
    action.kind !== "raise" || (move.type === "raise" &&
      action.potFraction[0] === move.payload.potFraction[0] && action.potFraction[1] === move.payload.potFraction[1])
  ));
}

/** One seat at the table. `holeCards` is private outside the host. */
export interface PlayerState {
  name: string;
  chips: number;
  holeCards: Card[];
  currentBet: number;
  totalBetThisRound: number;
  folded: boolean;
  allIn: boolean;
}

/** The host's position. `deck` holds the remaining board cards, next card last. */
export interface PokerHandState {
  players: PlayerState[];
  communityCards: Card[];
  pot: number;
  currentBet: number;
  phase: PokerPhase;
  currentPlayerIndex: number;
  dealerIndex: number;
  smallBlind: number;
  bigBlind: number;
  lastRaiseAmount: number;
  actionsThisRound: number;
  winner: string | null;
  winningHand: string | null;
  deck: Card[];
  handNumber: number;
  startingChips: number;
  actionMode: PokerActionMode;
  winners: string[];
  /** Pot awards, not including uncalled-bet refunds. */
  payouts: Record<string, number>;
  refunds: Record<string, number>;
  lastAction: { player: string; move: PokerMove } | null;
}

export interface PokerConfig {
  smallBlind?: number;
  bigBlind?: number;
  /** A new player's stack, and the rebuy for an empty one. */
  startingChips?: number;
  /** The two seat IDs, in seat order. */
  playerNames?: string[];
  /** Ten policy slots instead of six. */
  extendedActions?: boolean;
  /** Chips per seat at the start of this hand. Defaults to startingChips. */
  stacks?: number[];
  /** The button's seat, which posts the small blind. Defaults to seat 1. */
  dealer?: number;
  /** One-based. Defaults to 1. */
  handNumber?: number;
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
  /** Shown only at a contested showdown. */
  opponentHoleCards: Card[] | null;
  communityCards: Card[];
  /** The final pot remains for display after it is awarded. */
  pot: number;
  currentBet: number;
  toCall: number;
  /** Minimum raise increment above the call (not a raise-to amount). */
  minRaise: number;
  actionsThisRound: number;
  phase: PokerPhase;
  dealer: string;
  smallBlindPlayer: string;
  bigBlindPlayer: string;
  smallBlind: number;
  bigBlind: number;
  startingChips: number;
  currentPlayer: string | null;
  handNumber: number;
  actionMode: PokerActionMode;
  lastAction: { player: string; move: PokerMove } | null;
  winner: string | null;
  winners: string[];
  isSplit: boolean;
  /** Pot awards by player name; uncalled bets are recorded in refunds. */
  payouts: Record<string, number>;
  refunds: Record<string, number>;
  winningHand: string | null;
}

export type PokerMatch = GameInstance<PokerHandState, PokerMoves, PokerPlayerView>;

const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const SUITS = ["hearts", "diamonds", "clubs", "spades"];

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function pokerConfig(config: PokerConfig = {}) {
  const {
    smallBlind = 1, bigBlind = 2, startingChips = 100, playerNames = ["player_0", "player_1"],
    extendedActions = false, dealer = 1, handNumber = 1,
  } = config;
  const stacks = config.stacks ?? [startingChips, startingChips];
  if (!positive(smallBlind) || !positive(bigBlind) || !positive(startingChips)) {
    throw new RangeError("Blinds and starting chips must be positive numbers");
  }
  if (!Array.isArray(playerNames) || playerNames.length !== 2 || new Set(playerNames).size !== 2 ||
      !playerNames.every(name => typeof name === "string" && name.trim())) {
    throw new RangeError("Heads-up poker needs two distinct player names");
  }
  if (!Array.isArray(stacks) || stacks.length !== 2 || !stacks.every(chips => Number.isFinite(chips) && chips >= 0)) {
    throw new RangeError("Expected a nonnegative chip count for each seat");
  }
  if (dealer !== 0 && dealer !== 1) throw new RangeError("The dealer must be seat 0 or 1");
  if (!Number.isSafeInteger(handNumber) || handNumber < 1) throw new RangeError("Hand numbers start at 1");
  const actionMode: PokerActionMode = extendedActions ? "extended" : "basic";
  return { smallBlind, bigBlind, startingChips, playerNames: [...playerNames], stacks: [...stacks], dealer, handNumber, actionMode };
}

/** The options for the following hand: same table, current stacks, next button. */
export function nextPokerHand(state: DeepReadonly<PokerHandState>): PokerConfig {
  if (state.phase !== "complete") throw new Error("Finish the current hand before carrying stacks forward");
  return {
    smallBlind: state.smallBlind, bigBlind: state.bigBlind, startingChips: state.startingChips,
    playerNames: state.players.map(player => player.name),
    extendedActions: state.actionMode === "extended",
    stacks: state.players.map(player => player.chips),
    dealer: 1 - state.dealerIndex, handNumber: state.handNumber + 1,
  };
}

function emptyPayouts(players: readonly { name: string }[]): Record<string, number> {
  return Object.fromEntries(players.map(({ name }) => [name, 0]));
}

/** A mutable draft used only inside setup or a single move. */
class Table {
  constructor(readonly s: PokerHandState) {}

  private get current() {
    return this.s.players[this.s.currentPlayerIndex];
  }

  deal() {
    const { s } = this;
    // Heads-up: the button posts the small blind and acts first preflop.
    const sb = s.dealerIndex;
    const bb = 1 - sb;
    this.postBlind(sb, s.smallBlind);
    this.postBlind(bb, s.bigBlind);
    s.currentBet = Math.max(...s.players.map(player => player.currentBet));
    for (let i = 0; i < 2; i++) {
      for (const player of s.players) player.holeCards.push(s.deck.pop()!);
    }
    s.currentPlayerIndex = sb;
    if (s.players.some(player => player.allIn)) this.advance();
  }

  private postBlind(index: number, amount: number) {
    const player = this.s.players[index];
    this.pay(player, Math.min(amount, player.chips));
  }

  act(move: PokerMove) {
    const { s } = this;
    const player = this.current;
    s.lastAction = { player: player.name, move };
    switch (move.type) {
      case "fold":
        player.folded = true;
        return this.endHand([s.players[1 - s.currentPlayerIndex].name], "fold");
      case "check":
        break;
      case "call":
        this.pay(player, Math.min(s.currentBet - player.currentBet, player.chips));
        break;
      case "raise": {
        const raise = raiseIncrement(s.pot, move.payload.potFraction);
        this.pay(player, Math.min(s.currentBet - player.currentBet + raise, player.chips));
        if (player.currentBet > s.currentBet) {
          s.lastRaiseAmount = player.currentBet - s.currentBet;
          s.currentBet = player.currentBet;
        }
        break;
      }
      case "allIn": {
        this.pay(player, player.chips);
        if (player.currentBet > s.currentBet) {
          // A short all-in raise doesn't reduce the full-raise increment.
          const raise = player.currentBet - s.currentBet;
          if (raise >= s.lastRaiseAmount) s.lastRaiseAmount = raise;
          s.currentBet = player.currentBet;
        }
        break;
      }
    }
    s.actionsThisRound++;
    this.advance();
  }

  private pay(player: PlayerState, amount: number) {
    player.chips -= amount;
    player.currentBet += amount;
    player.totalBetThisRound += amount;
    this.s.pot += amount;
    if (player.chips === 0) player.allIn = true;
  }

  private advance() {
    const { s } = this;
    if (s.phase === "complete") return;
    if (s.players.some(player => player.allIn)) {
      // If the other player still owes chips, let them respond. Otherwise
      // no further betting is possible, including after a short blind.
      const responder = s.players.findIndex(player =>
        !player.folded && !player.allIn && player.currentBet < s.currentBet);
      if (responder >= 0) {
        s.currentPlayerIndex = responder;
      } else {
        while (s.communityCards.length < 5) s.communityCards.push(s.deck.pop()!);
        s.phase = "showdown";
        this.showdown();
      }
      return;
    }
    const matched = s.players.every(player => player.currentBet === s.currentBet);
    // In particular, the big blind must still get an option after a limp.
    if (matched && s.actionsThisRound >= 2) {
      this.nextStreet();
    } else {
      s.currentPlayerIndex = 1 - s.currentPlayerIndex;
    }
  }

  private resetStreetBetting() {
    const { s } = this;
    for (const player of s.players) player.currentBet = 0;
    s.currentBet = 0;
    s.lastRaiseAmount = s.bigBlind;
    s.actionsThisRound = 0;
  }

  private nextStreet() {
    const { s } = this;
    this.resetStreetBetting();
    // After the flop the big blind, out of position, acts first.
    s.currentPlayerIndex = 1 - s.dealerIndex;
    const deal = (count: number) => {
      for (let i = 0; i < count; i++) s.communityCards.push(s.deck.pop()!);
    };
    switch (s.phase) {
      case "preflop": s.phase = "flop"; deal(3); break;
      case "flop": s.phase = "turn"; deal(1); break;
      case "turn": s.phase = "river"; deal(1); break;
      case "river": s.phase = "showdown"; this.showdown(); break;
    }
  }

  private showdown() {
    const { players, communityCards } = this.s;
    const [a, b] = players.map(player => evaluateHand([...player.holeCards, ...communityCards]));
    const comparison = compareHands(a, b);
    const winners = comparison === 0 ? players : [players[comparison > 0 ? 0 : 1]];
    this.endHand(winners.map(player => player.name), comparison < 0 ? b.name : a.name);
  }

  private endHand(winners: string[], reason: string) {
    const { s } = this;
    const [first, second] = s.players;
    const difference = first.totalBetThisRound - second.totalBetThisRound;
    if (difference !== 0) {
      // Heads-up: the excess over the other contribution is uncalled, whether
      // the other player folded or called short.
      const unmatched = difference > 0 ? first : second;
      const refund = Math.abs(difference);
      unmatched.chips += refund;
      unmatched.totalBetThisRound -= refund;
      s.pot -= refund;
      s.refunds = { ...s.refunds, [unmatched.name]: refund };
    }
    s.winner = winners.length === 1 ? winners[0] : null;
    s.winners = winners;
    s.winningHand = reason;
    const share = winners.length === 1 ? s.pot : Math.floor(s.pot / winners.length);
    const oddChips = s.pot - share * winners.length;
    // An odd chip goes to the big blind, left of the button.
    const bigBlind = s.players[1 - s.dealerIndex].name;
    const payouts = emptyPayouts(s.players);
    for (const name of winners) {
      const amount = share + (name === bigBlind ? oddChips : 0);
      s.players.find(p => p.name === name)!.chips += amount;
      payouts[name] = amount;
    }
    s.payouts = payouts;
    this.resetStreetBetting();
    s.phase = "complete";
  }
}

// Fisher-Yates with one word per swap, so a hand seed deals the same cards
// as the previous game's reset(seed).
function shuffledDeck(random: GameRandom): Card[] {
  const deck = SUITS.flatMap(suit => RANKS.map(rank => ({ rank, suit })));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random.next() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  // Only four hole cards and five board cards can ever be drawn. Keep the
  // full shuffle's deal and cursor without copying 43 unused cards per move.
  return deck.slice(-9);
}

function play(state: DeepReadonly<PokerHandState>, move: PokerMove): PokerHandState {
  // Cards and settled amounts are values. Only the stacks, deck and board
  // can be edited in place during a decision.
  const table = new Table({
    ...state, deck: [...state.deck], communityCards: [...state.communityCards],
    players: state.players.map(player => ({ ...player, holeCards: [...player.holeCards] })),
    winners: [...state.winners],
  });
  table.act(move);
  return table.s;
}

function isLegal(view: DeepReadonly<PokerPlayerView>, action: PokerActionDescription): boolean {
  const { player, opponent, toCall } = view;
  switch (action.kind) {
    case "fold": return true;
    case "check": return toCall === 0;
    case "call": return toCall > 0 && player.chips >= toCall;
    // Against an all-in opponent nobody can respond to a raise. All-in
    // remains available when it is a full or partial call.
    case "allIn": return player.chips > 0 && (!opponent.allIn || player.chips <= toCall);
    case "raise": {
      const amount = raiseIncrement(view.pot, action.potFraction);
      return !opponent.allIn && player.chips > toCall + amount && amount >= view.minRaise;
    }
  }
}

function seatView(player: DeepReadonly<PlayerState>): PokerSeatView {
  return {
    name: player.name, chips: player.chips, currentBet: player.currentBet,
    committed: player.totalBetThisRound, folded: player.folded, allIn: player.allIn,
  };
}

export const poker = defineGame<PokerHandState, PokerMoves, PokerConfig, PokerPlayerView>({
  id: "poker",
  version: 1,
  setup(options, { random }) {
    const config = pokerConfig(options);
    const players: PlayerState[] = config.playerNames.map((name, i) => ({
      name,
      // An empty stack rebuys, as between the previous game's hands.
      chips: config.stacks[i] || config.startingChips,
      holeCards: [], currentBet: 0, totalBetThisRound: 0, folded: false, allIn: false,
    }));
    const table = new Table({
      players, deck: shuffledDeck(random), communityCards: [], pot: 0, currentBet: 0, phase: "preflop",
      currentPlayerIndex: 0, dealerIndex: config.dealer, smallBlind: config.smallBlind, bigBlind: config.bigBlind,
      lastRaiseAmount: config.bigBlind, actionsThisRound: 0, winner: null, winningHand: null,
      handNumber: config.handNumber, startingChips: config.startingChips, actionMode: config.actionMode,
      winners: [], payouts: emptyPayouts(players), refunds: emptyPayouts(players),
      lastAction: null,
    });
    // A short blind can settle the hand before anyone acts.
    table.deal();
    return table.s;
  },
  observations: {
    players: state => state.players.map(player => player.name),
    // The table lists both recipients of a split pot. For simulations a
    // split is a draw, not a team win.
    status: state => state.phase === "complete"
      ? { phase: "finished", winners: state.winner === null ? [] : [state.winner] }
      : { phase: "playing", activePlayers: [state.players[state.currentPlayerIndex].name] },
    view({ state, player: name }) {
      const seat = state.players.findIndex(p => p.name === name);
      const player = state.players[seat];
      const opponent = state.players[1 - seat];
      // Showdown resolves synchronously; a fold, even on a full board, never shows a hand.
      const showdown = state.phase === "complete" && state.communityCards.length === 5 && !player.folded && !opponent.folded;
      const betting = state.phase !== "showdown" && state.phase !== "complete";
      const acting = state.players[state.currentPlayerIndex];
      return {
        player: seatView(player),
        opponent: seatView(opponent),
        holeCards: player.holeCards,
        opponentHoleCards: showdown ? opponent.holeCards : null,
        communityCards: state.communityCards,
        pot: state.pot,
        currentBet: state.currentBet,
        toCall: betting ? Math.max(0, state.currentBet - player.currentBet) : 0,
        minRaise: state.lastRaiseAmount,
        actionsThisRound: state.actionsThisRound,
        phase: state.phase,
        dealer: state.players[state.dealerIndex].name,
        smallBlindPlayer: state.players[state.dealerIndex].name,
        bigBlindPlayer: state.players[1 - state.dealerIndex].name,
        smallBlind: state.smallBlind,
        bigBlind: state.bigBlind,
        startingChips: state.startingChips,
        currentPlayer: betting && !acting.folded && !acting.allIn ? acting.name : null,
        handNumber: state.handNumber,
        actionMode: state.actionMode,
        lastAction: state.lastAction,
        winner: state.winner,
        winners: state.winners,
        isSplit: state.winners.length > 1,
        payouts: state.payouts,
        refunds: state.refunds,
        winningHand: state.winningHand,
      };
    },
    // Ordered like the policy layout: fold, check, call, raises, all-in.
    legalMoves: ({ view }) => POKER_ACTIONS[view.actionMode].flatMap((action: PokerActionDescription, index) =>
      isLegal(view, action) ? [pokerMove(view.actionMode, index)] : []),
  },
  moves: {
    fold: { apply: ({ state }) => play(state, { type: "fold" }) },
    check: { apply: ({ state }) => play(state, { type: "check" }) },
    call: { apply: ({ state }) => play(state, { type: "call" }) },
    raise: { apply: ({ state }, payload) => play(state, { type: "raise", payload }) },
    allIn: { apply: ({ state }) => play(state, { type: "allIn" }) },
  },
});

/** The seat's legal menu as a mask over the policy layout. */
export function pokerActionMask(observation: PlayerObservation<PokerPlayerView, PokerMoves>): boolean[] {
  const { actionMode } = observation.view;
  const mask = POKER_ACTIONS[actionMode].map(() => false);
  for (const move of observation.legalMoves) mask[pokerActionId(actionMode, move)] = true;
  return mask;
}

export interface PokerActionOption {
  index: number;
  kind: PokerActionKind;
  label: string;
  /** Chips this action would add to the pot, including any call. */
  amount: number;
}

/** Every action in the layout with what it would cost this seat now. */
export function pokerActionOptions(view: DeepReadonly<PokerPlayerView>): PokerActionOption[] {
  const betting = view.phase !== "showdown" && view.phase !== "complete";
  return POKER_ACTIONS[view.actionMode].map((action: PokerActionDescription, index) => ({
    index, kind: action.kind, label: action.label,
    amount: !betting ? 0
      : action.kind === "call" ? Math.min(view.toCall, view.player.chips)
      : action.kind === "allIn" ? view.player.chips
      : action.kind === "raise" ? view.toCall + raiseIncrement(view.pot, action.potFraction)
      : 0,
  }));
}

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

import {
  defineGame, type GameInstance, type GameMove, type GameRandom,
} from "hypertoken-monorepo";

export const MIN_FACE = 2;
export const MAX_FACE = 6;
export const WILD_FACE = 1;

export interface LiarsDiceConfig {
  numPlayers?: number;
  startingDice?: number;
}

export interface Bid {
  quantity: number;
  face: number;
}

export type LiarsDiceMoves = { bid: Bid; liar: void };
export type LiarsDiceMove = GameMove<LiarsDiceMoves>;

export interface LiarsDiceRoundReveal {
  roundNumber: number;
  /** The challenged roll, including the die about to be lost. */
  diceByPlayer: number[][];
  bid: Bid;
  bidder: number;
  challenger: number;
  actualCount: number;
  loser: number;
  reason: "bid-true" | "bid-false";
}

/** Host only. Empty cups are eliminated; counts and turn eligibility derive from the dice. */
export interface LiarsDiceGameState {
  diceByPlayer: number[][];
  currentPlayer: number;
  currentBid: Bid | null;
  lastBidder: number | null;
  roundNumber: number;
  winner: number | null;
  lastAction: string | null;
  lastReveal: LiarsDiceRoundReveal | null;
}

export interface LiarsDicePlayerView {
  playerIndex: number;
  myDice: number[];
  players: { playerIndex: number; diceCount: number; alive: boolean }[];
  currentBid: Bid | null;
  lastBidder: number | null;
  currentPlayer: number | null;
  roundNumber: number;
  totalDiceInPlay: number;
  lastAction: string | null;
  lastReveal: LiarsDiceRoundReveal | null;
  winner: number | null;
}

export type LiarsDiceMatch = GameInstance<LiarsDiceGameState, LiarsDiceMoves, LiarsDicePlayerView>;

export function diceConfig({ numPlayers = 2, startingDice = 5 }: LiarsDiceConfig) {
  if (!Number.isInteger(numPlayers) || numPlayers < 2 || numPlayers > 6) {
    throw new RangeError("Liar's Dice requires 2–6 players");
  }
  if (!Number.isSafeInteger(startingDice) || startingDice < 1) {
    throw new RangeError("Starting dice must be a positive integer");
  }
  return { numPlayers, startingDice };
}

export function seatId(seat: number): string {
  return `player_${seat}`;
}

function roll(random: GameRandom, count: number): number[] {
  // Keep the original game's seed-to-die mapping and consume one word per die.
  return Array.from({ length: count }, () => 1 + Math.floor(random.next() * MAX_FACE));
}

function nextSeat(cups: readonly (readonly number[])[], from: number): number {
  let seat = from;
  do seat = (seat + 1) % cups.length;
  while (!cups[seat].length);
  return seat;
}

export const liarsDice = defineGame<LiarsDiceGameState, LiarsDiceMoves, LiarsDiceConfig, LiarsDicePlayerView>({
  id: "liars-dice",
  version: 1,
  setup(options, { random }) {
    const { numPlayers, startingDice } = diceConfig(options);
    return {
      diceByPlayer: Array.from({ length: numPlayers }, () => roll(random, startingDice)),
      currentPlayer: 0, currentBid: null, lastBidder: null, roundNumber: 1,
      winner: null, lastAction: null, lastReveal: null,
    };
  },
  observations: {
    players: state => state.diceByPlayer.map((_, i) => seatId(i)),
    status: state => state.winner === null
      ? { phase: "playing", activePlayers: [seatId(state.currentPlayer)] }
      : { phase: "finished", winners: [seatId(state.winner)] },
    view({ state, player }) {
      const playerIndex = state.diceByPlayer.findIndex((_, i) => seatId(i) === player);
      const players = state.diceByPlayer.map((dice, i) => ({
        playerIndex: i, diceCount: dice.length, alive: dice.length > 0,
      }));
      return {
        playerIndex, myDice: state.diceByPlayer[playerIndex], players,
        totalDiceInPlay: players.reduce((sum, p) => sum + p.diceCount, 0),
        currentBid: state.currentBid, lastBidder: state.lastBidder,
        currentPlayer: state.winner === null ? state.currentPlayer : null,
        roundNumber: state.roundNumber, winner: state.winner,
        lastAction: state.lastAction, lastReveal: state.lastReveal,
      };
    },
    // HyperToken rechecks this menu on submission and gives waiting seats no moves.
    legalMoves({ view: { currentBid, totalDiceInPlay } }) {
      const moves: LiarsDiceMove[] = [];
      if (currentBid) moves.push({ type: "liar" });
      for (let quantity = currentBid?.quantity ?? 1; quantity <= totalDiceInPlay; quantity++) {
        const first = quantity === currentBid?.quantity ? currentBid.face + 1 : MIN_FACE;
        for (let face = first; face <= MAX_FACE; face++) {
          moves.push({ type: "bid", payload: { quantity, face } });
        }
      }
      return moves;
    },
  },
  moves: {
    bid: {
      apply({ state }, bid) {
        const bidder = state.currentPlayer;
        return {
          ...state, currentBid: bid, lastBidder: bidder,
          currentPlayer: nextSeat(state.diceByPlayer, bidder),
          lastAction: `Player ${bidder} bids: ${bid.quantity}x ${bid.face}s`,
        };
      },
    },
    liar: {
      apply({ state, random, reject }) {
        const { currentBid: bid, lastBidder: bidder, currentPlayer: challenger, diceByPlayer, roundNumber } = state;
        if (!bid || bidder === null) return reject("No bid to challenge");
        const actualCount = diceByPlayer.flat().filter(die => die === bid.face || die === WILD_FACE).length;
        const trueBid = actualCount >= bid.quantity;
        const loser = trueBid ? challenger : bidder;
        const lastReveal = {
          roundNumber, diceByPlayer, bid, bidder, challenger, actualCount, loser,
          reason: trueBid ? "bid-true" : "bid-false",
        } as const;
        const lastAction = trueBid
          ? `Player ${challenger} calls LIAR! But there were ${actualCount}x ${bid.face}s (needed ${bid.quantity}). Challenger loses!`
          : `Player ${challenger} calls LIAR! Only ${actualCount}x ${bid.face}s (claimed ${bid.quantity}). Bidder loses!`;

        // The reveal, loss and any reroll commit together. A final challenge
        // keeps the winning cup intact and consumes no more random numbers.
        const cups = diceByPlayer.map((dice, i) => i === loser ? dice.slice(0, -1) : dice);
        if (cups.filter(dice => dice.length).length === 1) {
          const winner = cups.findIndex(dice => dice.length);
          return { ...state, diceByPlayer: cups, winner, lastReveal, lastAction: `${lastAction} Player ${winner} wins!` };
        }
        return {
          diceByPlayer: cups.map(dice => roll(random, dice.length)),
          currentPlayer: cups[loser].length ? loser : nextSeat(cups, loser),
          currentBid: null, lastBidder: null, roundNumber: roundNumber + 1,
          winner: null, lastReveal, lastAction,
        };
      },
    },
  },
});

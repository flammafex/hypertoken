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

import type { GameDefinition } from "../../core/index.js";

export const players = ["A", "B", "C"];
export type Moves = { draw: number; wait: void; pause: void; refuse: void };
export type View = { hand: number[]; score: number; n: number; blocked: boolean };
type Options = { secret: string };
export type Position = Options & {
  n: number;
  hands: Record<string, number[]>;
  deck: number[];
  scores: Record<string, number>;
  pending: number;
  blocked: boolean;
};

// Version 1 is pinned by draw-v2.json. Setup, moves and rules each use the game
// stream. The last three choices exercise the budget, stall and rollback paths.
export const draw: GameDefinition<Position, Moves, Options, View> = {
  id: "consolidated-draw",
  version: 1,
  setup({ secret }, { random }) {
    const cards = random.shuffle(Array.from({ length: 18 }, (_, i) => i + 1));
    return {
      secret, n: 0, hands: { A: cards.slice(0, 2), B: cards.slice(2, 4), C: cards.slice(4, 6) },
      deck: cards.slice(6), scores: { A: 0, B: 0, C: 0 }, pending: 0, blocked: false,
    };
  },
  moves: {
    draw: {
      async apply({ player, state, random }, slot) {
        const deck = state.deck.slice();
        const hand = state.hands[player].slice();
        const pending = hand[slot];
        hand[slot] = deck.splice(random.int(deck.length), 1)[0];
        return { ...state, hands: { ...state.hands, [player]: hand }, deck, pending };
      },
    },
    wait: { apply: ({ state }) => state },
    pause: { apply: ({ state }) => ({ ...state, blocked: true }) },
    refuse: {
      apply({ random, reject }) {
        random.next();
        return reject("private refusal");
      },
    },
  },
  rules: [{
    name: "award",
    async resolve({ player, state, random }) {
      if (!state.pending) return;
      const points = state.pending + random.int(4);
      const scores = { ...state.scores, [player]: state.scores[player] + points };
      return { ...state, scores, pending: 0, n: state.n + 1 };
    },
  }],
  observations: {
    players: () => players,
    status({ n, scores, secret }) {
      // Only the public fields may survive projection, including at game end.
      if (n !== 9) return { phase: "playing", activePlayers: [players[n % 3]], secret };
      const high = Math.max(...Object.values(scores));
      const leaders = players.filter(player => scores[player] === high);
      return { phase: "finished", winners: leaders.length === 1 ? leaders : [], secret };
    },
    view: ({ state, player }) => ({
      hand: state.hands[player], score: state.scores[player], n: state.n, blocked: state.blocked,
    }),
    legalMoves: ({ view }) => view.blocked ? [] : [
      { type: "draw", payload: 0 }, { type: "draw", payload: 1 },
      { type: "wait" }, { type: "pause" }, { type: "refuse" },
    ],
  },
};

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

type Position = { deck: number[]; scores: Record<string, number>; turn: string; drawn: number };
type Moves = { draw: "front" | "back" };
type View = { own: number; remaining: number };

// Exercise list reconciliation at both ends, rule randomness, and the first
// history checkpoint. The deck is deliberately absent from both seat views.
const cards = Array.from({ length: 52 }, (_, i) => i % 13 + 1);
export const deckDraw: GameDefinition<Position, Moves, void, View> = {
  id: "baseline-draw",
  setup: (_, { random }) => ({
    deck: random.shuffle(cards), scores: { Alice: 0, Bob: 0 }, turn: "Alice", drawn: 0,
  }),
  observations: {
    players: () => ["Alice", "Bob"],
    status({ deck, scores, turn }) {
      if (deck.length) return { phase: "playing", activePlayers: [turn] };
      const winners = scores.Alice === scores.Bob ? [] : [scores.Alice > scores.Bob ? "Alice" : "Bob"];
      return { phase: "finished", winners };
    },
    view: ({ state, player }) => ({ own: state.scores[player], remaining: state.deck.length }),
    legalMoves: () => [{ type: "draw", payload: "front" }, { type: "draw", payload: "back" }],
  },
  moves: {
    draw: {
      apply({ state }, end) {
        const deck = state.deck.slice();
        const drawn = end === "front" ? deck.shift()! : deck.pop()!;
        return { ...state, deck, drawn };
      },
    },
  },
  rules: [{
    name: "score",
    resolve({ state, player, random }) {
      if (!state.drawn) return;
      const scores = { ...state.scores, [player]: state.scores[player] + state.drawn + random.int(4) };
      return { ...state, scores, drawn: 0, turn: player === "Alice" ? "Bob" : "Alice" };
    },
  }],
};

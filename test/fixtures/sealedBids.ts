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

import type { GameDefinition, ObservationDefinition } from "../../core/index.js";

// Each player sees their own hand and sealed bid. All can act initially.
type Position = {
  hands: Record<string, number[]>;
  bids: Record<string, number>;
  deck: string[];
  winners: string[] | null;
};
export type View = { hand: number[]; bid: number | null };
export type Moves = { bid: { card: number; slot: number }; pass: void };
type Options = { opponent: number; third?: number };

export const observations: ObservationDefinition<Position, Moves, View> = {
  players: state => Object.keys(state.hands),
  status(state) {
    // An extra field on a host status must not cross the public boundary.
    if (state.winners) return { phase: "finished", winners: state.winners, debug: state.bids };
    const activePlayers = Object.keys(state.hands).filter(id => !Object.hasOwn(state.bids, id));
    return { phase: "playing", activePlayers, debug: state.deck };
  },
  view: ({ state, player }) => ({ hand: state.hands[player], bid: state.bids[player] ?? null }),
  legalMoves(context) {
    if (Object.keys(context).sort().join() !== "player,status,view") throw new Error("menu received host-only data");
    const bids = context.view.hand.map((card, slot) => ({
      type: "bid" as const, payload: { card, slot }, note: "internal",
    }));
    return [...bids, { type: "pass" }];
  },
};

export function setupSealedBids({ opponent, third }: Options): Position {
  const hands: Position["hands"] = { Alice: [2, 7], Bob: [opponent] };
  if (third !== undefined) hands.Cy = [third];
  return { hands, deck: [`secret-${opponent}`], bids: {}, winners: null };
}

export const sealedBids: GameDefinition<Position, Moves, Options, View> = {
  id: "sealed-bids",
  setup: setupSealedBids,
  observations,
  moves: {
    bid: {
      apply: ({ state, player }, { card }) => ({ ...state, bids: { ...state.bids, [player]: card } }),
    },
    pass: {
      apply: ({ state, player }) => ({ ...state, bids: { ...state.bids, [player]: 0 } }),
    },
  },
  rules: [{
    name: "score",
    resolve({ state }) {
      const players = Object.keys(state.hands);
      if (state.winners || players.some(id => !Object.hasOwn(state.bids, id))) return;
      const best = Math.max(...Object.values(state.bids));
      const leaders = players.filter(id => state.bids[id] === best);
      return { ...state, winners: leaders.length === 1 ? leaders : [] };
    },
  }],
};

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

import { defineGame, type GameInstance, type MoveDefinition } from "hypertoken-monorepo";

export type PDChoice = "C" | "D";
export type PDMoves = { cooperate: void; defect: void };
export type PDPayoffs = Readonly<Record<`${PDChoice}${PDChoice}`, { readonly p1: number; readonly p2: number }>>;

export const PAYOFFS: PDPayoffs = Object.freeze({
  CC: Object.freeze({ p1: 3, p2: 3 }),
  CD: Object.freeze({ p1: 0, p2: 5 }),
  DC: Object.freeze({ p1: 5, p2: 0 }),
  DD: Object.freeze({ p1: 1, p2: 1 }),
});

export interface PDConfig {
  maxRounds?: number;
  agentNames?: readonly [string, string];
  payoffs?: PDPayoffs;
}

/** Only completed rounds go in the two C/D strings, one per seat in roster order. */
interface PDTable extends Required<PDConfig> {
  history: readonly [string, string];
  scores: readonly [number, number];
}

export interface PDState extends PDTable {
  pending: readonly [PDChoice | null, PDChoice | null];
}

export interface PDPlayerView extends PDTable {
  seat: 0 | 1;
  choice: PDChoice | null;
}

export type PDMatch = GameInstance<PDState, PDMoves, PDPlayerView>;

export function pdConfig({
  maxRounds = 100, agentNames = ["player_0", "player_1"], payoffs = PAYOFFS,
}: PDConfig): Required<PDConfig> {
  if (!Number.isSafeInteger(maxRounds) || maxRounds < 1) throw new RangeError("maxRounds must be a positive integer");
  if (!Array.isArray(agentNames) || agentNames.length !== 2 || agentNames[0] === agentNames[1] ||
      agentNames.some(name => typeof name !== "string" || !name.trim())) {
    throw new TypeError("Prisoner's Dilemma requires two distinct agent names");
  }
  function checked(key: keyof PDPayoffs) {
    const pair = payoffs?.[key];
    if (!pair || ![pair.p1, pair.p2].every(n => Number.isFinite(n) && Math.abs(n) * maxRounds < Number.MAX_SAFE_INTEGER)) {
      throw new RangeError(`Invalid payoffs for ${key}`);
    }
    return { p1: pair.p1, p2: pair.p2 };
  }
  return {
    maxRounds, agentNames: [agentNames[0], agentNames[1]],
    payoffs: { CC: checked("CC"), CD: checked("CD"), DC: checked("DC"), DD: checked("DD") },
  };
}

function commit(choice: PDChoice): MoveDefinition<PDState, void> {
  return {
    apply({ state, player }) {
      const pending: [PDChoice | null, PDChoice | null] = [...state.pending];
      pending[state.agentNames[0] === player ? 0 : 1] = choice;
      return { ...state, pending };
    },
  };
}

function leader({ scores: [a, b], agentNames }: PDTable): string | null {
  return a === b ? null : agentNames[a > b ? 0 : 1];
}

export const prisonersDilemma = defineGame<PDState, PDMoves, PDConfig, PDPlayerView>({
  id: "prisoners-dilemma",
  setup: options => ({ ...pdConfig(options), history: ["", ""], scores: [0, 0], pending: [null, null] }),
  observations: {
    players: state => state.agentNames,
    status(state) {
      if (state.history[0].length === state.maxRounds) {
        const winner = leader(state);
        return { phase: "finished", winners: winner === null ? [] : [winner] };
      }
      return { phase: "playing", activePlayers: state.agentNames.filter((_, i) => state.pending[i] === null) };
    },
    view({ state, player }) {
      const { agentNames, maxRounds, payoffs, history, scores } = state;
      const seat = agentNames[0] === player ? 0 : 1;
      return { agentNames, maxRounds, payoffs, history, scores, seat, choice: state.pending[seat] };
    },
    legalMoves: () => [{ type: "cooperate" }, { type: "defect" }],
  },
  moves: { cooperate: commit("C"), defect: commit("D") },
  rules: [{
    name: "score-round",
    resolve({ state }) {
      const [a, b] = state.pending;
      if (a === null || b === null) return;
      const { p1, p2 } = state.payoffs[`${a}${b}`];
      return {
        ...state,
        history: [state.history[0] + a, state.history[1] + b],
        scores: [state.scores[0] + p1, state.scores[1] + p2],
        pending: [null, null],
      };
    },
  }],
});

/** Look up a completed round, including fractional payoffs without subtracting rounded totals. */
export function pdPayoff({ history, payoffs }: PDTable, index: number) {
  return payoffs[`${history[0][index]}${history[1][index]}` as keyof PDPayoffs];
}

export function pdStatistics(table: PDTable) {
  const { agentNames: [a, b], history: [first, second], scores } = table;
  const rounds = first.length;
  let mutualCooperation = 0;
  let mutualDefection = 0;
  for (let i = 0; i < rounds; i++) {
    if (first[i] !== second[i]) continue;
    if (first[i] === "C") mutualCooperation++;
    else mutualDefection++;
  }
  const rate = (history: string) => rounds ? (history.split("C").length - 1) / rounds : 0;
  return {
    rounds, scores: { [a]: scores[0], [b]: scores[1] },
    cooperationRates: { [a]: rate(first), [b]: rate(second) },
    mutualCooperation, mutualDefection, exploitation: rounds - mutualCooperation - mutualDefection,
    winner: leader(table),
  };
}

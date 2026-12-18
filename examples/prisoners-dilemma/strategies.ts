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

import type { GameRandom, SimulationAgent } from "hypertoken-monorepo";
import type { PDChoice, PDMoves, PDPlayerView } from "./PrisonersDilemmaGame.js";

export interface PDStrategy {
  readonly name: string;
  readonly description?: string;
  readonly choose: SimulationAgent<PDPlayerView, PDMoves>;
}

/** Strategies see the completed C/D strings, own seat first, and their own random stream. */
function strategy(
  name: string, description: string, decide: (own: string, other: string, random: GameRandom) => PDChoice,
): PDStrategy {
  return {
    name, description,
    choose({ view: { history, seat }, legalMoves }, random) {
      const choice = decide(history[seat], history[1 - seat], random);
      const type = choice === "C" ? "cooperate" : "defect";
      return legalMoves.findIndex(move => move.type === type);
    },
  };
}

const cooperations = (moves: string) => moves.split("C").length - 1;
const copyLast = (other: string) => other.endsWith("D") ? "D" : "C";

// Registration order determines the schedule, seat assignment and tie order.
export const STRATEGIES = {
  titForTat: strategy("Tit for Tat", "Cooperate first, then copy opponent's last move",
    (_, other) => copyLast(other)),
  alwaysCooperate: strategy("Always Cooperate", "Always cooperates, regardless of opponent", () => "C"),
  alwaysDefect: strategy("Always Defect", "Always defects, regardless of opponent", () => "D"),
  grudger: strategy("Grudger", "Cooperates until defected against, then defects forever",
    (_, other) => other.includes("D") ? "D" : "C"),
  pavlov: strategy("Pavlov", "Win-stay, lose-shift strategy",
    (own, other) => own.at(-1) === other.at(-1) ? "C" : "D"),
  titForTwoTats: strategy("Tit for Two Tats", "Only retaliates after two consecutive defections",
    (_, other) => other.endsWith("DD") ? "D" : "C"),
  generousTitForTat: strategy("Generous Tit for Tat", "Like Tit for Tat but occasionally forgives (10%)",
    (_, other, random) => other.endsWith("D") && random.next() >= 0.1 ? "D" : "C"),
  suspiciousTitForTat: strategy("Suspicious Tit for Tat", "Like Tit for Tat but starts with defection",
    (_, other) => other.length ? copyLast(other) : "D"),
  adaptive: strategy("Adaptive", "Matches opponent's cooperation rate", (_, other, random) => {
    if (other.length < 5) return "C";
    const recent = other.slice(-10);
    return random.next() < cooperations(recent) / recent.length ? "C" : "D";
  }),
  gradual: strategy("Gradual", "Escalating punishment followed by forgiveness", (own, other) => {
    const defections = other.length - cooperations(other);
    const consecutive = own.length - 1 - own.lastIndexOf("C");
    return consecutive < defections ? "D" : "C";
  }),
  prober: strategy("Prober", "Tests opponent, exploits if weak, otherwise Tit for Tat", (own, other) => {
    if (!own.length) return "D";
    if (own.length < 3) return "C";
    return other.slice(1, 3) === "CC" ? "D" : copyLast(other);
  }),
  softMajority: strategy("Soft Majority", "Cooperates if opponent cooperated at least half the time",
    (_, other) => cooperations(other) * 2 >= other.length ? "C" : "D"),
  hardMajority: strategy("Hard Majority", "Cooperates only if opponent cooperated majority of time",
    (_, other) => !other.length || cooperations(other) * 2 > other.length ? "C" : "D"),
  random: strategy("Random", "Chooses randomly with 50/50 probability",
    (_, __, random) => random.next() < 0.5 ? "C" : "D"),
};

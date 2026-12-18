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

import { simulateMatch } from "hypertoken-monorepo";
import { pdStatistics, prisonersDilemma, type PDPayoffs } from "./PrisonersDilemmaGame.js";
import type { PDStrategy } from "./strategies.js";

export interface TournamentOptions {
  rounds?: number;
  seed?: number;
  payoffs?: PDPayoffs;
}

const percent = (ratio: number) => `${(ratio * 100).toFixed(1)}%`;

/** Play each unordered pair once. No match, random stream or tally outlives the run. */
export async function runTournament(
  strategies: readonly PDStrategy[], { rounds = 100, seed = 0, payoffs }: TournamentOptions = {},
) {
  if (strategies.length < 2 || new Set(strategies.map(s => s.name)).size !== strategies.length) {
    throw new RangeError("A tournament needs at least two distinct strategy names");
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError("Expected a uint32 seed");
  const players = strategies.map(({ name, description = "", choose }) => ({
    name, description, choose, totalScore: 0, wins: 0, losses: 0, ties: 0, cooperations: 0,
  }));
  const matches = [];
  for (const [i, first] of players.entries()) {
    for (const second of players.slice(i + 1)) {
      const matchSeed = (seed + matches.length) >>> 0;
      const match = await prisonersDilemma.create({
        agentNames: [first.name, second.name], maxRounds: rounds, ...(payoffs && { payoffs }),
      }, { seed: matchSeed });
      try {
        const result = await simulateMatch(match, {
          agents: { [first.name]: first.choose, [second.name]: second.choose },
          agentSeed: matchSeed, maxDecisions: 2 * rounds,
        });
        if (result.status !== "finished") {
          throw new Error(`Tournament match ${matches.length}: ${"message" in result ? result.message : result.status}`);
        }
        const stats = pdStatistics(match.state);
        for (const player of [first, second]) {
          player.totalScore += stats.scores[player.name];
          player.cooperations += Math.round(stats.cooperationRates[player.name] * rounds);
          if (stats.winner === null) player.ties++;
          else if (stats.winner === player.name) player.wins++;
          else player.losses++;
        }
        matches.push({
          agent1: first.name, agent2: second.name, score1: stats.scores[first.name], score2: stats.scores[second.name],
          winner: stats.winner ?? "Tie", cooperationRate: percent(stats.mutualCooperation / rounds),
        });
      } finally {
        await match.close();
      }
    }
  }
  const gamesPlayed = players.length - 1;
  const standings = players.sort((a, b) => b.totalScore - a.totalScore)
    .map(({ name, description, totalScore, wins, losses, ties, cooperations }, index) => ({
      rank: index + 1, name, description, totalScore, avgScore: (totalScore / (gamesPlayed * rounds)).toFixed(3),
      gamesPlayed, wins, losses, ties, winRate: percent(wins / gamesPlayed),
      cooperationRate: percent(cooperations / (gamesPlayed * rounds)),
    }));
  return { strategies: players.length, totalGames: matches.length, roundsPerGame: rounds, standings, matches };
}

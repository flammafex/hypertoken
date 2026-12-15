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

// Captured from LiarsDiceGame, buildPlayerView and LiarsDiceAEC at
// f539ba7114a18f061fbc84ee725c9431ca20b821, before the defineGame port.
// Each row is the boundary BEFORE the given AEC action (0 = challenge).
// checks pins all seat projections, ordered move IDs and AEC outputs at that
// boundary; see testLiarsDice.ts. Never regenerate this with the new rules.
export const liarsDice09 = [
  {
    config: { numPlayers: 3, startingDice: 2, seed: 24 },
    trace: [
      { action: 1, actor: 0, dice: [[2, 6], [2, 1], [4, 1]], winner: null, checks: "3c7aae19486f7323a7f7" },
      { action: 2, actor: 1, dice: [[2, 6], [2, 1], [4, 1]], winner: null, checks: "9d91007c5c4021e2c1bb" },
      { action: 0, actor: 2, dice: [[2, 6], [2, 1], [4, 1]], winner: null, checks: "6024fc341b5d3ca4c62a" },
      { action: 25, actor: 2, dice: [[2, 3], [6, 5], [4]], winner: null, checks: "29583ff2060c3e7cb576" },
      { action: 0, actor: 0, dice: [[2, 3], [6, 5], [4]], winner: null, checks: "3ace5e70f1468c01623f" },
      { action: 1, actor: 0, dice: [[2, 1], [3, 5], []], winner: null, checks: "e5c1aaca1bc4ccebc1d8" },
      { action: 0, actor: 1, dice: [[2, 1], [3, 5], []], winner: null, checks: "162bbc4296ab0e69291b" },
      { action: 15, actor: 1, dice: [[3, 6], [6], []], winner: null, checks: "76c511094c27cf681059" },
      { action: 0, actor: 0, dice: [[3, 6], [6], []], winner: null, checks: "82b546758ac237ccc017" },
      { action: null, actor: null, dice: [[3, 6], [], []], winner: 0, checks: "5aa1a9e45137cd052faa" },
    ],
  },
  {
    config: { numPlayers: 2, startingDice: 1, seed: 61 },
    trace: [
      { action: 1, actor: 0, dice: [[4], [5]], winner: null, checks: "54d416cb54204aac250e" },
      { action: 0, actor: 1, dice: [[4], [5]], winner: null, checks: "6c0d81253f17ac8e24bc" },
      { action: null, actor: null, dice: [[], [5]], winner: 1, checks: "d0c440c6d94d02b71078" },
    ],
  },
];

// Complete games from the same revision, with two dice per seat. Cautious,
// balanced and bold used independent seeds (seed * 31 + seat), in that order.
export const liarsDiceBots09 = [
  { seed: 24, actions: [1, 9, 10, 11, 12, 0, 5, 8, 0, 4, 5, 7, 0, 2, 5, 7, 0, 3, 0], winner: 0 },
  { seed: 61, actions: [3, 4, 5, 8, 0, 2, 3, 4, 5, 8, 0, 3, 4, 5, 8, 0, 2, 5, 7, 0, 5, 0], winner: 2 },
  { seed: 42, actions: [2, 4, 5, 7, 0, 1, 3, 10, 0, 1, 5, 6, 0, 3, 4, 5, 0], winner: 1 },
];

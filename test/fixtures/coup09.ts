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

// Captured from CoupGame + CoupAEC at f539ba7, before migration. Each row:
// AEC seat, phase, next action (null at game end), SHA-256 prefix of the
// host position and all seat frames BEFORE that action. See docs/TESTING.md.
export const coup09 = [
  {
    config: { seed: 7, numPlayers: 3 },
    trace: [
      [0, "action", "income", "ee02e3223d18b89a442e"],
      [1, "action", "income", "873c662dac06ac8ea2a8"],
      [2, "action", "income", "e70740f4c1136ff580d1"],
      [0, "action", "assassinate:1", "89d1641b83cc69569060"],
      [1, "challenge", "challenge", "3f18cb54b9953c6d9d05"],
      [1, "lose_influence", "lose:0", "f4d949183570ae2ce75b"],
      [1, "block", "block:contessa", "83a40a18c40c3ddfa842"],
      [0, "block_challenge", "challenge", "6936dd6e8409c58e0297"],
      [1, "lose_influence", "lose:1", "bde610143aec3fa3a213"],
      [2, "action", "exchange", "aa82588d7d8d372022be"],
      [0, "challenge", "pass", "d1bed511af3ada68bff4"],
      [2, "exchange", "keep:0,2", "6f8b1803ae69ec6465a2"],
      [0, "action", "foreign_aid", "908523e8a12e505e13cf"],
      [2, "block", "block:duke", "ed79f293723886023eba"],
      [0, "block_challenge", "pass", "c33d54097ccd4e982a06"],
      [2, "action", "tax", "84c9a740696a0d2ed8e1"],
      [0, "challenge", "pass", "26ed75ead3c297bd64dc"],
      [0, "action", "steal:2", "b800fc483d68981cba42"],
      [2, "challenge", "pass", "e139f57d135bdf9126c4"],
      [2, "block", "block:captain", "037009e0ddfa9080f42c"],
      [0, "block_challenge", "challenge", "6ab4ebcf6db81e52b17d"],
      [0, "lose_influence", "lose:0", "eb828a3c0a27a894d517"],
      [2, "action", "tax", "56032db3998e74c17df3"],
      [0, "challenge", "pass", "e121fbe9ffb69d742cc5"],
      [0, "action", "exchange", "27cc0eca0b4f66095933"],
      [2, "challenge", "pass", "f026d59626a0d2a331ed"],
      [0, "exchange", "keep:2", "89347229e3543156c4e8"],
      [2, "action", "coup:0", "5afc03d6bd15a160e40b"],
      [0, "lose_influence", "lose:1", "79bca0316d92570a8702"],
      [0, "complete", null, "005dbcb4abcc065015e0"],
    ],
  },
  {
    config: { seed: 1, numPlayers: 2 },
    trace: [
      [0, "action", "income", "24b29dc91b253c8e4b87"],
      [1, "action", "income", "d4274179c9763586d5a1"],
      [0, "action", "assassinate:1", "d77eaf5e826f0ccfcf81"],
      [1, "challenge", "challenge", "fef1e83937e803dfde59"],
      [0, "lose_influence", "lose:1", "092d66f185d1f6466707"],
      [1, "action", "steal:0", "5eed797a807f26de115b"],
      [0, "challenge", "pass", "7f1dda6ba433f82050bf"],
      [0, "block", "block:ambassador", "926491f5fbf7835486c1"],
      [1, "block_challenge", "challenge", "d1234161e5c5ab8dc647"],
      [1, "lose_influence", "lose:1", "768bc493410d91d448a2"],
      [0, "action", "tax", "b3d9ee9e0acaffd4cd51"],
      [1, "challenge", "pass", "e9a85a8ef909d683bd6d"],
      [1, "action", "foreign_aid", "2a81babb67601db322de"],
      [0, "block", "pass", "f18f7eb633adf2bfd607"],
      [0, "action", "tax", "47365fea43338c7572b9"],
      [1, "challenge", "pass", "1b374b3473be40403cb6"],
      [1, "action", "income", "70b896924e7884a72440"],
      [0, "action", "tax", "84bbca4271a3e542f194"],
      [1, "challenge", "pass", "aac783fa1f0f83c26235"],
      [1, "action", "income", "a29fabff2de597a4f81f"],
      [0, "action", "coup:1", "0445ac85a6c2586c79e1"],
      [1, "lose_influence", "lose:0", "2a512cd5776cf265923f"],
      [1, "complete", null, "d3bb4090bbdf8153424e"],
    ],
  },
] as const;

// For each table size: 40 games in testCoupBot.ts, hashing the ordered
// [seat, action] decisions and winner of every game, including passes.
export const coupBots09 = [
  "e915e1abb1e6915176e0", "d6d3d93e3b10c8cf608a", "f3d4bcb621b603957d24",
  "ea0c51b1784ffcfef173", "8316225e0b24b212659f",
];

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

// Captured from an archive of f539ba7114a18f061fbc84ee725c9431ca20b821.
// PrisonersDilemmaParallel: seeds 0..15, floor(mulberry32(seed + 100)() * 2)
// from one stream per episode in roster order. frameHash([frames, history, stats])
// includes reset, both masks, every action dictionary and every complete step result.
export const pdEpisodes09 = {
  single: [
    "06789b4c139f5479b903", "7f5f1dee6b6fcf9265ea", "e1b6c3183b42449fde13", "7f5f1dee6b6fcf9265ea",
    "e1b6c3183b42449fde13", "06789b4c139f5479b903", "7f5f1dee6b6fcf9265ea", "f428285db5283068c4c3",
    "06789b4c139f5479b903", "e1b6c3183b42449fde13", "7f5f1dee6b6fcf9265ea", "e1b6c3183b42449fde13",
    "e1b6c3183b42449fde13", "e1b6c3183b42449fde13", "06789b4c139f5479b903", "7f5f1dee6b6fcf9265ea",
  ],
  standard: [
    "384c8473c088246c9ee0", "c06297c2535d01d398f1", "9368a50cc85b6ec4f9fe", "08f7b8f0b85f2fb4ee5b",
    "eca1392b7a9e5e18f693", "9f99e575090530862916", "9b9704e5f2835a75ad98", "01b45333fc6e8ac36f78",
    "0e90f29d1010b1cc1beb", "a9f2901c49d8d5c72126", "0fd969a890d2682f7da2", "8d2176911326996e59f1",
    "ed151009a844e11eb9d3", "6e8498a83202449c06de", "1198b9c68e4289dbc66c", "2a9500108bc798939b67",
  ],
  signed: [
    "eb588bbf2e1ceebdb690", "0270cf30d00cd3368ee6", "5b38b50dd2bf3311c277", "24c05144db2f843dd742",
    "bb352b06c90b0b402518", "2bf698201581037f98dd", "292c7cfe0d8fde6978f8", "bceb4a0ce347d23e5eff",
    "95021a6203de96c2a1b1", "ed68f794993b8ea1bde8", "fce6fb0a760fd69f2f8d", "0c327da25f76275db7ab",
    "d8b6835e0cea39e09912", "57f7707acd29839b677c", "8e404770d3da6a182717", "d2a8b655f071a9546e1a",
  ],
  zero: [
    "e94a912b424200c43bd6", "9e81aa0f51b8aad87d3d", "7cbc780615e154337e7c", "5e6a3adaa2c25e2afaf7",
    "3f2ea940a24c34e37dde", "da56ce881345fa4907e3", "d3b59873e35edd12afe4", "2f2140132da7bd29a153",
    "753567170409e91b90d2", "b476557015c64997ee76", "6169648b9a2f757ffe6e", "50bc4fb3c578c27e8295",
    "7eda19cb089562b949bc", "e5a0aa953588124c5afa", "2313cb52cb170c8a2cdb", "6f5e7da6c4b20bcdea2a",
  ],
} as const;

// Original Tournament, CLI MockEngine and strategies in CLI order, 50 rounds
// per pair, empty descriptions. Only during each strategy callback, Math.random
// drew from its 0.9 simulation stream: mulberry32(simulationSeed("agent",
// 42 + zeroBasedMatchIndex, strategyName)), restarted for each match.
export const pdTournament09 = {
  decisions: "0696723cfeb82d1debc3", // ordered [strategy name, "C" | "D"] pairs
  results: "786eddb4909c729c8401", // complete getResults(), including standings
};

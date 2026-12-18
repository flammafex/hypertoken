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

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { defineGame, simulateBatch, simulateMatch, type GameBackend } from "../core/index.js";
import { sealedBids } from "./fixtures/sealedBids.js";
import { frameHash } from "./referenceGame.js";

// Keep the size of the current position fixed as the number of commits grows.
const counter = defineGame({
  id: "episode-memory",
  setup: () => ({ count: 0, die: 0 }),
  moves: { roll: { apply: ({ state, random }) => ({ count: state.count + 1, die: random.int(6) }) } },
  observations: {
    players: () => ["A"],
    status: () => ({ phase: "playing", activePlayers: ["A"] }),
    view: ({ state }) => state,
    legalMoves: () => [{ type: "roll" }],
  },
});

async function sample() {
  for (let i = 0; i < 2; i++) {
    global.gc!();
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  const { heapUsed, rss, external } = process.memoryUsage();
  return { heapUsed, rss, external };
}

async function longEpisode(backend: GameBackend, record: boolean) {
  const match = await counter.create(undefined, { seed: 42, backend, record });
  const samples = [];
  try {
    for (const count of [500, 1_000, 5_000]) {
      const maxDecisions = count - match.state.count;
      const result = await simulateMatch(match, { maxDecisions, agents: { A: () => 0 } });
      strictEqual(result.decisionCount, maxDecisions);
      strictEqual(match.state.count, count);
      samples.push({ count, ...await sample() });
    }
    // Export only after the last sample, outside the live-episode measurement.
    const hash = frameHash(match.recording ? match.exportRecord() : match.state);
    return { samples, hash };
  } finally {
    await match.close();
  }
}

async function batches(backend: GameBackend) {
  const game = defineGame(sealedBids);
  const pick = () => 0;
  async function window(startIndex: number) {
    const report = await simulateBatch(game, { opponent: 6, third: 5 }, {
      seed: 42, backend, count: 1_000, startIndex, maxDecisions: 3,
      createAgents: () => ({ Alice: pick, Bob: pick, Cy: pick }),
    });
    strictEqual(report.summary.totalDecisions, 3_000);
    strictEqual(report.summary.statusCounts.finished, 1_000);
    return frameHash(report);
  }
  const hashes = [], samples = [];
  for (let start = 0; start < 10_000; start += 1_000) {
    hashes.push(await window(start));
    samples.push({ count: start + 1_000, ...await sample() });
  }
  return { samples, hash: frameHash(hashes) };
}

ok(global.gc, "Run with --expose-gc");
const [backend, mode] = process.argv.slice(2);
if (backend === "document" || backend === "memory") {
  const result = mode === "batch" ? await batches(backend) : await longEpisode(backend, mode === "record");
  console.log(JSON.stringify(result));
} else {
  // Separate processes keep one backend's high-water mark out of the other's samples.
  const results = ["plain", "record", "batch"].map(mode => {
    function run(name: GameBackend) {
      const args = [...process.execArgv, process.argv[1], name, mode];
      return JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" }));
    }
    const document = run("document"), memory = run("memory");
    deepStrictEqual(document.hash, memory.hash, `Different ${mode} results`);
    return { mode, document, memory };
  });
  console.log(JSON.stringify({ node: process.version, results }, null, 2));
}

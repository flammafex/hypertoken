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

import { ok, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpus, release } from "node:os";
import { intervalUs, minimumMs, profile } from "./referenceProfile.js";
import { modes, workloads, type Mode } from "./referenceWorkloads.js";

// Measured against an archive of the complete Phase 7 tree, independent of
// the normal index. A changed workload must not silently replace this control.
const baseline = "f723f7b17337a72a75f1af7889e48a7fc541bd73";
const hashes: Record<string, string> = {
  "liars-dice": "dc5929f681758f7761b8",
  coup: "94d55a64a09a6a5a8077",
  hanabi: "d7ef292a16ae1ef9eecb",
  poker: "7ee1728ef3d2d080f81d",
  "prisoners-dilemma": "6bcfffe7086e52ba8663",
  blackjack: "9d8279a51aad0d116e12",
  cuttle: "db7a9daec51191804750",
};
const rounds = modes.length;
const heldMatches = 16;
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

async function memory() {
  // Let finalizers from the previous batch run before sampling retained data.
  for (let i = 0; i < 2; i++) {
    global.gc!();
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  const { heapUsed, rss, external } = process.memoryUsage();
  return { heapUsed, rss, external };
}

async function benchmark(workload: typeof workloads[number], withProfile: boolean) {
  const { summary, run, retain } = await workload.prepare();
  strictEqual(summary.hash, hashes[workload.id], `Phase 7 workload changed: ${workload.id}`);
  const { matches, decisions } = summary;
  const saveBytesPerMatch: Partial<Record<Mode, number>> = {};
  const samples = new Map<Mode, Awaited<ReturnType<typeof run>>[]>();
  for (const mode of modes) {
    const { saveBytes } = await run(mode, true);
    if (saveBytes) saveBytesPerMatch[mode] = saveBytes / matches;
    samples.set(mode, []);
  }

  // Each mode runs in every position once. Keep forced GC, CPU sampling,
  // fixture checks and save-size measurements outside the timed batches.
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < modes.length; i++) {
      const mode = modes[(round + i) % modes.length];
      await new Promise<void>(resolve => setImmediate(resolve));
      samples.get(mode)!.push(await run(mode));
    }
  }
  const timings = modes.map(mode => {
    const values = samples.get(mode)!;
    const samplesMs = values.map(s => s.ms / matches);
    const msPerMatch = median(samplesMs);
    return {
      mode, msPerMatch, samplesMs, decisionsPerSecond: Math.round(1000 * decisions / (matches * msPerMatch)),
      closeMs: median(values.map(s => s.closeMs / matches)),
      ...(mode !== "replay" && { [mode === "train" ? "resetMs" : "createMs"]: median(values.map(s => s.createMs / matches)) }),
      ...(mode === "record" && { exportMs: median(values.map(s => s.exportMs / matches)) }),
    };
  });

  const memoryBytes = [];
  for (const recording of [false, true]) {
    const samples = [];
    for (let i = 0; i < 3; i++) {
      const before = await memory();
      const live = await retain(recording, heldMatches, memory);
      const closed = await memory();
      samples.push({ before, live, closed });
    }
    const heapPerMatch = median(samples.map(s => (s.live.heapUsed - s.before.heapUsed) / heldMatches));
    memoryBytes.push({ recording, heapPerMatch, samples });
  }
  const profiles = [];
  if (withProfile) {
    for (const mode of modes) profiles.push({ mode, ...await profile(() => run(mode)) });
  }
  return { ...summary, saveBytesPerMatch, timings, memoryBytes, profiles };
}

const args = process.argv.slice(2);
const withProfile = args[0] === "--profile";
const names = withProfile ? args.slice(1) : args;
const selected = workloads.find(w => w.id === names[0]);
if (names.length && (!selected || names.length !== 1)) {
  throw new Error(`Usage: test/benchmarkReferenceGames.ts [--profile] [${workloads.map(w => w.id).join("|")}]`);
}
ok(global.gc, "Run with node --expose-gc --loader ./test/ts-esm-loader.js test/benchmarkReferenceGames.ts");

// Isolate each game's heap, Wasm memory and JIT warm-up. Run serially so
// children never compete for CPU. A named game also works on its own.
const results = selected ? [await benchmark(selected, withProfile)] : workloads.map(({ id }) => {
  const text = execFileSync(process.execPath, [...process.execArgv, process.argv[1], ...args, id], { encoding: "utf8" });
  return JSON.parse(text).results[0];
});
console.log(JSON.stringify({
  node: process.version, v8: process.versions.v8, platform: process.platform, release: release(),
  arch: process.arch, cpu: cpus()[0]?.model, baseline, rounds, heldMatches,
  ...(withProfile && { intervalUs, minimumMs }), results,
}, null, 2));

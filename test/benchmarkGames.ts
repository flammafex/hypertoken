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

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { pathToFileURL } from "node:url";
import * as current from "../core/index.js";
import { deckDraw } from "./fixtures/deckDraw.js";
import { sealedBids } from "./fixtures/sealedBids.js";

const seed = 42;
const rounds = 5;
const threshold = 0.10;
type Batch = { count: number; startIndex: number; record: boolean | "unfinished" };

// Both revisions run this checkout's definitions and agents in the same process.
// Keep the long fixture above the Engine's 50-action checkpoint boundary.
function workloads(api: typeof current) {
  const short = api.defineGame(sealedBids);
  const long = api.defineGame(deckDraw);
  const pick = ({ legalMoves }: { legalMoves: readonly unknown[] }, random: current.GameRandom) =>
    random.int(legalMoves.length);
  return [
    {
      game: short, count: 200, steps: 3,
      run: (batch: Batch) => api.simulateBatch(short, { opponent: 6, third: 5 }, {
        ...batch, seed, maxDecisions: 3, createAgents: () => ({ Alice: pick, Bob: pick, Cy: pick }),
      }),
    },
    {
      game: long, count: 20, steps: 52,
      run: (batch: Batch) => api.simulateBatch(long, undefined, {
        ...batch, seed, maxDecisions: 52, createAgents: () => ({ Alice: pick, Bob: pick }),
      }),
    },
  ];
}

type Workload = ReturnType<typeof workloads>[number];
const phases = ["plain", "unfinished", "recorded", "replay", "debug"] as const;
type Phase = typeof phases[number];
type Timings = Record<Phase, number>;

async function sample({ game, count, steps, run }: Workload, round: number) {
  const range = round < 0
    ? { count: count / 4, startIndex: 10_000 }
    : { count, startIndex: round * count };
  const ms: Timings = { plain: 0, unfinished: 0, recorded: 0, replay: 0, debug: 0 };
  const start = performance.now();
  const plain = await run({ ...range, record: false });
  ms.plain = performance.now() - start;
  const retaining = performance.now();
  const unfinished = await run({ ...range, record: "unfinished" });
  ms.unfinished = performance.now() - retaining;
  const recording = performance.now();
  const recorded = await run({ ...range, record: true });
  ms.recorded = performance.now() - recording;

  // Reject a faster run that skipped work, changed outcomes or lost a prefix.
  strictEqual(plain.summary.statusCounts.finished, range.count);
  strictEqual(plain.summary.totalDecisions, range.count * steps);
  deepStrictEqual(unfinished, plain);
  deepStrictEqual(recorded.summary, plain.summary);
  strictEqual(recorded.cases.length, range.count);
  let bytes = 0;
  for (const [i, { record, ...entry }] of recorded.cases.entries()) {
    deepStrictEqual(entry, plain.cases[i]);
    ok(record && record.decisions.length === steps, `Invalid record: ${game.id} case ${entry.index}`);
    const text = JSON.stringify(record);
    bytes += Buffer.byteLength(text);
    const input = JSON.parse(text);
    const replayStart = performance.now();
    const replayed = await game.replay(input);
    ms.replay += performance.now() - replayStart;
    deepStrictEqual(replayed.exportRecord(), record);
    // The 0.8 reference predates match.close().
    await replayed.engine.shutdown();

    const middle = Math.floor(steps / 2);
    const debugStart = performance.now();
    const cursor = await game.debugReplay(input);
    await cursor.seek(steps);
    await cursor.seek(middle);
    const fork = cursor.fork();
    ms.debug += performance.now() - debugStart;
    deepStrictEqual(fork.exportRecord(), { ...record, decisions: record.decisions.slice(0, middle) });
    await fork.engine.shutdown();
    await cursor.close();
  }
  return { ms, bytes, recorded };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const rounded = (n: number) => Number(n.toFixed(4));

function summarize(phase: Phase, times: Timings[], reference: Timings[], { count, steps }: Workload) {
  const samples = times.map(t => t[phase] / count);
  const ms = median(samples);
  const result = {
    phase, msPerMatch: rounded(ms), samplesMs: samples.map(rounded),
    ...(phase !== "debug" && { decisionsPerSecond: Math.round(steps * 1000 / ms) }),
  };
  if (!reference.length) return result;
  const baseline = reference.map(t => t[phase] / count);
  const baselineMs = median(baseline);
  const ratio = ms / baselineMs;
  const slowerRounds = samples.filter((time, i) => time > baseline[i] * (1 + threshold)).length;
  const regression = ratio > 1 + threshold && slowerRounds >= 4;
  if (regression) process.exitCode = 1;
  return {
    ...result, baselineMs: rounded(baselineMs), baselineSamplesMs: baseline.map(rounded),
    changePercent: rounded(100 * (ratio - 1)), slowerRounds, regression,
  };
}

async function measure(candidate: Workload, baseline?: Workload) {
  const times: Timings[] = [];
  const reference: Timings[] = [];
  let bytes = 0;
  for (let round = -1; round < rounds; round++) {
    // Alternate the first runner and exclude warm-up from both series.
    const first = baseline && round % 2 === 0 ? await sample(baseline, round) : undefined;
    const trial = await sample(candidate, round);
    if (baseline) {
      const control = first ?? await sample(baseline, round);
      deepStrictEqual(trial.recorded, control.recorded, `${candidate.game.id} round ${round} changed semantics`);
      if (round >= 0) reference.push(control.ms);
    }
    if (round >= 0) {
      times.push(trial.ms);
      bytes += trial.bytes;
    }
  }
  return {
    game: candidate.game.id, version: candidate.game.version, matchesPerRound: candidate.count,
    decisionsPerMatch: candidate.steps, meanRecordBytes: rounded(bytes / (candidate.count * rounds)),
    timings: phases.map(phase => summarize(phase, times, reference, candidate)),
  };
}

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--compare" || !args[1])) {
  throw new Error("Usage: node --loader ./test/ts-esm-loader.js test/benchmarkGames.ts [--compare path/to/core/index.ts]");
}
const baseline = args.length ? workloads(await import(pathToFileURL(args[1]).href)) : undefined;
const results = [];
for (const [i, candidate] of workloads(current).entries()) {
  results.push(await measure(candidate, baseline?.[i]));
}
console.log(JSON.stringify({
  node: process.version, platform: process.platform, arch: process.arch,
  seed, rounds, threshold, baseline: args[1], results,
}, null, 2));

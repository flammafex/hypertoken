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

import { ok } from "node:assert/strict";
import { Session, type Profiler, type Runtime } from "node:inspector";

// Attribute a sample to the innermost recognized synchronous caller. In
// particular, a view built to validate a play is still projection work.
function stage({ url, functionName: name }: Runtime.CallFrame) {
  if (name === "(garbage collector)") return "gc";
  if (url.endsWith("/core/Chronicle.ts")) {
    if (name === "change") return "commit";
    if (name === "save" || name === "saveToBase64") return "historySave";
    if (name === "Chronicle") return "setup";
  }
  if (url.endsWith("/engine/PlayerObservation.ts")) return "observations";
  if (url.endsWith("/engine/GameDefinition.ts")) {
    switch (name) {
      case "parsePosition": return "positionDecode";
      case "readPosition": return "positionRead";
      case "storedPosition": return "positionEncode";
      case "position": return "positionValidation";
      case "settle": case "play": return "moveAndRules";
      case "commitPosition": return "commitHandler";
      case "create": case "bind": case "setPosition": return "setup";
      case "checkpoint": case "readRecord": case "exportRecord": return "journal";
    }
  }
  if (url.endsWith("/engine/GameReplay.ts") || name === "parseGameRecord") return "journal";
  if (url.endsWith("/engine/GameSimulation.ts")) return "simulation";
  if (url.endsWith("/engine/Engine.ts")) return "engine";
  if (name === "reward" || name === "terminalReward" || name === "shapedReward") return "reward";
  if (url.includes("/ai/interface/") || /\/engine\/Player(Adapter|Session)\.ts$/.test(url)) return "adapters";
  if (url.endsWith("/test/referenceWorkloads.ts")) return "driver";
}

// A second, independent partition answers "what was it doing?" rather
// than "who requested it?". Never add the two sets of counts together.
function operation({ url, functionName: name }: Runtime.CallFrame) {
  if (name === "(garbage collector)") return "gc";
  if (name === "structuredClone") return "structuredClone";
  if (url.endsWith("/engine/gameData.ts")) {
    if (name === "snapshot" || name === "copy") return "snapshot";
    if (name === "sameGameData") return "comparison";
  }
  if (url.endsWith("/engine/GameRecord.ts")) {
    if (name === "canonicalJSON") return "canonicalJSON";
    if (name === "gameFingerprint") return "fingerprint";
  }
  if (url.includes("/@automerge/") || url.startsWith("wasm:")) return "automergeOrWasm";
}

function summarize({ nodes, samples }: Profiler.Profile) {
  ok(samples?.length, "Inspector returned no CPU samples");
  const byId = new Map(nodes.map(node => [node.id, node]));
  const hits = new Map<number, number>();
  for (const id of samples) hits.set(id, (hits.get(id) ?? 0) + 1);
  const stages: Record<string, number> = {};
  const operations: Record<string, number> = {};
  const snapshotsByStage: Record<string, number> = {};
  const observationsByCaller: Record<string, number> = {};
  const leaves = new Map<string, number>();
  function visit(id: number, caller: string, task: string, observer: string) {
    const { callFrame, children } = byId.get(id)!;
    const owner = stage(callFrame) ?? caller;
    const work = operation(callFrame) ?? task;
    if (owner === "observations" && caller !== owner) observer = caller;
    const n = hits.get(id);
    if (n) {
      stages[owner] = (stages[owner] ?? 0) + n;
      operations[work] = (operations[work] ?? 0) + n;
      if (work === "snapshot") snapshotsByStage[owner] = (snapshotsByStage[owner] ?? 0) + n;
      if (owner === "observations") observationsByCaller[observer] = (observationsByCaller[observer] ?? 0) + n;
      const label = `${callFrame.url.split("/").at(-1)}:${callFrame.functionName || "(anonymous)"}`;
      leaves.set(label, (leaves.get(label) ?? 0) + n);
    }
    for (const child of children ?? []) visit(child, owner, work, observer);
  }
  visit(nodes[0].id, "other", "other", "other");
  ok(Object.values(stages).reduce((a, b) => a + b, 0) === samples.length, "Incomplete CPU profile");
  const topSelf = Object.fromEntries([...leaves].sort((a, b) => b[1] - a[1]).slice(0, 10));
  return { samples: samples.length, stages, operations, snapshotsByStage, observationsByCaller, topSelf };
}

export const intervalUs = 250;
export const minimumMs = 750;

/** Separate from wall-clock samples. Keep the callback API for Node 18. */
export async function profile(run: () => Promise<unknown>) {
  const session = new Session();
  session.connect();
  try {
    const command = (method: string, params = {}) => new Promise<void>((resolve, reject) => {
      session.post(method, params, error => error ? reject(error) : resolve());
    });
    await command("Profiler.enable");
    await command("Profiler.setSamplingInterval", { interval: intervalUs });
    await command("Profiler.start");
    let batches = 0;
    const start = performance.now();
    do {
      await run();
      batches++;
      await new Promise<void>(resolve => setImmediate(resolve));
    } while (performance.now() - start < minimumMs);
    const result = await new Promise<Profiler.Profile>((resolve, reject) => {
      session.post("Profiler.stop", (error, data) => error ? reject(error) : resolve(data.profile));
    });
    return { batches, ...summarize(result) };
  } finally {
    session.disconnect();
  }
}

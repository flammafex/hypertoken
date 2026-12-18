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

import type {
  CompiledGame, GameInstance, GameRecord, SimulationAgent, SimulationCase,
} from "../core/index.js";
import type { StorageAdapter } from "../core/StorageAdapter.js";
import { draw, players, type Moves, type Position, type View } from "./fixtures/conformanceDraw.js";

// Inject the runtime so the identical checks run against source, an installed
// package and its browser module. No Node or implementation imports here.
type API = typeof import("../core/index.js");
type Game = CompiledGame<Position, Moves, { secret: string }, View>;
type Match = GameInstance<Position, Moves, View, true>;
const options = { secret: "never-send-this" };

function check(condition: unknown, label: string): asserts condition {
  if (!condition) throw new Error(label);
}

// Compare portable values without depending on map insertion order.
function json(data: unknown) {
  return JSON.stringify(data, (_, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
    : value);
}

function same(actual: unknown, expected: unknown, label: string) {
  const value = json(actual);
  if (value !== json(expected)) throw new Error(`${label}: got ${value}, expected ${json(expected)}`);
}

async function verifyHistoricalRecord(api: API, game: Game, historical: unknown) {
  // Captured from 0.8 (5f437e3), independently of the implementation under test.
  const match = await game.replay(historical);
  const record = match.exportRecord();
  same(record, historical, "v2 round trip");
  check(Object.isFrozen(record) && Object.isFrozen(record.decisions) &&
    Object.isFrozen(record.decisions[0].after), "mutable replay evidence");
  same(match.state, {
    blocked: false, deck: [11, 17, 10], hands: { A: [13, 6], B: [1, 9], C: [18, 12] },
    n: 9, pending: 0, scores: { A: 36, B: 23, C: 25 }, secret: "legacy-deal",
  }, "v2 final position");
  same(match.status(), { phase: "finished", winners: ["A"] }, "public result");
  await match.close();

  const episode = await game.create({ secret: "legacy-deal" }, { seed: 0, backend: "memory", record: true });
  try {
    check(!("engine" in episode) && !("persist" in episode), "memory episode exposed a document");
    for (const { player, move } of record.decisions) await episode.play(player, move);
    same(episode.exportRecord(), historical, "memory v2 round trip");
  } finally {
    await episode.close();
  }

  const index = 2;
  const step = record.decisions[index];
  for (const [component, change] of Object.entries({
    position: { after: { ...step.after, position: record.initial.position } },
    random: { after: { ...step.after, cursor: record.initial.cursor } },
    observations: { after: { ...step.after, observations: record.initial.observations } },
    rules: { appliedRules: [] },
  })) {
    const decisions = record.decisions.slice();
    decisions[index] = { ...step, ...change };
    try {
      const unexpected = await game.replay({ ...record, decisions });
      await unexpected.close();
      throw new Error(`replay accepted changed ${component}`);
    } catch (error) {
      if (!(error instanceof api.GameReplayDivergenceError)) throw error;
      same([error.component, error.decisionIndex], [component, index], "first divergence");
    }
  }
}

function createAgents(index: number) {
  let waited = false;
  const pick: SimulationAgent<View, Moves> = async (observation, random) => {
    const { view, legalMoves } = observation;
    check(Object.isFrozen(view.hand) && Object.isFrozen(legalMoves), "mutable observation");
    check(Object.keys(observation).sort().join() === "legalMoves,player,status,view" &&
      Object.keys(view).sort().join() === "blocked,hand,n,score" &&
      !JSON.stringify(observation).includes(options.secret), "agent received host data");
    check(!("seed" in random) && !("cursor" in random), "agent received random state");
    if (view.n === 4) {
      if (index === 417) throw Object.create(null); // even formatting this error throws
      if (index === 418) return 4; // refuse after consuming a staged draw
      if (index === 419) return 3; // no more legal choices
      if (index === 420 && !waited) {
        waited = true;
        return 2; // accepted no-op costs one decision
      }
    }
    await Promise.resolve();
    return random.int(2);
  };
  return { A: pick, B: pick, C: pick };
}

async function playAdapters(api: API, match: Match, expected: GameRecord<Moves>) {
  const human = api.createHumanAdapter(match.forPlayer("A"));
  const mcp = api.createMcpAdapter(match.forPlayer("B"));
  const rl = api.createRLAdapter(match.forPlayer("C"), {
    actionCount: 5, observationSize: 2, encode: ({ view }) => view.hand,
  });
  for (const { player, move } of expected.decisions.slice(4)) {
    check(move.type === "draw", "unexpected continuation");
    const index = move.payload;
    const { hands, scores, n } = match.state;
    const view = { hand: hands[player], score: scores[player], n, blocked: false };
    let outcome;
    if (player === "A") {
      const menu = human.observe();
      same(menu.view, view, "human seat");
      check(!JSON.stringify(menu).includes(options.secret), "human menu leaked secret");
      outcome = await human.play(menu.menuId, index);
    } else if (player === "B") {
      const reply = await mcp.callTool("game_observe");
      check(!reply.isError && !JSON.stringify(reply).includes(options.secret), "private MCP menu");
      const { menuId, view: projected } = reply.structuredContent;
      same(projected, view, "MCP seat");
      if (n === 4) {
        const refusal = await mcp.callTool("game_play", { menuId, index: 4 });
        check(refusal.isError && !JSON.stringify(refusal).includes("private refusal"), "MCP diagnostics");
        same(refusal.structuredContent, { status: "rejected", code: "ILLEGAL_MOVE" }, "MCP rejection");
      }
      outcome = (await mcp.callTool("game_play", { menuId, index })).structuredContent;
    } else {
      const frame = rl.observe();
      same(frame.observation, view.hand, "RL seat");
      same(frame.actionMask, [true, true, true, true, true], "RL mask");
      outcome = await rl.play(frame.menuId, index);
    }
    same(outcome, { status: "accepted" }, `adapter outcome at ${n}`);
  }
  same(match.exportRecord(), expected, "adapters and rejected draw changed continuation");
}

async function recover(api: API, game: Game, storage: StorageAdapter, failed: SimulationCase<Moves>) {
  check(failed.record, "missing failed case prefix");
  const debug = await game.debugReplay(JSON.parse(JSON.stringify(failed.record)));
  await debug.seek(debug.length);
  const state = debug.state;
  const views = players.map(player => debug.observe(player));
  check(state.secret === options.secret && !JSON.stringify(views).includes(options.secret), "debugger privacy");
  for (const { player, view, legalMoves } of views) {
    same(view.hand, state.hands[player], `historical seat ${player}`);
    check(legalMoves.length === (player === "B" ? 5 : 0), `historical choices for ${player}`);
  }
  await debug.stepBack();
  // Forked matches inherit decisions but start a fresh local action log.
  const branch = debug.fork();
  const last = debug.nextDecision;
  check(last, "missing decision after rewind");
  await debug.stepForward();
  same(debug.state, state, "rewind");
  await debug.close();
  await branch.play(last.player, last.move);
  same(branch.state, state, "forked continuation");

  const saved = JSON.parse(JSON.stringify(branch.snapshot()));
  const restored = game.restore(saved);
  const command = restored.engine.history.at(-1)?.payload;
  saved.engine.history.at(-1).payload.player = "changed";
  check(command?.player === last.player && Object.isFrozen(command) && Object.isFrozen(command.move), "restored history");
  await restored.persist(storage, "interrupted");
  await restored.close();
  const resumed = await game.resume(storage, "interrupted");
  await storage.delete("interrupted");
  check(resumed?.recording, "resume lost recording");
  same(resumed.exportRecord(), failed.record, "saved prefix");

  // @ts-expect-error exercise the runtime boundary with a sparse payload
  const bad = await branch.playChecked("B", { type: "draw", payload: [, 1] });
  check(bad.status === "failed" && !bad.stateMayHaveChanged, "lossy command");
  await branch.whenIdle();
  branch.compact();
  same(branch.exportRecord(), failed.record, "compacted prefix");
  const result = await api.simulateMatch(branch, {
    maxDecisions: 5, agentSeed: failed.agentSeed, agents: createAgents(-1),
  });
  check(result.status === "finished" && result.decisionCount === 5, "failed to finish from prefix");
  const repaired = branch.exportRecord();
  same(repaired.decisions.slice(0, 4), failed.record.decisions, "original four decisions");
  await playAdapters(api, resumed, repaired);
  const replayed = await game.replay(repaired);
  same(replayed.state, branch.state, "repaired replay");
  same(resumed.state, branch.state, "resumed continuation");
  await Promise.all([replayed.close(), resumed.close(), branch.close()]);
  return { state, views, repaired, result };
}

export async function runConformance(api: API, storage: StorageAdapter, historical: unknown) {
  const game = api.defineGame(draw);
  await verifyHistoricalRecord(api, game, historical);

  const config = { seed: 0xffff_ffff, count: 1000, maxDecisions: 9, createAgents };
  const plain = await api.simulateBatch(game, options, config);
  const batch = await api.simulateBatch(game, options, { ...config, record: "unfinished" });
  const memory = { ...config, backend: "memory" } as const;
  same(await api.simulateBatch(game, options, memory), plain, "memory cases");
  const retained = await api.simulateBatch(game, options, { ...memory, record: "unfinished" });
  same(retained, batch, "memory interrupted prefixes");
  same([plain.cases.length, batch.cases.length], [config.count, config.count], "batch length");
  const interruptions: Record<number, string> = { 417: "failed", 418: "rejected", 419: "stalled", 420: "limit" };
  for (const [index, { record, ...entry }] of batch.cases.entries()) {
    same(entry, plain.cases[index], `recording changed case ${index}`);
    same(entry.result.status, interruptions[index] ?? "finished", `case ${index}: ${json(entry.result)}`);
    if (entry.result.status === "finished") check(!record, `retained finished case ${index}`);
    else check(record?.decisions.length === entry.result.decisionCount, `invalid prefix at ${index}`);
  }
  same(batch.summary, plain.summary, "recording changed summary");
  same(batch.summary, {
    count: 1000, statusCounts: { finished: 996, limit: 1, stalled: 1, rejected: 1, failed: 1 },
    draws: 47, wins: { A: 327, B: 325, C: 297 }, totalDecisions: 8986, meanDecisions: 8.986,
  }, "seeded batch");

  const sample = await api.simulateBatch(game, options, { ...config, startIndex: 413, count: 10, record: true });
  same(await api.simulateBatch(game, options, { ...memory, startIndex: 413, count: 10, record: true }),
    sample, "memory recorded window");
  same(sample.cases.length, 10, "recorded window length");
  for (const [offset, { record, ...entry }] of sample.cases.entries()) {
    const { index } = entry;
    same(index, 413 + offset, "window case index");
    same(entry, plain.cases[index], `independent window ${index}`);
    check(record, `missing full record ${index}`);
    if (interruptions[index]) same(record, batch.cases[index].record, `retention ${index}`);
    const replayed = await game.replay(record);
    same(replayed.exportRecord(), record, `verified window ${index}`);
    await replayed.close();
  }
  const failed = batch.cases[417];
  same(failed.result, {
    status: "failed", stage: "agent", player: "B", message: "Unknown simulation error.", decisionCount: 4,
  }, "agent failure");
  const isolated = await api.simulateBatch(game, options, { ...config, startIndex: 417, count: 1, record: true });
  same(isolated.cases, [failed], "isolated case 417");
  return { batch, sample, recovery: await recover(api, game, storage, retained.cases[417]) };
}

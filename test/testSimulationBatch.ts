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

import { deepStrictEqual, match, notStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import {
  createHumanAdapter, createMcpAdapter, createRLAdapter, defineGame,
  simulateBatch, simulateMatch, type SimulationAgent,
} from "../core/index.js";
import { MemoryAdapter } from "../core/storage/MemoryAdapter.js";
import { sealedBids, type Moves, type View } from "./fixtures/sealedBids.js";

let passed = 0;
let failed = 0;
async function test(name: string, run: () => Promise<void>) {
  try {
    await run();
    passed++;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}`, error);
  }
}

const auction = defineGame(sealedBids);
const setup = { opponent: 6, third: 5 };
const pick: SimulationAgent<View, Moves> = ({ legalMoves }, random) => random.int(legalMoves.length);
const experiment = {
  seed: 42, count: 12, startIndex: 410, maxDecisions: 3, record: true,
  createAgents: () => ({ Alice: pick, Bob: pick, Cy: pick }),
};

await test("absolute case indices reproduce the same records across partitions and direct checked play", async () => {
  const batch = await simulateBatch(auction, setup, experiment);
  const left = await simulateBatch(auction, setup, { ...experiment, count: 5 });
  const right = await simulateBatch(auction, setup, { ...experiment, startIndex: 415, count: 7 });
  deepStrictEqual([...left.cases, ...right.cases], batch.cases);
  deepStrictEqual(JSON.parse(JSON.stringify(batch)), batch);
  strictEqual(batch.gameId, auction.id);
  strictEqual(batch.gameVersion, auction.version);
  strictEqual(batch.summary.statusCounts.finished, 12);
  strictEqual(batch.summary.totalDecisions, 36);
  strictEqual(new Set(batch.cases.map(c => c.seed)).size, 12);
  strictEqual(new Set(batch.cases.map(c => c.agentSeed)).size, 12);
  const entry = batch.cases[7];
  strictEqual(entry.index, 417);
  notStrictEqual(entry.seed, entry.agentSeed);
  const live = await auction.create(setup, { seed: entry.seed, record: true });
  const result = await simulateMatch(live, {
    agents: experiment.createAgents(), agentSeed: entry.agentSeed, maxDecisions: batch.maxDecisions,
  });
  deepStrictEqual(result, entry.result);
  deepStrictEqual(live.exportRecord(), entry.record);
  deepStrictEqual((await auction.replay(entry.record)).state, live.state);
  const other = await simulateBatch(auction, setup, { ...experiment, seed: 0, count: 1 });
  notStrictEqual(other.cases[0].seed, batch.cases[0].seed);
  notStrictEqual(other.cases[0].agentSeed, batch.cases[0].agentSeed);
});

await test("one failed case reruns alone, independent of earlier agents, draws and failures", async () => {
  const created: number[] = [];
  const options = {
    ...experiment,
    async createAgents(index: number) {
      created.push(index);
      if (index === 411) throw new Error("agent unavailable");
      const Bob = index === 417 ? async () => { throw new Error("case 417"); } : pick;
      return { Alice: pick, Bob, Cy: pick };
    },
  };
  const batch = await simulateBatch(auction, setup, options);
  const entry = batch.cases[7];
  deepStrictEqual(entry.result, {
    status: "failed", stage: "agent", player: "Bob", message: "case 417", decisionCount: 1,
  });
  strictEqual(entry.record?.decisions.length, 1);
  deepStrictEqual((await auction.replay(entry.record)).status(), { phase: "playing", activePlayers: ["Bob", "Cy"] });
  strictEqual(batch.summary.statusCounts.failed, 2);
  strictEqual(batch.cases[8].result.status, "finished");
  created.length = 0;
  const alone = await simulateBatch(auction, setup, { ...options, startIndex: entry.index, count: 1 });
  deepStrictEqual(created, [417]);
  deepStrictEqual(alone.cases, [entry]);
});

await test("a failed agent's replay prefix continues identically through simulation, saves and player adapters", async () => {
  const input = { opponent: 6, third: 7 };
  const config = {
    ...experiment, startIndex: 416, count: 3, record: "unfinished" as const,
    createAgents: (index: number) => ({
      Alice: pick, Bob: index === 417 ? async () => { throw Object.create(null); } : pick, Cy: pick,
    }),
  };
  const batch = await simulateBatch(auction, input, config);
  const entry = batch.cases[1];
  ok(entry.record);
  deepStrictEqual(entry.result, {
    status: "failed", stage: "agent", player: "Bob", message: "Unknown simulation error.", decisionCount: 1,
  });
  strictEqual(entry.record.decisions.length, entry.result.decisionCount);
  strictEqual(batch.summary.totalDecisions, 7);
  strictEqual(batch.summary.statusCounts.finished, 2);
  const isolated = await simulateBatch(auction, input, { ...config, startIndex: entry.index, count: 1 });
  deepStrictEqual(isolated.cases, [entry]);

  // A healthy run from the same deal is the reference for both continuations.
  const healthy = await simulateBatch(auction, input, { ...experiment, startIndex: entry.index, count: 1 });
  const expected = healthy.cases[0].record;
  ok(expected);
  const debug = await auction.debugReplay(JSON.parse(JSON.stringify(entry.record)));
  const mixed = debug.fork();
  await debug.seek(debug.length);
  deepStrictEqual(debug.observe("Bob").view, { hand: [6], bid: null });
  const checkpoint = debug.fork();
  await debug.close();

  checkpoint.engine.compact();
  const storage = new MemoryAdapter();
  await checkpoint.persist(storage, "interrupted");
  const resumed = await auction.resume(storage, "interrupted");
  ok(resumed?.recording);
  deepStrictEqual(resumed.exportRecord(), entry.record);
  // Bob and Cy have not yet drawn from their agent streams.
  const continued = await simulateMatch(resumed, {
    agentSeed: entry.agentSeed, agents: { Bob: pick, Cy: pick }, maxDecisions: 2,
  });
  deepStrictEqual(continued, { status: "finished", winners: [], decisionCount: 2 });
  deepStrictEqual(resumed.exportRecord(), expected);

  const human = createHumanAdapter(mixed.forPlayer("Alice"));
  const model = createMcpAdapter(mixed.forPlayer("Bob"));
  const policy = createRLAdapter(mixed.forPlayer("Cy"), {
    observationSize: 1, actionCount: 2, encode: ({ view }) => view.hand,
  });
  const accepted = { status: "accepted" };
  deepStrictEqual(await human.play(human.observe().menuId, 1), accepted);
  deepStrictEqual(mixed.exportRecord(), entry.record);
  const observation = await model.callTool("game_observe");
  ok(!observation.isError);
  const menu = observation.structuredContent;
  deepStrictEqual(menu.view, { hand: [6], bid: null });
  deepStrictEqual((await model.callTool("game_play", { menuId: menu.menuId, index: 0 })).structuredContent, accepted);
  const frame = policy.observe();
  deepStrictEqual(frame.observation, [7]);
  deepStrictEqual(await policy.play(frame.menuId, 0), accepted);
  deepStrictEqual(mixed.exportRecord(), expected);
  deepStrictEqual((await auction.replay(expected)).state, mixed.state);
  deepStrictEqual(checkpoint.exportRecord(), entry.record);
});

await test("failed install and factory callbacks release their engines before the next case", async () => {
  const events: string[] = [];
  let installs = 0;
  const game = defineGame({
    ...sealedBids,
    install(engine) {
      const id = ++installs;
      events.push(`open ${id}`);
      engine.on("engine:shutdown", () => { events.push(`close ${id}`); });
      if (id === 1) throw new Error("installation failed");
    },
  });
  const batch = await simulateBatch(game, setup, {
    ...experiment, startIndex: 0, count: 3,
    createAgents(index) {
      if (index === 1) throw Object.create(null);
      return experiment.createAgents();
    },
  });
  deepStrictEqual(events, ["open 1", "close 1", "open 2", "close 2", "open 3", "close 3"]);
  const [install, factory, healthy] = batch.cases;
  deepStrictEqual(install.result, {
    status: "failed", stage: "setup", message: "installation failed", decisionCount: 0,
  });
  strictEqual(install.record, undefined);
  deepStrictEqual(factory.result, {
    status: "failed", stage: "start", message: "Unknown simulation error.", decisionCount: 0,
  });
  strictEqual(factory.record?.decisions.length, 0);
  strictEqual(healthy.result.status, "finished");
});

type Position = { roll: number; outcome: number };
const outcomes = defineGame<Position, { choose: number }, void, { blocked: boolean }>({
  id: "batch-outcomes",
  setup: (_, { random }) => ({ roll: random.int(1000), outcome: 3 }),
  moves: {
    choose: {
      apply({ state, random, reject }, outcome) {
        if (outcome === 5) reject("refused");
        if (outcome === 6) throw new Error("move failed");
        return { ...state, roll: random.int(1000), outcome };
      },
    },
  },
  observations: {
    players: () => ["A", "__proto__"],
    status({ outcome }) {
      if (outcome === 0) return { phase: "finished", winners: ["A"] };
      if (outcome === 1) return { phase: "finished", winners: [] };
      if (outcome === 2) return { phase: "finished", winners: ["A", "__proto__"] };
      return { phase: "playing", activePlayers: ["A"] };
    },
    view: ({ state }) => ({ blocked: state.outcome === 4 }),
    legalMoves: ({ view }) => view.blocked ? [] : Array.from({ length: 7 }, (_, payload) => ({ type: "choose", payload })),
  },
});

await test("summary counts shared victories, draws and every stop reason; unfinished records keep only accepted moves", async () => {
  const started: number[] = [];
  const batch = await simulateBatch(outcomes, undefined, {
    seed: 0, count: 10, record: "unfinished", maxDecisions: 2,
    createAgents(index) {
      started.push(index);
      if (index === 8) throw new Error("factory failed");
      let first = true;
      return { A: () => {
        if (first && index >= 5 && index <= 7) { first = false; return 3; }
        return index === 9 ? 0 : index;
      } };
    },
  });
  deepStrictEqual(started, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], "record retention must not rerun agents");
  deepStrictEqual(batch.summary, {
    count: 10, statusCounts: { finished: 4, limit: 1, stalled: 1, rejected: 1, failed: 3 },
    draws: 1, wins: { A: 3, ["__proto__"]: 1 }, totalDecisions: 10, meanDecisions: 1,
  });
  ok(!("options" in batch));
  deepStrictEqual(batch.cases[8].result, { status: "failed", stage: "start", message: "factory failed", decisionCount: 0 });
  for (const { record, result, seed } of batch.cases) {
    if (result.status === "finished") {
      strictEqual(record, undefined);
      continue;
    }
    ok(record);
    strictEqual(record.seed, seed);
    strictEqual(record.decisions.length, result.decisionCount);
    const replayed = await outcomes.replay(JSON.parse(JSON.stringify(record)));
    if (result.status === "rejected" || (result.status === "failed" && result.stage === "move")) {
      const { player, move, stage, decisionCount, ...expected } = result;
      deepStrictEqual(await replayed.playChecked(player, move), expected);
      deepStrictEqual(replayed.exportRecord(), record);
    }
  }
});

await test("setup inputs and local agent state are isolated; default runs release each unrecorded engine", async () => {
  const events: string[] = [];
  const game = defineGame({
    ...sealedBids,
    setup({ cards }: { cards: number[] }, context) {
      events.push("setup");
      return sealedBids.setup({ opponent: cards.shift()! }, context);
    },
    install(engine) {
      strictEqual(engine.session.state.gameRecord, undefined);
      engine.on("engine:shutdown", () => { events.push("closed"); });
    },
  });
  const input = { cards: [9, 1] };
  const config = {
    seed: 1, count: 3, maxDecisions: 2,
    createAgents() {
      let calls = 0;
      const choose = () => ++calls <= 2 ? 0 : -1;
      return { Alice: choose, Bob: choose };
    },
  };
  const pending = simulateBatch(game, input, config);
  input.cards[0] = 0;
  config.count = 1;
  config.maxDecisions = 0;
  const batch = await pending;
  deepStrictEqual(events, ["setup", "closed", "setup", "closed", "setup", "closed"]);
  deepStrictEqual(batch.options, { cards: [9, 1] });
  deepStrictEqual(input.cards, [0, 1]);
  deepStrictEqual(batch.summary.wins, { Bob: 3 });
  ok(batch.cases.every(entry => !("record" in entry)));
  ok(Object.isFrozen(batch) && Object.isFrozen(batch.cases) && Object.isFrozen(batch.summary.wins));
  ok(Object.isFrozen(batch.cases[0]) && Object.isFrozen(batch.cases[0].result));
  ok(Object.isFrozen((batch.options as typeof input).cards));
});

await test("failed setup is isolated, and a broken journal cannot hide the original result", async () => {
  const game = defineGame({
    ...sealedBids,
    setup(input: typeof setup, context) {
      if (context.random.int(2)) throw new Error("bad deal");
      return sealedBids.setup(input, context);
    },
    install(engine) { void engine.dispatch("game:setState", { key: "hostNote", value: "invalidates recording" }); },
  });
  const report = await simulateBatch(game, setup, experiment);
  const failedSetup = report.cases.find(entry => entry.result.status === "failed");
  ok(failedSetup);
  deepStrictEqual(failedSetup.result, { status: "failed", stage: "setup", decisionCount: 0, message: "bad deal" });
  ok(!failedSetup.record && !failedSetup.recordError);
  const completed = report.cases.find(entry => entry.result.status === "finished");
  ok(completed && !completed.record);
  match(completed.recordError!, /invalidated/);
  const isolated = await simulateBatch(game, setup, { ...experiment, count: 1, startIndex: failedSetup.index });
  deepStrictEqual(isolated.cases, [failedSetup]);
});

await test("invalid batches reject before setup and the final uint32 index can run independently", async () => {
  let setups = 0;
  const game = defineGame({
    ...sealedBids,
    setup(input: typeof setup, context) { setups++; return sealedBids.setup(input, context); },
  });
  for (const change of [
    { count: 0 }, { count: -1 }, { count: 1.5 }, { seed: -1 }, { seed: 2 ** 32 },
    { startIndex: 0xffff_ffff }, { startIndex: 0.5 }, { startIndex: -1 }, { maxDecisions: -1 },
    { createAgents: null }, { record: "sometimes" },
  ]) {
    await rejects(simulateBatch(game, setup, { ...experiment, ...change } as typeof experiment));
  }
  await rejects(simulateBatch(game, { ...setup, opponent: NaN }, { ...experiment, record: false }), /JSON/);
  strictEqual(setups, 0);
  const last = await simulateBatch(game, setup, { ...experiment, count: 1, seed: 0xffff_ffff, startIndex: 0xffff_ffff });
  strictEqual(last.cases[0].index, 0xffff_ffff);
  strictEqual(last.cases[0].result.status, "finished");
  strictEqual(setups, 1);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

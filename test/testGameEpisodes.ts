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

import { deepStrictEqual, notStrictEqual, ok, rejects, strictEqual, throws } from "node:assert/strict";
import { defineGame, simulateBatch, simulateMatch } from "hypertoken-monorepo";
import { simulationControl } from "../engine/GameRuntime.js";
import { draw } from "./fixtures/conformanceDraw.js";
import { observations, sealedBids } from "./fixtures/sealedBids.js";
import { finish, test } from "./referenceGame.js";
import { hashes, workloads } from "./referenceWorkloads.js";

const config = { backend: "memory", seed: 12, record: true } as const;
const input = { secret: "host" };

await test("only batches accept unfinished; invalid recording options fail before setup", async () => {
  let setups = 0;
  const game = defineGame({ id: "check-record", setup() { setups++; return {}; }, moves: {} });
  for (const backend of ["document", "memory"] as const) {
    for (const record of [null, 1, "true", "unfinished"]) {
      // @ts-expect-error JavaScript callers also receive a configuration error
      await rejects(game.create(undefined, { backend, record }), /record must be a boolean/);
    }
  }
  strictEqual(setups, 0);
});

await test("memory is explicit; document hooks cannot be silently dropped", async () => {
  let setups = 0, installs = 0;
  const game = defineGame({
    ...draw,
    setup(options: typeof input, context) { setups++; return draw.setup(options, context); },
    install() { installs++; },
  });
  await rejects(game.create(input, config), /install/);
  const options = { ...config, count: 2, maxDecisions: 1, createAgents: () => ({}) };
  const batch = await simulateBatch(game, input, options);
  ok(batch.cases.every(c => c.result.status === "failed" && c.result.stage === "setup" && !c.record));
  // @ts-expect-error JavaScript callers can't accidentally select another backend
  await rejects(game.create(input, { backend: "mem" }), /backend/);
  // @ts-expect-error reject invalid batch config before creating any case
  await rejects(simulateBatch(game, input, { ...options, backend: "mem" }), /backend/);
  deepStrictEqual([setups, installs], [0, 0]);
  const host = await game.create(input);
  deepStrictEqual([setups, installs], [1, 1]);
  ok(host.engine.history.length);
  await host.close();
});

await test("a hidden bid does not leak through memory views, references, menus or diagnostics", async () => {
  const game = defineGame({ ...sealedBids, observations: { ...observations, privateTurns: true } });
  const match = await game.create({ opponent: 9 }, config);
  for (const key of ["engine", "snapshot", "persist", "fork", "compact"]) ok(!(key in match), key);
  const alice = match.forPlayer("Alice");
  const before = alice.observe();
  deepStrictEqual(before.status, { phase: "playing", activePlayers: ["Alice"] });
  match.state.hands.Alice[0] = 99;
  const repeated = alice.observe();
  deepStrictEqual(repeated, before);
  notStrictEqual(repeated.view.hand, before.view.hand);
  notStrictEqual(repeated.legalMoves[0].payload, before.legalMoves[0].payload);
  ok(Object.isFrozen(repeated.view.hand));
  deepStrictEqual(await alice.play({ type: "bid", payload: { card: 9, slot: 0 } }),
    { status: "rejected", code: "ILLEGAL_MOVE" });
  await match.play("Bob", { type: "bid", payload: { card: 9, slot: 0 } });
  deepStrictEqual(alice.observe(), before);
  const prefix = match.exportRecord();
  await alice.play(before.legalMoves[0]);
  strictEqual(prefix.decisions.length, 1);
  ok(Object.isFrozen(prefix.decisions[0].move.payload));
  deepStrictEqual(match.status(), { phase: "finished", winners: ["Bob"] });
  await match.close();
  await match.close();
  throws(() => match.exportRecord(), /closed/);
  throws(() => alice.observe(), /unavailable/);
  deepStrictEqual(await alice.play({ type: "pass" }), { status: "failed" });
});

await test("draws, state and journal roll back together on rule or checkpoint failure", async () => {
  const game = defineGame({
    ...draw,
    rules: [...draw.rules!, {
      name: "invalid",
      resolve({ move, state, random }) {
        if (move.type !== "pause") return;
        random.next();
        return { ...state, n: NaN };
      },
    }],
    observations: {
      ...draw.observations!,
      view(ctx) {
        if (ctx.state.n === 1 && ctx.player === "C") throw new Error("invalid waiting view");
        return draw.observations!.view(ctx);
      },
    },
  });
  const match = await game.create(input, config);
  const initial = match.exportRecord();
  const state = match.state;
  for (const move of [{ type: "refuse" }, { type: "pause" }, { type: "draw", payload: 0 }] as const) {
    const result = await match.playChecked("A", move);
    if (move.type === "refuse") ok(result.status === "rejected" && result.code === "ILLEGAL_MOVE");
    else {
      ok(result.status === "failed" && !result.stateMayHaveChanged);
      ok((move.type === "pause" ? /finite/ : /invalid waiting view/).test(result.message));
    }
    deepStrictEqual(match.state, state);
    deepStrictEqual(match.exportRecord(), initial);
  }
  await match.play("A", { type: "wait" });
  deepStrictEqual(match.exportRecord().decisions[0].after, initial.initial);
  await match.close();
});

await test("memory dispatch guards the full async lifecycle without a document or undo timeline", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const game = defineGame({ ...draw, moves: { ...draw.moves,
    wait: { async apply({ state }) { await gate; return state; } },
  } });
  const match = await game.create(input, { ...config, record: false });
  const control = simulationControl(match);
  const revision = control.revision;
  for (const key of ["engine", "session", "history", "historyManager", "dispatch"]) ok(!(key in control));
  const pending = match.play("A", { type: "wait" });
  let idle = false;
  const settled = match.whenIdle().then(() => { idle = true; });
  const busy = await match.playChecked("A", { type: "wait" });
  ok(busy.status === "rejected" && busy.code === "BUSY");
  await rejects(match.close(), /in flight/);
  strictEqual(idle, false);
  strictEqual(control.revision, revision);
  release();
  await Promise.all([pending, settled]);
  strictEqual(idle, true);
  const options = { agents: { A: () => 2 }, maxDecisions: 125 };
  const result = await simulateMatch(match, options);
  strictEqual(result.decisionCount, 125);
  strictEqual(control.revision, revision + 126);
  let choose!: (index: number) => void;
  const choice = new Promise<number>(resolve => { choose = resolve; });
  const delayed = simulateMatch(match, { ...options, agents: { A: () => choice } });
  await rejects(simulateMatch(match, options), /busy/);
  await match.play("A", { type: "wait" });
  choose(0);
  const stale = await delayed;
  ok(stale.status === "rejected" && stale.code === "STALE_POSITION" && stale.decisionCount === 0);
  await match.close();
});

for (const workload of workloads) {
  await test(`${workload.id}: Phase 7 policy frames, all seat boundaries and document replay`, async () => {
    const { summary, compareEpisodes, run } = await workload.prepare("memory");
    strictEqual(summary.hash, hashes[workload.id]);
    await compareEpisodes();
    await run("replay", true);
  });
}

finish();

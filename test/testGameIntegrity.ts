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

import { deepStrictEqual, ok, rejects, strictEqual, throws } from "node:assert/strict";
import { defineGame, simulateMatch } from "../core/index.js";
import { Engine } from "../engine/index.js";
import { MemoryAdapter } from "../core/storage/MemoryAdapter.js";
import { Action } from "../engine/Action.js";
import { registerAction, unregisterAction } from "../engine/actions.js";
import { RuleEngine } from "../engine/RuleEngine.js";
import { observations, sealedBids } from "./fixtures/sealedBids.js";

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

const recorded = { seed: 42, record: true } as const;
const options = { opponent: 5 };
const pass = { type: "pass" } as const;
const command = { player: "Alice", move: pass };

await test("position diagnostics identify a nested field without reading it or publishing it to a seat", async () => {
  let reads = 0;
  const bad = { rows: [{ "private.key": { get cost() { reads++; return 1; } } }] };
  for (const backend of ["document", "memory"] as const) {
    const broken = defineGame({ id: "bad", setup: () => bad, moves: {} });
    await rejects(broken.create(undefined, { backend }), /Game position .* At rows\[0\]\["private.key"\]\.cost\./);
    const game = defineGame({
      ...sealedBids,
      moves: { ...sealedBids.moves, pass: { apply: ({ state }) => ({ ...state, ...bad }) } },
    });
    const match = await game.create(options, { ...recorded, backend });
    const seat = match.forPlayer("Alice");
    const outcome = await seat.play(pass);
    strictEqual(outcome.status, "failed");
    ok(!JSON.stringify(outcome).includes("private.key"));
    deepStrictEqual(match.exportRecord().decisions, []);
    await match.close();
  }
  strictEqual(reads, 0);
});

await test("all setup inputs and submitted commands require lossless data before game callbacks", async () => {
  let reads = 0;
  let setups = 0;
  let validations = 0;
  const cycle = { self: {} };
  cycle.self = cycle;
  const invalid = [
    [, 2], [undefined], { x: undefined }, Object.assign([1], { extra: true }),
    { get x() { reads++; return 1; } }, { toJSON() { reads++; return 1; } },
    Object.defineProperty({}, "hidden", { value: 1 }), { [Symbol()]: true },
    new Date(0), new class { x = 1; }(), new class extends Array<number> {}(1, 2),
    () => 1, Symbol(), Infinity, NaN, 1n, cycle,
  ];
  const game = defineGame({
    id: "strict-input",
    setup(input: unknown) { setups++; return { count: 0 }; },
    moves: { submit: {
      validate() { validations++; return true; },
      apply: ({ state }, payload: { nested: unknown }) => ({ count: state.count + 1 }),
    } },
  });
  for (const record of [false, true]) {
    const config = { seed: 1, record };
    const live = await game.create({}, config);
    const before = live.snapshot();
    for (const value of invalid) {
      const payload = { nested: value };
      await rejects(game.create(payload, config), TypeError);
      const move = { type: "submit", payload } as const;
      const failed = await live.playChecked("A", move);
      ok(failed.status === "failed" && !failed.stateMayHaveChanged);
      const direct = await live.engine.dispatchChecked("game:play", { player: "A", move });
      ok(!direct.ok && !direct.error.stateMayHaveChanged);
    }
    deepStrictEqual(live.snapshot(), before);
    strictEqual(live.recording, record);
    if (live.recording) strictEqual(live.exportRecord().decisions.length, 0);
    await live.close();
  }
  deepStrictEqual({ reads, setups, validations }, { reads: 0, setups: 2, validations: 0 });
});

await test("invalid setup, move and rule results cannot publish a position, draws or a decision", async () => {
  type Position = { value: unknown; roll: number };
  let value: unknown = 0;
  const invalidSetup = defineGame({ id: "strict-setup", setup: () => ({ value }), moves: {} });
  const game = defineGame<Position, { start: void; move: void; rule: void }>({
    id: "strict-position",
    setup: () => ({ value: 0, roll: 0 }),
    moves: {
      start: { apply: ({ random }) => ({ value: 1, roll: random.next() }) },
      move: { apply: ({ random }) => ({ value, roll: random.next() }) },
      rule: { apply: ({ random }) => ({ value: null, roll: random.next() }) },
    },
    rules: [{
      name: "finish",
      resolve: ({ state, random }) => state.value === null ? { value, roll: random.next() } : undefined,
    }],
  });
  const live = await game.create(undefined, recorded);
  await live.play("A", { type: "start" });
  const clean = live.fork();
  const prefix = live.exportRecord();
  const before = live.snapshot();
  let writes = 0;
  live.engine.on("state:updated", () => { writes++; });
  for (value of [
    { missing: undefined }, new Array(2), new Date(0), { toJSON: () => 0 },
    { deep: [Number.MAX_SAFE_INTEGER] }, Number.MAX_VALUE, -(2 ** 53),
    "\ud800", { ["\udc00"]: 1 }, { ["__proto__"]: 1 },
  ]) {
    await rejects(invalidSetup.create(undefined, { seed: 42 }), TypeError);
    for (const type of ["move", "rule"] as const) {
      const result = await live.playChecked("A", { type });
      ok(result.status === "failed" && !result.stateMayHaveChanged);
      deepStrictEqual(live.exportRecord(), prefix);
      deepStrictEqual(live.snapshot(), before);
    }
  }
  strictEqual(writes, 0);
  const shared = Object.assign(Object.create(null), { text: "🎲", n: Number.MAX_SAFE_INTEGER - 1 });
  value = [shared, shared, Number.MIN_SAFE_INTEGER];
  for (const match of [live, clean]) await match.play("A", { type: "rule" });
  deepStrictEqual(live.state, clean.state);
  deepStrictEqual(live.exportRecord(), clean.exportRecord());
  const replay = await game.replay(live.exportRecord());
  deepStrictEqual(replay.state, live.state);
  await Promise.all([live.close(), clean.close(), replay.close()]);
});

await test("validation never invokes result getters or rewrites a saved command through toJSON", async () => {
  let reads = 0;
  const result = { get then() { reads++; return 0; } };
  const game = defineGame({
    id: "no-hooks", setup: () => ({ then: 1 }), moves: { set: { apply: () => result } },
  });
  const match = await game.create(undefined, recorded);
  const saved = match.snapshot();
  const outcome = await match.playChecked("A", { type: "set" });
  ok(outcome.status === "failed" && !outcome.stateMayHaveChanged);
  deepStrictEqual(match.snapshot(), saved);
  saved.engine.history[0].payload.toJSON = () => { reads++; return {}; };
  throws(() => game.restore(saved), TypeError);
  strictEqual(reads, 0);
  await match.close();
});

await test("invalid projections fail privately and cannot enter a post-move checkpoint", async () => {
  for (const field of ["view", "menu"]) {
    const game = defineGame({
      ...sealedBids,
      observations: {
        ...observations,
        view(context) {
          const view = observations.view(context);
          return field === "view" && context.state.bids.Alice !== undefined ? { ...view, extra: undefined } : view;
        },
        legalMoves(context) {
          if (field === "menu" && context.player === "Bob" && context.view.hand[0] === 5) {
            return [{ type: "bid" as const, payload: { slot: 0, card: 5, extra: undefined } }];
          }
          return observations.legalMoves(context);
        },
      },
    });
    if (field === "menu") {
      await rejects(game.create(options, recorded), TypeError);
      const plain = await game.create(options, { seed: 42 });
      throws(() => plain.observe("Bob"), TypeError);
      await plain.close();
    } else {
      const match = await game.create(options, recorded);
      const before = match.snapshot();
      deepStrictEqual(await match.forPlayer("Alice").play(pass), { status: "failed" });
      deepStrictEqual(match.snapshot(), before);
      await match.close();
    }
  }
});

await test("recorded setup and play reuse verified projections, but a restore verifies them independently", async () => {
  const seen: string[] = [];
  const game = defineGame({
    ...sealedBids,
    observations: {
      ...observations,
      view(context) {
        seen.push(context.player);
        return observations.view(context);
      },
    },
  });
  const live = await game.create(options, recorded);
  const alice = live.forPlayer("Alice");
  const before = live.snapshot();
  deepStrictEqual(seen, ["Alice", "Bob"]);
  const invalid = Object.freeze({ ...live.state, hands: { Bob: [Infinity] } });
  await rejects(live.engine.dispatch("game:setPosition", { value: invalid, cursor: 0 }), /finite/);
  deepStrictEqual(live.snapshot(), before);
  await alice.play(alice.observe().legalMoves[0]);
  const bob = live.observe("Bob");
  deepStrictEqual(seen, ["Alice", "Bob", "Alice", "Bob"]);
  const restored = game.restore(live.snapshot());
  deepStrictEqual(restored.observe("Bob"), bob);
  deepStrictEqual(seen, ["Alice", "Bob", "Alice", "Bob", "Alice", "Bob"]);
  await Promise.all([live.close(), restored.close()]);
});

await test("installing observers preserves recording through simulation, reconstruction and replay", async () => {
  let observed = 0;
  const game = defineGame({
    ...sealedBids,
    install(engine) {
      const rules = new RuleEngine(engine);
      engine.useRuleEngine(rules);
      rules.addRule("watch", (_, action) => action?.type === "game:play", async () => { observed++; });
    },
  });
  const live = await game.create(options, recorded);
  const storage = new MemoryAdapter();
  const initial = live.exportRecord();
  await live.persist(storage);
  const resumed = await game.resume(storage);
  ok(resumed);
  for (const match of [live, resumed, game.restore(live.snapshot()), live.fork()]) {
    ok(match.recording);
    deepStrictEqual(match.exportRecord(), initial);
    const result = await simulateMatch(match, { agents: { Alice: () => 0, Bob: () => 0 }, maxDecisions: 2 });
    strictEqual(result.status, "finished");
    strictEqual(match.engine.session.state.rules, undefined);
    const replay = await game.replay(match.exportRecord());
    deepStrictEqual(replay.state, match.state);
    await Promise.all([replay.close(), match.close()]);
  }
  strictEqual(observed, 16);
});

await test("a once claim, reactive rule or local observer write invalidates a recording", async () => {
  for (const kind of ["once", "rule", "observer"]) {
    const game = defineGame({
      ...sealedBids,
      install(engine) {
        const write = () => engine.dispatch("game:setState", { key: "note", value: true });
        if (kind === "observer") {
          engine.observeAction(() => { if (!engine.session.state.note) void write(); });
        } else {
          const rules = new RuleEngine(engine);
          engine.useRuleEngine(rules);
          rules.addRule("watch", (_, action) => action?.type === "game:play",
            kind === "once" ? () => {} : write, { once: kind === "once" });
        }
      },
    });
    const live = await game.create(options, recorded);
    live.exportRecord();
    await live.play("Alice", pass);
    await live.whenIdle();
    ok(kind === "once" ? live.engine.session.state.rules?.fired?.watch : live.engine.session.state.note);
    throws(() => live.exportRecord(), /invalidated/);
    throws(() => live.fork(), /invalidated/);
    await live.close();
  }
});

await test("game:setState cannot replace or patch match-owned data", async () => {
  const game = defineGame(sealedBids);
  const live = await game.create(options, recorded);
  await live.play("Alice", pass);
  const before = live.snapshot();
  const prefix = live.exportRecord();
  let updates = 0;
  live.engine.on("state:updated", () => { updates++; });
  for (const key of ["game", "gameDefinition", "gameRecord"]) {
    for (const write of [
      { value: { cursor: 7 } },
      { value: [], replace: true },
      { value: {}, reconcile: true },
      { patches: [{ path: ["cursor"], value: 7 }] },
    ]) {
      const result = await live.engine.dispatchChecked("game:setState", { key, ...write });
      ok(!result.ok && !result.error.stateMayHaveChanged && result.error.message.includes(key));
    }
  }
  strictEqual(updates, 0);
  deepStrictEqual(live.snapshot(), before);
  deepStrictEqual(live.exportRecord(), prefix);
  await live.play("Bob", pass);
  const replay = await game.replay(live.exportRecord());
  deepStrictEqual(replay.state, live.state);
  await Promise.all([live.close(), replay.close()]);
});

await test("match keys are reserved even before recording, but ordinary Engine state remains writable", async () => {
  const match = await defineGame(sealedBids).create(options, { seed: 42 });
  await rejects(match.engine.dispatch("game:setState", { key: "gameRecord", value: {} }), /gameRecord/);
  await match.engine.dispatch("game:setState", { key: "notes", value: { game: "custom" } });
  deepStrictEqual(match.engine.session.state.notes, { game: "custom" });
  const plain = new Engine();
  await plain.dispatch("game:setState", { key: "game", value: { score: 1 } });
  deepStrictEqual(plain.session.state.game, { score: 1 });
  await Promise.all([match.close(), plain.shutdown()]);
});

await test("only an outer dispatch can commit game:play, once per decision", async () => {
  const live = await defineGame(sealedBids).create(options, recorded);
  const { engine } = live;
  const before = live.snapshot();
  let events = 0;
  let evaluations = 0;
  engine.on("engine:action", () => { events++; });
  engine.observeAction(() => { evaluations++; });
  // @ts-expect-error direct execution is also blocked for JavaScript consumers
  throws(() => engine.apply(new Action("game:play", command)), /dispatch/);
  registerAction("test:nestedPlay", (_, __, context) => context!.mutate("game:play", command));
  try {
    await rejects(engine.dispatch("test:nestedPlay"), /dispatch/);
  } finally {
    unregisterAction("test:nestedPlay");
  }
  strictEqual(live.snapshot().engine.crdt, before.engine.crdt);
  strictEqual(live.exportRecord().decisions.length, 0);
  let reentrant: ReturnType<typeof live.playChecked> | undefined;
  engine.once("engine:action", () => { reentrant = live.playChecked("Bob", pass); });
  const raw = { player: "Alice", move: { type: "bid", payload: { card: 2, slot: 0 } } };
  const pending = engine.dispatchChecked("game:play", raw);
  raw.move.payload.card = 99;
  ok((await pending).ok);
  const blocked = await reentrant;
  ok(blocked?.status === "rejected" && blocked.code === "BUSY");
  await live.play("Bob", pass);
  const decisions = live.exportRecord().decisions;
  const plays = engine.history.slice(before.engine.history.length);
  deepStrictEqual(plays.map(a => a.payload), decisions.map(({ player, move }) => ({ player, move })));
  deepStrictEqual([decisions.length, events, evaluations], [2, 2, 2]);
  await live.close();
});

await test("a delayed Engine resume cannot overwrite an intervening decision, even a no-op", async () => {
  const game = defineGame({
    id: "slow-load",
    setup: () => ({ n: 0 }),
    moves: { wait: { apply: ({ state }) => state }, step: { apply: ({ state }) => ({ n: state.n + 1 }) } },
  });
  for (const type of ["step", "wait"] as const) {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    class SlowStorage extends MemoryAdapter {
      override async load(name: string) { await gate; return super.load(name); }
    }
    const match = await game.create(undefined, { seed: 1, record: type === "step" });
    await match.persist(new SlowStorage());
    const loading = match.engine.resume();
    await match.play("A", { type });
    const accepted = match.snapshot();
    release();
    await rejects(loading, /changed/);
    deepStrictEqual(match.snapshot(), accepted);
    strictEqual(match.recording, type === "step");
    if (match.recording) strictEqual(match.exportRecord().decisions.length, 1);
    await match.close();
  }
});

await test("failed installs release each new Engine once and leave the parent playable", async () => {
  const installed: Engine[] = [];
  const closed: Engine[] = [];
  const game = defineGame({
    ...sealedBids,
    install(engine) {
      installed.push(engine);
      engine.on("engine:shutdown", () => { closed.push(engine); });
      if (installed.length > 1) throw new Error("install failed");
    },
  });
  const live = await game.create(options, recorded);
  const storage = new MemoryAdapter();
  await live.persist(storage);
  const saved = live.snapshot();
  const record = live.exportRecord();
  throws(() => live.fork(), /install failed/);
  throws(() => game.restore(saved), /install failed/);
  await rejects(game.resume(storage), /install failed/);
  await rejects(game.create(options, recorded), /install failed/);
  await rejects(game.replay(record), /install failed/);
  await rejects(game.debugReplay(record), /install failed/);
  strictEqual(closed.length, 6);
  closed.forEach((engine, i) => strictEqual(engine, installed[i + 1]));
  await live.play("Alice", pass);
  strictEqual(live.exportRecord().decisions.length, 1);
  await live.close();
  strictEqual(closed.length, 7);
});

await test("overlapping moves, capture, compaction and close respect the entire dispatch and rule queue", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let shutdowns = 0;
  const game = defineGame({
    ...sealedBids,
    install(engine) {
      const rules = new RuleEngine(engine);
      engine.useRuleEngine(rules);
      rules.addRule("wait", () => true, () => gate);
      engine.on("engine:shutdown", () => { shutdowns++; });
    },
  });
  const live = await game.create(options, recorded);
  const seat = live.forPlayer("Bob");
  const saved = live.snapshot();
  let idle = false;
  const pending = live.play("Alice", pass);
  const settled = live.whenIdle().then(() => { idle = true; });
  try {
    throws(() => live.compact(), /in flight/);
    throws(() => live.engine.compact(), /in flight/);
    throws(() => live.engine.restore(saved.engine), /in flight/);
    await rejects(live.close(), /in flight/);
    await pending;
    strictEqual(idle, false);
    throws(() => live.snapshot(), /in flight/);
    throws(() => live.compact(), /in flight/);
    await rejects(live.close(), /in flight/);
    deepStrictEqual(await seat.play(pass), { status: "rejected", code: "BUSY" });
    strictEqual(shutdowns, 0);
  } finally {
    release();
    await settled;
  }
  strictEqual(idle, true);
  const prefix = live.exportRecord();
  strictEqual(prefix.decisions.length, 1);
  live.compact();
  deepStrictEqual(live.exportRecord(), prefix);
  const branch = live.fork();
  await Promise.all([live.close(), live.close()]);
  strictEqual(shutdowns, 1);
  throws(() => live.fork(), /closed/);
  throws(() => seat.observe(), /unavailable/);
  deepStrictEqual(await seat.play(pass), { status: "failed" });
  await rejects(live.engine.dispatch("game:play", { player: "Bob", move: pass }), /closed/);
  await branch.play("Bob", pass);
  await branch.whenIdle();
  strictEqual(branch.exportRecord().decisions.length, 2);
  await branch.close();
  strictEqual(shutdowns, 2);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

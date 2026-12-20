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

import { deepStrictEqual, rejects, strictEqual, throws } from "node:assert/strict";
import { Engine, RuleEngine } from "hypertoken-monorepo/engine";
import { defineGame } from "hypertoken-monorepo";
import { test, finish } from "./referenceGame.js";

await test("local observers see only committed actions in priority and registration order", async () => {
  const engine = new Engine();
  const seen: string[] = [];
  engine.observeAction(() => { seen.push("low"); }, { priority: 1 });
  const stop = engine.observeAction(action => {
    seen.push(engine.history.at(-1)?.id === action.id ? "high" : "missing");
  }, { priority: 10 });
  engine.observeAction(() => { seen.push("tie"); }, { priority: 10 });
  throws(() => engine.observeAction(() => {}, { priority: NaN }));
  await engine.dispatchChecked("missing:action");
  await engine.dispatch("game:setState", { key: "x", value: 1 });
  stop();
  await engine.dispatch("game:setState", { key: "x", value: 2 });
  deepStrictEqual(seen, ["high", "tie", "low", "tie", "low"]);
  await engine.shutdown();
  throws(() => engine.observeAction(() => {}), /closed/);
});

await test("notification metadata cannot change the caller's result or action history", async () => {
  const engine = new Engine({ localActions: { "test:return": () => ({ n: 1 }) } });
  const notices: unknown[] = [];
  engine.observeAction((action, ...extra) => {
    notices.push(action, ...extra);
    Object.assign(action, { type: "modified", payload: { n: 2 } });
  });
  engine.observeAction(action => { notices.push(action); });
  const result = await engine.dispatch("test:return", { n: 1 });
  const { id, type, timestamp } = engine.history[0];
  deepStrictEqual(notices, [{ id, type, timestamp }, { id, type, timestamp }]);
  strictEqual(type, "test:return");
  deepStrictEqual(engine.history[0].payload, { n: 1 });
  deepStrictEqual(result, { n: 1 });
  // @ts-expect-error asynchronous work requires RuleEngine
  throws(() => engine.observeAction(async () => {}), /synchronous/);
  await engine.shutdown();
});

await test("observer exceptions are reported after commitment and preserve the record", async () => {
  const game = defineGame({
    id: "watch", setup: () => ({ n: 0 }),
    moves: { inc: { apply: ({ state }) => ({ n: state.n + 1 }) } },
    install(engine) {
      engine.observeAction(() => { throw new Error("notification failure"); });
      // @ts-expect-error a JS callback that unexpectedly returns a promise
      engine.observeAction(() => Promise.reject(new Error("bad return")));
    },
  });
  const match = await game.create(undefined, { record: true, seed: 5 });
  const messages: string[] = [];
  match.engine.on("engine:error", ({ payload: { payload } }) => {
    if (payload.postCommit && payload.phase === "observer") messages.push(payload.err.message);
  });
  strictEqual((await match.playChecked("A", { type: "inc" })).status, "accepted");
  deepStrictEqual(messages, ["notification failure", "Action observer must be synchronous."]);
  await rejects(match.engine.enableGameLoop(), /recorded match/);
  strictEqual(match.exportRecord().decisions.length, 1);
  strictEqual(match.engine.session.state.gameLoop, undefined);
  await match.close();
});

await test("shutdown during loop initialization prevents late attachment", async () => {
  const engine = new Engine();
  const pending = engine.enableGameLoop();
  await engine.shutdown();
  await rejects(pending, /closed/);
});

await test("restoring a recorded document during initialization prevents loop attachment", async () => {
  const game = defineGame({
    id: "restore-loop", setup: () => ({ n: 0 }),
    moves: { inc: { apply: ({ state }) => ({ n: state.n + 1 }) } },
  });
  const match = await game.create(undefined, { seed: 4, record: true });
  // A pre-existing document can contain both a journal and legacy loop state.
  await match.engine.dispatch("game:loopInit", { maxTurns: 4 });
  const engine = new Engine();
  const pending = engine.enableGameLoop();
  engine.restore(match.engine.snapshot());
  await rejects(pending, /recorded match/);
  await Promise.all([engine.shutdown(), match.close()]);
});

await test("constructing a reactive queue attaches it to the correct idle boundary", async () => {
  const engine = new Engine();
  const rules = new RuleEngine(engine);
  throws(() => new RuleEngine(engine), /already attached/);
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  rules.addRule("wait", () => true, () => gate);
  await engine.dispatch("game:setState", { key: "x", value: 1 });
  strictEqual(engine.isIdle, false);
  resume();
  await engine.whenIdle();
  strictEqual(engine.isIdle, true);
  await engine.shutdown();
});
finish();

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
import { createRLAdapter, defineGame, simulateMatch, type RLPlayerOptions } from "hypertoken-monorepo";
import { Engine } from "hypertoken-monorepo/engine";
import { ONNXAgent } from "hypertoken-monorepo/rl";
import { sealedBids, type Moves, type View } from "./fixtures/sealedBids.js";
import { test, finish } from "./referenceGame.js";

const policy: RLPlayerOptions<View, Moves> = {
  observationSize: 2, actionCount: 5, encode: ({ view }) => view.hand,
  actionId: move => move.type === "pass" ? 3 : 2 - move.payload.slot,
};

class Scores extends ONNXAgent {
  override async predict(values: readonly number[]) {
    deepStrictEqual(values, [2, 7]);
    return new Float32Array([999, 5, 2, 0, 999]);
  }
}

await test("a masked policy preserves exact legal payloads in both simulation and live play", async () => {
  const game = defineGame(sealedBids);
  for (const backend of ["document", "memory"] as const) {
    const create = () => game.create({ opponent: 6 }, { seed: 7, record: true, backend });
    const agent = new Scores();
    const live = await create();
    const adapter = createRLAdapter(live.forPlayer("Alice"), policy);
    const frame = adapter.observe();
    const slot = await agent.choose(frame);
    strictEqual(slot, 1);
    strictEqual((await adapter.play(frame.menuId, slot)).status, "accepted");
    deepStrictEqual(live.state.bids, { Alice: 7 });
    await rejects(agent.choose(adapter.observe()), /No legal/);
    const sim = await create();
    const agents = { Alice: agent.asSimulationAgent(policy) };
    strictEqual((await simulateMatch(sim, { agents, maxDecisions: 1 })).decisionCount, 1);
    deepStrictEqual(sim.exportRecord(), live.exportRecord());
    await Promise.all([sim.close(), live.close()]);
  }
});

await test("sampling only consumes the supplied stream and renormalizes legal weights", async () => {
  const agent = new Scores({ selectionStrategy: "sample" });
  const scores = new Float32Array([99, 2, 6, 0]);
  const mask = [false, true, true, true];
  strictEqual(agent.selectAction(scores, mask, () => 0), 1);
  strictEqual(agent.selectAction(scores, mask, () => 0.25), 2);
  throws(() => agent.selectAction(scores, mask), /random source/);
  throws(() => agent.selectAction(scores, mask, () => 1), /draw/);
  throws(() => agent.selectAction(scores, [true]), /slot/);
  throws(() => agent.selectAction(new Float32Array([0]), [true], () => 0), /positive/);
  throws(() => agent.selectAction(new Float32Array([-1]), [true], () => 0), /score/);
  throws(() => agent.selectAction(new Float32Array([NaN]), [true], () => 0), /score/);
  const game = defineGame(sealedBids);
  const agents = { Alice: agent.asSimulationAgent(policy) };
  const records = [];
  for (const backend of ["document", "memory"] as const) {
    const match = await game.create({ opponent: 6 }, { seed: 2, record: true, backend });
    strictEqual((await simulateMatch(match, { agents, agentSeed: 4, maxDecisions: 1 })).decisionCount, 1);
    records.push(match.exportRecord());
    await match.close();
  }
  deepStrictEqual(records[0], records[1]);
});

await test("a retired inference finishes before release without consuming randomness or publishing a choice", async () => {
  for (const retirement of ["dispose", "replace", "replace-and-dispose"]) {
    const events: string[] = [];
    let finishRun!: () => void;
    const ort = {
      Tensor: class {},
      InferenceSession: {
        async create(name: string) {
          return {
            inputNames: ["features"], outputNames: ["scores"],
            async run() {
              await new Promise<void>(resolve => { finishRun = resolve; });
              events.push("finished");
              return { scores: { data: Float32Array.of(0, 1) } };
            },
            async release() { events.push(`released ${name}`); },
          };
        },
      },
    };
    const agent = new ONNXAgent({ selectionStrategy: "sample" });
    agent.on("agent:decision", () => events.push("decision"));
    Object.defineProperty(globalThis, "window", { value: { ort }, configurable: true });
    try {
      await agent.load("old");
      const choose = () => agent.choose({ observation: [1], actionMask: [true, true] }, () => {
        events.push("draw");
        return 0;
      });
      const pending = choose();
      const retiring = retirement === "dispose" ? agent.dispose() : agent.load("new");
      strictEqual(agent.ready, false);
      await rejects(choose(), /not loaded/);
      const closing = retirement === "replace-and-dispose"
        ? agent.dispose().then(() => { events.push("disposed"); }) : undefined;
      await new Promise<void>(resolve => setImmediate(resolve));
      deepStrictEqual(events, []);
      finishRun();
      await rejects(pending, /changed during inference/);
      if (closing) {
        await rejects(retiring, /superseded/);
        await closing;
        deepStrictEqual(events, ["finished", "released old", "disposed"]);
      } else {
        await retiring;
        deepStrictEqual(events, ["finished", "released old"]);
      }
      strictEqual(agent.ready, retirement === "replace");
    } finally {
      Reflect.deleteProperty(globalThis, "window");
      await agent.dispose();
    }
  }
});

await test("the replicated agent registry is independent of decision strategies and loops", async () => {
  const engine = new Engine();
  await engine.dispatch("agent:create", { name: "Alice", id: "a" });
  await engine.dispatch("agent:giveResource", { name: "Alice", resource: "gold", amount: 3 });
  const fork = engine.fork();
  await fork.dispatch("agent:takeResource", { name: "Alice", resource: "gold", amount: 2 });
  strictEqual(engine._agents[0].resources.gold, 3);
  strictEqual(fork._agents[0].resources.gold, 1);
  strictEqual(engine.session.state.gameLoop, undefined);
  await Promise.all([engine.shutdown(), fork.shutdown()]);
});
finish();

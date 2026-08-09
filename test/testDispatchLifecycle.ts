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

import { Engine } from "../engine/Engine.js";
import { RuleEngine } from "../engine/RuleEngine.js";
import { registerAction, unregisterAction } from "../engine/actions.js";

let passed = 0;
let failed = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`✗ ${name}`);
    console.error(`  ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function withAction(
  type: string,
  handler: (...args: any[]) => unknown,
  fn: () => Promise<void>,
): Promise<void> {
  registerAction(type, handler);
  try {
    await fn();
  } finally {
    unregisterAction(type);
  }
}

console.log("\n🧭 Dispatch lifecycle tests\n");

await test("constructor initialization is state-only and leaves history empty", () => {
  const engine = new Engine();
  assert(engine.history.length === 0, "new Engine should not record game-loop initialization");
  assert(engine.session.state.gameLoop, "game-loop state should still be initialized");

  const rules = new RuleEngine(engine);
  assert(rules !== undefined, "rule engine should initialize");
  assert(engine.history.length === 0, "rule initialization should not enter history");
  assert(engine.session.state.rules, "rule state should still be initialized");
});

await test("context.mutate groups registry state writes under one outer lifecycle", async () => {
  await withAction("test:contextOuter", async (engine: Engine, _payload: unknown, context: any) => {
    assert(Object.isFrozen(context), "execution context should be frozen");
    await context.mutate("game:setState", {
      key: "lifecycle",
      value: { committed: true },
      replace: true,
    });
    return "outer-result";
  }, async () => {
    const engine = new Engine();
    let actionEvents = 0;
    let policyEvaluations = 0;
    let ruleEvaluations = 0;
    engine.on("engine:action", () => { actionEvents++; });
    engine.registerPolicy("count", { evaluate: () => { policyEvaluations++; } });
    const rules = new RuleEngine(engine);
    rules.addRule("count", () => {
      ruleEvaluations++;
      return false;
    }, null);

    const result = await engine.dispatch("test:contextOuter");
    assert(result === "outer-result", "outer result should be preserved");
    assert(engine.history.length === 1, "nested mutate must not create a second history entry");
    assert(actionEvents === 1, "nested mutate must not emit a second engine:action");
    assert(policyEvaluations === 1, "nested mutate must not evaluate policies");
    assert(ruleEvaluations === 1, "nested mutate must not evaluate rules");
    assert((engine.session.state as any).lifecycle.committed === true, "nested state write should commit");
  });
});

await test("public RuleEngine actions retain their own lifecycle", async () => {
  await withAction("test:ruleOuter", () => undefined, async () => {
    const engine = new Engine();
    const rules = new RuleEngine(engine);
    rules.addRule("public-rule", () => true, [{ type: "test:ruleOuter", payload: {} }], { once: true });
    let actionEvents = 0;
    engine.on("engine:action", () => { actionEvents++; });

    await engine.dispatch("test:ruleOuter");
    await new Promise(resolve => setTimeout(resolve, 0));
    // The rule marks itself through a public dispatch, then dispatches its
    // public sequence. Neither is collapsed into the triggering action.
    assert(engine.history.length === 3, "rule mark and sequence should remain public actions");
    assert(actionEvents === 3, "public rule actions should each emit engine:action");
  });
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

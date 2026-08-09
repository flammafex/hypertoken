#!/usr/bin/env node
/*
 * Copyright 2025 The Carpocratian Church of Commonality and Equality, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Regression tests for recursion hazards (I6/I7).
 *
 * 1. RuleEngine: reentrant once rules are claimed once, while deferred jobs
 *    remain FIFO and queued cascades can be awaited.
 * 2. Engine policy evaluation: a policy that dispatches an action whenever its
 *    condition holds must NOT recurse synchronously forever (bounded).
 */

import { Engine } from '../engine/Engine.js';
import { RuleEngine } from '../engine/RuleEngine.js';
import { Policy } from '../engine/Policy.js';
import { Action } from '../engine/Action.js';
import { Chronicle } from '../core/Chronicle.js';
import { MemoryAdapter } from '../core/storage/MemoryAdapter.js';
import { registerAction, unregisterAction } from '../engine/actions.js';

// Test helpers
let testCount = 0;
let passCount = 0;
let failCount = 0;

function test(name: string, fn: () => void | Promise<void>) {
  testCount++;
  return (async () => {
    try {
      await fn();
      passCount++;
      console.log(`✓ ${name}`);
    } catch (err: any) {
      failCount++;
      console.error(`✗ ${name}`);
      console.error(`  ${err.message}`);
    }
  })();
}

function assert(condition: boolean, message: string) {
  if (!condition) {
    throw new Error(message || 'Assertion failed');
  }
}

console.log('\n🧪 Testing Recursion Guards\n');
console.log('═'.repeat(60));

// ============================================================================
// RULEENGINE FIFO QUEUE (I6)
// ============================================================================

console.log('\n📜 RuleEngine FIFO Queue Tests\n');

await test('RuleEngine: reentrant once rule executes exactly once', async () => {
  registerAction("test:reentrantOnce", () => undefined);

  const engine = new Engine();
  const ruleEngine = new RuleEngine(engine);

  let fireCount = 0;

  ruleEngine.addRule(
    "reentrant-once",
    (_eng: Engine, lastAction?: any) => lastAction?.type === "test:reentrantOnce",
    (eng: Engine) => {
      fireCount++;
      return eng.dispatch("test:reentrantOnce", {});
    },
    { once: true },
  );

  await engine.dispatch("test:reentrantOnce", {});
  await ruleEngine.whenIdle();

  assert(fireCount === 1, `once rule should execute exactly once (got ${fireCount})`);
  assert(!!engine.session.state.rules?.fired?.["reentrant-once"], "once marker should be persisted");

  unregisterAction("test:reentrantOnce");
});

await test("RuleEngine: once claim initializes rules in a restored legacy document", async () => {
  registerAction("test:legacyOnce", () => undefined);

  const adapter = new MemoryAdapter();
  const legacy = new Chronicle({ legacyMarker: true });
  await adapter.save("legacy-without-rules", legacy.saveToBase64());

  const engine = new Engine();
  const ruleEngine = new RuleEngine(engine);
  engine.useStorage(adapter);
  assert(await engine.resume("legacy-without-rules"), "legacy snapshot should resume");
  assert(!engine.session.state.rules, "legacy snapshot should still have no rules before the claim");

  let sequenceRuns = 0;
  ruleEngine.addRule(
    "legacy-once",
    (_eng: Engine, lastAction?: Action | null) => lastAction?.type === "test:legacyOnce",
    () => { sequenceRuns++; },
    { once: true },
  );

  await engine.dispatch("test:legacyOnce", {});
  await ruleEngine.whenIdle();
  await engine.dispatch("test:legacyOnce", {});
  await ruleEngine.whenIdle();

  const fired = engine.session.state.rules?.fired ?? {};
  assert(sequenceRuns === 1, `legacy once sequence should run once (got ${sequenceRuns})`);
  assert(Object.keys(fired).length === 1 && typeof fired["legacy-once"] === "number",
    "legacy once claim should persist exactly one timestamp marker");

  unregisterAction("test:legacyOnce");
});

await test("RuleEngine: concurrent deferred evaluations are FIFO and complete", async () => {
  const engine = new Engine();
  const ruleEngine = new RuleEngine(engine);
  const completed: number[] = [];
  let active = 0;
  let maxActive = 0;
  let currentIndex: number | undefined;

  ruleEngine.addRule(
    "deferred-fifo",
    async (_eng: Engine, lastAction?: Action | null) => {
      currentIndex = (lastAction as any)?.payload?.index;
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 1));
      active--;
      return true;
    },
    () => { completed.push(currentIndex as number); },
  );

  const jobs = Array.from({ length: 12 }, (_, index) =>
    ruleEngine.evaluate(new Action("test:deferred", { index })));
  await Promise.all(jobs);
  await ruleEngine.whenIdle();

  assert(completed.length === 12, `all queued jobs should complete (got ${completed.length})`);
  assert(completed.every((value, index) => value === index), `queued jobs should complete FIFO: ${completed.join(",")}`);
  assert(maxActive === 1, `rule jobs should run one at a time (max active ${maxActive})`);
});

await test("RuleEngine: a queued job after an error still runs", async () => {
  const engine = new Engine();
  const ruleEngine = new RuleEngine(engine);
  let errors = 0;
  let completed = 0;
  engine.on("rule:error", () => { errors++; });

  ruleEngine.addRule(
    "error-isolated",
    (_eng: Engine, lastAction?: any) => {
      if (lastAction?.type === "test:bad") throw new Error("condition failed");
      return lastAction?.type === "test:good";
    },
    () => { completed++; },
  );

  await Promise.all([
    ruleEngine.evaluate(new Action("test:bad", {})),
    ruleEngine.evaluate(new Action("test:good", {})),
  ]);
  await ruleEngine.whenIdle();

  assert(errors === 1, `one queued condition should report one error (got ${errors})`);
  assert(completed === 1, `later queued job should complete (got ${completed})`);
});

await test("RuleEngine.whenIdle waits through generated action cascades", async () => {
  registerAction("test:cascadeStart", () => undefined);
  registerAction("test:cascadeStep", () => undefined);
  const engine = new Engine();
  const ruleEngine = new RuleEngine(engine);
  const cascade: string[] = [];

  ruleEngine.addRule(
    "cascade-start",
    (_eng: Engine, lastAction?: any) => lastAction?.type === "test:cascadeStart",
    (eng: Engine) => {
      cascade.push("start");
      return eng.dispatch("test:cascadeStep", {});
    },
  );
  ruleEngine.addRule(
    "cascade-step",
    (_eng: Engine, lastAction?: any) => lastAction?.type === "test:cascadeStep",
    () => { cascade.push("step"); },
  );

  await engine.dispatch("test:cascadeStart", {});
  await ruleEngine.whenIdle();
  assert(cascade.join(",") === "start,step", `whenIdle should include generated cascades: ${cascade.join(",")}`);

  unregisterAction("test:cascadeStart");
  unregisterAction("test:cascadeStep");
});

await test('RuleEngine: normal non-recursive rule still fires exactly once', async () => {
  registerAction("test:noop2", () => undefined);

  const engine = new Engine();
  const ruleEngine = new RuleEngine(engine);
  engine.useRuleEngine(ruleEngine);

  let fireCount = 0;

  // Condition only true for a specific action; the sequence does NOT re-trigger.
  ruleEngine.addRule(
    "one-shot",
    (_eng: Engine, lastAction?: any) => lastAction?.type === "test:noop2",
    () => { fireCount++; }
  );

  await engine.dispatch("test:noop2", {});
  await ruleEngine.whenIdle();

  assert(fireCount === 1, `Normal rule should fire exactly once (got ${fireCount})`);

  unregisterAction("test:noop2");
});

// ============================================================================
// POLICY RECURSION GUARD (I7)
// ============================================================================

console.log('\n🔒 Policy Recursion Guard Tests\n');

await test('Engine: policy that dispatches whenever condition holds is bounded', async () => {
  registerAction("test:noop3", () => undefined);

  const engine = new Engine();
  let effectCount = 0;

  const runawayPolicy = new Policy(
    "runaway",
    () => true,
    (eng: Engine) => {
      effectCount++;
      // Dispatch synchronously (not awaited) — this re-enters
      // _recordSuccessfulAction, which re-evaluates all policies.
      eng.dispatch("test:noop3", {});
    }
  );

  engine.registerPolicy("runaway", runawayPolicy);

  // Kick off the cascade with a single dispatch.
  await engine.dispatch("test:noop3", {});

  // The guard must bound the synchronous recursion instead of stack-overflowing.
  assert(effectCount > 0, `Policy should have fired at least once (got ${effectCount})`);
  assert(effectCount <= 10, `Policy recursion should be bounded (fired ${effectCount} times)`);

  unregisterAction("test:noop3");
});

await test('Engine: normal non-recursive policy still fires exactly once', async () => {
  registerAction("test:noop4", () => undefined);

  const engine = new Engine();
  let effectCount = 0;

  const normalPolicy = new Policy(
    "normal",
    () => true,
    () => { effectCount++; }
  );

  engine.registerPolicy("normal", normalPolicy);

  await engine.dispatch("test:noop4", {});

  assert(effectCount === 1, `Normal policy should fire exactly once (got ${effectCount})`);

  unregisterAction("test:noop4");
});

// ============================================================================
// RESULTS
// ============================================================================

console.log('\n' + '═'.repeat(60));
console.log(`\n📊 Test Results: ${passCount}/${testCount} passed\n`);

if (failCount === 0) {
  console.log('🎉 All Recursion Guard tests passed!\n');
  process.exit(0);
} else {
  console.log(`❌ ${failCount} tests failed\n`);
  process.exit(1);
}

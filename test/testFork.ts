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

import { Engine } from "../engine/Engine.js";
import { Stack } from "../core/Stack.js";
import { Source } from "../core/Source.js";
import { IToken } from "../core/types.js";

let testCount = 0;
let passCount = 0;
let failCount = 0;

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  testCount++;
  try {
    await fn();
    passCount++;
    console.log(`✓ ${name}`);
  } catch (err) {
    failCount++;
    console.error(`✗ ${name}`);
    console.error(`  ${err instanceof Error ? err.message : String(err)}`);
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function makeTokens(n: number): IToken[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `card-${i}`,
    label: `Card ${i}`,
    group: null,
    text: `Card ${i}`,
    meta: {},
    char: String(i),
    kind: "card",
    index: i,
  }));
}

// Build an engine whose stack/source are bound to the engine's own session so
// that fork() can reconstruct them from the forked session's state.
function makeEngine(): Engine {
  const engine = new Engine();
  const stack = new Stack(engine.session as any, makeTokens(5));
  engine.stack = stack;
  const source = new Source(engine.session as any, [stack]);
  engine.source = source;
  return engine;
}

console.log("\n🧪 Testing Engine.fork()\n");

async function runTests(): Promise<void> {
await test("fork reconstructs stack/source bound to the forked session", () => {
  const engine = makeEngine();
  const parentBeforeFork = engine.session.saveToBase64();
  const fork = engine.fork();

  assert(engine.session.saveToBase64() === parentBeforeFork, "fork construction must not mutate the parent document");
  assert(fork.session.saveToBase64() === parentBeforeFork, "fork construction must not write its cloned document");
  assert(fork.stack !== null, "fork should have a stack");
  assert(fork.source !== null, "fork should have a source");
  assert(fork.stack!.session !== engine.stack!.session, "fork stack must be bound to a different session than the parent");
  assert(fork.stack!.session === fork.session, "fork stack must use the fork Engine session");
  assert(fork.space.session === fork.session, "fork space must use the fork Engine session");
  assert(fork.source!.session !== engine.source!.session, "fork source must be bound to a different session than the parent");
  assert(fork.source!.session === fork.session, "fork source must use the fork Engine session");
  assert(fork.stack!.size === engine.stack!.size, "fork stack should start with the same contents as the parent");
  assert(fork.source!.tokens.length === engine.source!.tokens.length, "fork source should start with the same contents as the parent");
});

await test("mutating the fork's stack does not affect the parent", () => {
  const engine = makeEngine();
  const fork = engine.fork();

  const parentSizeBefore = engine.stack!.size;
  fork.stack!.shuffle(42);
  fork.stack!.draw();

  assert(fork.stack!.size === parentSizeBefore - 1, "fork stack should reflect its own draw");
  assert(engine.stack!.size === parentSizeBefore, "parent stack size must be unchanged by fork mutation");
});

await test("mutating the fork's source does not affect the parent", () => {
  const engine = makeEngine();
  const fork = engine.fork();

  const parentTokensBefore = engine.source!.tokens.length;
  fork.source!.draw(1);

  assert(fork.source!.tokens.length === parentTokensBefore - 1, "fork source should reflect its own draw");
  assert(engine.source!.tokens.length === parentTokensBefore, "parent source must be unchanged by fork mutation");
});

await test("fork facades preserve document-owned reset templates", () => {
  const engine = makeEngine();
  engine.stack!.draw(2);
  engine.source!.draw(2);
  const fork = engine.fork();

  fork.stack!.reset();
  fork.source!.reset();

  assert(fork.stack!.tokens.length === 5, "fork Stack reset should use its persisted template");
  assert(fork.source!.tokens.length === 5, "fork Source reset should use its persisted templates");
  assert(engine.stack!.tokens.length === 3, "fork Stack reset must not affect parent");
  assert(engine.source!.tokens.length === 3, "fork Source reset must not affect parent");
});

await test("fork Source accepts persisted stackId removal immediately", async () => {
  const engine = makeEngine();
  const fork = engine.fork();
  const stackId = fork.source!.inspect().stackIds[0];

  await fork.dispatch("source:removeStack", { stackId });
  assert(fork.source!.inspect().stacks === 0, "fork Source should remove by persisted stackId");
  assert(engine.source!.inspect().stacks === 1, "fork removal must not affect the parent Source");
});

await test("concurrent Stack and Source resets merge without duplicate membership", () => {
  const engine = makeEngine();
  engine.stack!.draw(2);
  engine.source!.draw(2);

  const left = engine.session.fork();
  const right = engine.session.fork();
  Stack.fromDocument(left as any).reset();
  Stack.fromDocument(right as any).reset();
  Source.fromDocument(left as any).reset();
  Source.fromDocument(right as any).reset();

  engine.session.merge(left);
  engine.session.merge(right);
  const stackState = engine.session.state.stack! as any;
  const sourceState = engine.session.state.source! as any;
  const stackIds = engine.stack!.tokens.map(entry => entry._entryId!);
  const sourceIds = engine.source!.tokens.map(entry => entry._entryId!);

  assert(stackIds.length === 5 && new Set(stackIds).size === 5, "concurrent Stack resets should produce one full membership");
  assert(stackIds.every(id => typeof stackState.stackRanks[id] === "number"),
    "Stack reset ranks should cover the merged logical membership");
  assert(sourceIds.length === 5 && new Set(sourceIds).size === 5, "concurrent Source resets should produce one full membership");
  assert(sourceIds.every(id => typeof sourceState.tokenRanks[id] === "number"),
    "Source reset ranks should cover the merged logical membership");
});

await test("fork emits state:updated when its session changes", () => {
  const engine = makeEngine();
  const fork = engine.fork();

  let updated = 0;
  fork.on("state:updated", () => { updated++; });

  fork.stack!.shuffle(7);
  assert(updated === 1, `fork should emit exactly one state:updated relay, got ${updated}`);
});

await test("mergeFrom propagates fork changes back to the parent", () => {
  const engine = makeEngine();
  const fork = engine.fork();

  const parentSizeBefore = engine.stack!.size;
  fork.stack!.draw();

  engine.mergeFrom(fork);
  assert(engine.stack!.size === parentSizeBefore - 1, "parent should see the fork's draw after merge");
});

await test("mergeFrom invalidates the parent's checkpoint timeline", async () => {
  const engine = new Engine();
  for (let i = 0; i < 51; i++) {
    await engine.dispatch("space:createZone", { name: `merge-zone${i}` });
  }
  assert((engine.historyManager as any)._checkpoints.length === 1, "checkpoint should exist before merge");

  const fork = engine.fork();
  engine.mergeFrom(fork);

  assert((engine.historyManager as any)._checkpoints.length === 0, "merge must invalidate checkpoints");
  assert(engine.undo() === null, "undo must not use a pre-merge checkpoint");
});

  console.log(`\n${passCount} passed, ${failCount} failed, ${testCount} total`);
  if (failCount > 0) process.exitCode = 1;
}

runTests().catch((err) => {
  console.error(`✗ Fork test harness failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});

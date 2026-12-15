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

import { DispatchError, Engine } from "../engine/Engine.js";
import { Action } from "../engine/Action.js";
import { registerAction, unregisterAction } from "../engine/actions.js";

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

function assertEquals(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
}

async function withAction(type: string, handler: (...args: any[]) => unknown, fn: () => Promise<void>): Promise<void> {
  registerAction(type, handler);
  try {
    await fn();
  } finally {
    unregisterAction(type);
  }
}

console.log("\n🧪 Testing dispatch outcomes\n");

await test("dispatchChecked returns successful values and void", async () => {
  await withAction("test:dispatchValue", () => 42, async () => {
    const engine = new Engine();
    const outcome = await engine.dispatchChecked("test:dispatchValue");
    assert(outcome.ok, "value action should succeed");
    assertEquals(outcome.result, 42, "value result should be preserved");
  });

  await withAction("test:dispatchVoid", () => undefined, async () => {
    const engine = new Engine();
    const outcome = await engine.dispatchChecked("test:dispatchVoid");
    assert(outcome.ok, "void action should succeed");
    assertEquals(outcome.result, undefined, "void result should remain undefined");
    assertEquals(await engine.dispatch("test:dispatchVoid"), undefined, "legacy void dispatch should remain undefined");
  });
});

await test("dispatchChecked reports unknown actions", async () => {
  const engine = new Engine();
  const outcome = await engine.dispatchChecked("test:missing");
  assert(!outcome.ok, "unknown action should fail");
  assertEquals(outcome.error.code, "UNKNOWN_ACTION", "unknown action code should be typed");
  assert(outcome.error.message.includes("test:missing"), "unknown action message should identify the action");
});

await test("dispatchChecked reports synchronous handler throws", async () => {
  await withAction("test:throws", () => { throw new Error("sync exploded"); }, async () => {
    const engine = new Engine();
    const outcome = await engine.dispatchChecked("test:throws");
    assert(!outcome.ok, "throwing action should fail");
    assertEquals(outcome.error.code, "ACTION_HANDLER_ERROR", "throw code should identify handler failure");
    assertEquals(outcome.error.message, "sync exploded", "throw message should be preserved");
  });
});

await test("async handlers resolve before recording their result", async () => {
  await withAction("test:asyncResolve", async () => {
    await Promise.resolve();
    return "resolved";
  }, async () => {
    const engine = new Engine();
    let emittedResult: unknown;
    engine.on("engine:action", event => {
      emittedResult = event.payload.payload.result;
    });

    const outcome = await engine.dispatchChecked("test:asyncResolve");
    assert(outcome.ok, "async action should succeed");
    assertEquals(outcome.result, "resolved", "async result should be resolved");
    const recordedAction = engine.history[engine.history.length - 1];
    assertEquals(recordedAction.result, "resolved", "history should contain the resolved Action.result");
    assertEquals(emittedResult, "resolved", "engine:action should contain the resolved Action.result");
    assert(!(recordedAction.result instanceof Promise), "Action.result must not contain a Promise");
  });
});

await test("async handler rejection has no success effects", async () => {
  await withAction("test:asyncReject", async () => {
    await Promise.resolve();
    throw new Error("async exploded");
  }, async () => {
    const engine = new Engine();
    let actionEvents = 0;
    let policyEvaluations = 0;
    let errorEvents = 0;
    engine.on("engine:action", () => { actionEvents++; });
    engine.on("engine:error", () => { errorEvents++; });
    engine.registerPolicy("counter", { evaluate: () => { policyEvaluations++; } });
    const initialHistoryLength = engine.history.length;

    const outcome = await engine.dispatchChecked("test:asyncReject");
    assert(!outcome.ok, "rejecting action should fail");
    assertEquals(outcome.error.code, "ACTION_HANDLER_ERROR", "reject code should identify handler failure");
    assertEquals(outcome.error.message, "async exploded", "rejection message should be preserved");
    assertEquals(engine.history.length, initialHistoryLength, "failed action should not enter history");
    assertEquals(actionEvents, 0, "failed action should not emit engine:action");
    assertEquals(policyEvaluations, 0, "failed action should not evaluate policies");
    assertEquals(errorEvents, 1, "failed action should preserve engine:error emission");
  });
});

await test("mutate-then-fail reports partial state and invalidates checkpoints", async () => {
  await withAction("test:mutateThenFail", (_engine: Engine, _payload: any, context: any) => {
    return context.mutate("game:setState", {
      key: "partialFailure",
      value: true,
      replace: true,
    }).then(() => {
      throw new Error("partial failure");
    });
  }, async () => {
    const engine = new Engine();
    for (let i = 0; i < 51; i++) await engine.dispatch("debug:log", { i });
    assertEquals((engine.historyManager as any)._checkpoints.length, 1, "successful history should have a checkpoint");

    let failedEvents = 0;
    let reportedStateChange = false;
    engine.on("engine:dispatchFailed", event => {
      failedEvents++;
      reportedStateChange = event.payload.payload.stateMayHaveChanged === true;
    });
    const historyBefore = engine.history.length;
    const outcome = await engine.dispatchChecked("test:mutateThenFail");

    assert(!outcome.ok, "mutate-then-fail should fail");
    assertEquals(outcome.error.stateMayHaveChanged, true, "failure outcome should report possible state change");
    assertEquals(engine.history.length, historyBefore, "failed action must not enter history");
    assert((engine.session.state as any).partialFailure === true, "partial mutation must remain visible");
    assertEquals((engine.historyManager as any)._checkpoints.length, 0, "partial failure should invalidate checkpoints only");
    assertEquals(failedEvents, 1, "dispatchFailed should be emitted exactly once");
    assert(reportedStateChange, "dispatchFailed should report stateMayHaveChanged");
  });
});

await test("async mutate-then-fail preserves the same failure reporting", async () => {
  await withAction("test:asyncMutateThenFail", async (_engine: Engine, _payload: any, context: any) => {
    await context.mutate("game:setState", {
      key: "asyncPartialFailure",
      value: true,
      replace: true,
    });
    throw new Error("async partial failure");
  }, async () => {
    const engine = new Engine();
    let failedEvents = 0;
    engine.on("engine:dispatchFailed", () => { failedEvents++; });
    const outcome = await engine.dispatchChecked("test:asyncMutateThenFail");

    assert(!outcome.ok, "async mutate-then-fail should fail");
    assertEquals(outcome.error.stateMayHaveChanged, true, "async failure should report possible state change");
    assert((engine.session.state as any).asyncPartialFailure === true, "async partial mutation must remain visible");
    assertEquals(failedEvents, 1, "async dispatchFailed should be emitted exactly once");
  });
});

await test("synchronous failures have no success effects", async () => {
  await withAction("test:noEffects", () => { throw new Error("failed"); }, async () => {
    const engine = new Engine();
    let actionEvents = 0;
    let policyEvaluations = 0;
    engine.on("engine:action", () => { actionEvents++; });
    engine.registerPolicy("counter", { evaluate: () => { policyEvaluations++; } });
    const initialHistoryLength = engine.history.length;

    await engine.dispatchChecked("test:noEffects");
    assertEquals(engine.history.length, initialHistoryLength, "failed action should not enter history");
    assertEquals(actionEvents, 0, "failed action should not emit engine:action");
    assertEquals(policyEvaluations, 0, "failed action should not evaluate policies");
  });
});

await test("legacy dispatch rejects with DispatchError", async () => {
  const engine = new Engine();
  let rejection: unknown;
  try {
    await engine.dispatch("test:legacyMissing");
  } catch (err) {
    rejection = err;
  }

  assert(rejection instanceof DispatchError, "legacy dispatch should reject a controlled DispatchError");
  assertEquals(rejection.code, "UNKNOWN_ACTION", "legacy rejection should expose its code");
  assert(typeof rejection.actionId === "string" && rejection.actionId.length > 0, "legacy rejection should expose actionId");
});

await test("throwing engine:action listeners are post-commit errors", async () => {
  await withAction("test:listenerThrows", () => "committed", async () => {
    const engine = new Engine();
    let postCommitErrors = 0;
    engine.on("engine:action", () => {
      throw new Error("listener exploded");
    });
    engine.on("engine:error", event => {
      if (event.payload.payload.postCommit === true) postCommitErrors++;
    });
    const initialHistoryLength = engine.history.length;

    const outcome = await engine.dispatchChecked("test:listenerThrows");
    assert(outcome.ok, "post-commit listener failure must not reverse strict success");
    assertEquals(outcome.result, "committed", "committed result should be returned");
    assertEquals(engine.history.length, initialHistoryLength + 1, "committed action should remain in history");
    assertEquals(postCommitErrors, 1, "listener failure should be reported separately");
  });
});

await test("dispatch preserves overridable Engine.apply hooks", async () => {
  await withAction("test:overrideMutation", (_engine: Engine, _payload: any, context: any) => {
    return context.mutate("game:setState", {
      key: "overrideMutation",
      value: true,
      replace: true,
    });
  }, async () => {
    class ApplyOverrideEngine extends Engine {
      applyCalls = 0;

      protected override apply(action: Action): any {
        this.applyCalls++;
        return super.apply(action);
      }
    }

    const engine = new ApplyOverrideEngine();
    await engine.dispatch("test:overrideMutation");
    assertEquals(engine.applyCalls, 1, "dispatch should invoke the protected apply hook");
    assertEquals(engine.history.length, 1, "overridden dispatch should keep one outer history entry");
    assert((engine.session.state as any).overrideMutation === true, "internal context mutation should still execute");
  });
});

console.log(`\n${passCount}/${testCount} dispatch outcome tests passed\n`);
if (failCount > 0) process.exit(1);
